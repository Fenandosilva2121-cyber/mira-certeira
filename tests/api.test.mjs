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
import {
  gerarLinkSala, interpretarLinkSala, nomeSalaDoCodigo, textoConviteSala,
} from "../public/jogos/tiro-no-predio/sala-link.js";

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
  assert.equal(alturaChao(-8.2, 8.6, 3.4), 3.4);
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
import * as Porto from "../worker-tiro/src/porto.js";
import { resolverCenarioSala, salaPrivada } from "../worker-tiro/src/sala.js";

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
  assert.equal(Favela.alturaChao(0, -19.2, 7), 7);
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

// ---------- Jogabilidade: escadas andando, pulo e controles ----------
// Réplica da física do cliente (atualizarEu): inércia, colisão com
// step-up do mapa e snap suave no chão da escada. Se uma rota travar
// aqui, trava no celular do Fernando também.
import * as PredioMapa from "../worker-tiro/src/predio.js";
import { vetorJoystick, entradaMovimento, criarGestorToques } from "../public/jogos/tiro-no-predio/controles.js";

function simularAndando(mapa, ini, dir, segundos, { dt = 1 / 60, velMax = 5.4, pularEm = -1 } = {}) {
  let { x, z, y } = ini;
  let vx = 0, vz = 0, vy = 0, noChao = true;
  const trajeto = [{ x, z, y, t: 0 }];
  for (let t = 0; t < segundos; t += dt) {
    if (pularEm >= 0 && t >= pularEm && noChao) { vy = 5.6; noChao = false; pularEm = -1; }
    const d = typeof dir === "function" ? dir({ x, z, y }) : dir;
    const alvo = { x: d.x * velMax, z: d.z * velMax };
    const taxa = Math.hypot(alvo.x, alvo.z) > Math.hypot(vx, vz) ? 11 : 15;
    const k = 1 - Math.exp(-dt * taxa);
    vx += (alvo.x - vx) * k; vz += (alvo.z - vz) * k;
    const velReal = Math.hypot(vx, vz);
    if (velReal > 0.03) {
      const mov = mapa.moverComColisao(x, z, y, vx * dt, vz * dt);
      const andou = Math.hypot(mov.x - x, mov.z - z) / Math.max(dt, 0.001);
      x = mov.x; z = mov.z;
      if (mov.y > y) { y = mov.y; vy = 0; noChao = true; }
      if (andou < velReal * 0.25) { vx *= 0.4; vz *= 0.4; }
    }
    const chao = mapa.alturaChao(x, z, y);
    if (noChao && vy <= 0 && chao <= y + 0.68 && y - chao < 0.75) {
      y += (chao - y) * Math.min(1, dt * 22);
      if (Math.abs(chao - y) < 0.01) y = chao;
    } else {
      vy -= 12.5 * dt;
      y += vy * dt;
      const chaoNovo = mapa.alturaChao(x, z, y);
      if (vy <= 0 && y <= chaoNovo + 0.02) { y = chaoNovo; vy = 0; noChao = true; }
      else if (y > chaoNovo + 0.05) noChao = false;
    }
    trajeto.push({ x, z, y, t: t + dt });
  }
  return { x, z, y, trajeto };
}

test("prédio: as duas escadas sobem e descem só andando, sem pular", () => {
  for (const cx of [-4.9, 4.9]) {
    for (const off of [0, -0.7, 0.7]) {
      const sobe = simularAndando(PredioMapa, { x: cx + off, z: 9.2, y: 0 }, { x: 0, z: -1 }, 4);
      assert.ok(sobe.y > 3.3 && sobe.z < -1, `sobe x=${cx + off}: ${JSON.stringify(sobe)}`);
      const desce = simularAndando(PredioMapa, { x: cx + off, z: -1.5, y: 3.4 }, { x: 0, z: 1 }, 4);
      assert.ok(desce.y < 0.1 && desce.z > 8.6, `desce x=${cx + off}: ${JSON.stringify(desce)}`);
      // Correndo a 30fps (celular fraco) também sobe
      const rapido = simularAndando(PredioMapa, { x: cx + off, z: 9.2, y: 0 }, { x: 0, z: -1 }, 3,
        { dt: 1 / 30, velMax: 6.9 });
      assert.ok(rapido.y > 3.3, `sobe correndo x=${cx + off}`);
    }
  }
});

