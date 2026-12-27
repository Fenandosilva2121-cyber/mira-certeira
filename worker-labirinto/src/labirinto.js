// Labirinto determinístico do Labirinto Online — MESMO código no cliente
// (public/jogos/labirinto-online/labirinto.js) e no servidor de sala
// (worker-labirinto/src/labirinto.js). O servidor sorteia a seed da corrida
// e todos geram exatamente o mesmo labirinto a partir dela.
//
// Grade de células COLUNAS x LINHAS; cada célula vira um bloco 2x2 de
// "ladrilhos" (tiles) com paredes nos ladrilhos pares, total 51x51.
// Posições do jogo são em coordenadas de ladrilho (float): o centro da
// célula (cx, cy) fica em (2*cx+1, 2*cy+1). Largada no canto sudoeste,
// saída (portal) no canto nordeste.

export const COLUNAS = 25;
export const LINHAS = 25;
export const LARGURA = COLUNAS * 2 + 1;   // 51 ladrilhos
export const ALTURA = LINHAS * 2 + 1;
export const LARGADA = { cx: 0, cy: LINHAS - 1 };
export const SAIDA = { cx: COLUNAS - 1, cy: 0 };
export const RAIO_JOGADOR = 0.32;          // em ladrilhos
export const VELOCIDADE_MAX = 5.6;         // ladrilhos/segundo (correndo)

// RNG determinístico (mulberry32): mesma seed -> mesma sequência em
// qualquer aparelho/servidor.
export function rngDaSeed(seed) {
  let a = (seed >>> 0) || 1;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Gera o labirinto: escavação recursiva (recursive backtracker) + abertura
// de ~9% das paredes internas restantes pra criar atalhos e sensação de
// mundo aberto (vários caminhos, não um corredor único).
// Retorna { seed, paredes: Uint8Array(LARGURA*ALTURA), distSaida } onde
// paredes[i]=1 é parede e distSaida é a distância em células até a saída
// (BFS), usada pra posição estimada, robôs e validação.
export function gerarLabirinto(seed) {
  const rng = rngDaSeed(seed);
  const paredes = new Uint8Array(LARGURA * ALTURA).fill(1);
  const idx = (x, y) => y * LARGURA + x;
  const visitada = new Uint8Array(COLUNAS * LINHAS);
  const pilha = [[LARGADA.cx, LARGADA.cy]];
  visitada[LARGADA.cy * COLUNAS + LARGADA.cx] = 1;
  paredes[idx(2 * LARGADA.cx + 1, 2 * LARGADA.cy + 1)] = 0;
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  while (pilha.length) {
    const [cx, cy] = pilha[pilha.length - 1];
    const opcoes = dirs.filter(([dx, dy]) => {
      const nx = cx + dx, ny = cy + dy;
      return nx >= 0 && ny >= 0 && nx < COLUNAS && ny < LINHAS &&
        !visitada[ny * COLUNAS + nx];
    });
    if (!opcoes.length) { pilha.pop(); continue; }
    const [dx, dy] = opcoes[Math.floor(rng() * opcoes.length)];
    const nx = cx + dx, ny = cy + dy;
    paredes[idx(2 * cx + 1 + dx, 2 * cy + 1 + dy)] = 0; // parede entre células
    paredes[idx(2 * nx + 1, 2 * ny + 1)] = 0;
    visitada[ny * COLUNAS + nx] = 1;
    pilha.push([nx, ny]);
  }
  // Atalhos: derruba algumas paredes internas entre duas células.
  for (let y = 1; y < ALTURA - 1; y++) {
    for (let x = 1; x < LARGURA - 1; x++) {
      if (!paredes[idx(x, y)]) continue;
      const horizontal = x % 2 === 0 && y % 2 === 1; // entre células lado a lado
      const vertical = x % 2 === 1 && y % 2 === 0;
      if ((horizontal || vertical) && rng() < 0.09) paredes[idx(x, y)] = 0;
    }
  }
  // Praças de largada e chegada (3x3 células sem paredes internas):
  // cabem os 20 jogadores alinhados e a chegada não vira gargalo.
  for (const [ox, oy] of [[0, LINHAS - 3], [COLUNAS - 3, 0]])
    for (let y = 2 * oy + 1; y <= 2 * oy + 5; y++)
      for (let x = 2 * ox + 1; x <= 2 * ox + 5; x++)
        paredes[idx(x, y)] = 0;
  return { seed: seed >>> 0, paredes, distSaida: distanciasAteSaida(paredes) };
}

// BFS da saída pra todas as células (distância em células; -1 = inalcançável,
// o que não deve acontecer num labirinto gerado assim).
export function distanciasAteSaida(paredes) {
  const dist = new Int32Array(COLUNAS * LINHAS).fill(-1);
  const fila = [[SAIDA.cx, SAIDA.cy]];
  dist[SAIDA.cy * COLUNAS + SAIDA.cx] = 0;
  for (let i = 0; i < fila.length; i++) {
    const [cx, cy] = fila[i];
    const d = dist[cy * COLUNAS + cx];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cx + dx, ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= COLUNAS || ny >= LINHAS) continue;
      if (dist[ny * COLUNAS + nx] !== -1) continue;
      if (paredes[(2 * cy + 1 + dy) * LARGURA + (2 * cx + 1 + dx)]) continue;
      dist[ny * COLUNAS + nx] = d + 1;
      fila.push([nx, ny]);
    }
  }
  return dist;
}

