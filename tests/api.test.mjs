import { test } from "node:test";
import assert from "node:assert/strict";
import {
  validarCadastro, validarLogin, validarPontuacao, validarJogo, pontosCorrida,
  hashSenha, conferirSenha, assinarJwt, verificarJwt, normalizarEmail,
} from "../functions/_lib.js";

test("cadastro válido normaliza nome e e-mail", () => {
  const v = validarCadastro({ name: "  Fernando   Silva ", email: " FERNANDO@Email.com ", password: "segredo1" });
  assert.equal(v.nome, "Fernando Silva");
  assert.equal(v.email, "fernando@email.com");
  assert.equal(normalizarEmail(" A@B.COM "), "a@b.com");
});

test("cadastro rejeita nome curto, e-mail ruim e senha curta", () => {
  assert.ok(validarCadastro({ name: "F", email: "a@b.com", password: "123456" }).erro);
  assert.ok(validarCadastro({ name: "Fernando", email: "sem-arroba", password: "123456" }).erro);
  assert.ok(validarCadastro({ name: "Fernando", email: "a@b.com", password: "123" }).erro);
  assert.ok(validarCadastro({}).erro);
});

test("login valida e-mail e senha presentes", () => {
  assert.equal(validarLogin({ email: "A@B.com", password: "x" }).email, "a@b.com");
  assert.ok(validarLogin({ email: "nada", password: "x" }).erro);
  assert.ok(validarLogin({ email: "a@b.com", password: "" }).erro);
});

test("hash de senha confere só a senha certa e usa salt", async () => {
  const h1 = await hashSenha("minha-senha");
  const h2 = await hashSenha("minha-senha");
  assert.notEqual(h1, h2); // salts diferentes
  assert.ok(h1.startsWith("pbkdf2$100000$"));
  assert.equal(await conferirSenha("minha-senha", h1), true);
  assert.equal(await conferirSenha("outra-senha", h1), false);
  assert.equal(await conferirSenha("minha-senha", "lixo"), false);
});

test("JWT assina, verifica, rejeita adulterado e expirado", async () => {
  const segredo = "segredo-de-teste";
  const token = await assinarJwt({ sub: "u1", name: "Fernando" }, segredo, 1_000_000);
  const payload = await verificarJwt(token, segredo, 1_000_100);
  assert.equal(payload.sub, "u1");
  assert.equal(await verificarJwt(token, "outro-segredo", 1_000_100), null);
  const adulterado = token.slice(0, -3) + "abc";
  assert.equal(await verificarJwt(adulterado, segredo, 1_000_100), null);
  const expirado = await verificarJwt(token, segredo, 1_000_000 + 31 * 86400);
  assert.equal(expirado, null);
  assert.equal(await verificarJwt("nada", segredo), null);
});

const partidaOk = { score: 2450, wave: 3, shots: 30, hits: 22, headshots: 5, kills: 18, durationSec: 75 };

test("pontuação coerente passa", () => {
  assert.deepEqual(validarPontuacao(partidaOk).valor, { game: "mira-certeira", ...partidaOk });
  // partida zerada de iniciante também é válida
  assert.ok(validarPontuacao({ score: 0, wave: 1, shots: 6, hits: 0, headshots: 0, kills: 0, durationSec: 20 }).valor);
});

test("pontuação incoerente é rejeitada", () => {
  const casos = [
    { ...partidaOk, hits: 31 },                       // acertos > tiros
    { ...partidaOk, headshots: 23 },                  // headshots > acertos
    { ...partidaOk, kills: 23 },                      // abates > acertos
    { ...partidaOk, score: 999_999 },                 // pontos impossíveis
    { ...partidaOk, score: 500, kills: 0, hits: 0, headshots: 0 }, // pontos sem abate
    { ...partidaOk, wave: 40 },                       // onda incompatível
    { ...partidaOk, durationSec: 2 },                 // curta demais
    { ...partidaOk, shots: 5000 },                    // tiros demais pro tempo
    { ...partidaOk, kills: 400, hits: 400, shots: 400, score: 40000, wave: 50 }, // abates demais pro tempo
    { ...partidaOk, score: -10 },
    { ...partidaOk, score: 10.5 },
    {},
  ];
  for (const c of casos) assert.ok(validarPontuacao(c).erro, JSON.stringify(c));
});

