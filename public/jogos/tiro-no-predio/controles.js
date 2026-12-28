// Lógica pura dos controles de toque do Tiro no Prédio (sem DOM), pra
// dar pra testar em Node: joystick com zona morta, magnitude
// reescalonada, corrida no empurrão máximo ou no botão 🏃 e o roteador
// de toques que separa as zonas por dedo (esquerda só anda, direita só
// mira/atira — correção de 27/12/2026 depois do teste no Redmi).

export const ZONA_MORTA_JOY = 0.14;   // polegar encostado não anda sozinho
export const CORRER_JOY = 0.92;       // empurrar até o fim = correr

// Deslocamento do polegar (px) -> vetor do joystick (-1..1) já com a
// zona morta aplicada e a magnitude reescalonada (0 na borda da zona
// morta, 1 no empurrão máximo), pra resposta imediata sem patinar.
export function vetorJoystick(dxPx, dyPx, raioPx) {
  let dx = dxPx / raioPx, dy = dyPx / raioPx;
  const magBruta = Math.hypot(dx, dy);
  if (magBruta <= ZONA_MORTA_JOY) return { x: 0, y: 0, mag: 0, correndo: false };
  const mag = Math.min(1, (magBruta - ZONA_MORTA_JOY) / (1 - ZONA_MORTA_JOY));
  const escala = mag / magBruta;
  dx *= escala; dy *= escala;
  return { x: dx, y: dy, mag, correndo: magBruta >= CORRER_JOY };
}

// Junta teclado + joystick + botão de correr num vetor de movimento:
// frente/lado em -1..1 (relativo ao olhar), magnitude 0..1 e corrida.
// Empurrar o joystick pra cima = frente, pra baixo = ré, pros lados =
// strafe — sem precisar virar a câmera.
export function entradaMovimento({ teclas, joy, correrBotao }) {
  let frente = 0, lado = 0;
  if (teclas.has("w") || teclas.has("arrowup")) frente += 1;
  if (teclas.has("s") || teclas.has("arrowdown")) frente -= 1;
  if (teclas.has("a") || teclas.has("arrowleft")) lado -= 1;
  if (teclas.has("d") || teclas.has("arrowright")) lado += 1;
  frente += -joy.y;
  lado += joy.x;
  const mag = Math.min(1, Math.hypot(frente, lado));
  const correndo = teclas.has("shift") || joy.correndo || !!correrBotao;
  return { frente, lado, mag, correndo };
}

// Roteador de toques: a função de cada dedo é decidida ONDE ele encosta
// e fica travada pelo pointerId até soltar. Toque que começa na metade
// esquerda é só joystick (nunca gira a câmera nem arrasta a mira, mesmo
// deslizando pra direita); toque que começa na metade direita fora dos
// botões é só mirar; botão captura o próprio toque e nunca vira mira.
// Um joystick e um mirar por vez: dedo extra na mesma zona é ignorado
// em vez de roubar o controle do dedo que já está jogando.
export function criarGestorToques() {
  const ativos = new Map(); // pointerId -> { tipo, botao, x0, y0, ultimoX, ultimoY }
  const tem = (tipo) => [...ativos.values()].some((a) => a.tipo === tipo);
  return {
    // x/y relativos ao palco do jogo; largura = largura do palco.
    // Devolve "joystick" | "mirar" | "botao", ou null se o toque deve
    // ser ignorado (dedo repetido ou zona já ocupada por outro dedo).
    comecar(pointerId, x, y, largura, { botao = null } = {}) {
      if (ativos.has(pointerId)) return null;
      const tipo = botao ? "botao" : (x < largura / 2 ? "joystick" : "mirar");
      if (tipo !== "botao" && tem(tipo)) return null;
      ativos.set(pointerId, { tipo, botao, x0: x, y0: y, ultimoX: x, ultimoY: y });
      return tipo;
    },
    // Devolve a ação do dedo: joystick já vem como vetor pronto, mirar
    // vem como deslocamento (dx/dy) desde o último movimento, botão
    // vem sem deslocamento (arrastar o dedo no botão não mira).
    mover(pointerId, x, y, raioPx = 54) {
      const a = ativos.get(pointerId);
      if (!a) return null;
      if (a.tipo === "joystick")
        return { tipo: "joystick", joy: vetorJoystick(x - a.x0, y - a.y0, raioPx) };
      if (a.tipo === "mirar") {
        const dx = x - a.ultimoX, dy = y - a.ultimoY;
        a.ultimoX = x; a.ultimoY = y;
        return { tipo: "mirar", dx, dy };
      }
      return { tipo: "botao", botao: a.botao, dx: 0, dy: 0 };
    },
    terminar(pointerId) {
      const a = ativos.get(pointerId);
      if (!a) return null;
      ativos.delete(pointerId);
      return a.tipo;
    },
    tipoDe(pointerId) { return ativos.get(pointerId)?.tipo ?? null; },
    botaoDe(pointerId) { return ativos.get(pointerId)?.botao ?? null; },
    tem,
  };
}