export function ehParede(paredes, tx, ty) {
  if (tx < 0 || ty < 0 || tx >= LARGURA || ty >= ALTURA) return true;
  return paredes[ty * LARGURA + tx] === 1;
}

// O círculo do jogador (centro x,y em ladrilhos) cabe sem encostar em parede?
export function posicaoLivre(paredes, x, y, raio = RAIO_JOGADOR) {
  const x0 = Math.floor(x - raio), x1 = Math.floor(x + raio);
  const y0 = Math.floor(y - raio), y1 = Math.floor(y + raio);
  for (let ty = y0; ty <= y1; ty++)
    for (let tx = x0; tx <= x1; tx++)
      if (ehParede(paredes, tx, ty)) {
        const pertoX = Math.max(tx, Math.min(x, tx + 1));
        const pertoY = Math.max(ty, Math.min(y, ty + 1));
        if ((x - pertoX) ** 2 + (y - pertoY) ** 2 < raio * raio) return false;
      }
  return true;
}

// Validação razoável de movimento no servidor: velocidade máxima e o
// segmento inteiro sem atravessar parede (amostragem a cada 0,2 ladrilho).
export function movimentoValido(paredes, de, para, dtSeg) {
  if (![para.x, para.y].every(Number.isFinite)) return false;
  if (para.x < 0 || para.y < 0 || para.x > LARGURA || para.y > ALTURA) return false;
  const dist = Math.hypot(para.x - de.x, para.y - de.y);
  const teto = VELOCIDADE_MAX * Math.max(dtSeg, 0.05) + 0.6; // folga p/ latência
  if (dist > teto) return false;
  const passos = Math.max(1, Math.ceil(dist / 0.2));
  for (let i = 1; i <= passos; i++) {
    const t = i / passos;
    if (!posicaoLivre(paredes, de.x + (para.x - de.x) * t, de.y + (para.y - de.y) * t))
      return false;
  }
  return true;
}

export function celulaDe(x, y) {
  return {
    cx: Math.max(0, Math.min(COLUNAS - 1, Math.floor(x / 2))),
    cy: Math.max(0, Math.min(LINHAS - 1, Math.floor(y / 2))),
  };
}

export function distanciaRestante(lab, x, y) {
  const { cx, cy } = celulaDe(x, y);
  const d = lab.distSaida[cy * COLUNAS + cx];
  return d < 0 ? 999 : d;
}

export function chegouNaSaida(x, y) {
  const { cx, cy } = celulaDe(x, y);
  return cx === SAIDA.cx && cy === SAIDA.cy;
}

// Próxima célula do caminho mais curto até a saída (robôs do modo solo).
export function proximaCelula(lab, cx, cy) {
  let melhor = null, melhorDist = lab.distSaida[cy * COLUNAS + cx];
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const nx = cx + dx, ny = cy + dy;
    if (nx < 0 || ny < 0 || nx >= COLUNAS || ny >= LINHAS) continue;
    if (lab.paredes[(2 * cy + 1 + dy) * LARGURA + (2 * cx + 1 + dx)]) continue;
    const d = lab.distSaida[ny * COLUNAS + nx];
    if (d >= 0 && d < melhorDist) { melhorDist = d; melhor = { cx: nx, cy: ny }; }
  }
  return melhor;
}

// Vizinhas alcançáveis de uma célula (robôs errarem o caminho de propósito).
export function vizinhas(lab, cx, cy) {
  const lista = [];
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const nx = cx + dx, ny = cy + dy;
    if (nx < 0 || ny < 0 || nx >= COLUNAS || ny >= LINHAS) continue;
    if (lab.paredes[(2 * cy + 1 + dy) * LARGURA + (2 * cx + 1 + dx)]) continue;
    lista.push({ cx: nx, cy: ny });
  }
  return lista;
}

export const centroCelula = (cx, cy) => ({ x: 2 * cx + 1.5, y: 2 * cy + 1.5 });