test("whitelist de jogos: default mira-certeira, slug inválido rejeitado", () => {
  assert.equal(validarJogo(undefined).game, "mira-certeira");
  assert.equal(validarJogo("").game, "mira-certeira");
  assert.equal(validarJogo("velocidade-maxima").game, "velocidade-maxima");
  assert.ok(validarJogo("jogo-inventado").erro);
  assert.ok(validarPontuacao({ ...partidaOk, game: "jogo-inventado" }).erro);
});

const corridaOk = {
  game: "velocidade-maxima", position: 1, laps: 3, overtakes: 9, durationSec: 120,
  score: pontosCorrida({ position: 1, durationSec: 120, overtakes: 9 }),
};

test("fórmula da corrida: base por posição + tempo + ultrapassagens", () => {
  // P1 (5000) + 60s abaixo de 180 (600) + 9 ultrapassagens (225) = 5825
  assert.equal(corridaOk.score, 5825);
  // tetos: tempo nunca passa de 1500, ultrapassagens de 500.
  // Com o tempo mínimo válido (45s), o máximo alcançável é 6850.
  assert.equal(pontosCorrida({ position: 1, durationSec: 45, overtakes: 40 }), 6850);
  assert.equal(pontosCorrida({ position: 8, durationSec: 300, overtakes: 0 }), 1000);
});

test("pontuação da corrida coerente passa e mapeia pras colunas", () => {
  const v = validarPontuacao(corridaOk).valor;
  assert.equal(v.game, "velocidade-maxima");
  assert.equal(v.wave, 1);      // posição final
  assert.equal(v.kills, 9);     // ultrapassagens
  assert.equal(v.score, 5825);
});

test("pontuação da corrida incoerente é rejeitada", () => {
  const casos = [
    { ...corridaOk, score: corridaOk.score + 1 },  // fora da fórmula
    { ...corridaOk, score: 6850 },                 // teto sem merecer
    { ...corridaOk, laps: 2 },                     // corrida incompleta
    { ...corridaOk, position: 9 },
    { ...corridaOk, position: 0 },
    { ...corridaOk, overtakes: 3 },                // P1 largando em 8º exige 7+
    { ...corridaOk, overtakes: 41 },
    { ...corridaOk, durationSec: 30 },             // rápido demais pra 3 voltas
    { ...corridaOk, durationSec: 1000 },
    { game: "velocidade-maxima" },
  ];
  for (const c of casos) assert.ok(validarPontuacao(c).erro, JSON.stringify(c));
});

import { pontosFloresta } from "../functions/_lib.js";

// Índio completando a missão: 5 mudas (250) + 5 açaí (150) + 3 curas (270)
// = 670 de ações + 3 objetivos (450) + bônus de missão (500) = 1620.
const florestaOk = {
  game: "floresta-aberta", papel: 3, mudas: 5, acai: 5, curas: 3,
  durationSec: 240, score: 1620,
};

test("fórmula da floresta: ações + objetivos + bônus de missão", () => {
  const calc = pontosFloresta({ papel: 3, contagens: { mudas: 5, acai: 5, curas: 3 } });
  assert.equal(calc.pontosAcoes, 670);
  assert.equal(calc.objetivos, 3);
  assert.equal(calc.bonus, 950);
  assert.equal(calc.score, 1620);
  assert.equal(calc.acoes, 13);
  // Madeireiro sem completar: 5 árvores (200) + 5 toras (400)
  // + 2 objetivos (300) = 900, sem bônus de missão.
  const mad = pontosFloresta({ papel: 1, contagens: { arvores: 5, toras: 5 } });
  assert.equal(mad.score, 900);
  assert.equal(mad.objetivos, 2);
  // Onça: 6 caças (660) + 2 águas (40) + 950 = 1650.
  assert.equal(pontosFloresta({ papel: 4, contagens: { cacadas: 6, agua: 2 } }).score, 1650);
  assert.ok(pontosFloresta({ papel: 9, contagens: {} }).erro);
});