test("favela: escadarias dos becos e da praça sobem e descem só andando", () => {
  for (const [bx1, bx2] of Favela.BECOS_X) {
    const cx = (bx1 + bx2) / 2;
    let yAnt = 0;
    for (let i = 0; i < Favela.BANDAS.length; i++) {
      const banda = Favela.BANDAS[i];
      if (bx1 > 10 && i === 0) continue;
      const zIni = bx1 > 10 && i === 1 ? 8.5 : banda.z2 + 3.4;
      const yIni = bx1 > 10 && i === 1 ? 0 : yAnt;
      const sobe = simularAndando(Favela, { x: cx, z: zIni, y: yIni }, { x: 0, z: -1 }, 4);
      assert.ok(sobe.y >= banda.y - 0.05 && sobe.z < banda.z2 - 2.4,
        `beco ${cx} sobe p/ banda ${i}: ${JSON.stringify(sobe)}`);
      const desce = simularAndando(Favela, { x: cx, z: banda.z2 - 3.4, y: banda.y }, { x: 0, z: 1 }, 4);
      assert.ok(desce.y <= yIni + 0.05 && desce.z > banda.z2 + 2.4,
        `beco ${cx} desce da banda ${i}: ${JSON.stringify(desce)}`);
      yAnt = banda.y;
    }
  }
  const sobePraca = simularAndando(Favela, { x: 15, z: 9.7, y: 0 }, { x: -1, z: 0 }, 3);
  assert.ok(sobePraca.y >= 1.35 && sobePraca.x < 8.6, "escada da praça sobe");
  const descePraca = simularAndando(Favela, { x: 8.2, z: 9.7, y: 1.4 }, { x: 1, z: 0 }, 3);
  assert.ok(descePraca.y <= 0.05 && descePraca.x > 13.8, "escada da praça desce");
});

test("favela: escadas externas chegam na laje andando, sem pular", () => {
  const comEscada = Favela.CASAS.filter((c) => c.escadaLaje);
  assert.ok(comEscada.length >= 6, "lajes com escada externa");
  for (const c of comEscada) {
    const e = c.escadaLaje;
    // Sobe a escada e vira pra dentro da laje no topo (step-up na mureta)
    const r = simularAndando(Favela, { x: e.x, z: e.zBase + 0.8, y: e.yBase },
      (pos) => {
        if (pos.z > e.zTopo + 0.3) return { x: 0, z: -1 };
        const dx = c.x - pos.x, dz = c.z - pos.z, dist = Math.hypot(dx, dz) || 1;
        return { x: dx / dist, z: dz / dist };
      }, 6);
    assert.ok(r.y >= c.yLaje - 0.05 &&
      Math.abs(r.x - c.x) < c.w / 2 && Math.abs(r.z - c.z) < c.d / 2,
      `laje x=${e.x.toFixed(1)} yLaje=${c.yLaje.toFixed(2)} fim=(${r.x.toFixed(1)},${r.z.toFixed(1)},${r.y.toFixed(2)})`);
  }
});

test("pulo sobe em cobertura (caixa do lobby) e pousa em cima", () => {
  // Caixa simples de 0,95m no lobby do prédio, em (-8.6, 9.5)... usa a
  // de (8.6, 9.5): corre pra cima dela e pula na hora certa.
  const r = simularAndando(PredioMapa, { x: 8.6, z: 11.6, y: 0 }, { x: 0, z: -1 }, 0.8,
    { pularEm: 0.1 });
  assert.ok(r.trajeto.some((p) => p.y > 0.9), `altura do pulo ${Math.max(...r.trajeto.map((p) => p.y))}`);
  assert.ok(r.y > 0.85, `pousou em cima da caixa: y=${r.y}`);
});

test("servidor não corrige quem sobe escada andando (sem rubber-band)", () => {
  const rotas = [
    ["predio", PredioMapa, { x: -4.9, z: 9.2, y: 0 }, { x: 0, z: -1 }],
    ["favela", Favela, { x: -7, z: 15.4, y: 0 }, { x: 0, z: -1 }],
    ["favela", Favela, { x: 17, z: 8.5, y: 0 }, { x: 0, z: -1 }],
  ];
  for (const c of Favela.CASAS.filter((c) => c.escadaLaje))
    rotas.push(["favela", Favela,
      { x: c.escadaLaje.x, z: c.escadaLaje.zBase + 0.8, y: c.escadaLaje.yBase }, { x: 0, z: -1 }]);
  for (const [cenario, mapa, ini, dir] of rotas) {
    const { sala, mensagens } = salaTiroDeTeste({ cenario });
    const t0 = 9_000_000;
    sala.entrar("a", "Fernando", t0);
    const a = sala.jogadores.get("a");
    Object.assign(a, { x: ini.x, z: ini.z, y: ini.y, ultimoMovEm: t0, protegidoAte: 0 });
    const r = simularAndando(mapa, ini, dir, 5);
    let ultimo = 0;
    for (const p of r.trajeto) {
      const agora = t0 + p.t * 1000;
      if (agora - ultimo < 80) continue;
      ultimo = agora;
      sala.mover("a", +p.x.toFixed(3), +p.z.toFixed(3), +p.y.toFixed(3), 0, 0, agora);
    }
    const correcoes = mensagens.filter((m) => m.msg.tipo === "correcao").length;
    assert.equal(correcoes, 0, `${cenario} ${JSON.stringify(ini)} sem correções`);
    assert.ok(Math.hypot(a.x - r.x, a.z - r.z) < 0.6, "servidor acompanha o cliente");
  }
});

