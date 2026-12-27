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
