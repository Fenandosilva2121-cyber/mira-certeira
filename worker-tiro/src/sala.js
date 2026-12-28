// Lógica da sala do Tiro no Prédio, separada do transporte: o Durable
// Object (src/index.js) só liga WebSockets aqui, e os testes em Node
// exercitam esta classe com sockets falsos. Tempos em ms (Date.now()).
//
// O servidor é a autoridade do combate: valida cadência e munição,
// traça o raio do tiro contra o mapa do cenário (predio.js ou
// favela.js, mesmo mapa do
// cliente) e contra os jogadores, e decide dano, morte e renascimento.
// Robôs 🤖 completam SÓ a sala pública quando há poucos humanos e saem
// conforme gente de verdade entra. Sala criada (link/código) é privada:
// só entra quem recebeu o link/código, NUNCA tem robô, e a partida só
// começa com pelo menos 2 humanos (sozinho, o criador espera andando
// pelo cenário, sem cronômetro correndo).

import * as Predio from "./predio.js";
import * as Favela from "./favela.js";
import * as Porto from "./porto.js";

export const MAPAS = { predio: Predio, favela: Favela, porto: Porto };
export const OLHO = Predio.OLHO;
export const cenarioValido = (c) =>
  c === "favela" || c === "porto" ? c : "predio";

// Qual cenário uma sala usa: pública do prédio mantém os nomes antigos
// (publica, publica-2…) pra cliente em cache não quebrar; pública da
// favela é publica-favela(-2…). Sala com código nasce no cenário de quem
// criou (query ?cenario=) e quem entra depois cai no mesmo cenário —
// o servidor decide e informa no bem-vindo/estado.
// Sala pública é só a publica(-N)/publica-favela(-N); qualquer outra
// (codigo-XXXXX do link/código) é privada, sem robôs.
export function salaPrivada(nomeSala) {
  const nome = String(nomeSala || "");
  return !(nome === "publica" || nome.startsWith("publica-") ||
           nome === "publica-favela" || nome.startsWith("publica-favela-"));
}

export function resolverCenarioSala(nomeSala, cenarioPedido, ocupada, cenarioAtual) {
  const nome = String(nomeSala || "");
  if (nome === "publica-favela" || nome.startsWith("publica-favela-")) return "favela";
  if (nome === "publica-porto" || nome.startsWith("publica-porto-")) return "porto";
  if (nome === "publica" || nome.startsWith("publica-")) return "predio";
  if (ocupada) return cenarioValido(cenarioAtual);
  return cenarioValido(cenarioPedido);
}

export const MAX_JOGADORES = 12;        // humanos por sala
export const META_ABATES = 15;          // primeiro a 15 abates vence
export const DURACAO_MS = 300_000;      // ou 5 minutos de partida
export const VIDA_MAX = 100;
export const DANO_CORPO = 34;
export const DANO_LONGE = 26;           // além de 28m
export const DANO_CABECA = 70;         // cabeça + corpo derruba
export const CADENCIA_MS = 135;         // entre tiros
export const PENTE = 30;
export const RECARGA_MS = 1600;
export const RENASCER_MS = 3000;
export const PROTECAO_MS = 2000;        // escudo ao nascer
export const FIM_MS = 14_000;           // pódio antes da próxima partida
const TOTAL_COM_ROBOS = 6;              // humanos + robôs mirando nisso

export const CORES = [
  "#e5484d", "#3e9b4f", "#2f7fd0", "#f5a623", "#9b59d0", "#16b8b0",
  "#e56aa0", "#7ac74f", "#f2762e", "#4d6fe5", "#c9b458", "#d04d8a",
];
const NOMES_ROBOS = ["🤖 Robô Zé", "🤖 Robô Bia", "🤖 Robô Rafa", "🤖 Robô Leo", "🤖 Robô Nina"];

const dist2d = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

