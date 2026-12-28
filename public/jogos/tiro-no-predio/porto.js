// Porto do Tiro no Prédio — terceiro cenário: doca de contêineres com
// navio cargueiro atracado. Mapa compartilhado cliente/servidor (cópia
// idêntica em worker-tiro/src/porto.js). Coordenadas em metros: x leste,
// z sul, y altura dos pés. O navio fica ao norte (-z), convés acessível
// por duas passarelas; o pátio de contêineres forma corredores e
// labirinto, com torres de escada pros topos das pilhas e um armazém no
// sudeste. Tudo que colide/bloqueia tiro é CAIXA (AABB) {x,z,w,d,y0,y1,tipo}.

export const CENARIO = "porto";
export const OLHO = 1.62;
export const RAIO = 0.34;
export const LIMITES = { x1: -26, x2: 26, z1: -20, z2: 20 };
export const ALTURA_MAXIMA = 14;

const CAIXAS = [];
function caixa(x, z, w, d, y0, y1, tipo) {
  const c = { x, z, w, d, y0, y1, tipo };
  CAIXAS.push(c);
  return c;
}
function semeado(semente) {
  let s = semente >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
const rnd = semeado(20261228);

export const CONVES = { x1: -22, x2: 22, z1: -16, z2: -6.5, y: 3.2 };
export function alturaSolo(x, z) {
  if (x >= CONVES.x1 && x <= CONVES.x2 && z >= CONVES.z1 && z <= CONVES.z2)
    return CONVES.y;
  return 0;
}

// ---------- Escadas e passarelas (rampas com degraus) ----------
export const ESCADAS = [];
function escada(x1, x2, z1, z2, eixo, yBaixo, yAlto, sobeParaMenor = true) {
  const e = { x1, x2, z1, z2, eixo, yBaixo, yAlto, sobeParaMenor };
  ESCADAS.push(e);
  const passos = Math.max(4, Math.round((yAlto - yBaixo) / 0.24));
  for (let i = 0; i < passos; i++) {
    const t = (i + 0.5) / passos;
    const y = yBaixo + (yAlto - yBaixo) * t;
    if (eixo === "z") {
      const zSeg = sobeParaMenor ? z2 - t * (z2 - z1) : z1 + t * (z2 - z1);
      caixa((x1 + x2) / 2, zSeg, x2 - x1, (z2 - z1) / passos + 0.06,
        y - 0.3, y + 0.02, "degrau-porto");
    } else {
      const xSeg = sobeParaMenor ? x2 - t * (x2 - x1) : x1 + t * (x2 - x1);
      caixa(xSeg, (z1 + z2) / 2, (x2 - x1) / passos + 0.06, z2 - z1,
        y - 0.3, y + 0.02, "degrau-porto");
    }
  }
  return e;
}
export function alturaEscada(e, x, z) {
  let t;
  if (e.eixo === "z") t = e.sobeParaMenor ? (e.z2 - z) / (e.z2 - e.z1) : (z - e.z1) / (e.z2 - e.z1);
  else t = e.sobeParaMenor ? (e.x2 - x) / (e.x2 - e.x1) : (x - e.x1) / (e.x2 - e.x1);
  return e.yBaixo + (e.yAlto - e.yBaixo) * Math.max(0, Math.min(1, t));
}

// Passarelas do cais pro convés do navio (sobe andando pro norte).
export const PASSARELAS = [
  escada(-17.2, -14.8, -6.8, -1.6, "z", 0, CONVES.y, true),
  escada(6.8, 9.2, -6.8, -1.6, "z", 0, CONVES.y, true),
];

// ---------- Navio cargueiro atracado ----------
// Casco/convés: bloco sólido até a altura do convés; por cima vão as
// pilhas de contêineres, o castelo de popa e os mastros (visual).
caixa(0, (CONVES.z1 + CONVES.z2) / 2, CONVES.x2 - CONVES.x1,
  CONVES.z2 - CONVES.z1, -1.2, CONVES.y, "conves");
// Castelo de popa (oeste) com ponte de comando.
caixa(-19.8, -12.2, 4.4, 7.2, CONVES.y, 9.6, "navio-castelo");
caixa(-19.8, -12.2, 4.8, 7.6, 9.6, 10.0, "navio-teto");
// Guarda-corpo do convés (norte e laterais; sul é a borda do cais).
caixa(0, CONVES.z1 + 0.12, 44, 0.18, CONVES.y, CONVES.y + 0.95, "mureta-navio");
caixa(CONVES.x1 + 0.12, -11.25, 0.18, 9.5, CONVES.y, CONVES.y + 0.95, "mureta-navio");
caixa(CONVES.x2 - 0.12, -11.25, 0.18, 9.5, CONVES.y, CONVES.y + 0.95, "mureta-navio");

// ---------- Contêineres do pátio e do convés ----------
export const CONTEINERES = [];
const ALT_CONT = 2.6;
function conteiner(x, z, yBase, altura, opcoes = {}) {
  const cor = Math.floor(rnd() * 8);
  const aberto = !!opcoes.aberto;
  const c = {
    x, z, w: 6.1, d: 2.44, y0: yBase, y1: yBase + altura * ALT_CONT,
    cor, aberto, altura,
  };
  CONTEINERES.push(c);
  for (let nivel = 0; nivel < altura; nivel++) {
    const y0 = yBase + nivel * ALT_CONT;
    const tipo = `conteiner-${(cor + nivel) % 8}`;
    if (aberto && nivel === 0) {
      // Contêiner aberto: túnel de passagem com cobertura (paredes
      // laterais + teto), portas abertas nas pontas.
      caixa(x, z - 1.1, 6.1, 0.24, y0, y0 + ALT_CONT, tipo);
      caixa(x, z + 1.1, 6.1, 0.24, y0, y0 + ALT_CONT, tipo);
      caixa(x, z, 6.1, 2.44, y0 + ALT_CONT - 0.18, y0 + ALT_CONT, tipo);
    } else {
      caixa(x, z, 6.1, 2.44, y0, y0 + ALT_CONT, tipo);
    }
  }
  return c;
}

// Pátio: fileiras com corredores entre elas; 0 = vaga livre (pracinha
// de manobra), "aberto" = túnel, número = pilha de 1 ou 2 contêineres.
const COLUNAS_X = [-20, -12, -4, 4, 12, 20];
const FILEIRAS = [
  { z: -3.5, pilhas: [2, 1, "aberto", 2, 2, 2] },
  { z: 1.5, pilhas: [1, 2, 1, 2, "aberto", 1] },
  { z: 6.5, pilhas: ["aberto", 1, 2, 1, 2, 0] },
  { z: 11, pilhas: [1, 1, 2, "aberto", 1, 1] },
];
for (const fileira of FILEIRAS)
  fileira.pilhas.forEach((pilha, i) => {
    if (!pilha) return;
    conteiner(COLUNAS_X[i], fileira.z, 0,
      pilha === "aberto" ? 1 : pilha, { aberto: pilha === "aberto" });
  });
// Convés: fileira de pilhas e um aberto como passagem.
for (const [x, pilha] of [[-14, 1], [-6, 2], [2, "aberto"], [10, 2], [17.5, 2]])
  conteiner(x, -13, CONVES.y, pilha === "aberto" ? 1 : pilha,
    { aberto: pilha === "aberto" });

// ---------- Torres de escada pros topos das pilhas ----------
// Rampa longa no corredor + patamar encostado na pilha: sobe andando,
// sem pular, e desce do mesmo jeito.
export const ESCADAS_TOPO = [];
function torreEscada(x1, x2, zCorredor, yBaixo, yAlto, pouso, alvo) {
  const e = escada(x1, x2, zCorredor - 0.55, zCorredor + 0.55, "x",
    yBaixo, yAlto, false); // sobe pro leste
  caixa(pouso.x, pouso.z, 1.7, 1.7, yAlto - 0.25, yAlto, "patamar-porto");
  // Suportes da rampa (visual + colisão fina fora da faixa de subida).
  ESCADAS_TOPO.push({ ...e, pouso, alvo });
  return e;
}
// Oeste: topo da pilha de 1 em (-12,-3.5).
torreEscada(-18, -13, -1, 0, ALT_CONT,
  { x: -12.2, z: -1, y: ALT_CONT }, { x: -12, z: -3.5, y: ALT_CONT });
// Centro: topo da pilha de 2 em (4,1.5) — posição alta forte e exposta.
torreEscada(-4, 3.2, 4, 0, 2 * ALT_CONT,
  { x: 4, z: 4, y: 2 * ALT_CONT }, { x: 4, z: 1.5, y: 2 * ALT_CONT });
// Sul: topo da pilha de 2 em (-4,11).
torreEscada(-11, -4.8, 8.8, 0, 2 * ALT_CONT,
  { x: -4, z: 8.8, y: 2 * ALT_CONT }, { x: -4, z: 11, y: 2 * ALT_CONT });
// Convés: topo da pilha de 2 em (17.5,-13) a partir do convés.
torreEscada(11, 16.7, -9.2, CONVES.y, CONVES.y + 2 * ALT_CONT,
  { x: 17.5, z: -9.2, y: CONVES.y + 2 * ALT_CONT },
  { x: 17.5, z: -13, y: CONVES.y + 2 * ALT_CONT });
// Cais: rampa longa até a rota alta do norte (topo de 4,-3.5), de onde
// as pontes ligam 12 e 20 e a passarela alta cai no navio.
torreEscada(-2, 3.4, -5.2, 0, 2 * ALT_CONT,
  { x: 4, z: -5.2, y: 2 * ALT_CONT }, { x: 4, z: -3.5, y: 2 * ALT_CONT });
// Sul: rampas pros topos das fileiras de baixo (oeste e leste), ligadas
// por pontes — posição alta com cobertura, mas exposta dos dois lados.
torreEscada(-23.2, -18.6, 13.2, 0, ALT_CONT,
  { x: -17.8, z: 13.2, y: ALT_CONT }, { x: -20, z: 11, y: ALT_CONT });
torreEscada(16.8, 21.4, 13.2, 0, ALT_CONT,
  { x: 22.2, z: 13.2, y: ALT_CONT }, { x: 20, z: 11, y: ALT_CONT });

// ---------- Pontes entre topos e passarelas altas pro navio ----------
// Pranchas de aço entre pilhas da mesma altura: rota alta contínua sem
// precisar descer pro corredor (exposta, sem cobertura no meio).
export const PONTES = [];
function ponte(x, z, w, d, y) {
  const c = caixa(x, z, w, d, y - 0.18, y, "ponte-porto");
  PONTES.push(c);
  return c;
}
ponte(-8, -3.5, 2.3, 1.3, ALT_CONT);          // -12 <-> aberto -4
ponte(8, -3.5, 2.3, 1.3, 2 * ALT_CONT);       // 4 <-> 12 (rota alta)
ponte(16, -3.5, 2.3, 1.3, 2 * ALT_CONT);      // 12 <-> 20
ponte(-16, 11, 2.3, 1.3, ALT_CONT);           // -20 <-> -12 (sul)
ponte(16, 11, 2.3, 1.3, ALT_CONT);            // 12 <-> 20 (sul)
ponte(13.7, -13, 1.9, 1.3, CONVES.y + 2 * ALT_CONT); // convés 10 <-> 17.5
// Passarelas altas: do topo do pátio direto pro topo dos contêineres do
// navio (sobe andando, sem descer pro cais) — duas, centro e oeste.
// Rampa do convés pro topo do contêiner oeste do navio (liga a rota
// alta oeste ao convés; sem ela o topo era beco).
escada(-17, -13.4, -10.6, -9.7, "x", CONVES.y, CONVES.y + ALT_CONT, false);
caixa(-12.8, -10.9, 1.7, 2.6, CONVES.y + ALT_CONT - 0.25,
  CONVES.y + ALT_CONT, "patamar-porto");
export const PASSARELAS_ALTAS = [
  escada(2.9, 4.1, -11.9, -4.6, "z", 2 * ALT_CONT, CONVES.y + ALT_CONT, true),
  escada(-17.6, -16.4, -11.9, -4.6, "z", 2 * ALT_CONT, CONVES.y + ALT_CONT, true),
];

// ---------- Armazém (sudeste, com interior e duas portas) ----------
export const ARMAZEM = { x1: 13, x2: 25, z1: 14, z2: 19.5, altura: 4.4 };
{
  const { x1, x2, z1, z2, altura } = ARMAZEM;
  // Parede norte com dois vãos de porta (2,2m cada).
  caixa((x1 + 16.5) / 2, z1, 16.5 - x1, 0.35, 0, altura, "armazem");
  caixa((18.7 + 21.5) / 2, z1, 21.5 - 18.7, 0.35, 0, altura, "armazem");
  caixa((23.7 + x2) / 2, z1, x2 - 23.7, 0.35, 0, altura, "armazem");
  caixa((x1 + x2) / 2, z2, x2 - x1, 0.35, 0, altura, "armazem");
  // Parede oeste com terceira porta (vão z 16.4–17.6).
  caixa(x1, (z1 + 16.4) / 2, 0.35, 16.4 - z1, 0, altura, "armazem");
  caixa(x1, (17.6 + z2) / 2, 0.35, z2 - 17.6, 0, altura, "armazem");
  caixa(x1, 17, 0.35, 1.2, 2.6, altura, "armazem");
  caixa(x2, (z1 + z2) / 2, 0.35, z2 - z1, 0, altura, "armazem");
  caixa((x1 + x2) / 2, (z1 + z2) / 2, x2 - x1 + 0.5, z2 - z1 + 0.5,
    altura, altura + 0.3, "telhado-armazem");
  // Mezanino ao longo da parede sul + rampa interna subindo andando:
  // posição alta dentro do armazém, exposta pras duas portas do norte.
  caixa(19, 18.8, 11, 1.2, 2.05, 2.25, "mezanino-porto");
  escada(13.8, 18.6, 17.3, 18.1, "x", 0, 2.25, false);
  // Escada externa na parede oeste até o telhado (forte, mas sem
  // cobertura e com a rampa como único caminho de subida).
  escada(11.7, 12.75, 14.2, 19.2, "z", 0, altura + 0.3, false);
  // Caixas e paletes lá dentro (cobertura).
  for (const [x, z, h] of [[15.8, 16.2, 1.7], [19, 18.2, 1.15], [22.8, 17.6, 1.7],
                           [17.2, 15.8, 0.95], [21, 15.6, 0.95]])
    caixa(x, z, 1.5, 1.5, 0, h, "caixa-porto");
}

// ---------- Guindastes, empilhadeiras e cobertura ----------
// Pernas dos dois guindastes de pórtico (a estrutura é visual).
export const GUINDASTES = [-8, 8];
for (const cx of GUINDASTES)
  for (const dx of [-3, 3])
    for (const z of [-7.6, -0.5])
      caixa(cx + dx, z, 0.65, 0.65, z < -6 ? CONVES.y : 0, 14, "guindaste-perna");
// Empilhadeiras estacionadas (corpo + mastro).
export const EMPILHADEIRAS = [[-18, 16.2, 0], [-2, 15.6, 1], [8.5, 17.2, 0], [23.5, -5.2, 1]];
for (const [x, z] of EMPILHADEIRAS) {
  caixa(x, z, 1.25, 2.3, 0, 1.15, "empilhadeira");
  caixa(x, z - 1.25, 1.1, 0.22, 0, 2.3, "empilhadeira-mastro");
}
// Caixas, tonéis e barreiras nos corredores e no cais (sem fechar passagem).
const COBERTURA = [
  [-16, -5.2, "caixa-porto"], [16, -5.2, "caixa-porto"],
  [-8, -1, "tonel"], [20, -1, "caixa-porto"], [-16, 4, "caixa-porto"],
  [16, 4, "tonel"], [-14, 8.8, "tonel"], [8, 8.8, "caixa-porto"],
  [20, 8.8, "caixa-porto"], [-20, 14.5, "tonel"], [-9, 18, "caixa-porto"],
  [2, 18.2, "tonel"], [-24, 4, "caixa-porto"], [24, 1.5, "tonel"],
  [-6, -8.8, "caixa-porto"], [6, -8.8, "tonel"],
  [-4, 18.2, "caixa-porto"], [12, 18.5, "tonel"], [-20, 13.2, "tonel"],
  [6, 13.2, "caixa-porto"], [-24, -1, "tonel"], [24, 8.8, "tonel"],
];
// Barreiras de concreto (cobertura baixa nas áreas abertas e no cais).
export const BARREIRAS = [
  [-8, 16.5, 2.6, 0.5], [4, 16.5, 2.6, 0.5], [-23.5, 8.8, 0.5, 2.6],
  [23.5, 4, 0.5, 2.6], [-8, -6.0, 2.6, 0.5], [8, -6.0, 2.6, 0.5],
  [0, 13.2, 2.6, 0.5], [-16, 18.5, 2.6, 0.5],
];
for (const [x, z, w, d] of BARREIRAS)
  caixa(x, z, w, d, alturaSolo(x, z), alturaSolo(x, z) + 1.15, "barreira-porto");
for (const [x, z, tipo] of COBERTURA) {
  const y = alturaSolo(x, z);
  if (tipo === "caixa-porto") {
    caixa(x, z, 1.15, 1.15, y, y + 1.0, tipo);
    if (rnd() < 0.55) caixa(x, z, 0.85, 0.85, y + 1.0, y + 1.78, tipo);
  } else caixa(x, z, 0.8, 0.8, y, y + 1.02, tipo);
}
// Torres de iluminação do pátio (colisão fina).
export const TORRES_LUZ = [[-24.5, -5], [24.5, -5], [-24.5, 18.5], [11, 13.2]];
for (const [x, z] of TORRES_LUZ)
  caixa(x, z, 0.4, 0.4, 0, 9, "torre-luz");

// Limites invisíveis nas bordas (água e cerca do porto no visual).
caixa(0, LIMITES.z1 - 0.3, 53.2, 0.6, 0, 18, "limite");
caixa(0, LIMITES.z2 + 0.3, 53.2, 0.6, 0, 18, "limite");
caixa(LIMITES.x1 - 0.3, 0, 0.6, 40.6, 0, 18, "limite");
caixa(LIMITES.x2 + 0.3, 0, 0.6, 40.6, 0, 18, "limite");

export { CAIXAS };

// ---------- Nascimentos espalhados e seguros ----------
export const NASCIMENTOS = [
  { x: -23.5, z: 17.5, y: 0 }, { x: -14, z: 18.5, y: 0 },
  { x: 5, z: 18.5, y: 0 }, { x: 18.8, z: 16.2, y: 0 },
  { x: -23.5, z: -5.6, y: 0 }, { x: 21, z: -5.8, y: 0 },
  { x: -14.5, z: 4, y: 0 }, { x: 14.5, z: 8.8, y: 0 },
  { x: -8, z: 11, y: 0 }, { x: -22.5, z: 6.5, y: 0 },
  { x: -20, z: -7.6, y: CONVES.y }, { x: 20, z: -7.6, y: CONVES.y },
  { x: -2, z: -9.2, y: CONVES.y }, { x: 14, z: -14.8, y: CONVES.y },
  { x: -14, z: -14.8, y: CONVES.y }, { x: 20.5, z: 18.8, y: 0 },
];

// ---------- Física: chão, colisão, raio (mesma base da favela) ----------
const dentro = (x, z, x1, x2, z1, z2) => x >= x1 && x <= x2 && z >= z1 && z <= z2;
export const DEGRAU_MAX = 0.68;
export function alturaChao(x, z, peY) {
  const teto = peY + DEGRAU_MAX;
  let melhor = 0;
  const solo = alturaSolo(x, z);
  if (solo <= teto && solo > melhor) melhor = solo;
  for (const e of ESCADAS) {
    if (dentro(x, z, e.x1, e.x2, e.z1, e.z2)) {
      const y = alturaEscada(e, x, z);
      if (y <= teto && y > melhor) melhor = y;
    }
  }
  for (const c of CAIXAS) {
    if (c.tipo === "limite") continue;
    if (c.y1 <= teto && c.y1 > melhor && c.y1 > 0.05 &&
        dentro(x, z, c.x - c.w / 2, c.x + c.w / 2, c.z - c.d / 2, c.z + c.d / 2))
      melhor = c.y1;
  }
  return melhor;
}

export function posicaoLivre(x, z, peY) {
  if (x < LIMITES.x1 + 0.3 || x > LIMITES.x2 - 0.3 ||
      z < LIMITES.z1 + 0.3 || z > LIMITES.z2 - 0.3) return false;
  for (const c of CAIXAS) {
    if (c.tipo === "degrau-porto") continue; // rampa não bloqueia o corpo
    if (c.y1 <= peY + 0.45 || c.y0 >= peY + 1.65) continue;
    const dx = Math.max(Math.abs(x - c.x) - c.w / 2, 0);
    const dz = Math.max(Math.abs(z - c.z) - c.d / 2, 0);
    if (dx * dx + dz * dz < RAIO * RAIO) return false;
  }
  return true;
}

export function moverComColisao(x, z, peY, dx, dz) {
  let y = peY;
  const dist = Math.hypot(dx, dz);
  const passos = Math.max(1, Math.ceil(dist / 0.07));
  const tentar = (nx, nz, sx, sz) => {
    if (posicaoLivre(nx, nz, y)) return true;
    const comp = Math.hypot(sx, sz) || 1;
    for (const [ax, az] of [[nx, nz],
        [nx + sx / comp * RAIO, nz + sz / comp * RAIO]]) {
      const apoio = alturaChao(ax, az, y);
      if (apoio > y + 0.04 && posicaoLivre(nx, nz, apoio)) { y = apoio; return true; }
    }
    return false;
  };
  for (let i = 0; i < passos; i++) {
    const px = dx / passos, pz = dz / passos;
    if (tentar(x + px, z, px, 0)) x += px;
    if (tentar(x, z + pz, 0, pz)) z += pz;
  }
  return { x, z, y };
}

export function raioPredio(ox, oy, oz, dx, dy, dz, maxDist = 90) {
  let melhorT = maxDist, melhorCaixa = null;
  for (const c of CAIXAS) {
    const minx = c.x - c.w / 2, maxx = c.x + c.w / 2;
    const miny = c.y0, maxy = c.y1;
    const minz = c.z - c.d / 2, maxz = c.z + c.d / 2;
    let t0 = 0, t1 = melhorT;
    if (Math.abs(dx) < 1e-9) { if (ox < minx || ox > maxx) continue; }
    else {
      let ta = (minx - ox) / dx, tb = (maxx - ox) / dx;
      if (ta > tb) [ta, tb] = [tb, ta];
      t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
      if (t0 > t1) continue;
    }
    if (Math.abs(dy) < 1e-9) { if (oy < miny || oy > maxy) continue; }
    else {
      let ta = (miny - oy) / dy, tb = (maxy - oy) / dy;
      if (ta > tb) [ta, tb] = [tb, ta];
      t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
      if (t0 > t1) continue;
    }
    if (Math.abs(dz) < 1e-9) { if (oz < minz || oz > maxz) continue; }
    else {
      let ta = (minz - oz) / dz, tb = (maxz - oz) / dz;
      if (ta > tb) [ta, tb] = [tb, ta];
      t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
      if (t0 > t1) continue;
    }
    if (t0 > 0.001 && t0 < melhorT) { melhorT = t0; melhorCaixa = c; }
  }
  if (!melhorCaixa) return null;
  return {
    t: melhorT, caixa: melhorCaixa,
    x: ox + dx * melhorT, y: oy + dy * melhorT, z: oz + dz * melhorT,
  };
}
export const raioMapa = raioPredio;

export function visaoLivre(ax, ay, az, bx, by, bz) {
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  const dist = Math.hypot(dx, dy, dz);
  if (dist < 0.01) return true;
  const hit = raioPredio(ax, ay, az, dx / dist, dy / dist, dz / dist, dist);
  return !hit || hit.t >= dist - 0.45;
}

export function direcaoOlhar(yaw, pitch) {
  const cp = Math.cos(pitch);
  return { x: Math.sin(yaw) * cp, y: Math.sin(pitch), z: Math.cos(yaw) * cp };
}

export function nomeArea(x, z, y) {
  if (y >= 2 * ALT_CONT - 0.1 && z > CONVES.z2) return "Topo dos contêineres";
  if (x >= ARMAZEM.x1 && x <= ARMAZEM.x2 && z >= ARMAZEM.z1) return "Armazém";
  if (z <= CONVES.z2) return y > CONVES.y + 1.5 ? "Contêineres do navio" : "Convés do navio";
  if (z < -4) return "Cais";
  if (z > 13.5) return "Pátio sul";
  return "Pátio de contêineres";
}

// ---------- Rede de caminho dos robôs ----------
const NOS_BRUTOS = [];
// Pátio: corredores horizontais e verticais entre as pilhas.
for (const z of [-5.2, -1, 4, 8.8, 13.2, 16.5, 18.8])
  for (const x of [-23.5, -16, -8, 0, 8, 16, 23.5])
    if (!(z > 13.5 && x >= 13)) NOS_BRUTOS.push([x, z, 0]);
for (const x of [-16, -8, 0, 8, 16])
  for (const z of [-3.5, 1.5, 6.5, 11]) NOS_BRUTOS.push([x, z, 0]);
// Dentro dos contêineres abertos (túneis).
for (const c of CONTEINERES)
  if (c.aberto) {
    NOS_BRUTOS.push([c.x, c.z, c.y0]);
    NOS_BRUTOS.push([c.x - 3.7, c.z, c.y0], [c.x + 3.7, c.z, c.y0]);
  }
// Armazém por dentro e nas portas.
for (const [x, z] of [[17.6, 13.2], [17.6, 16.5], [19.5, 17.5], [22.6, 16.5], [22.6, 13.2], [19.5, 15.2], [14.6, 16.2]])
  NOS_BRUTOS.push([x, z, 0]);
// Convés e passarelas.
for (const x of [-14, -6, 2, 10, 17, 20.5])
  NOS_BRUTOS.push([x, -14.8, CONVES.y]);
for (const x of [-20, -14, -6, 2, 10, 17, 20.5])
  NOS_BRUTOS.push([x, -9.2, CONVES.y]);
// Vãos entre as pilhas do convés e volta pela popa leste do corredor norte.
for (const x of [-10, 6, 13.7]) {
  NOS_BRUTOS.push([x, -13, CONVES.y]);
  NOS_BRUTOS.push([x, -10.6, CONVES.y], [x, -14.9, CONVES.y]);
}
NOS_BRUTOS.push([21.3, -13, CONVES.y], [21.3, -14.8, CONVES.y]);
NOS_BRUTOS.push([20, -5.2, 0], [23.5, -1, 0], [-23.5, -1, 0]);
for (const p of PASSARELAS) {
  const cx = (p.x1 + p.x2) / 2;
  for (const t of [0.25, 0.5, 0.75])
    NOS_BRUTOS.push([cx, p.z2 + (p.z1 - p.z2) * t, p.yBaixo + (p.yAlto - p.yBaixo) * t]);
  NOS_BRUTOS.push([cx, -0.8, 0]);
}
// Torres de escada: rampa, patamar e topo da pilha.
for (const e of ESCADAS_TOPO) {
  const zc = (e.z1 + e.z2) / 2;
  for (const t of [0.2, 0.45, 0.7, 0.92])
    NOS_BRUTOS.push([e.x1 + (e.x2 - e.x1) * t, zc,
      e.yBaixo + (e.yAlto - e.yBaixo) * t]);
  NOS_BRUTOS.push([e.pouso.x, e.pouso.z, e.pouso.y]);
  NOS_BRUTOS.push([e.alvo.x, e.alvo.z, e.alvo.y]);
}
// Topos ligados por pontes e passarelas altas (rota alta dos robôs).
for (const [x, z, y] of [
  [-12, -3.5, ALT_CONT], [-8, -3.5, ALT_CONT], [-4, -3.5, ALT_CONT],
  [4, -3.5, 2 * ALT_CONT], [8, -3.5, 2 * ALT_CONT], [12, -3.5, 2 * ALT_CONT],
  [16, -3.5, 2 * ALT_CONT], [20, -3.5, 2 * ALT_CONT], [-20, -3.5, 2 * ALT_CONT],
  [-20, 11, ALT_CONT], [-16, 11, ALT_CONT], [-12, 11, ALT_CONT],
  [12, 11, ALT_CONT], [16, 11, ALT_CONT], [20, 11, ALT_CONT],
  [2, -13, CONVES.y + ALT_CONT], [-14, -13, CONVES.y + ALT_CONT],
  [10, -13, CONVES.y + 2 * ALT_CONT], [13.7, -13, CONVES.y + 2 * ALT_CONT],
  [17.5, -13, CONVES.y + 2 * ALT_CONT],
]) NOS_BRUTOS.push([x, z, y]);
for (const p of PASSARELAS_ALTAS) {
  const cx = (p.x1 + p.x2) / 2;
  for (const t of [0.3, 0.55, 0.8])
    NOS_BRUTOS.push([cx, p.z2 + (p.z1 - p.z2) * t,
      p.yBaixo + (p.yAlto - p.yBaixo) * t]);
}
NOS_BRUTOS.push([-15.2, -10.15, CONVES.y + 1.3], [-12.8, -10.9, CONVES.y + ALT_CONT]);
// Armazém: porta oeste, mezanino, rampa interna e telhado.
NOS_BRUTOS.push([12.2, 17, 0], [14.2, 17, 0], [19.5, 18.8, 2.25],
  [22.5, 18.8, 2.25], [16.2, 17.7, 1.13], [12.2, 13.4, 0],
  [12.2, 16.7, 2.35], [12.2, 18.6, 4.1], [14, 18.8, ARMAZEM.altura + 0.3],
  [19, 16.8, ARMAZEM.altura + 0.3], [23, 15, ARMAZEM.altura + 0.3]);
// Nó em cima de caixa/poste desliza pro ponto livre mais perto.
for (const n of NOS_BRUTOS) {
  if (posicaoLivre(n[0], n[1], n[2])) continue;
  let achou = false;
  for (let raio = 0.45; raio <= 2.4 && !achou; raio += 0.35) {
    for (let a = 0; a < 12 && !achou; a++) {
      const x = n[0] + Math.cos(a / 12 * Math.PI * 2) * raio;
      const z = n[1] + Math.sin(a / 12 * Math.PI * 2) * raio;
      if (posicaoLivre(x, z, n[2]) && Math.abs(alturaChao(x, z, n[2]) - n[2]) < 0.65) {
        n[0] = +x.toFixed(2); n[1] = +z.toFixed(2); achou = true;
      }
    }
  }
}
export const NOS = NOS_BRUTOS.map(([x, z, y], i) => ({ i, x, z, y }));

export const ARESTAS = NOS.map(() => []);
for (let a = 0; a < NOS.length; a++) {
  for (let b = a + 1; b < NOS.length; b++) {
    const A = NOS[a], B = NOS[b];
    const dist = Math.hypot(B.x - A.x, B.z - A.z);
    if (dist > 11.5 || Math.abs(B.y - A.y) > 1.8) continue;
    if (!visaoLivre(A.x, A.y + 1.35, A.z, B.x, B.y + 1.35, B.z)) continue;
    ARESTAS[a].push(b);
    ARESTAS[b].push(a);
  }
}

export function noMaisPerto(x, z, y) {
  let melhor = 0, melhorD = Infinity;
  for (const n of NOS) {
    const d = Math.hypot(n.x - x, n.z - z) + Math.abs(n.y - y) * 3;
    if (d < melhorD) { melhorD = d; melhor = n.i; }
  }
  return melhor;
}

export function caminhoNos(de, para) {
  if (de === para) return [de];
  const anterior = new Array(NOS.length).fill(-1);
  const fila = [de];
  anterior[de] = de;
  while (fila.length) {
    const atual = fila.shift();
    for (const viz of ARESTAS[atual]) {
      if (anterior[viz] !== -1) continue;
      anterior[viz] = atual;
      if (viz === para) {
        const caminho = [para];
        let c = para;
        while (c !== de) { c = anterior[c]; caminho.unshift(c); }
        return caminho;
      }
      fila.push(viz);
    }
  }
  return null;
}