test("pontuação da floresta coerente passa e mapeia pras colunas", () => {
  assert.equal(validarJogo("floresta-aberta").game, "floresta-aberta");
  const v = validarPontuacao(florestaOk).valor;
  assert.equal(v.game, "floresta-aberta");
  assert.equal(v.wave, 3);       // personagem: índio
  assert.equal(v.shots, 13);     // ações totais
  assert.equal(v.hits, 3);       // objetivos concluídos
  assert.equal(v.headshots, 1);  // missão completa
  assert.equal(v.kills, 13);     // ações totais
  // Sessão parcial de polícia também vale: 3 prisões (360) + 1 objetivo (150).
  const parcial = validarPontuacao({
    game: "floresta-aberta", papel: 2, prisoes: 3, durationSec: 180, score: 510,
  }).valor;
  assert.equal(parcial.wave, 2);
  assert.equal(parcial.headshots, 0);
});

test("pontuação da floresta incoerente é rejeitada", () => {
  const casos = [
    { ...florestaOk, score: 1621 },                    // fora da fórmula
    { ...florestaOk, score: 99999 },                   // teto sem merecer
    { ...florestaOk, papel: 5 },                       // personagem inexistente
    { ...florestaOk, papel: 0 },
    { ...florestaOk, cacadas: 2 },                     // ação de outro papel
    { ...florestaOk, durationSec: 10 },                // sessão curta demais
    { ...florestaOk, durationSec: 20 },                // 13 ações em 20s: rápido demais
    { ...florestaOk, mudas: 301 },                     // contagem absurda
    { ...florestaOk, mudas: -1 },
    { ...florestaOk, mudas: 2.5 },
    // toras sem árvores derrubadas
    { game: "floresta-aberta", papel: 1, toras: 4, durationSec: 200, score: 320 },
    // sessão sem nenhuma ação
    { game: "floresta-aberta", papel: 4, durationSec: 120, score: 0 },
    { game: "floresta-aberta" },
  ];
  for (const c of casos) assert.ok(validarPontuacao(c).erro, JSON.stringify(c));
});

import { pontosLabirinto } from "../functions/_lib.js";
import {
  gerarLabirinto, proximaCelula, centroCelula, celulaDe, LARGADA, SAIDA, COLUNAS,
} from "../worker-labirinto/src/labirinto.js";
import { LogicaSala } from "../worker-labirinto/src/sala.js";
import { readFileSync } from "node:fs";

test("fórmula do labirinto: colocação + tempo, solo vale menos", () => {
  // 1º de 8 em 90s: base 5000 + 60s abaixo de 150 (600) = 5600
  assert.equal(pontosLabirinto({ position: 1, players: 8, durationSec: 90 }), 5600);
  // 3º de 5 em 200s: base 3600, sem bônus de tempo
  assert.equal(pontosLabirinto({ position: 3, players: 5, durationSec: 200 }), 3600);
  // Solo contra o relógio: base 2500 + bônus (teto 1200)
  assert.equal(pontosLabirinto({ position: 1, players: 1, durationSec: 60 }), 3400);
  assert.equal(pontosLabirinto({ position: 1, players: 1, durationSec: 20 }), 3700);
  // 15º: base cai 100 por posição depois do 10º (1650 - 500 = 1150)
  assert.equal(pontosLabirinto({ position: 15, players: 20, durationSec: 300 }), 1150);
});

const labirintoOk = {
  game: "labirinto-online", position: 1, players: 8, durationSec: 90, score: 5600,
};

test("pontuação do labirinto coerente passa e mapeia pras colunas", () => {
  assert.equal(validarJogo("labirinto-online").game, "labirinto-online");
  const v = validarPontuacao(labirintoOk).valor;
  assert.equal(v.game, "labirinto-online");
  assert.equal(v.wave, 1);      // colocação
  assert.equal(v.shots, 8);     // jogadores na corrida
  assert.equal(v.hits, 1);      // chegou
  assert.equal(v.headshots, 1); // venceu com adversários
  assert.equal(v.kills, 7);     // jogadores vencidos
  const solo = validarPontuacao({
    game: "labirinto-online", position: 1, players: 1, durationSec: 60, score: 3400,
  }).valor;
  assert.equal(solo.headshots, 0); // solo não é "vitória" sobre ninguém
  assert.equal(solo.kills, 0);
});