test("controles: joystick com zona morta, corrida e strafe/ré livres", () => {
  const parado = vetorJoystick(4, -3, 54);           // encostou de leve
  assert.equal(parado.mag, 0);
  const frente = vetorJoystick(0, -54, 54);          // empurrou pra cima
  assert.ok(frente.y < -0.99 && frente.mag === 1 && frente.correndo);
  const re = vetorJoystick(0, 30, 54);               // pra baixo = ré
  assert.ok(re.y > 0.3 && !re.correndo);
  const lado = vetorJoystick(54, 0, 54);             // pro lado = strafe
  assert.ok(lado.x > 0.99);
  const meio = vetorJoystick(0, -27, 54);            // meio empurrão anda devagar
  assert.ok(meio.mag > 0.3 && meio.mag < 0.6);
  const teclas = new Set();
  const entrada = entradaMovimento({ teclas, joy: re, correrBotao: false });
  assert.ok(entrada.frente < 0, "ré sem virar a câmera");
  const correndo = entradaMovimento({ teclas, joy: parado, correrBotao: true });
  assert.ok(correndo.correndo, "botão 🏃 corre");
  // Botões grandes e rotulados no HTML; captura de ponteiro no cliente
  const html = readFileSync(new URL("../public/jogos/tiro-no-predio/index.html", import.meta.url), "utf8");
  for (const rotulo of ["PULAR", "ATIRAR", "RECARREGAR", "CORRER"])
    assert.ok(html.includes(rotulo), `botão ${rotulo} rotulado`);
  const cliente = readFileSync(new URL("../public/jogos/tiro-no-predio/game.js", import.meta.url), "utf8");
  assert.ok(cliente.includes("setPointerCapture"), "multitoque com captura de ponteiro");
});