export class LogicaSalaTiro {
  constructor({ enviar, aleatorio, metaAbates, duracaoMs, cenario, privada } = {}) {
    this.cenario = cenarioValido(cenario);
    this.privada = !!privada;            // sala criada: só link/código, sem robôs
    this.tempoRestanteMs = null;         // cronômetro pausado (privada com 1 humano)
    this.enviar = enviar || (() => {});
    this.aleatorio = aleatorio || Math.random;
    this.metaAbates = metaAbates || META_ABATES;
    this.duracaoMs = duracaoMs || DURACAO_MS;
    this.fase = "jogando";               // jogando | fim
    this.jogadores = new Map();          // id -> jogador (humanos e robôs)
    this.partidaInicio = null;
    this.fimEm = null;
    this.reiniciaEm = null;
    this.resultados = [];
    this.votosDenovo = new Set();
    this.ultimoTick = 0;
    this.ultimoSnapshot = 0;
    this.contadorRobo = 0;
  }

  get mapa() { return MAPAS[this.cenario]; }

  // Troca o cenário só com a sala vazia (código reaproveitado depois que
  // todo mundo saiu nasce de novo no cenário de quem criar).
  definirCenario(cenario) {
    if (this.humanos().length) return this.cenario;
    const novo = cenarioValido(cenario);
    if (novo !== this.cenario) {
      this.cenario = novo;
      this.jogadores.clear();
      this.fase = "jogando";
      this.partidaInicio = null;
      this.tempoRestanteMs = null;
      this.resultados = [];
      this.votosDenovo.clear();
    }
    return this.cenario;
  }

  transmitir(msg) { this.enviar("*", msg); }
  humanos() { return [...this.jogadores.values()].filter((j) => !j.robo); }
  // Privada esperando o segundo humano: sem partida, sem cronômetro.
  get aguardando() {
    return this.privada && this.fase === "jogando" && !this.partidaInicio;
  }

  // Marca a sala como privada/pública (o transporte sabe pelo nome).
  // Virar privada no meio (sala antiga restaurada) tira os robôs e
  // pausa o cronômetro se sobrou 1 humano só.
  definirPrivada(privada, agora = Date.now()) {
    this.privada = !!privada;
    this.ajustarRobos(agora);
    if (this.privada && this.humanos().length < 2) this.pausarPartida(agora);
    return this.privada;
  }

  // Pausa o cronômetro guardando o tempo que falta; a sala continua
  // aberta e quem ficou pode andar pelo cenário esperando.
  pausarPartida(agora) {
    if (this.fase === "fim") {
      // Pódio com 1 humano só na privada: volta pra espera, sem
      // reiniciar partida sozinha.
      this.fase = "jogando";
      this.partidaInicio = null;
      this.tempoRestanteMs = null;
      this.fimEm = null;
      this.reiniciaEm = null;
      this.resultados = [];
      this.votosDenovo.clear();
      for (const j of this.humanos()) {
        j.abates = 0; j.mortes = 0; j.tiros = 0; j.acertos = 0; j.headshots = 0;
        if (!j.vivo) this.nascer(j, agora);
      }
      return;
    }
    if (!this.partidaInicio) return;
    this.tempoRestanteMs = Math.max(0,
      this.duracaoMs - (agora - this.partidaInicio));
    this.partidaInicio = null;
  }

  retomarPartida(agora) {
    const restante = this.tempoRestanteMs ?? this.duracaoMs;
    this.tempoRestanteMs = null;
    this.partidaInicio = agora - (this.duracaoMs - restante);
    this.transmitir({
      tipo: "partida-retomou", partidaInicio: this.partidaInicio,
      terminaEm: this.partidaInicio + this.duracaoMs,
    });
  }

  estado() {
    return {
      tipo: "estado",
      cenario: this.cenario,
      privada: this.privada,
      aguardando: this.aguardando,
      humanos: this.humanos().length,
      fase: this.fase,
      meta: this.metaAbates,
      partidaInicio: this.partidaInicio,
      terminaEm: this.partidaInicio ? this.partidaInicio + this.duracaoMs : null,
      reiniciaEm: this.reiniciaEm,
      resultados: this.resultados,
      jogadores: [...this.jogadores.values()].map((j) => ({
        id: j.id, nome: j.nome, cor: j.cor, robo: j.robo,
        abates: j.abates, mortes: j.mortes, hp: Math.ceil(j.hp), vivo: j.vivo,
      })),
    };
  }
  anunciarEstado() { this.transmitir(this.estado()); }