test("pontuação do labirinto incoerente é rejeitada", () => {
  const casos = [
    { ...labirintoOk, score: 5601 },     // fora da fórmula
    { ...labirintoOk, score: 99999 },
    { ...labirintoOk, position: 9 },     // colocação além dos jogadores
    { ...labirintoOk, position: 0 },
    { ...labirintoOk, players: 21 },     // sala comporta no máximo 20
    { ...labirintoOk, players: 0 },
    { ...labirintoOk, durationSec: 10 }, // rápido demais pro labirinto
    { ...labirintoOk, durationSec: 1000 },
    // solo cobrando base de multiplayer
    { game: "labirinto-online", position: 1, players: 1, durationSec: 90, score: 5600 },
    { game: "labirinto-online" },
  ];
  for (const c of casos) assert.ok(validarPontuacao(c).erro, JSON.stringify(c));
});

test("labirinto é determinístico pela seed e sempre tem solução", () => {
  for (const seed of [1, 42, 999, 123456, 2 ** 30]) {
    const a = gerarLabirinto(seed);
    const b = gerarLabirinto(seed);
    assert.deepEqual([...a.paredes], [...b.paredes], `seed ${seed} determinística`);
    // Todas as células alcançáveis a partir da saída (BFS sem -1)
    assert.ok([...a.distSaida].every((d) => d >= 0), `seed ${seed} sem célula isolada`);
    const distLargada = a.distSaida[LARGADA.cy * COLUNAS + LARGADA.cx];
    assert.ok(distLargada >= 30 && distLargada <= 160, `seed ${seed} caminho ${distLargada}`);
  }
  // Seeds diferentes geram labirintos diferentes
  assert.notDeepEqual([...gerarLabirinto(1).paredes], [...gerarLabirinto(2).paredes]);
  // Cliente e servidor usam exatamente o mesmo código de geração
  const cliente = readFileSync(new URL("../public/jogos/labirinto-online/labirinto.js", import.meta.url), "utf8");
  const servidor = readFileSync(new URL("../worker-labirinto/src/labirinto.js", import.meta.url), "utf8");
  assert.equal(cliente, servidor);
});

function salaDeTeste() {
  const mensagens = [];
  const sala = new LogicaSala({
    enviar: (destino, msg) => mensagens.push({ destino, msg }),
    sortearSeed: () => 42,
  });
  return { sala, mensagens };
}

// Anda pelo caminho mais curto até a saída, passo a passo, como um cliente.
function correrAteSaida(sala, id, inicioMs) {
  let agora = inicioMs;
  for (let passo = 0; passo < 300; passo++) {
    const j = sala.jogadores.get(id);
    if (j.colocacao) return agora;
    const { cx, cy } = celulaDe(j.x, j.y);
    const proxima = proximaCelula(sala.lab, cx, cy);
    assert.ok(proxima, "sempre há próximo passo até a saída");
    const alvo = centroCelula(proxima.cx, proxima.cy);
    agora += 600; // 2 ladrilhos em 0,6s = velocidade válida
    sala.mover(id, alvo.x, alvo.y, 0, agora);
  }
  throw new Error("não chegou");
}

test("sala: 2 jogadores, prontos largam juntos, chegada e pódio", () => {
  const { sala, mensagens } = salaDeTeste();
  const t0 = 1_000_000;
  assert.ok(sala.entrar("a", "Fernando", t0).ok);
  assert.ok(sala.entrar("b", "Amigo", t0).ok);
  assert.equal(sala.fase, "lobby");
  sala.pronto("a", true, t0);
  assert.equal(sala.fase, "lobby"); // falta o outro ficar pronto
  sala.pronto("b", true, t0);
  assert.equal(sala.fase, "contagem");
  assert.equal(sala.seed, 42);
  sala.tick(t0 + 2999);
  assert.equal(sala.fase, "contagem");
  sala.tick(t0 + 3000);
  assert.equal(sala.fase, "correndo");
  assert.equal(sala.largadaEm, t0 + 3000);

  // Teleporte é recusado e o servidor devolve a posição válida
  const antes = { ...sala.jogadores.get("b") };
  sala.mover("b", 49.5, 1.5, 0, t0 + 3100);
  assert.equal(sala.jogadores.get("b").x, antes.x);
  assert.ok(mensagens.some((m) => m.destino === "b" && m.msg.tipo === "correcao"));

  // Posições estimadas: quem andou fica na frente
  const fimA = correrAteSaida(sala, "a", t0 + 3000);
  assert.equal(sala.jogadores.get("a").colocacao, 1);
  assert.ok(mensagens.some((m) => m.msg.tipo === "chegada" && m.msg.id === "a"));
  assert.equal(sala.fase, "correndo"); // b ainda tem 1 minuto
  sala.tick(fimA + 61_000);
  assert.equal(sala.fase, "fim");
  assert.equal(sala.resultados[0].id, "a");
  assert.equal(sala.resultados[0].chegou, true);
  assert.equal(sala.resultados[1].id, "b");
  assert.equal(sala.resultados[1].chegou, false);

  // Correr de novo volta pro lobby limpo
  sala.correrDeNovo("a");
  assert.equal(sala.fase, "lobby");
  assert.equal(sala.jogadores.get("a").pronto, false);
});

