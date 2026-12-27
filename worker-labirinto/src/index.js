// Servidor de sala do Labirinto Online — Cloudflare Worker + Durable Object.
// Uma sala = um Durable Object (SQLite-backed, plano grátis), WebSockets com
// a Hibernation API (ctx.acceptWebSocket) pra sala vazia/ociosa não gastar
// a cota diária. A lógica do jogo fica em sala.js; aqui é só transporte.

import { LogicaSala } from "./sala.js";
import { gerarLabirinto } from "./labirinto.js";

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
      return json({ ok: true, servico: "jogosdaqui-labirinto" });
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

export class SalaLabirinto {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.sockets = new Map(); // id do jogador -> WebSocket
    this.ultimoBroadcastPosicoes = 0;
    this.sala = new LogicaSala({
      enviar: (destino, msg) => this.enviar(destino, msg),
    });
    // Restaura a sala depois de hibernação: estado salvo + sockets vivos.
    this.ctx.blockConcurrencyWhile(async () => {
      const salvo = await this.ctx.storage.get("estado");
      if (salvo) {
        Object.assign(this.sala, {
          fase: salvo.fase, seed: salvo.seed,
          contagemAte: salvo.contagemAte, largadaEm: salvo.largadaEm,
          primeiroChegouEm: salvo.primeiroChegouEm, chegadas: salvo.chegadas,
          resultados: salvo.resultados || [],
        });
        if (salvo.seed != null) this.sala.lab = gerarLabirinto(salvo.seed);
      }
      for (const ws of this.ctx.getWebSockets()) {
        const a = ws.deserializeAttachment();
        if (!a?.id) continue;
        this.sockets.set(a.id, ws);
        this.sala.jogadores.set(a.id, { ...a, ultimoMovimentoEm: Date.now() });
      }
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

  async persistir() {
    const s = this.sala;
    await this.ctx.storage.put("estado", {
      fase: s.fase, seed: s.seed, contagemAte: s.contagemAte,
      largadaEm: s.largadaEm, primeiroChegouEm: s.primeiroChegouEm,
      chegadas: s.chegadas, resultados: s.resultados,
    });
    for (const [id, ws] of this.sockets) {
      const j = s.jogadores.get(id);
      if (j) {
        const { ultimoMovimentoEm, ...resto } = j;
        try { ws.serializeAttachment(resto); } catch { /* socket fechando */ }
      }
    }
    this.agendarAlarme();
  }

  agendarAlarme() {
    const s = this.sala;
    let quando = null;
    if (s.fase === "contagem") quando = s.contagemAte;
    else if (s.fase === "correndo") {
      quando = s.largadaEm + 600_000;
      if (s.primeiroChegouEm) quando = Math.min(quando, s.primeiroChegouEm + 60_000);
    }
    if (quando) this.ctx.storage.setAlarm(Math.max(quando, Date.now() + 50));
  }

  async alarm() {
    this.sala.tick(Date.now());
    this.sala.anunciarEstado();
    await this.persistir();
  }

  async fetch(request) {
    const url = new URL(request.url);
    const nome = url.searchParams.get("nome") || "Jogador";
    const par = new WebSocketPair();
    const [cliente, servidor] = Object.values(par);
    const id = crypto.randomUUID();
    this.ctx.acceptWebSocket(servidor);
    this.sockets.set(id, servidor);
    const resultado = this.sala.entrar(id, nome);
    if (resultado.erro) {
      this.sockets.delete(id);
      try {
        servidor.send(JSON.stringify({ tipo: "erro", erro: resultado.erro }));
        servidor.close(4001, "sala lotada");
      } catch { /* já fechou */ }
      return new Response(null, { status: 101, webSocket: cliente });
    }
    servidor.serializeAttachment({ ...this.sala.jogadores.get(id) });
    this.enviar(id, { ...this.sala.estado(), tipo: "bem-vindo", id });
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
      case "pronto": this.sala.pronto(a.id, msg.valor, agora); break;
      case "comecar-solo": this.sala.comecarSolo(a.id, agora); break;
      case "correr-de-novo": this.sala.correrDeNovo(a.id); break;
      case "mover": {
        this.sala.mover(a.id, msg.x, msg.y, msg.ang, agora);
        if (agora - this.ultimoBroadcastPosicoes >= 90) {
          this.ultimoBroadcastPosicoes = agora;
          this.enviar("*", this.sala.posicoes());
        }
        return; // movimento não persiste a cada passo (cota); anexo salva no resto
      }
      case "ping": this.enviar(a.id, { tipo: "pong", t: msg.t }); return;
      default: return;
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