  posicoes() {
    return {
      tipo: "posicoes",
      jogadores: [...this.jogadores.values()].map((j) => ({
        id: j.id, x: +j.x.toFixed(2), z: +j.z.toFixed(2), y: +j.y.toFixed(2),
        yaw: +j.yaw.toFixed(3), pitch: +j.pitch.toFixed(3),
        hp: Math.ceil(j.hp), vivo: j.vivo,
        abates: j.abates, mortes: j.mortes, municao: j.municao,
      })),
    };
  }

  novoJogador(id, nome, robo, agora) {
    const indice = this.jogadores.size;
    return {
      id, nome, robo, cor: CORES[indice % CORES.length],
      x: 0, z: 10.6, y: 0, yaw: Math.PI, pitch: 0,
      hp: VIDA_MAX, vivo: false, renasceEm: null, protegidoAte: 0,
      abates: 0, mortes: 0, tiros: 0, acertos: 0, headshots: 0,
      municao: PENTE, recarregandoAte: 0,
      ultimoTiroEm: 0, ultimoMovEm: agora, ultimoDanoEm: 0, entrouEm: agora,
      // robôs:
      caminho: null, proximaDecisao: 0, proximoTiroEm: 0, rajada: 0,
      strafe: 1, strafeAte: 0, ultimoPos: null, travadoDesde: 0,
    };
  }

  entrar(id, nome, agora = Date.now()) {
    if (this.jogadores.has(id)) return { ok: true };
    if (this.humanos().length >= MAX_JOGADORES) return { erro: "lotada" };
    const limpo = String(nome || "").trim().replace(/\s+/g, " ").slice(0, 24) || "Jogador";
    const j = this.novoJogador(id, limpo, false, agora);
    this.jogadores.set(id, j);
    if (this.privada) {
      const humanos = this.humanos().length;
      if (humanos < 2) {
        // Sozinho na sala criada: espera andando pelo cenário, sem
        // robô e sem cronômetro — a partida só nasce com o 2º humano.
        this.fase = "jogando";
        this.partidaInicio = null;
        this.tempoRestanteMs = null;
        this.nascer(j, agora);
      } else if (this.fase === "jogando" && !this.partidaInicio) {
        if (this.tempoRestanteMs != null) {
          // Voltou a ter 2 humanos: retoma de onde pausou, placar intacto.
          this.nascer(j, agora);
          this.retomarPartida(agora);
        } else {
          this.iniciarPartida(agora);
        }
      } else if (this.fase === "jogando") {
        this.nascer(j, agora);
      }
    } else if (!this.partidaInicio || this.humanos().length === 1 && this.fase === "jogando" &&
        agora - (this.partidaInicio || 0) > this.duracaoMs) {
      this.iniciarPartida(agora);
    } else if (this.fase === "jogando") {
      this.nascer(j, agora);
    }
    this.ajustarRobos(agora);
    this.anunciarEstado();
    this.transmitir(this.posicoes());
    return { ok: true };
  }

  sair(id, agora = Date.now()) {
    if (!this.jogadores.delete(id)) return;
    this.votosDenovo.delete(id);
    if (this.humanos().length === 0) {
      // Sala vazia: limpa tudo pra próxima turma começar do zero. Na
      // privada o link continua valendo e recria a sala — continua
      // privada e sem robôs, porque a regra mora no nome da sala.
      this.jogadores.clear();
      this.fase = "jogando";
      this.partidaInicio = null;
      this.tempoRestanteMs = null;
      this.fimEm = null;
      this.reiniciaEm = null;
      this.resultados = [];
      this.votosDenovo.clear();
      return;
    }
    if (this.privada && this.humanos().length < 2)
      this.pausarPartida(agora); // ficou 1 só: espera, sem encerrar a sala
    this.ajustarRobos(agora);
    this.anunciarEstado();
  }