test("controles: esquerda só anda, direita só mira/atira (zonas por dedo)", () => {
  // Réplica do cliente: só ação "mirar" gira yaw/pitch; a mira visual
  // fica no centro (CSS) e só abre — posição nunca segue o joystick.
  const gestor = criarGestorToques();
  const LARGURA = 1000; // palco deitado de mentira
  let yaw = 1.2, pitch = 0.1;
  const aplicar = (acao) => {
    if (acao?.tipo === "mirar") { yaw -= acao.dx * 0.0048; pitch -= acao.dy * 0.0041; }
    return acao;
  };
  // Polegar esquerdo andando em todas as direções, inclusive
  // deslizando pra metade direita: anda, mas NÃO gira a câmera.
  assert.equal(gestor.comecar(1, 200, 300, LARGURA), "joystick");
  for (const [x, y] of [[200, 240], [260, 300], [140, 300], [200, 360], [700, 300], [200, 300]]) {
    const acao = aplicar(gestor.mover(1, x, y));
    assert.equal(acao.tipo, "joystick", `esquerda em (${x},${y}) continua joystick`);
  }
  assert.equal(yaw, 1.2, "joystick não gira o yaw");
  assert.equal(pitch, 0.1, "joystick não gira o pitch");
  const frente = gestor.mover(1, 200, 246);
  assert.ok(frente.joy.y < -0.99, "empurrar pra cima anda pra frente");
  // Segundo dedo na esquerda não rouba o joystick.
  assert.equal(gestor.comecar(9, 100, 300, LARGURA), null);
  // Polegar direito arrastando mira, sem andar — ao mesmo tempo.
  assert.equal(gestor.comecar(2, 800, 300, LARGURA), "mirar");
  const olhou = aplicar(gestor.mover(2, 860, 270));
  assert.equal(olhou.tipo, "mirar");
  assert.ok(yaw < 1.2 && pitch > 0.1, "arrastar à direita gira a câmera");
  const yawDepois = yaw;
  aplicar(gestor.mover(1, 140, 300)); // strafe enquanto mira
  assert.equal(yaw, yawDepois, "andar mirando não arrasta a mira");
  // Botão ATIRAR captura o dedo: arrastar nele nunca vira mirar.
  assert.equal(gestor.comecar(3, 920, 380, LARGURA, { botao: "atirar" }), "botao");
  const noBotao = aplicar(gestor.mover(3, 700, 200));
  assert.equal(noBotao.tipo, "botao");
  assert.equal(yaw, yawDepois, "dedo no ATIRAR não gira a câmera");
  assert.equal(gestor.comecar(4, 760, 380, LARGURA, { botao: "pular" }), "botao",
    "pular ao mesmo tempo que anda + mira + atira");
  // Fronteira exata: esquerda do centro anda, centro pra direita mira.
  gestor.terminar(1); gestor.terminar(2); gestor.terminar(3); gestor.terminar(4);
  assert.equal(gestor.comecar(5, 499, 300, LARGURA), "joystick");
  gestor.terminar(5);
  assert.equal(gestor.comecar(6, 500, 300, LARGURA), "mirar");
  gestor.terminar(6);
  // Zona do joystick cobre a metade esquerda inteira e a mira é fixa
  // no centro da tela no CSS (só a abertura muda, nunca a posição).
  const css = readFileSync(new URL("../public/jogos/tiro-no-predio/styles.css", import.meta.url), "utf8");
  assert.ok(/#zona-joystick \{[^}]*width: 50%/.test(css), "joystick ocupa a metade esquerda");
  assert.ok(/\.mira \{[^}]*left: 50%; top: 50%/.test(css), "mira fixa no centro");
  const cliente = readFileSync(new URL("../public/jogos/tiro-no-predio/game.js", import.meta.url), "utf8");
  assert.ok(cliente.includes("criarGestorToques"), "cliente usa o roteador de toques");
});

test("controles: botões de tiro sempre no canto direito, andando ou parado", () => {
  // Bug do print de 27/12/2026: ao tocar pra andar, o joystick vira
  // absolute e sai do fluxo flex; com justify-content: space-between
  // sobrava só .botoes-acao, que ia parar na esquerda, embaixo do
  // joystick. O cluster precisa estar ancorado à direita por si só.
  const css = readFileSync(new URL("../public/jogos/tiro-no-predio/styles.css", import.meta.url), "utf8");
  const html = readFileSync(new URL("../public/jogos/tiro-no-predio/index.html", import.meta.url), "utf8");
  assert.ok(/\.botoes-acao \{[^}]*margin-left: auto/.test(css),
    "cluster de botões ancorado à direita independente do joystick");
  // CORRER mora dentro do cluster e ancora pela direita, nunca por
  // left fixo relativo à tela inteira.
  const cluster = html.slice(html.indexOf('class="botoes-acao"'));
  for (const id of ["btn-correr", "btn-recarregar", "btn-pular", "btn-atirar"]) {
    assert.ok(cluster.includes(`id="${id}"`), `${id} dentro de .botoes-acao`);
  }
  assert.ok(/\.ctl-correr \{[^}]*right:/.test(css), "CORRER ancorado pela direita do cluster");
  assert.ok(!/\.ctl-correr \{[^}]*left:/.test(css), "CORRER sem left fixo");
  assert.ok(!/\.ctl-correr \{ left:/.test(css), "media query do CORRER também pela direita");
  // Tela baixa deitada mantém o cluster ancorado (só encolhe).
  assert.ok(/max-height: 430px\) \{\s*\.botoes-acao \{ width: 208px/.test(css),
    "media query de tela baixa mantém o cluster");
});

test("criar sala: link gerado abre na mesma sala e cenário, sem código", () => {
  // Quem cria (sem conta, só nome + cenário) gera o link…
  for (const cenario of ["predio", "favela"]) {
    const link = gerarLinkSala(
      "https://jogosdaqui.pages.dev/jogos/tiro-no-predio/?sala=VELHA&cenario=predio#x",
      "abcde", cenario);
    assert.equal(link,
      `https://jogosdaqui.pages.dev/jogos/tiro-no-predio/?sala=ABCDE&cenario=${cenario}`);
    assert.ok(textoConviteSala(link, cenario).includes(link));
    // …e quem abre cai direto na sala do criador, cenário travado.
    const convite = interpretarLinkSala(new URL(link).search);
    assert.deepEqual(convite, { estado: "ok", codigo: "ABCDE", cenario });
    const nomeSala = nomeSalaDoCodigo(convite.codigo);
    assert.equal(nomeSala, "codigo-abcde");
    // Servidor: sala vazia nasce no cenário do link; ocupada, manda o
    // cenário de quem criou mesmo se o amigo pedir o outro.
    assert.equal(resolverCenarioSala(nomeSala, convite.cenario, false, "predio"), cenario);
    const outro = cenario === "favela" ? "predio" : "favela";
    assert.equal(resolverCenarioSala(nomeSala, outro, true, cenario), cenario);
    // Criador e amigo pelo link caem na MESMA sala lógica, privada:
    // só quem tem o link, ZERO robôs (pedido do Fernando 22:47).
    assert.equal(salaPrivada(nomeSala), true);
    const { sala } = salaTiroDeTeste({ cenario, privada: true });
    assert.ok(sala.entrar("criador", "Fernando").ok);
    assert.equal(sala.aguardando, true, "sozinho espera, sem partida");
    assert.equal(sala.partidaInicio, null);
    assert.ok(sala.entrar("amigo", "Amigo do link").ok);
    assert.equal(sala.humanos().length, 2);
    assert.equal(sala.cenario, cenario);
    assert.equal(sala.aguardando, false, "2º humano começa a partida");
    assert.ok(sala.partidaInicio);
    const robos = [...sala.jogadores.values()].filter((j) => j.robo);
    assert.equal(robos.length, 0, "sala criada nunca tem robô");
  }
  // Link antigo sem cenário continua válido (servidor decide).
  assert.deepEqual(interpretarLinkSala("?sala=ABCDE"),
    { estado: "ok", codigo: "ABCDE", cenario: null });
  // Abertura normal, sem convite.
  assert.deepEqual(interpretarLinkSala(""), { estado: "sem-convite" });
  assert.deepEqual(interpretarLinkSala("?cenario=favela"), { estado: "sem-convite" });
  // Link inválido não quebra: código curto/com número ou cenário errado.
  for (const busca of ["?sala=AB", "?sala=ABC123", "?sala=AB1DE", "?sala=",
                       "?sala=ABCDE&cenario=praia"])
    assert.deepEqual(interpretarLinkSala(busca), { estado: "invalido" }, busca);
  assert.equal(gerarLinkSala("https://x.dev/jogo/", "AB", "favela"), null);
  assert.equal(gerarLinkSala("https://x.dev/jogo/", "ABCDE", "praia"), null);
  // A tela tem a opção Criar sala, copiar/compartilhar e o compartilhar
  // no menu de pausa; o SW pré-cacheia o módulo do link.
  const html = readFileSync(new URL("../public/jogos/tiro-no-predio/index.html", import.meta.url), "utf8");
  for (const trecho of ['data-sala="criar"', "👥</span><strong>Criar sala</strong>",
                        'id="btn-copiar-link"', 'id="btn-compartilhar-link"',
                        'id="btn-entrar-sala-criada"', 'id="btn-compartilhar-sala"',
                        'id="convite-sala"'])
    assert.ok(html.includes(trecho), `entrada tem ${trecho}`);
  const sw = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");
  assert.ok(sw.includes("/jogos/tiro-no-predio/sala-link.js"), "SW pré-cacheia sala-link.js");
});

test("sala privada sem robôs: espera, pausa e retoma; pública completa", () => {
  const t0 = 9_000_000;
  const robosDe = (sala) => [...sala.jogadores.values()].filter((j) => j.robo).length;
  // Nome da sala decide: publica* tem robô, codigo-* nunca.
  assert.equal(salaPrivada("publica"), false);
  assert.equal(salaPrivada("publica-2"), false);
  assert.equal(salaPrivada("publica-favela"), false);
  assert.equal(salaPrivada("codigo-abcde"), true);

  const { sala, mensagens } = salaTiroDeTeste({ privada: true, cenario: "favela" });
  sala.entrar("a", "Fernando", t0);
  assert.equal(robosDe(sala), 0, "criador sozinho: nada de robô");
  assert.equal(sala.estado().aguardando, true);
  assert.equal(sala.estado().privada, true);
  // Cronômetro não corre esperando: tick bem depois não encerra nada.
  sala.tick(t0 + 600_000);
  assert.equal(sala.fase, "jogando");
  assert.equal(sala.partidaInicio, null);
  assert.equal(sala.jogadores.get("a").vivo, true, "pode andar esperando");

  // Segundo humano pelo link: partida começa, continua sem robô.
  sala.entrar("b", "Amigo", t0 + 601_000);
  assert.equal(robosDe(sala), 0);
  assert.equal(sala.partidaInicio, t0 + 601_000);
  sala.entrar("c", "Outro amigo", t0 + 602_000);
  assert.equal(robosDe(sala), 0, "3 humanos: ainda zero robôs");

  // Ficou 1 só no meio: pausa o cronômetro, não encerra a sala.
  sala.jogadores.get("a").abates = 3;
  sala.sair("b", t0 + 661_000);
  sala.sair("c", t0 + 661_000);
  assert.equal(sala.aguardando, true);
  assert.equal(sala.partidaInicio, null);
  assert.ok(sala.tempoRestanteMs > 230_000 && sala.tempoRestanteMs <= 240_000,
    `restante pausado ~240s, veio ${sala.tempoRestanteMs}`);
  sala.tick(t0 + 1_200_000);
  assert.equal(sala.fase, "jogando", "esperando não encerra sozinha");

  // Amigo volta: retoma de onde pausou, placar intacto, sem robô.
  sala.entrar("d", "Amigo de volta", t0 + 1_201_000);
  assert.equal(robosDe(sala), 0);
  assert.equal(sala.aguardando, false);
  assert.equal(sala.jogadores.get("a").abates, 3, "placar preservado na pausa");
  const termina = sala.estado().terminaEm;
  assert.ok(termina - (t0 + 1_201_000) > 230_000, "cronômetro retomou do restante");
  assert.ok(mensagens.some((m) => m.msg.tipo === "partida-retomou"));

  // Esvaziou e o link recria: continua privada, sem robô, esperando.
  sala.sair("a", t0 + 1_202_000);
  sala.sair("d", t0 + 1_202_000);
  assert.equal(sala.jogadores.size, 0);
  sala.entrar("e", "Quem abriu o link", t0 + 1_300_000);
  assert.equal(robosDe(sala), 0, "recriada pelo link: nada de robô");
  assert.equal(sala.aguardando, true);

  // Pública continua completando com robôs como antes.
  const { sala: publica } = salaTiroDeTeste({ privada: false });
  publica.entrar("solo", "Sozinho na pública", t0);
  assert.equal(robosDe(publica), 5, "pública completa até 6 com robôs");
  assert.equal(publica.aguardando, false);
  assert.ok(publica.partidaInicio);
  // Textos da tela deixam a regra explícita.
  const html = readFileSync(new URL("../public/jogos/tiro-no-predio/index.html", import.meta.url), "utf8");
  assert.ok(html.includes("só entra quem tem o link, sem robôs"));
  assert.ok(html.includes('id="espera-sala"'));
  assert.ok(html.includes("Aguardando amigos"));
});

test("porto: mapa conectado, nascimentos livres e arquivo idêntico cliente/servidor", () => {
  const cliente = readFileSync(new URL("../public/jogos/tiro-no-predio/porto.js", import.meta.url), "utf8");
  const servidor = readFileSync(new URL("../worker-tiro/src/porto.js", import.meta.url), "utf8");
  assert.equal(cliente, servidor, "porto.js igual nos dois lados");
  assert.ok(Porto.CONTEINERES.length >= 24, "pátio cheio de contêineres");
  assert.ok(Porto.CONTEINERES.some((c) => c.aberto), "contêiner aberto de passagem");
  assert.equal(Porto.NASCIMENTOS.length, 16);
  for (const n of Porto.NASCIMENTOS)
    assert.ok(Porto.posicaoLivre(n.x, n.z, n.y), `nascimento livre ${JSON.stringify(n)}`);
  for (const n of Porto.NOS)
    assert.ok(Porto.posicaoLivre(n.x, n.z, n.y), `nó livre ${JSON.stringify(n)}`);
  // Rede dos robôs toda conectada (sem ilha inalcançável).
  const vistos = new Set([0]); const fila = [0];
  while (fila.length) {
    const atual = fila.pop();
    for (const viz of Porto.ARESTAS[atual])
      if (!vistos.has(viz)) { vistos.add(viz); fila.push(viz); }
  }
  assert.equal(vistos.size, Porto.NOS.length, "todos os nós conectados");
  // Tiro bate em contêiner e não atravessa a pilha.
  const hit = Porto.raioPredio(-16, 1.6, -3.5, -1, 0, 0, 30);
  assert.ok(hit && hit.caixa.tipo.startsWith("conteiner-"), "tiro para no contêiner");
});

test("porto: passarelas e torres de escada sobem andando, sem pular", () => {
  for (const p of Porto.PASSARELAS) {
    const cx = (p.x1 + p.x2) / 2;
    const sobe = simularAndando(Porto, { x: cx, z: -0.6, y: 0 }, { x: 0, z: -1 }, 4);
    assert.ok(sobe.y >= Porto.CONVES.y - 0.05 && sobe.z < -7.5,
      `passarela x=${cx} sobe pro convés: ${JSON.stringify(sobe)}`);
    const desce = simularAndando(Porto, { x: cx, z: -8.4, y: Porto.CONVES.y },
      { x: 0, z: 1 }, 4);
    assert.ok(desce.y < 0.1 && desce.z > -0.4,
      `passarela x=${cx} desce pro cais: ${JSON.stringify(desce)}`);
  }
  for (const e of Porto.ESCADAS_TOPO) {
    const zc = (e.z1 + e.z2) / 2;
    const r = simularAndando(Porto, { x: e.x1 - 0.8, z: zc, y: e.yBaixo },
      (pos) => {
        if (pos.x < e.pouso.x - 0.2) return { x: 1, z: 0 };
        const dx = e.alvo.x - pos.x, dz = e.alvo.z - pos.z;
        const dist = Math.hypot(dx, dz) || 1;
        return { x: dx / dist, z: dz / dist };
      }, 7);
    assert.ok(r.y >= e.alvo.y - 0.05 &&
      Math.abs(r.x - e.alvo.x) < 3.05 && Math.abs(r.z - e.alvo.z) < 1.22,
      `torre chega no topo ${JSON.stringify(e.alvo)}: ${r.x.toFixed(1)},${r.z.toFixed(1)},${r.y.toFixed(1)}`);
  }
});

test("porto melhorado: pontes, rota alta, mezanino e telhado andando", () => {
  assert.ok(Porto.PONTES.length >= 6, "pontes entre topos");
  assert.equal(Porto.PASSARELAS_ALTAS.length, 2, "passarelas altas pro navio");
  assert.ok(Porto.BARREIRAS.length >= 8, "cobertura de concreto espalhada");
  const rumo = (alvo) => (pos) => {
    const dx = alvo.x - pos.x, dz = alvo.z - pos.z;
    const dist = Math.hypot(dx, dz) || 1;
    return { x: dx / dist, z: dz / dist };
  };
  // Rota alta: rampa do cais -> topo norte -> ponte -> passarela alta
  // -> topo do contêiner do navio, tudo andando sem pular.
  let r = simularAndando(Porto, { x: -2.8, z: -5.2, y: 0 }, rumo({ x: 4, z: -5.2 }), 4);
  assert.ok(r.y >= 5.15, `rampa do cais chega na rota alta: ${r.x.toFixed(1)},${r.z.toFixed(1)},${r.y.toFixed(1)}`);
  r = simularAndando(Porto, { x: r.x, z: -3.5, y: r.y }, rumo({ x: 12, z: -3.5 }), 4);
  assert.ok(r.x > 10 && r.y >= 5.15, `ponte norte atravessa no topo: ${r.x.toFixed(1)},${r.z.toFixed(1)},${r.y.toFixed(1)}`);
  r = simularAndando(Porto, { x: 3.5, z: -3.5, y: 5.2 }, rumo({ x: 3.5, z: -13 }), 5);
  assert.ok(r.z < -11.5 && r.y >= 5.7, `passarela alta cai no navio: ${r.x.toFixed(1)},${r.z.toFixed(1)},${r.y.toFixed(1)}`);
  // Ponte sul entre topos.
  r = simularAndando(Porto, { x: -20, z: 11, y: 2.6 }, rumo({ x: -12, z: 11 }), 4);
  assert.ok(r.x > -13.5 && r.y >= 2.55, `ponte sul atravessa: ${r.x.toFixed(1)},${r.z.toFixed(1)},${r.y.toFixed(1)}`);
  // Mezanino do armazém pela rampa interna e telhado pela escada externa.
  r = simularAndando(Porto, { x: 14.6, z: 17.7, y: 0.38 },
    (pos) => pos.x < 18.8 ? rumo({ x: 19.5, z: 17.7 })(pos) : rumo({ x: 21, z: 18.8 })(pos), 5);
  assert.ok(r.y >= 2.2 && r.x > 19, `mezanino alcançável: ${r.x.toFixed(1)},${r.z.toFixed(1)},${r.y.toFixed(1)}`);
  r = simularAndando(Porto, { x: 12.2, z: 13.4, y: 0 },
    (pos) => pos.z < 18.9 ? { x: 0, z: 1 } : rumo({ x: 19, z: 16.8 })(pos), 7);
  assert.ok(r.y >= 4.65 && r.x > 14, `telhado alcançável: ${r.x.toFixed(1)},${r.z.toFixed(1)},${r.y.toFixed(1)}`);
  // Porta oeste do armazém atravessa.
  r = simularAndando(Porto, { x: 11.5, z: 17, y: 0 }, rumo({ x: 16, z: 17 }), 3);
  assert.ok(r.x > 14.5, `porta oeste atravessa: ${r.x.toFixed(1)},${r.z.toFixed(1)},${r.y.toFixed(1)}`);
});

test("porto: pública com robôs, privada pelo link sem robô, cenário no link", () => {
  const t0 = 9_500_000;
  assert.equal(resolverCenarioSala("publica-porto", null, false, "predio"), "porto");
  assert.equal(resolverCenarioSala("publica-porto-2", "favela", false, "predio"), "porto");
  assert.equal(salaPrivada("publica-porto"), false);
  assert.equal(resolverCenarioSala("codigo-abcde", "porto", false, "predio"), "porto");
  const link = gerarLinkSala("https://jogosdaqui.pages.dev/jogos/tiro-no-predio/", "ABCDE", "porto");
  assert.ok(link.includes("cenario=porto"));
  assert.deepEqual(interpretarLinkSala(new URL(link).search),
    { estado: "ok", codigo: "ABCDE", cenario: "porto" });
  // Pública do porto completa com robôs e eles navegam no mapa novo.
  const { sala } = salaTiroDeTeste({ cenario: "porto" });
  assert.equal(sala.cenario, "porto");
  sala.entrar("a", "Fernando", t0);
  const robos = [...sala.jogadores.values()].filter((j) => j.robo);
  assert.equal(robos.length, 5, "pública do porto completa com robôs");
  for (let t = 0; t < 300; t++) sala.tick(t0 + 1000 + t * 120);
  for (const j of sala.jogadores.values())
    if (j.robo && j.vivo)
      assert.ok(Porto.posicaoLivre(j.x, j.z, j.y), `robô válido no porto ${j.nome}`);
  // Privada do porto: só link, zero robôs, espera o 2º humano.
  const { sala: privada } = salaTiroDeTeste({ cenario: "porto", privada: true });
  privada.entrar("dono", "Fernando", t0);
  assert.equal([...privada.jogadores.values()].filter((j) => j.robo).length, 0);
  assert.equal(privada.aguardando, true);
  privada.entrar("amigo", "Amigo do link", t0 + 1000);
  assert.equal([...privada.jogadores.values()].filter((j) => j.robo).length, 0);
  assert.equal(privada.aguardando, false);
  assert.ok(privada.partidaInicio);
  // Card do cenário na tela de entrada.
  const html = readFileSync(new URL("../public/jogos/tiro-no-predio/index.html", import.meta.url), "utf8");
  assert.ok(html.includes('data-cenario="porto"'));
  assert.ok(html.includes("⚓"));
});

test("upgrade visual referência: HUD moderno sem mexer nos controles", () => {
  const html = readFileSync(new URL("../public/jogos/tiro-no-predio/index.html", import.meta.url), "utf8");
  const css = readFileSync(new URL("../public/jogos/tiro-no-predio/styles.css", import.meta.url), "utf8");
  const js = readFileSync(new URL("../public/jogos/tiro-no-predio/game.js", import.meta.url), "utf8");
  for (const id of ["hud-meus-abates", "hud-lider-abates", "escudo-nivel", "vida-nivel"])
    assert.ok(html.includes(`id="${id}"`), `HUD tem #${id}`);
  assert.match(css, /\.placar-meu/);
  assert.match(css, /\.placar-lider/);
  assert.match(css, /\.botoes-acao \{[^}]*margin-left: auto/s);
  assert.match(js, /folhasPalmeira/);
  assert.match(js, /toneisDecor/);
  assert.match(js, /alcaTopo/);
});

test("entrada deitada: tela cheia em duas colunas, nada cortado", () => {
  // Print do Fernando em 28/12/2026 ("A tela ficou pequena assim"):
  // celular deitado no Chrome, palco 16:9 encolhido pela altura e
  // entrada em pé virando cartão pequeno cortado no topo — nome,
  // cenários e modos de sala fora da área visível.
  const css = readFileSync(new URL("../public/jogos/tiro-no-predio/styles.css", import.meta.url), "utf8");
  const html = readFileSync(new URL("../public/jogos/tiro-no-predio/index.html", import.meta.url), "utf8");
  // Painel nunca corta o topo quando o conteúdo passa da altura.
  assert.match(css, /\.painel \{[^}]*justify-content: safe center/s);
  // Bloco deitado de altura baixa existe e manda no layout.
  const bloco = css.slice(css.lastIndexOf("@media (orientation: landscape) and (max-height: 500px)"));
  assert.ok(bloco.length > 500, "media query deitado existe");
  // Palco ocupa a tela toda deitado (sem encolher pelo 16:9).
  assert.match(bloco, /\.palco \{[^}]*flex: 1;[^}]*width: 100%;[^}]*aspect-ratio: auto/s);
  assert.match(bloco, /body \{[^}]*height: 100dvh/s);
  // Entrada em duas colunas: cenários+nome à esquerda, sala+ações à
  // direita, título/aviso/links atravessando, rolagem interna suave.
  assert.match(bloco, /#tela-inicio \{[^}]*display: grid; grid-template-columns: 1fr 1fr/s);
  assert.match(bloco, /#tela-inicio \.cenarios \{ grid-column: 1/);
  assert.match(bloco, /#tela-inicio \.campo \{ grid-column: 1/);
  assert.match(bloco, /#tela-inicio \.salas-modo \{ grid-column: 2/);
  assert.match(bloco, /#tela-inicio \.escolhas \{[^}]*grid-column: 2/s);
  assert.match(bloco, /\.painel \{[^}]*overflow-y: auto/s);
  // Estados por cima da entrada também cabem deitados: convite,
  // sala criada, menu (qualidade), pódio, placar e conta/ranking.
  for (const trecho of [".convite-sala", ".sala-criada", "#tela-menu .btn",
                        ".placar { max-height:", ".modal-caixa {"])
    assert.ok(bloco.includes(trecho), `deitado cobre ${trecho}`);
  assert.match(bloco, /\.modal-caixa \{[^}]*max-height: calc\(100dvh - 16px\)/s);
  // Todas as opções continuam no HTML da entrada.
  for (const trecho of ['id="in-nome-jogador"', 'data-cenario="predio"',
                        'data-cenario="favela"', 'data-cenario="porto"',
                        'data-sala="publica"', 'data-sala="criar"',
                        'data-sala="privada"', 'id="btn-jogar"',
                        'id="btn-inicio-criar"', 'id="btn-inicio-ranking"',
                        'id="btn-qualidade"'])
    assert.ok(html.includes(trecho), `entrada tem ${trecho}`);
  // Em pé continua grande: media portrait do palco flexível intacta.
  assert.match(css, /@media \(orientation: portrait\) and \(max-width: 820px\) \{\s*body \{ display: flex/);
});
