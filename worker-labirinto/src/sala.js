// Lógica da sala do Labirinto Online, separada do transporte: o Durable
// Object (src/index.js) só liga WebSockets aqui, e os testes em Node
// exercitam esta classe com sockets falsos. Tempos em ms (Date.now()).

import {
  gerarLabirinto, movimentoValido, distanciaRestante, chegouNaSaida,
  centroCelula, LARGADA,
} from "./labirinto.js";

export const MAX_JOGADORES = 20;
export const CONTAGEM_MS = 3000;
export const ESPERA_APOS_PRIMEIRO_MS = 60_000; // depois do 1º, os outros têm 1 min
export const CORRIDA_MAX_MS = 600_000;          // teto de 10 min por corrida

export const CORES = [
  "#e5484d", "#3e9b4f", "#2f7fd0", "#f5a623", "#9b59d0", "#16b8b0",
  "#e56aa0", "#7ac74f", "#f2762e", "#4d6fe5", "#c9b458", "#d04d8a",
  "#58b7c9", "#8a6ff0", "#5fae5f", "#e07b39", "#5b8def", "#b85c38",
  "#3fbfae", "#c44dd6",
];

const largadaDe = (i) => {
  // Grade de largada dentro da célula inicial e vizinhas livres do canto:
  // deslocamentos pequenos em volta do centro, sem encostar na parede.
  const c = centroCelula(LARGADA.cx, LARGADA.cy);
  const col = i % 5, lin = Math.floor(i / 5);
  return { x: c.x + col * 0.16, y: c.y - 0.6 + lin * 0.16 };
};

export class LogicaSala {
  constructor({ enviar, sortearSeed } = {}) {
    this.enviar = enviar || (() => {});          // (id, mensagem) ou ("*", mensagem)
    this.sortearSeed = sortearSeed || (() => Math.floor(Math.random() * 2 ** 31));
    this.fase = "lobby";                          // lobby | contagem | correndo | fim
    this.seed = null;
    this.lab = null;
    this.jogadores = new Map();                   // id -> jogador
    this.contagemAte = null;
    this.largadaEm = null;
    this.primeiroChegouEm = null;
    this.chegadas = 0;
    this.resultados = [];
  }

  transmitir(msg) { this.enviar("*", msg); }

  estado() {
    return {
      tipo: "estado",
      fase: this.fase,
      seed: this.fase === "lobby" ? null : this.seed,
      contagemAte: this.contagemAte,
      largadaEm: this.largadaEm,
      jogadores: [...this.jogadores.values()].map((j) => ({
        id: j.id, nome: j.nome, cor: j.cor, pronto: j.pronto,
        colocacao: j.colocacao, tempoMs: j.tempoMs,
      })),
      resultados: this.resultados,
    };
  }

  anunciarEstado() { this.transmitir(this.estado()); }

  entrar(id, nome, agora = Date.now()) {
    if (this.jogadores.has(id)) return { ok: true };
    if (this.jogadores.size >= MAX_JOGADORES) return { erro: "lotada" };
    const limpo = String(nome || "").trim().replace(/\s+/g, " ").slice(0, 24) || "Jogador";
    const indice = this.jogadores.size;
    const pos = largadaDe(indice);
    this.jogadores.set(id, {
      id, nome: limpo, cor: CORES[indice % CORES.length], indice,
      pronto: false, x: pos.x, y: pos.y, ang: -Math.PI / 4,
      colocacao: null, tempoMs: null, ultimoMovimentoEm: agora,
      entrouCorrendo: this.fase === "correndo",
    });
    this.anunciarEstado();
    return { ok: true };
  }

  sair(id) {
    if (!this.jogadores.delete(id)) return;
    if (this.jogadores.size === 0) this.reiniciarParaLobby();
    else this.anunciarEstado();
  }

  reiniciarParaLobby() {
    this.fase = "lobby";
    this.seed = null; this.lab = null;
    this.contagemAte = null; this.largadaEm = null;
    this.primeiroChegouEm = null; this.chegadas = 0; this.resultados = [];
    for (const j of this.jogadores.values()) {
      j.pronto = false; j.colocacao = null; j.tempoMs = null;
      const pos = largadaDe(j.indice); j.x = pos.x; j.y = pos.y;
    }
  }

  pronto(id, valor, agora = Date.now()) {
    const j = this.jogadores.get(id);
    if (!j || this.fase !== "lobby") return;
    j.pronto = !!valor;
    const todos = [...this.jogadores.values()];
    if (todos.length >= 2 && todos.every((p) => p.pronto)) this.iniciarContagem(agora);
    else this.anunciarEstado();
  }