  // Robôs completam até TOTAL_COM_ROBOS combatentes SÓ na sala pública;
  // humano entra, robô sai. Sala privada (criada): zero robôs, sempre —
  // só quem entrou pelo link/código.
  ajustarRobos(agora) {
    const humanos = this.humanos().length;
    const desejados = this.privada || humanos === 0 ? 0
      : Math.max(0, Math.min(NOMES_ROBOS.length, TOTAL_COM_ROBOS - humanos));
    const robos = [...this.jogadores.values()].filter((j) => j.robo);
    for (let i = robos.length; i < desejados; i++) {
      const nome = NOMES_ROBOS[this.contadorRobo++ % NOMES_ROBOS.length];
      const robo = this.novoJogador(`robo-${this.contadorRobo}-${nome}`, nome, true, agora);
      robo.cor = "#8d99ae";
      this.jogadores.set(robo.id, robo);
      if (this.fase === "jogando") this.nascer(robo, agora);
    }
    for (let i = desejados; i < robos.length; i++)
      this.jogadores.delete(robos[i].id);
  }

  nascer(j, agora) {
    // Nasce longe dos inimigos vivos (entre os 4 pontos mais seguros).
    const inimigos = [...this.jogadores.values()].filter((o) => o !== j && o.vivo);
    const pontos = this.mapa.NASCIMENTOS.map((p) => ({
      p, seguranca: inimigos.length
        ? Math.min(...inimigos.map((o) => Math.hypot(o.x - p.x, o.z - p.z) + Math.abs(o.y - p.y) * 2))
        : 99,
    })).sort((a, b) => b.seguranca - a.seguranca);
    const escolha = pontos[Math.floor(this.aleatorio() * Math.min(4, pontos.length))].p;
    j.x = escolha.x; j.z = escolha.z; j.y = escolha.y;
    j.yaw = Math.atan2(-escolha.x, -escolha.z); // olhando pro centro do mapa
    j.pitch = 0;
    j.hp = VIDA_MAX;
    j.vivo = true;
    j.renasceEm = null;
    j.protegidoAte = agora + PROTECAO_MS;
    j.municao = PENTE;
    j.recarregandoAte = 0;
    j.ultimoMovEm = agora;
    j.caminho = null;
    this.transmitir({ tipo: "nasceu", id: j.id, x: j.x, z: j.z, y: j.y, yaw: j.yaw });
  }

  iniciarPartida(agora) {
    this.fase = "jogando";
    this.partidaInicio = agora;
    this.tempoRestanteMs = null;
    this.fimEm = null;
    this.reiniciaEm = null;
    this.resultados = [];
    this.votosDenovo.clear();
    for (const j of this.jogadores.values()) {
      j.abates = 0; j.mortes = 0; j.tiros = 0; j.acertos = 0; j.headshots = 0;
      j.entrouEm = Math.max(j.entrouEm, agora);
      this.nascer(j, agora);
    }
    this.transmitir({ tipo: "partida-inicio", partidaInicio: agora, meta: this.metaAbates });
    this.anunciarEstado();
    this.transmitir(this.posicoes());
  }

  encerrarPartida(agora) {
    if (this.fase !== "jogando") return;
    this.fase = "fim";
    this.fimEm = agora;
    this.reiniciaEm = agora + FIM_MS;
    const lista = [...this.jogadores.values()]
      .sort((a, b) => b.abates - a.abates || a.mortes - b.mortes || b.acertos - a.acertos);
    this.resultados = lista.map((j, i) => ({
      id: j.id, nome: j.nome, cor: j.cor, robo: j.robo, colocacao: i + 1,
      abates: j.abates, mortes: j.mortes, tiros: j.tiros,
      acertos: j.acertos, headshots: j.headshots,
      jogadores: lista.length,
      duracaoSec: Math.max(0, Math.round((agora - Math.max(this.partidaInicio || agora, j.entrouEm)) / 1000)),
    }));
    this.anunciarEstado();
  }

