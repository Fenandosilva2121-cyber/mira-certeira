// Servidor de sala do Tiro no Prédio — Cloudflare Worker + Durable Object.
// Uma sala = um Durable Object (SQLite-backed, plano grátis), WebSockets com
// a Hibernation API (ctx.acceptWebSocket) pra sala vazia/ociosa não gastar
// a cota diária. A lógica do jogo fica em sala.js; aqui é só transporte.
// Worker separado do Labirinto Online: um não derruba o outro.

import { LogicaSalaTiro, resolverCenarioSala, salaPrivada } from "./sala.js";

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, OPTIONS",
  "access-control-allow-headers": "content-type",
};

function json(dados, status = 200) {
  return new Response(JSON.stringify(dados), {
    status, headers: { "content-type": "application/json; charset=utf-8", ...CORS },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { headers: CORS });
    if (url.pathname === "/" || url.pathname === "/saude")
      return json({ ok: true, servico: "jogosdaqui-tiro" });
    if (url.pathname === "/codigo") {
      // Código de sala privada: 5 letras sem caracteres confusos.
      const letras = "ABCDEFGHJKMNPQRSTUVWXYZ";
      let codigo = "";
      for (let i = 0; i < 5; i++) codigo += letras[Math.floor(Math.random() * letras.length)];
      return json({ codigo });
    }
    const sala = url.pathname.match(/^\/sala\/([a-z0-9-]{3,32})$/);
    if (sala) {
      if (request.headers.get("upgrade") !== "websocket")
        return json({ erro: "Esta rota é WebSocket." }, 426);
      const id = env.SALAS.idFromName(sala[1]);
      return env.SALAS.get(id).fetch(request);
    }
    return json({ erro: "Rota desconhecida." }, 404);
  },
};

const CAMPOS_JOGADOR = [
  "id", "nome", "cor", "robo", "x", "z", "y", "yaw", "pitch", "hp", "vivo",
  "renasceEm", "protegidoAte", "abates", "mortes", "tiros", "acertos",
  "headshots", "municao", "recarregandoAte", "ultimoTiroEm", "ultimoMovEm",
  "ultimoDanoEm", "entrouEm",
];