  comecarSolo(id, agora = Date.now()) {
    if (this.fase !== "lobby" || this.jogadores.size !== 1 || !this.jogadores.has(id)) return;
    this.iniciarContagem(agora);
  }

  iniciarContagem(agora) {
    this.seed = this.sortearSeed() >>> 0;
    this.lab = gerarLabirinto(this.seed);
    this.fase = "contagem";
    this.contagemAte = agora + CONTAGEM_MS;
    this.chegadas = 0; this.primeiroChegouEm = null; this.resultados = [];
    for (const j of this.jogadores.values()) {
      j.colocacao = null; j.tempoMs = null;
      const pos = largadaDe(j.indice); j.x = pos.x; j.y = pos.y; j.ang = -Math.PI / 4;
      j.ultimoMovimentoEm = this.contagemAte;
    }
    this.anunciarEstado();
  }

  mover(id, x, y, ang, agora = Date.now()) {
    const j = this.jogadores.get(id);
    if (!j || this.fase !== "correndo" || j.colocacao) return;
    const dt = (agora - j.ultimoMovimentoEm) / 1000;
    if (!movimentoValido(this.lab.paredes, j, { x, y }, dt)) {
      // Posição recusada: devolve a última válida pro cliente se corrigir.
      this.enviar(id, { tipo: "correcao", x: j.x, y: j.y });
      return;
    }
    j.x = x; j.y = y;
    if (Number.isFinite(ang)) j.ang = ang;
    j.ultimoMovimentoEm = agora;
    if (chegouNaSaida(x, y)) {
      j.colocacao = ++this.chegadas;
      j.tempoMs = agora - this.largadaEm;
      if (!this.primeiroChegouEm) this.primeiroChegouEm = agora;
      this.transmitir({
        tipo: "chegada", id: j.id, nome: j.nome,
        colocacao: j.colocacao, tempoMs: j.tempoMs,
      });
      this.anunciarEstado();
      this.conferirFim(agora);
    }
  }

  conferirFim(agora) {
    if (this.fase !== "correndo") return;
    const todosChegaram = [...this.jogadores.values()].every((j) => j.colocacao);
    const estourouEspera = this.primeiroChegouEm &&
      agora - this.primeiroChegouEm >= ESPERA_APOS_PRIMEIRO_MS;
    const estourouTeto = agora - this.largadaEm >= CORRIDA_MAX_MS;
    if (todosChegaram || estourouEspera || estourouTeto) this.encerrarCorrida();
  }

  encerrarCorrida() {
    this.fase = "fim";
    const lista = [...this.jogadores.values()];
    const chegaram = lista.filter((j) => j.colocacao)
      .sort((a, b) => a.colocacao - b.colocacao);
    const naoChegaram = lista.filter((j) => !j.colocacao)
      .sort((a, b) => distanciaRestante(this.lab, a.x, a.y) -
                      distanciaRestante(this.lab, b.x, b.y));
    this.resultados = [...chegaram, ...naoChegaram].map((j, i) => ({
      id: j.id, nome: j.nome, cor: j.cor,
      colocacao: j.colocacao || i + 1,
      chegou: !!j.colocacao, tempoMs: j.tempoMs,
      jogadores: lista.length,
    }));
    this.anunciarEstado();
  }

  correrDeNovo(id) {
    if (this.fase !== "fim" || !this.jogadores.has(id)) return;
    this.reiniciarParaLobby();
    this.anunciarEstado();
  }

  // Chamado periodicamente pelo Durable Object (e pelos testes).
  tick(agora = Date.now()) {
    if (this.fase === "contagem" && agora >= this.contagemAte) {
      this.fase = "correndo";
      this.largadaEm = this.contagemAte;
      for (const j of this.jogadores.values()) j.ultimoMovimentoEm = agora;
      this.anunciarEstado();
    }
    if (this.fase === "correndo") this.conferirFim(agora);
  }

  posicoes() {
    const lista = [...this.jogadores.values()].map((j) => ({
      id: j.id, x: j.x, y: j.y, ang: j.ang,
      restante: this.lab ? distanciaRestante(this.lab, j.x, j.y) : null,
      colocacao: j.colocacao,
    }));
    const ordem = [...lista].sort((a, b) => {
      if (a.colocacao && b.colocacao) return a.colocacao - b.colocacao;
      if (a.colocacao) return -1;
      if (b.colocacao) return 1;
      return (a.restante ?? 999) - (b.restante ?? 999);
    });
    ordem.forEach((p, i) => { p.posEstimada = i + 1; });
    return { tipo: "posicoes", jogadores: lista };
  }
}