test("sala: solo larga contra o relógio e sala lota em 20", () => {
  const { sala } = salaDeTeste();
  const t0 = 2_000_000;
  sala.entrar("solo", "Fernando", t0);
  sala.comecarSolo("solo", t0);
  assert.equal(sala.fase, "contagem");
  sala.tick(t0 + 3000);
  correrAteSaida(sala, "solo", t0 + 3000);
  assert.equal(sala.fase, "fim"); // chegou: encerra na hora
  assert.equal(sala.resultados[0].jogadores, 1);

  const { sala: cheia } = salaDeTeste();
  for (let i = 0; i < 20; i++) assert.ok(cheia.entrar(`j${i}`, `J${i}`, t0).ok);
  assert.equal(cheia.entrar("extra", "Extra", t0).erro, "lotada");
});

// ---------- Tiro no Prédio ----------
import { pontosTiro } from "../functions/_lib.js";
import {
  CAIXAS, NASCIMENTOS, NOS, ARESTAS, alturaChao, posicaoLivre, raioPredio,
} from "../worker-tiro/src/predio.js";
import { LogicaSalaTiro } from "../worker-tiro/src/sala.js";

test("fórmula do tiro: abates + headshots + vitória + sobrevivência", () => {
  // 15 abates, 6 headshots, 4 mortes, venceu de 6: 4500+300+1000+150
  assert.equal(pontosTiro({ kills: 15, headshots: 6, deaths: 4, position: 1, players: 6 }), 5950);
  // Sem abate e muitas mortes: só o piso da sobrevivência
  assert.equal(pontosTiro({ kills: 0, headshots: 0, deaths: 12, position: 5, players: 6 }), 0);
  // Headshot tem teto de 2 por abate
  assert.equal(pontosTiro({ kills: 2, headshots: 9, deaths: 0, position: 2, players: 6 }), 600 + 200 + 250);
  // Vencer sozinho não paga bônus de vitória
  assert.equal(pontosTiro({ kills: 3, headshots: 0, deaths: 1, position: 1, players: 1 }), 900 + 225);
});

const tiroOk = {
  game: "tiro-no-predio", score: 5950, kills: 15, headshots: 6, deaths: 4,
  position: 1, players: 6, shots: 90, hits: 52, durationSec: 240,
};

test("pontuação do tiro coerente passa e mapeia pras colunas", () => {
  assert.equal(validarJogo("tiro-no-predio").game, "tiro-no-predio");
  const v = validarPontuacao(tiroOk).valor;
  assert.equal(v.game, "tiro-no-predio");
  assert.equal(v.wave, 1);        // colocação
  assert.equal(v.kills, 15);
  assert.equal(v.headshots, 6);
  assert.ok(v.hits <= v.shots);   // respeita o CHECK do banco
});

test("pontuação do tiro incoerente é rejeitada", () => {
  const casos = [
    { ...tiroOk, score: 5951 },                       // fora da fórmula
    { ...tiroOk, kills: 16, score: 6250 },            // acima da meta
    { ...tiroOk, position: 7 },                       // colocação além dos jogadores
    { ...tiroOk, players: 13 },                       // sala comporta no máximo 12
    { ...tiroOk, hits: 91 },                          // acertos acima dos tiros
    { ...tiroOk, headshots: 53 },                     // headshots acima dos acertos
    { ...tiroOk, kills: 15, hits: 10, headshots: 6 }, // abates acima dos acertos
    { ...tiroOk, durationSec: 30 },                   // 15 abates em 30s não dá
    { ...tiroOk, durationSec: 400 },                  // partida tem no máximo 5min + folga
    { game: "tiro-no-predio" },
  ];
  for (const c of casos) assert.ok(validarPontuacao(c).erro, JSON.stringify(c));
});