export class SalaTiro {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.sockets = new Map(); // id do jogador -> WebSocket
    this.filaPersistir = Promise.resolve(); // serializa gravações do estado
    this.sala = new LogicaSalaTiro({
      enviar: (destino, msg) => this.enviar(destino, msg),
    });
    // Restaura a sala depois de hibernação: estado salvo + sockets vivos.
    this.ctx.blockConcurrencyWhile(async () => {
      const salvo = await this.ctx.storage.get("estado");
      if (salvo) {
        Object.assign(this.sala, {
          cenario: salvo.cenario || "predio", // salas antigas são do prédio
          privada: !!salvo.privada, // sala criada: só link/código, sem robôs
          tempoRestanteMs: salvo.tempoRestanteMs ?? null,
          fase: salvo.fase, partidaInicio: salvo.partidaInicio,
          fimEm: salvo.fimEm, reiniciaEm: salvo.reiniciaEm,
          resultados: salvo.resultados || [],
          contadorRobo: salvo.contadorRobo || 0,
        });
      }
      for (const ws of this.ctx.getWebSockets()) {
        const a = ws.deserializeAttachment();
        if (!a?.id) continue;
        this.sockets.set(a.id, ws);
        const j = this.sala.novoJogador(a.id, a.nome, false, Date.now());
        for (const campo of CAMPOS_JOGADOR)
          if (a[campo] !== undefined) j[campo] = a[campo];
        j.ultimoMovEm = Date.now();
        this.sala.jogadores.set(a.id, j);
      }
      if (this.sala.humanos().length) this.sala.ajustarRobos(Date.now());
      this.agendarAlarme();
    });
  }

  enviar(destino, msg) {
    const texto = JSON.stringify(msg);
    if (destino === "*") {
      for (const ws of this.sockets.values()) {
        try { ws.send(texto); } catch { /* socket fechando */ }
      }
    } else {
      try { this.sockets.get(destino)?.send(texto); } catch { /* idem */ }
    }
  }

  // Alarme e entrada de jogador podem pedir gravação ao mesmo tempo;
  // sem fila, duas escritas concorrentes derrubavam a sala (o 2º
  // jogador da sala privada caía no handshake e só entrava no retry).
  persistir() {
    const rodar = () => this.persistirAgora();
    this.filaPersistir = this.filaPersistir.then(rodar, rodar);
    return this.filaPersistir;
  }

  async persistirAgora() {
    const s = this.sala;
    await this.ctx.storage.put("estado", {
      cenario: s.cenario, privada: s.privada, tempoRestanteMs: s.tempoRestanteMs,
      fase: s.fase, partidaInicio: s.partidaInicio, fimEm: s.fimEm,
      reiniciaEm: s.reiniciaEm, resultados: s.resultados,
      contadorRobo: s.contadorRobo,
    });
    for (const [id, ws] of this.sockets) {
      const j = s.jogadores.get(id);
      if (!j) continue;
      const anexo = {};
      for (const campo of CAMPOS_JOGADOR) anexo[campo] = j[campo];
      try { ws.serializeAttachment(anexo); } catch { /* socket fechando */ }
    }
    this.agendarAlarme();
  }

  agendarAlarme() {
    const s = this.sala;
    if (!s.humanos().length) return;
    // Criador sozinho aguardando amigos: sem cronômetro, sem robôs e
    // sem ninguém pra ver snapshot — nada de alarme gravando a cada
    // 700ms (isso derrubava a entrada do 2º jogador). Só acorda se
    // houver renascimento/recarga pendente; a chegada do amigo é pelo
    // fetch, que reagenda tudo.
    if (s.aguardando) {
      let quando = Infinity;
      for (const j of s.jogadores.values()) {
        if (!j.vivo && j.renasceEm) quando = Math.min(quando, j.renasceEm);
        if (j.recarregandoAte) quando = Math.min(quando, j.recarregandoAte);
      }
      if (quando !== Infinity)
        this.ctx.storage.setAlarm(Math.max(quando, Date.now() + 50));
      return;
    }
    // Acorda pra renascimentos, recargas, fim de partida e robôs mesmo
    // se ninguém estiver mandando mensagem naquele instante.
    let quando = Date.now() + 700;
    if (s.fase === "fim" && s.reiniciaEm) quando = Math.min(quando, s.reiniciaEm);
    if (s.fase === "jogando" && s.partidaInicio)
      quando = Math.min(quando, s.partidaInicio + s.duracaoMs);
    for (const j of s.jogadores.values()) {
      if (!j.vivo && j.renasceEm) quando = Math.min(quando, j.renasceEm);
      if (j.recarregandoAte) quando = Math.min(quando, j.recarregandoAte);
    }
    this.ctx.storage.setAlarm(Math.max(quando, Date.now() + 50));
  }

  async alarm() {
    this.sala.tick(Date.now());
    await this.persistir();
  }

  async fetch(request) {
    const url = new URL(request.url);
    const nome = url.searchParams.get("nome") || "Jogador";
    // Cenário da sala: pública separa prédio/favela pelo nome; código
    // nasce no cenário de quem criou e depois o servidor manda.
    const nomeSala = decodeURIComponent(url.pathname.split("/")[2] || "");
    const cenario = resolverCenarioSala(
      nomeSala, url.searchParams.get("cenario"),
      this.sala.humanos().length > 0, this.sala.cenario);
    this.sala.definirCenario(cenario);
    // Privada é pelo nome da sala: codigo-* (link/código) nunca tem
    // robô; publica* continua completando com robôs.
    this.sala.definirPrivada(salaPrivada(nomeSala));
    const par = new WebSocketPair();
    const [cliente, servidor] = Object.values(par);
    const id = crypto.randomUUID();
    this.ctx.acceptWebSocket(servidor);
    this.sockets.set(id, servidor);
    let resultado;
    try {
      resultado = this.sala.entrar(id, nome);
    } catch {
      // Falha ao entrar não derruba a sala nem quem já está dentro:
      // limpa o jogador parcial e recusa só este handshake (o cliente
      // reconecta sozinho e entra na tentativa seguinte).
      this.sockets.delete(id);
      try { this.sala.sair(id); } catch { /* já limpo */ }
      try { servidor.close(1011, "tente de novo"); } catch { /* idem */ }
      return new Response(null, { status: 101, webSocket: cliente });
    }
    if (resultado.erro) {
      this.sockets.delete(id);
      try {
        servidor.send(JSON.stringify({ tipo: "erro", erro: resultado.erro }));
        servidor.close(4001, "sala lotada");
      } catch { /* já fechou */ }
      return new Response(null, { status: 101, webSocket: cliente });
    }
    const j = this.sala.jogadores.get(id);
    const anexo = {};
    for (const campo of CAMPOS_JOGADOR) anexo[campo] = j[campo];
    servidor.serializeAttachment(anexo);
    this.enviar(id, { ...this.sala.estado(), tipo: "bem-vindo", id });
    this.enviar(id, this.sala.posicoes());
    await this.persistir();
    return new Response(null, { status: 101, webSocket: cliente });
  }

  async webSocketMessage(ws, mensagem) {
    const a = ws.deserializeAttachment();
    if (!a?.id) return;
    let msg;
    try { msg = JSON.parse(mensagem); } catch { return; }
    const agora = Date.now();
    this.sala.tick(agora);
    switch (msg.tipo) {
      case "mover":
        this.sala.mover(a.id, msg.x, msg.z, msg.y, msg.yaw, msg.pitch, agora);
        return; // movimento não persiste a cada passo (cota)
      case "atirar":
        this.sala.atirar(a.id, msg.yaw, msg.pitch, agora);
        break;
      case "recarregar":
        this.sala.recarregar(a.id, agora);
        break;
      case "jogar-de-novo":
        this.sala.jogarDeNovo(a.id, agora);
        break;
      case "ping":
        this.enviar(a.id, { tipo: "pong", t: msg.t });
        return;
      default:
        return;
    }
    await this.persistir();
  }

  async webSocketClose(ws) {
    const a = ws.deserializeAttachment();
    if (a?.id) {
      this.sockets.delete(a.id);
      this.sala.sair(a.id);
      await this.persistir();
    }
  }

  async webSocketError(ws) {
    await this.webSocketClose(ws);
  }
}