  jogarDeNovo(id, agora = Date.now()) {
    if (this.fase !== "fim" || !this.jogadores.has(id)) return;
    this.votosDenovo.add(id);
    const humanos = this.humanos();
    if (humanos.length && humanos.every((h) => this.votosDenovo.has(h.id)))
      this.reiniciaEm = Math.min(this.reiniciaEm || Infinity, agora + 3000);
    this.anunciarEstado();
  }

  mover(id, x, z, y, yaw, pitch, agora = Date.now()) {
    const j = this.jogadores.get(id);
    if (!j || j.robo || !j.vivo || this.fase !== "jogando") return;
    if (![x, z, y].every(Number.isFinite)) return;
    // dt com teto: pausar de mandar posição não vira teleporte.
    const dt = Math.min(0.35, Math.max(0.001, (agora - j.ultimoMovEm) / 1000));
    const dist = Math.hypot(x - j.x, z - j.z);
    // Escada/mureta: se o y reportado encosta num degrau, aceita apoiado
    // no chão que o mapa calcula ali em vez de corrigir o jogador de
    // volta pro pé da escada (rubber-band). Teleporte continua recusado
    // pelos limites de distância e de variação de altura.
    let yAceito = y;
    if (!this.mapa.posicaoLivre(x, z, y)) {
      const apoio = this.mapa.alturaChao(x, z, y + 0.3);
      if (Math.abs(apoio - y) <= 0.75 && this.mapa.posicaoLivre(x, z, apoio))
        yAceito = apoio;
    }
    const valido =
      dist <= 8.2 * dt + 0.7 &&                    // velocidade máxima (corrida + folga)
      Math.abs(yAceito - j.y) <= 6.5 * dt + 1.25 && // pulo/queda plausíveis
      yAceito >= -0.5 && yAceito <= this.mapa.ALTURA_MAXIMA &&
      this.mapa.posicaoLivre(x, z, yAceito);       // sem atravessar parede/móvel
    if (!valido) {
      this.enviar(id, { tipo: "correcao", x: j.x, z: j.z, y: j.y, yaw: j.yaw });
      return;
    }
    j.x = x; j.z = z; j.y = yAceito;
    if (Number.isFinite(yaw)) j.yaw = yaw;
    if (Number.isFinite(pitch)) j.pitch = Math.max(-1.3, Math.min(1.3, pitch));
    j.ultimoMovEm = agora;
  }

  recarregar(id, agora = Date.now()) {
    const j = this.jogadores.get(id);
    if (!j || !j.vivo || this.fase !== "jogando") return;
    if (j.municao >= PENTE || j.recarregandoAte > agora) return;
    j.recarregandoAte = agora + RECARGA_MS;
    if (!j.robo) this.enviar(id, { tipo: "recarregando", ate: j.recarregandoAte });
  }