test("prédio: nascimentos livres, mapa conectado e escadas sobem", () => {
  for (const s of NASCIMENTOS)
    assert.ok(posicaoLivre(s.x, s.z, s.y), `nascimento livre ${JSON.stringify(s)}`);
  for (const n of NOS)
    assert.ok(posicaoLivre(n.x, n.z, n.y), `nó livre ${n.i}`);
  // Todos os nós dos robôs alcançáveis a partir do primeiro
  const vistos = new Set([0]);
  const fila = [0];
  while (fila.length) {
    const atual = fila.pop();
    for (const viz of ARESTAS[atual])
      if (!vistos.has(viz)) { vistos.add(viz); fila.push(viz); }
  }
  assert.equal(vistos.size, NOS.length);
  // Chão: lobby 0, mezanino 3.4, meio da escada no meio do caminho
  assert.equal(alturaChao(0, 6, 0), 0);
  assert.equal(alturaChao(-8, 6, 3.4), 3.4);
  const meioEscada = alturaChao(-4.9, 3.5, 1.7);
  assert.ok(meioEscada > 1.4 && meioEscada < 2.2, `escada ${meioEscada}`);
  assert.equal(alturaChao(0, 10.6, 3.4), 3.4);       // ponte
  assert.equal(alturaChao(0, 6, 3.4), 0);            // vão do lobby cai pro térreo
  // Tiro do lobby pro norte bate no núcleo dos elevadores
  const hit = raioPredio(0, 1.62, 10, 0, 0, -1, 80);
  assert.equal(hit.caixa.tipo, "elevador");
  // Cliente e servidor usam exatamente o mesmo mapa
  const cliente = readFileSync(new URL("../public/jogos/tiro-no-predio/predio.js", import.meta.url), "utf8");
  const servidor = readFileSync(new URL("../worker-tiro/src/predio.js", import.meta.url), "utf8");
  assert.equal(cliente, servidor);
  assert.ok(CAIXAS.length > 200);
});

function salaTiroDeTeste(opcoes = {}) {
  const mensagens = [];
  let seed = 7;
  const sala = new LogicaSalaTiro({
    enviar: (destino, msg) => mensagens.push({ destino, msg }),
    aleatorio: () => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed / 2 ** 31; },
    ...opcoes,
  });
  return { sala, mensagens };
}

test("sala de tiro: robôs completam, tiro acerta, mata e renasce", () => {
  const { sala, mensagens } = salaTiroDeTeste({ metaAbates: 2 });
  const t0 = 3_000_000;
  assert.ok(sala.entrar("a", "Fernando", t0).ok);
  // Sozinho: robôs marcados entram pra partida não ficar vazia
  const robos = [...sala.jogadores.values()].filter((j) => j.robo);
  assert.equal(robos.length, 5);
  assert.ok(robos.every((r) => r.nome.includes("🤖")));
  assert.ok(sala.entrar("b", "Amigo", t0).ok);
  assert.equal([...sala.jogadores.values()].filter((j) => j.robo).length, 4);

  const a = sala.jogadores.get("a"), b = sala.jogadores.get("b");
  Object.assign(a, { x: 0, z: 6, y: 0, protegidoAte: 0, ultimoMovEm: t0 });
  Object.assign(b, { x: 0, z: 2, y: 0, protegidoAte: 0 });
  // Três tiros no corpo derrubam (34 de dano cada)
  let agora = t0 + 100;
  for (let i = 0; i < 3; i++) {
    const ev = sala.atirar("a", Math.PI, -0.09, agora);
    assert.equal(ev.acertou, "b");
    agora += 200;
  }
  assert.equal(b.vivo, false);
  assert.equal(a.abates, 1);
  assert.equal(b.mortes, 1);
  assert.ok(mensagens.some((m) => m.msg.tipo === "morte" && m.msg.id === "b"));
  assert.ok(mensagens.some((m) => m.destino === "b" && m.msg.tipo === "dano"));

  // Cadência: tiro colado no anterior é recusado pelo servidor
  assert.equal(sala.atirar("a", Math.PI, 0, agora - 190), null);

  // Renasce depois de 3s, com vida cheia e escudo
  sala.tick(agora + 3100);
  assert.equal(b.vivo, true);
  assert.equal(b.hp, 100);
  assert.ok(b.protegidoAte > agora + 3100);

  // Parede bloqueia: b atrás do núcleo dos elevadores não é atingido
  Object.assign(b, { x: 0, z: -4.1, y: 0, protegidoAte: 0 });
  const evParede = sala.atirar("a", Math.PI, -0.05, agora + 3400);
  assert.equal(evParede.acertou, null);
  assert.ok(evParede.destino.z > -1);

  // Teleporte é recusado e o servidor devolve a posição válida
  sala.mover("a", 17, 11, 0, 0, 0, agora + 9000);
  assert.equal(a.x, 0);
  assert.ok(mensagens.some((m) => m.destino === "a" && m.msg.tipo === "correcao"));
});

