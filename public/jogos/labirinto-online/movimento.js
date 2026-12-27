// Movimento do Labirinto Online — funções puras (sem DOM/Three.js),
// testáveis em Node. Convenções de ângulo do jogo:
//   direção(ang) = (sin(ang), cos(ang)) em coordenadas de ladrilho;
//   a câmera fica atrás olhando ao longo de direção(cameraYaw), então
//   "frente na tela" = direção(cameraYaw) e "direita na tela" é o
//   perpendicular (-cos(yaw), sin(yaw)) — atenção: o mundo 3D espelha o
//   eixo x em relação à tela, por isso a direita NÃO é (cos, -sin).

export const VEL_ANDAR = 4.0;   // ladrilhos/segundo
export const VEL_CORRER = 5.3;  // abaixo do teto do servidor (5.6 em labirinto.js)
export const ZONA_MORTA = 0.12;

// Diferença angular mais curta de `de` para `para`, em [-π, π].
export function diferencaAngulo(de, para) {
  let d = (para - de) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

// Gira `atual` em direção a `alvo` no máximo `maxPasso` radianos.
export function girarPara(atual, alvo, maxPasso) {
  const d = diferencaAngulo(atual, alvo);
  if (Math.abs(d) <= maxPasso) return alvo;
  return atual + Math.sign(d) * maxPasso;
}

// Suavização exponencial de ângulo (independente do FPS).
export function suavizarAngulo(atual, alvo, dt, taxa) {
  return atual + diferencaAngulo(atual, alvo) * (1 - Math.exp(-dt * taxa));
}

// Direção desejada no mundo a partir da entrada (frente/lado relativos à
// tela) e do yaw de referência. Empurrar pra cima = frente na tela,
// pra direita = direita na tela.
export function direcaoDesejada(yawRef, frente, lado) {
  const fx = Math.sin(yawRef), fy = Math.cos(yawRef);
  const rx = -Math.cos(yawRef), ry = Math.sin(yawRef); // direita na tela
  let dx = fx * frente + rx * lado;
  let dy = fy * frente + ry * lado;
  const mag = Math.hypot(dx, dy);
  if (mag > 0) { dx /= mag; dy /= mag; }
  return { dx, dy, ang: Math.atan2(dx, dy) };
}

// Zona morta pequena + resposta proporcional (empurrar pouco = andar devagar).
export function curvaJoystick(mag) {
  if (mag <= ZONA_MORTA) return 0;
  const m = Math.min(1, (mag - ZONA_MORTA) / (1 - ZONA_MORTA));
  return Math.pow(m, 1.15);
}

// Aceleração/desaceleração curtas: velocidade atual persegue a alvo sem
// patinar (sobe rápido, para rápido).
export function passoVelocidade(vel, alvo, dt) {
  const acelerando = Math.hypot(alvo.x, alvo.y) > Math.hypot(vel.x, vel.y);
  const taxa = acelerando ? 11 : 15;
  const k = 1 - Math.exp(-dt * taxa);
  return { x: vel.x + (alvo.x - vel.x) * k, y: vel.y + (alvo.y - vel.y) * k };
}

// Move com colisão deslizando nas paredes: subpassos pequenos, eixo a
// eixo (desliza ao longo da parede) e correção de canto (se travar num
// eixo mas houver folga logo ao lado, contorna o canto em vez de grudar).
export function moverComColisao(paredes, x, y, dx, dy, posicaoLivre) {
  const dist = Math.hypot(dx, dy);
  const passos = Math.max(1, Math.ceil(dist / 0.07));
  let moveuX = 0, moveuY = 0;
  for (let i = 0; i < passos; i++) {
    const px = dx / passos, py = dy / passos;
    if (posicaoLivre(paredes, x + px, y)) { x += px; moveuX += px; }
    else if (px !== 0) {
      // Correção de canto: tenta passar raspando por cima/baixo do canto.
      for (const nudge of [0.09, -0.09]) {
        if (posicaoLivre(paredes, x + px, y + nudge) && posicaoLivre(paredes, x, y + nudge)) {
          y += nudge; x += px; moveuX += px; moveuY += nudge; break;
        }
      }
    }
    if (posicaoLivre(paredes, x, y + py)) { y += py; moveuY += py; }
    else if (py !== 0) {
      for (const nudge of [0.09, -0.09]) {
        if (posicaoLivre(paredes, x + nudge, y + py) && posicaoLivre(paredes, x + nudge, y)) {
          x += nudge; y += py; moveuY += py; moveuX += nudge; break;
        }
      }
    }
  }
  return { x, y, moveuX, moveuY };
}

// Controle de direção só pelo joystick/teclas, sem tocar na câmera:
// a direção desejada é travada NO MUNDO enquanto o polegar segura a
// mesma direção (puxar pra baixo = ré na tela, e ele continua correndo
// pra lá mesmo com a câmera girando pra trás dele). Só recalcula —
// usando a câmera atual — quando o polegar muda de direção de verdade.
// Sem isso, empurrar pro lado faria o personagem girar em círculos
// conforme a câmera alinha atrás dele.
export function criarControleDirecao() {
  return { angAlvo: null, ultimoOffset: null };
}

export function atualizarDirecao(ctrl, cameraYaw, frente, lado) {
  const offset = Math.atan2(lado, frente); // 0 = pra cima, ±π = pra baixo (ré)
  if (ctrl.angAlvo === null ||
      Math.abs(diferencaAngulo(ctrl.ultimoOffset, offset)) > 0.35) {
    ctrl.angAlvo = direcaoDesejada(cameraYaw, frente, lado).ang;
    ctrl.ultimoOffset = offset;
  }
  return ctrl.angAlvo;
}

export function soltarDirecao(ctrl) {
  ctrl.angAlvo = null;
  ctrl.ultimoOffset = null;
}

// Auto-alinhamento da câmera atrás do personagem: gira o yaw em direção
// à direção do movimento, gradual, e não faz nada se estiver pausado
// (jogador arrastando pra olhar).
export function alinharCamera(yaw, angMovimento, dt, pausado) {
  if (pausado) return yaw;
  return suavizarAngulo(yaw, angMovimento, dt, 1.9);
}

// ---------- Primeira pessoa (FPS) ----------
// Joystick/teclas relativos ao OLHAR: pra cima = pra onde está olhando,
// pra baixo = ré, pros lados = strafe perpendicular ao olhar. Virar a
// cabeça (arrastar) muda o yaw e, com ele, o que é "pra frente".
export function velocidadeDesejadaFPS(yaw, frente, lado, mag, correndo) {
  if (!mag || (!frente && !lado)) return { x: 0, y: 0 };
  const d = direcaoDesejada(yaw, frente, lado);
  const v = (correndo ? VEL_CORRER : VEL_ANDAR) * Math.min(1, mag);
  return { x: d.dx * v, y: d.dy * v };
}

export const PITCH_MAX = 1.15; // olhar pra cima/baixo sem virar de cabeça pra baixo

// Arrastar pra olhar: direita vira a cabeça pra direita (yaw diminui na
// convenção do jogo), arrastar pra cima levanta o olhar (pitch sobe).
export function olharComArrasto(yaw, pitch, dx, dy) {
  return {
    yaw: yaw - dx * 0.0045,
    pitch: Math.max(-PITCH_MAX, Math.min(PITCH_MAX, pitch - dy * 0.0038)),
  };
}