  atirar(id, yaw, pitch, agora = Date.now()) {
    const j = this.jogadores.get(id);
    if (!j || !j.vivo || this.fase !== "jogando") return null;
    if (agora - j.ultimoTiroEm < CADENCIA_MS) return null;      // cadência
    if (j.recarregandoAte > agora) return null;
    if (j.municao <= 0) { this.recarregar(id, agora); return null; }
    if (!Number.isFinite(yaw) || !Number.isFinite(pitch)) return null;
    j.ultimoTiroEm = agora;
    j.yaw = yaw; j.pitch = Math.max(-1.3, Math.min(1.3, pitch));
    j.municao--;
    j.tiros++;
    if (j.protegidoAte > agora) j.protegidoAte = Math.min(j.protegidoAte, agora + 250);

    // Dispersão pequena da arma (o servidor sorteia, não o cliente).
    const dir = this.mapa.direcaoOlhar(
      yaw + (this.aleatorio() - 0.5) * 0.011,
      j.pitch + (this.aleatorio() - 0.5) * 0.011);
    const ox = j.x, oy = j.y + OLHO, oz = j.z;
    const parede = this.mapa.raioPredio(ox, oy, oz, dir.x, dir.y, dir.z, 90);
    const alcance = 90;
    const tParede = parede ? parede.t : alcance;

    // Jogador mais perto atingido pelo raio (cápsula vertical r=0,40).
    let alvo = null, tAlvo = Infinity, cabeca = false;
    for (const o of this.jogadores.values()) {
      if (o === j || !o.vivo) continue;
      const hit = raioCapsula(ox, oy, oz, dir, o);
      if (hit && hit.t < tAlvo && hit.t < tParede) {
        alvo = o; tAlvo = hit.t; cabeca = hit.cabeca;
      }
    }

    const tFim = alvo ? tAlvo : tParede;
    const destino = {
      x: +(ox + dir.x * tFim).toFixed(2),
      y: +(oy + dir.y * tFim).toFixed(2),
      z: +(oz + dir.z * tFim).toFixed(2),
    };
    const evento = {
      tipo: "tiro", de: id, nome: j.nome,
      origem: { x: +ox.toFixed(2), y: +oy.toFixed(2), z: +oz.toFixed(2) },
      destino, acertou: alvo ? alvo.id : null, cabeca: alvo ? cabeca : false,
      municao: j.municao,
    };
    this.transmitir(evento);
    if (!alvo) return evento;

    j.acertos++;
    if (cabeca) j.headshots++;
    if (alvo.protegidoAte > agora) {
      if (!j.robo) this.enviar(id, { tipo: "protegido", alvo: alvo.nome });
      return evento;
    }
    let dano = cabeca ? DANO_CABECA : (tAlvo > 28 ? DANO_LONGE : DANO_CORPO);
    // Robô bate um pouco mais fraco (e bem mais fraco em outro robô, pra
    // partida solo não acabar sozinha entre eles).
    if (j.robo) dano = Math.round(dano * (alvo.robo ? 0.45 : 0.8));
    alvo.hp -= dano;
    alvo.ultimoDanoEm = agora;
    if (!alvo.robo)
      this.enviar(alvo.id, {
        tipo: "dano", de: id, deNome: j.nome, dano, cabeca,
        hp: Math.max(0, Math.ceil(alvo.hp)),
        deX: j.x, deZ: j.z,
      });
    if (alvo.hp <= 0) this.matar(j, alvo, cabeca, agora);
    return evento;
  }

  matar(atirador, vitima, cabeca, agora) {
    vitima.hp = 0;
    vitima.vivo = false;
    vitima.mortes++;
    vitima.renasceEm = agora + RENASCER_MS;
    atirador.abates++;
    this.transmitir({
      tipo: "morte", id: vitima.id, nome: vitima.nome,
      porId: atirador.id, porNome: atirador.nome, cabeca,
      abates: atirador.abates, mortes: vitima.mortes,
      renasceEm: vitima.renasceEm,
    });
    this.anunciarEstado();
    if (atirador.abates >= this.metaAbates) this.encerrarPartida(agora);
  }

  // Chamado pelo Durable Object a cada mensagem e no alarme.
  tick(agora = Date.now()) {
    const dt = this.ultimoTick ? Math.min(0.5, (agora - this.ultimoTick) / 1000) : 0;
    this.ultimoTick = agora;
    if (this.fase === "fim") {
      if (this.privada && this.humanos().length < 2) {
        this.pausarPartida(agora); // pódio sozinho vira espera
        this.anunciarEstado();
        return;
      }
      if (this.reiniciaEm && agora >= this.reiniciaEm && this.humanos().length) {
        this.ajustarRobos(agora);
        this.iniciarPartida(agora);
      }
      return;
    }
    // Aguardando na privada (sem partidaInicio): recarga, renascimento e
    // snapshots continuam, mas cronômetro e robôs não existem.
    if (this.partidaInicio && agora - this.partidaInicio >= this.duracaoMs) {
      this.encerrarPartida(agora);
      return;
    }
    for (const j of this.jogadores.values()) {
      if (!j.vivo && j.renasceEm && agora >= j.renasceEm) {
        this.nascer(j, agora);
        this.anunciarEstado();
      }
      if (j.recarregandoAte && agora >= j.recarregandoAte) {
        j.recarregandoAte = 0;
        j.municao = PENTE;
        if (!j.robo) this.enviar(j.id, { tipo: "recarregou", municao: j.municao });
      }
      // Recuperação de vida depois de 5s sem tomar tiro.
      if (j.vivo && j.hp > 0 && j.hp < VIDA_MAX && agora - j.ultimoDanoEm > 5000)
        j.hp = Math.min(VIDA_MAX, j.hp + 14 * dt);
    }
    this.tickRobos(agora, dt);
    if (this.humanos().length && agora - this.ultimoSnapshot >= 90) {
      this.ultimoSnapshot = agora;
      this.transmitir(this.posicoes());
    }
  }