test("sala de tiro: meta de abates encerra, pódio e jogar de novo", () => {
  const { sala } = salaTiroDeTeste({ metaAbates: 1 });
  const t0 = 4_000_000;
  sala.entrar("a", "Fernando", t0);
  sala.entrar("b", "Amigo", t0);
  const a = sala.jogadores.get("a"), b = sala.jogadores.get("b");
  Object.assign(a, { x: 0, z: 6, y: 0, protegidoAte: 0 });
  Object.assign(b, { x: 0, z: 2, y: 0, protegidoAte: 0, hp: 30 });
  sala.atirar("a", Math.PI, -0.09, t0 + 100);
  assert.equal(sala.fase, "fim");
  assert.equal(sala.resultados[0].id, "a");
  assert.equal(sala.resultados[0].colocacao, 1);
  assert.ok(sala.resultados[0].jogadores >= 2);
  // Todos votam em jogar de novo: nova partida em 3s
  sala.jogarDeNovo("a", t0 + 1000);
  sala.jogarDeNovo("b", t0 + 1000);
  sala.tick(t0 + 4100);
  assert.equal(sala.fase, "jogando");
  assert.equal(a.abates, 0);
  assert.equal(a.vivo, true);

  // Sala lota em 12 humanos
  const { sala: cheia } = salaTiroDeTeste();
  for (let i = 0; i < 12; i++) assert.ok(cheia.entrar(`j${i}`, `J${i}`, t0).ok);
  assert.equal(cheia.entrar("extra", "Extra", t0).erro, "lotada");
  assert.equal([...cheia.jogadores.values()].filter((j) => j.robo).length, 0);
});

// ---------- Tiro no Prédio: cenário Favela ----------
import * as Favela from "../worker-tiro/src/favela.js";
import { resolverCenarioSala } from "../worker-tiro/src/sala.js";

test("favela: nascimentos livres, mapa conectado e escadarias sobem", () => {
  for (const s of Favela.NASCIMENTOS)
    assert.ok(Favela.posicaoLivre(s.x, s.z, s.y), `nascimento livre ${JSON.stringify(s)}`);
  for (const n of Favela.NOS)
    assert.ok(Favela.posicaoLivre(n.x, n.z, n.y), `nó livre ${n.i}`);
  const vistos = new Set([0]);
  const fila = [0];
  while (fila.length) {
    const atual = fila.pop();
    for (const viz of Favela.ARESTAS[atual])
      if (!vistos.has(viz)) { vistos.add(viz); fila.push(viz); }
  }
  assert.equal(vistos.size, Favela.NOS.length);
  // Chão: rua 0, pracinha 0, becos sobem por nível, mirante 7
  assert.equal(Favela.alturaChao(0, 15.5, 0), 0);
  assert.equal(Favela.alturaChao(17, 7, 0), 0);
  assert.equal(Favela.alturaChao(-11, 10.7, 1.4), 1.4);
  assert.equal(Favela.alturaChao(-11, 3.7, 2.8), 2.8);
  assert.equal(Favela.alturaChao(0, -17.5, 7), 7);
  const meioEscada = Favela.alturaChao(-7, 12, 0.7);
  assert.ok(meioEscada > 0.4 && meioEscada < 1.1, `escadaria ${meioEscada}`);
  // Tiro na rua bate no mercadinho; tiro no beco bate em casa/muro
  const hitRua = Favela.raioPredio(-20, 1.62, 14.3, 1, 0, 0, 90);
  assert.equal(hitRua.caixa.tipo, "loja");
  // Cliente e servidor usam exatamente o mesmo mapa da favela
  const cliente = readFileSync(new URL("../public/jogos/tiro-no-predio/favela.js", import.meta.url), "utf8");
  const servidor = readFileSync(new URL("../worker-tiro/src/favela.js", import.meta.url), "utf8");
  assert.equal(cliente, servidor);
  assert.ok(Favela.CASAS.length >= 30);
  assert.ok(Favela.CASAS.some((c) => c.laje && c.escadaLaje), "laje com escada externa");
});

