// Lógica pura dos controles de toque do Tiro no Prédio (sem DOM), pra
// dar pra testar em Node: joystick com zona morta, magnitude
// reescalonada e corrida no empurrão máximo ou no botão 🏃.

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