  // Move o robô deslizando e ajusta o chão; se o pouso deixar o corpo
  // dentro de uma parede/quina (escadaria da favela), desfaz o passo.
  moverRobo(robo, dx, dz) {
    const antes = { x: robo.x, z: robo.z, y: robo.y };
    const mov = this.mapa.moverComColisao(robo.x, robo.z, robo.y, dx, dz);
    robo.x = mov.x; robo.z = mov.z;
    if (mov.y > robo.y) robo.y = mov.y; // step-up da escada/mureta
    robo.y = this.mapa.alturaChao(robo.x, robo.z, robo.y + 0.05);
    if (!this.mapa.posicaoLivre(robo.x, robo.z, robo.y)) {
      robo.x = antes.x; robo.z = antes.z; robo.y = antes.y;
      return false;
    }
    return true;
  }

  tickRobos(agora, dt) {
    if (dt <= 0) return;
    for (const robo of this.jogadores.values()) {
      if (!robo.robo || !robo.vivo) continue;
      if (robo.municao <= 6) this.recarregar(robo.id, agora);

      // Inimigo vivo mais perto com linha de visão.
      let alvo = null, alvoDist = Infinity;
      for (const o of this.jogadores.values()) {
        if (o === robo || !o.vivo) continue;
        const d = dist2d(robo, o) + Math.abs(o.y - robo.y);
        if (d < alvoDist) { alvoDist = d; alvo = o; }
      }
      const veAlvo = alvo && alvoDist < 32 &&
        this.mapa.visaoLivre(robo.x, robo.y + OLHO, robo.z, alvo.x, alvo.y + 1.25, alvo.z);

      if (veAlvo) {
        // Enfrenta: encara o alvo, anda de lado e atira em rajadas.
        const yawAlvo = Math.atan2(alvo.x - robo.x, alvo.z - robo.z);
        robo.yaw = girarPara(robo.yaw, yawAlvo, dt * 5.5);
        robo.pitch = Math.atan2((alvo.y + 1.25) - (robo.y + OLHO), Math.max(0.5, dist2d(robo, alvo)));
        if (agora > robo.strafeAte) {
          robo.strafe = this.aleatorio() < 0.5 ? -1 : 1;
          robo.strafeAte = agora + 800 + this.aleatorio() * 900;
        }
        const frente = alvoDist > 13 ? 1 : alvoDist < 5.5 ? -0.8 : 0;
        const fx = Math.sin(robo.yaw), fz = Math.cos(robo.yaw);
        const rx = -Math.cos(robo.yaw), rz = Math.sin(robo.yaw);
        const vel = 3.6;
        this.moverRobo(robo,
          (fx * frente + rx * robo.strafe * 0.85) * vel * dt,
          (fz * frente + rz * robo.strafe * 0.85) * vel * dt);
        // Rajadas com erro que cresce com a distância (não é aimbot).
        if (agora >= robo.proximoTiroEm && Math.abs(diferencaAngulo(robo.yaw, yawAlvo)) < 0.35) {
          const erro = 0.03 + alvoDist * 0.0022;
          this.atirar(robo.id,
            robo.yaw + (this.aleatorio() - 0.5) * 2 * erro,
            robo.pitch + (this.aleatorio() - 0.5) * 2 * erro, agora);
          robo.rajada--;
          robo.proximoTiroEm = agora + CADENCIA_MS + 30;
          if (robo.rajada <= 0) {
            robo.rajada = 3 + Math.floor(this.aleatorio() * 4);
            robo.proximoTiroEm = agora + 1000 + this.aleatorio() * 900;
          }
        }
        robo.caminho = null;
        continue;
      }

      // Sem visão: caça pelo mapa seguindo os nós do cenário.
      if (!robo.caminho?.length || agora > robo.proximaDecisao) {
        robo.proximaDecisao = agora + 1600;
        const destino = alvo
          ? this.mapa.noMaisPerto(alvo.x, alvo.z, alvo.y)
          : Math.floor(this.aleatorio() * this.mapa.NOS.length);
        robo.caminho = this.mapa.caminhoNos(
          this.mapa.noMaisPerto(robo.x, robo.z, robo.y), destino) || [];
        if (robo.caminho.length > 1) robo.caminho.shift();
      }
      const no = this.mapa.NOS[robo.caminho?.[0]];
      if (!no) continue;
      const dx = no.x - robo.x, dz = no.z - robo.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 0.75) { robo.caminho.shift(); continue; }
      const yawAlvo = Math.atan2(dx, dz);
      robo.yaw = girarPara(robo.yaw, yawAlvo, dt * 6);
      robo.pitch *= 0.9;
      const vel = 4.7;
      const antes = { x: robo.x, z: robo.z };
      this.moverRobo(robo, (dx / dist) * vel * dt, (dz / dist) * vel * dt);
      // Travou num móvel: pula esse nó e recalcula.
      if (Math.hypot(robo.x - antes.x, robo.z - antes.z) < vel * dt * 0.25) {
        if (!robo.travadoDesde) robo.travadoDesde = agora;
        else if (agora - robo.travadoDesde > 900) {
          robo.caminho = null;
          robo.travadoDesde = 0;
          robo.proximaDecisao = 0;
        }
      } else robo.travadoDesde = 0;
    }
  }
}