test("salas separam cenário: pública antiga é prédio, código nasce no criador", () => {
  // Cliente antigo em cache: publica/publica-2 continuam prédio
  assert.equal(resolverCenarioSala("publica", null, false, "predio"), "predio");
  assert.equal(resolverCenarioSala("publica-2", "favela", false, "predio"), "predio");
  assert.equal(resolverCenarioSala("publica-favela", null, false, "predio"), "favela");
  assert.equal(resolverCenarioSala("publica-favela-3", null, true, "favela"), "favela");
  // Código: quem cria escolhe; quem entra depois cai no mesmo cenário
  assert.equal(resolverCenarioSala("codigo-abcde", "favela", false, "predio"), "favela");
  assert.equal(resolverCenarioSala("codigo-abcde", "predio", true, "favela"), "favela");
  assert.equal(resolverCenarioSala("codigo-abcde", null, true, "favela"), "favela");
  assert.equal(resolverCenarioSala("codigo-abcde", null, false, "favela"), "predio");
});

test("sala na favela: robôs completam, tiro acerta, mata, renasce e parede bloqueia", () => {
  const { sala, mensagens } = salaTiroDeTeste({ metaAbates: 2, cenario: "favela" });
  const t0 = 5_000_000;
  assert.equal(sala.cenario, "favela");
  assert.ok(sala.entrar("a", "Fernando", t0).ok);
  const robos = [...sala.jogadores.values()].filter((j) => j.robo);
  assert.equal(robos.length, 5);
  assert.ok(sala.entrar("b", "Amigo", t0).ok);
  // Estado anuncia o cenário pro cliente montar a cena certa
  assert.ok(mensagens.some((m) => m.msg.tipo === "estado" && m.msg.cenario === "favela"));

  const a = sala.jogadores.get("a"), b = sala.jogadores.get("b");
  // Frente a frente na pracinha
  Object.assign(a, { x: 14, z: 7.2, y: 0, protegidoAte: 0, ultimoMovEm: t0 });
  Object.assign(b, { x: 18, z: 7.2, y: 0, protegidoAte: 0 });
  let agora = t0 + 100;
  for (let i = 0; i < 3; i++) {
    const ev = sala.atirar("a", Math.PI / 2, -0.09, agora); // olhando pro leste
    assert.equal(ev.acertou, "b", `tiro ${i}`);
    agora += 200;
  }
  assert.equal(b.vivo, false);
  assert.equal(a.abates, 1);
  sala.tick(agora + 3100);
  assert.equal(b.vivo, true);
  assert.ok(Favela.posicaoLivre(b.x, b.z, b.y), "renasceu em ponto livre da favela");

  // Parede bloqueia: b dentro da fileira de casas, a atirando do beco
  Object.assign(a, { x: -11, z: 10.7, y: 1.4, protegidoAte: 0 });
  Object.assign(b, { x: -11, z: 6.5, y: 1.4, protegidoAte: 0 });
  const evParede = sala.atirar("a", Math.PI, -0.04, agora + 3400);
  assert.equal(evParede.acertou, null);
  assert.ok(evParede.destino.z > 7.5, "tiro parou na casa/muro");

  // Movimento validado no mapa da favela: teleporte recusado
  sala.mover("a", 20, -18, 7, 0, 0, agora + 9000);
  assert.equal(a.x, -11);
  // Robôs navegam sem sair do mapa nem atravessar parede
  for (let t = 0; t < 240; t++) sala.tick(agora + 10000 + t * 120);
  for (const j of sala.jogadores.values())
    if (j.robo && j.vivo)
      assert.ok(Favela.posicaoLivre(j.x, j.z, j.y), `robô em posição válida ${j.nome}`);
});