// Raio contra a cápsula vertical do jogador (segmento pés+0,25..pés+1,68).
function raioCapsula(ox, oy, oz, dir, j) {
  const ax = j.x, ay = j.y + 0.25, az = j.z;
  const bx = j.x, by = j.y + 1.68, bz = j.z;
  // Ponto mais próximo entre o raio (o + t·dir) e o segmento (a + s·(b-a)).
  const ux = dir.x, uy = dir.y, uz = dir.z;
  const vx = bx - ax, vy = by - ay, vz = bz - az;
  const wx = ox - ax, wy = oy - ay, wz = oz - az;
  const a = ux * ux + uy * uy + uz * uz;
  const b = ux * vx + uy * vy + uz * vz;
  const c = vx * vx + vy * vy + vz * vz;
  const d = ux * wx + uy * wy + uz * wz;
  const e = vx * wx + vy * wy + vz * wz;
  const den = a * c - b * b;
  let t = den > 1e-9 ? (b * e - c * d) / den : 0;
  let s = den > 1e-9 ? (a * e - b * d) / den : 0;
  s = Math.max(0, Math.min(1, s));
  // Recalcula t com s preso no segmento.
  t = (b * s - d) / a;
  if (t < 0.4) return null;
  const px = ox + ux * t, py = oy + uy * t, pz = oz + uz * t;
  const qx = ax + vx * s, qy = ay + vy * s, qz = az + vz * s;
  const dist = Math.hypot(px - qx, py - qy, pz - qz);
  if (dist > 0.4) return null;
  return { t, cabeca: qy > j.y + 1.4 };
}

function diferencaAngulo(de, para) {
  let d = (para - de) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}
function girarPara(atual, alvo, maxPasso) {
  const d = diferencaAngulo(atual, alvo);
  if (Math.abs(d) <= maxPasso) return alvo;
  return atual + Math.sign(d) * maxPasso;
}
