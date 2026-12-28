// Favela do Tiro no Prédio — segundo cenário, mapa compartilhado entre
// cliente e servidor (cópia idêntica em worker-tiro/src/favela.js, igual
// ao predio.js). Coordenadas em metros: x leste, z sul, y altura dos pés.
// O morro sobe pro norte (-z) em terraços ligados por escadarias nos
// becos; embaixo ficam a rua principal e a pracinha com campinho.
// Tudo que colide e bloqueia tiro é uma CAIXA (AABB): {x,z,w,d,y0,y1,tipo}.

export const CENARIO = "favela";
export const OLHO = 1.62;        // altura dos olhos acima dos pés
export const RAIO = 0.34;        // raio do corpo do jogador
export const LIMITES = { x1: -24, x2: 24, z1: -21, z2: 19 };
export const ALTURA_MAXIMA = 13; // mirante + laje + pulo, com folga

const CAIXAS = [];
function caixa(x, z, w, d, y0, y1, tipo) {
  CAIXAS.push({ x, z, w, d, y0, y1, tipo });
}

// Aleatório com semente: a favela nasce igual no cliente e no servidor.
function semeado(semente) {
  let s = semente >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
const rnd = semeado(20261227);

// ---------- Terraços do morro (o chão sobe pro norte) ----------
// Cada faixa tem um beco no lado sul e as casas no lado norte.
export const BANDAS = [
  { z1: 5, z2: 12, y: 1.4 },     // primeiro nível, sobre a rua
  { z1: -2, z2: 5, y: 2.8 },
  { z1: -9, z2: -2, y: 4.2 },
  { z1: -16, z2: -9, y: 5.6 },
  { z1: -21, z2: -16, y: 7.0 },  // alto do morro / mirante
];
// Pracinha com campinho no sudeste, no nível da rua.
export const PRACA = { x1: 10, x2: 24, z1: 2, z2: 12, y: 0 };
export const RUA = { x1: -24, x2: 24, z1: 12, z2: 19, y: 0 };

// Becos verticais (escadarias) que cortam as fileiras de casas.
export const BECOS_X = [[-18.3, -15.7], [-8.3, -5.7], [1.7, 4.3], [15.7, 18.3]];
// Quarteirões de casas entre os becos.
const QUARTEIROES = [[-22.4, -18.3], [-15.7, -8.3], [-5.7, 1.7], [4.3, 15.7], [18.3, 22.4]];

export function alturaSolo(x, z) {
  if (x >= PRACA.x1 && z >= PRACA.z1 && z <= PRACA.z2) return 0;
  for (const b of BANDAS) if (z >= b.z1 && z < b.z2) return b.y;
  return 0; // rua principal e entorno
}

// ---------- Escadarias (rampas com degraus) ----------
// eixo "z": sobe andando pro norte; eixo "x": sobe andando pro oeste
// (invertido=false sobe pro leste). O chão suave vem de alturaChao.
export const ESCADAS = [];
function escada(x1, x2, z1, z2, eixo, yBaixo, yAlto, sobeParaMenor = true) {
  ESCADAS.push({ x1, x2, z1, z2, eixo, yBaixo, yAlto, sobeParaMenor });
  const passos = Math.max(4, Math.round((yAlto - yBaixo) / 0.24));
  for (let i = 0; i < passos; i++) {
    const t = (i + 0.5) / passos;
    const y = yBaixo + (yAlto - yBaixo) * t;
    if (eixo === "z") {
      const zSeg = sobeParaMenor
        ? z2 - t * (z2 - z1) : z1 + t * (z2 - z1);
      caixa((x1 + x2) / 2, zSeg, x2 - x1, (z2 - z1) / passos + 0.06,
        y - 0.3, y + 0.02, "degrau-favela");
    } else {
      const xSeg = sobeParaMenor
        ? x2 - t * (x2 - x1) : x1 + t * (x2 - x1);
      caixa(xSeg, (z1 + z2) / 2, (x2 - x1) / passos + 0.06, z2 - z1,
        y - 0.3, y + 0.02, "degrau-favela");
    }
  }
}
export function alturaEscada(e, x, z) {
  let t;
  if (e.eixo === "z") t = e.sobeParaMenor ? (e.z2 - z) / (e.z2 - e.z1) : (z - e.z1) / (e.z2 - e.z1);
  else t = e.sobeParaMenor ? (e.x2 - x) / (e.x2 - e.x1) : (x - e.x1) / (e.x2 - e.x1);
  return e.yBaixo + (e.yAlto - e.yBaixo) * Math.max(0, Math.min(1, t));
}

// Escadarias dos becos ligando cada terraço ao de baixo.
for (const [bx1, bx2] of BECOS_X) {
  for (let i = 0; i < BANDAS.length; i++) {
    const banda = BANDAS[i];
    const yBaixo = i === 0 ? 0 : BANDAS[i - 1].y;
    // O beco do leste nasce na pracinha: sobe direto pro nível de 2,8.
    if (bx1 > 10 && i === 0) continue;
    if (bx1 > 10 && i === 1) {
      escada(bx1 + 0.25, bx2 - 0.25, 1.0, 6.6, "z", 0, banda.y);
      continue;
    }
    escada(bx1 + 0.25, bx2 - 0.25, banda.z2 - 2.6, banda.z2 + 2.6, "z", yBaixo, banda.y);
  }
}
// Escada da pracinha pro primeiro nível (lado oeste da praça).
escada(8.9, 13.6, 8.7, 10.7, "x", 0, 1.4, true);

// ---------- Muros de contenção entre os terraços ----------
// Fecham a frente de cada nível, com abertura só nas escadarias.
function muroContencao(z, x1, x2, yBaixo, yAlto, aberturas = []) {
  const cortes = [...aberturas].sort((a, b) => a[0] - b[0]);
  let atual = x1;
  for (const [a1, a2] of cortes) {
    if (a1 > atual)
      caixa((atual + a1) / 2, z, a1 - atual, 0.4, yBaixo, yAlto, "muro-contencao");
    atual = Math.max(atual, a2);
  }
  if (x2 > atual)
    caixa((atual + x2) / 2, z, x2 - atual, 0.4, yBaixo, yAlto, "muro-contencao");
}
for (let i = 0; i < BANDAS.length; i++) {
  const banda = BANDAS[i];
  const yBaixo = i === 0 ? 0 : BANDAS[i - 1].y;
  const aberturas = BECOS_X
    .filter(([bx1]) => !(bx1 > 10 && i === 0))
    .map(([bx1, bx2]) => [bx1 + 0.1, bx2 - 0.1]);
  if (i === 0) {
    // Frente do primeiro nível: só até a pracinha (a praça fica no térreo).
    muroContencao(banda.z2, -24, PRACA.x1, yBaixo, banda.y, aberturas);
  } else if (i === 1) {
    muroContencao(banda.z2, -24, PRACA.x1, yBaixo, banda.y, aberturas);
  } else {
    muroContencao(banda.z2, -24, 24, yBaixo, banda.y, aberturas);
  }
}
// Contenção oeste e norte da pracinha.
caixa(PRACA.x1, 5.35, 0.4, 6.7, 0, 1.4, "muro-contencao");   // z 2..8.7 (escada ao sul)
caixa(PRACA.x1, 11.35, 0.4, 1.3, 0, 1.4, "muro-contencao");  // z 10.7..12
caixa(PRACA.x1, 3.5, 0.4, 3, 1.4, 2.8, "muro-contencao");    // trecho alto (z 2..5)
muroContencao(PRACA.z1, PRACA.x1, 24, 0, 2.8, [[15.8, 18.2]]);

// ---------- Casas coloridas empilhadas nos terraços ----------
export const CASAS = [];
const CORES_CASA = 10;
function casa(x, z, w, d, yBase, altura, opcoes = {}) {
  const tipo = `casa-${Math.floor(rnd() * CORES_CASA)}`;
  const c = { x, z, w, d, y0: yBase, y1: yBase + altura, tipo, ...opcoes };
  CAIXAS.push(c);
  CASAS.push(c);
  const laje = opcoes.laje !== false && rnd() < 0.72;
  if (laje) {
    // Laje acessível com muretinha de cobertura (com vão na chegada da escada).
    caixa(x, z, w + 0.24, d + 0.24, c.y1, c.y1 + 0.16, "laje-favela");
    const topo = c.y1 + 0.16, mureta = 0.52;
    caixa(x, z - d / 2 - 0.02, w + 0.2, 0.16, topo, topo + mureta, "mureta");
    caixa(x - w / 2 - 0.02, z, 0.16, d, topo, topo + mureta, "mureta");
    caixa(x + w / 2 + 0.02, z, 0.16, d, topo, topo + mureta, "mureta");
    // Frente (sul) em dois pedaços, deixando vão pra subir/pular.
    const vao = opcoes.vaoFrente ?? (x + w / 4);
    const fz = z + d / 2 + 0.02;
    if (vao - 0.55 > x - w / 2)
      caixa((x - w / 2 + vao - 0.55) / 2, fz, vao - 0.55 - (x - w / 2), 0.16, topo, topo + mureta, "mureta");
    if (x + w / 2 > vao + 0.55)
      caixa((vao + 0.55 + x + w / 2) / 2, fz, x + w / 2 - vao - 0.55, 0.16, topo, topo + mureta, "mureta");
    c.laje = true;
    c.yLaje = topo;
    // Caixa d'água azul em parte das lajes (cobertura clássica).
    if (rnd() < 0.55) {
      const tx = x + (rnd() - 0.5) * (w - 1.6), tz = z - d / 2 + 0.85;
      caixa(tx, tz, 1.15, 1.15, topo, topo + 1.05, "caixa-dagua");
      c.caixaDagua = { x: tx, z: tz, y: topo };
    }
  } else {
    // Telhado de telha: caixa fina no topo (dá pra pousar, sem mureta).
    caixa(x, z, w + 0.3, d + 0.3, c.y1, c.y1 + 0.34, "telhado");
    c.laje = false;
    c.yLaje = c.y1 + 0.34;
  }
  return c;
}

for (let bi = 0; bi < BANDAS.length; bi++) {
  const banda = BANDAS[bi];
  const topo = bi === BANDAS.length - 1;
  const zCasa1 = banda.z1 + 0.35;
  const zCasa2 = topo ? banda.z2 - 2.7 : banda.z2 - 2.75;
  for (let qi = 0; qi < QUARTEIROES.length; qi++) {
    const [qx1, qx2] = QUARTEIROES[qi];
    // A pracinha ocupa o sudeste: sem casas nos dois primeiros níveis ali.
    if (qx1 >= 4 && bi < 2 && qx2 > PRACA.x1) {
      if (bi === 0 && qi === 3) {
        // Fileira curta encostada na contenção oeste da praça.
        casa(7.1, (zCasa1 + zCasa2) / 2, 5.2, zCasa2 - zCasa1, banda.y, 2.9);
      }
      continue;
    }
    // Divide o quarteirão em casas de larguras variadas.
    let x = qx1 + 0.15;
    while (x < qx2 - 1.9) {
      const w = Math.min(qx2 - 0.15 - x, 2.6 + rnd() * 2.1);
      if (w < 1.9) break;
      const doisAndares = rnd() < 0.16;
      const altura = doisAndares ? 5.1 + rnd() * 0.5 : 2.55 + rnd() * 0.85;
      const recuo = rnd() < 0.3 ? 0.5 : 0; // umas casas recuam e viram quintalzinho
      casa(x + w / 2, (zCasa1 + recuo + zCasa2) / 2, w - 0.22,
        zCasa2 - zCasa1 - recuo, banda.y, altura);
      x += w;
    }
  }
}

// Escadas externas pra algumas lajes (pelo beco do lado, sem fechar a
// passagem). A corrida é longa e a base nasce no chão de onde ela parte
// (rua ou terraço de baixo) — antes a base flutuava um nível acima do
// chão e não tinha como subir andando. A mureta da frente ganha um vão
// alinhado com a faixa da escada pra entrar na laje sem pular.
function abrirVaoMureta(c, laneX) {
  const fz = c.z + c.d / 2 + 0.02, topo = c.yLaje;
  for (let i = CAIXAS.length - 1; i >= 0; i--) {
    const m = CAIXAS[i];
    if (m.tipo !== "mureta" || Math.abs(m.z - fz) > 0.05 ||
        Math.abs(m.y0 - topo) > 0.05) continue;
    const x1 = m.x - m.w / 2, x2 = m.x + m.w / 2;
    const v1 = laneX - 0.58, v2 = laneX + 0.58;
    if (x2 <= v1 || x1 >= v2) continue;
    CAIXAS.splice(i, 1);
    if (v1 > x1) caixa((x1 + v1) / 2, fz, v1 - x1, 0.16, topo, topo + 0.52, "mureta");
    if (x2 > v2) caixa((v2 + x2) / 2, fz, x2 - v2, 0.16, topo, topo + 0.52, "mureta");
  }
}
const lajesComEscada = CASAS.filter((c) => c.laje && c.y1 - c.y0 < 4 && rnd() < 0.5);
for (const c of lajesComEscada) {
  const beco = BECOS_X.find(([b1, b2]) =>
    Math.abs(b2 - (c.x - c.w / 2)) < 1.2 || Math.abs(b1 - (c.x + c.w / 2)) < 1.2);
  if (!beco) continue;
  const ladoOeste = Math.abs(beco[1] - (c.x - c.w / 2)) < 1.2;
  const ex1 = ladoOeste ? beco[1] - 1.0 : beco[0] + 0.05;
  const ex2 = ladoOeste ? beco[1] - 0.05 : beco[0] + 1.0;
  // Topo ao lado do meio da casa: dá pra virar pra laje sem cair da
  // beirada da escada no meio da curva.
  const zTopo = c.z - 0.4;
  const zBase = zTopo + 7.0;
  const yBase = alturaSolo((ex1 + ex2) / 2, zBase - 0.3);
  escada(ex1, ex2, zTopo, zBase, "z", yBase, c.yLaje);
  abrirVaoMureta(c, (ex1 + ex2) / 2);
  c.escadaLaje = { x: (ex1 + ex2) / 2, zTopo, zBase, yBase };
}

// ---------- Rua principal: mercadinho, bar, carros e cobertura ----------
// Mercadinho (sudoeste) com marquise e balcão pra rua — fora da boca
// do beco x=-7, que é a entrada da escadaria.
caixa(-11.9, 14.3, 6, 3.4, 0, 3.1, "loja");
caixa(-11.9, 16.35, 6.4, 0.9, 2.45, 2.62, "marquise");
caixa(-11.9, 16.15, 5.6, 0.7, 0, 1.05, "balcao-favela");
// Barzinho (centro-sul) com mesas e cadeiras na calçada — fora da boca
// do beco x=3.
caixa(7.7, 14.1, 5, 3, 0, 2.9, "loja");
caixa(7.7, 16.0, 5.4, 1.1, 2.35, 2.52, "marquise");
for (const [x, z] of [[5.9, 16.9], [7.7, 17.1], [9.5, 16.9], [6.6, 15.9], [8.8, 15.9]])
  caixa(x, z, 0.85, 0.85, 0, 0.78, "mesa-bar");
// Banca de feira e carros estacionados na rua (cobertura forte).
caixa(-18.5, 16.6, 3.4, 1.6, 0, 1.1, "banca");
caixa(-18.5, 16.6, 3.8, 2.0, 2.15, 2.3, "marquise");
caixa(-2.5, 17.6, 4.3, 1.85, 0, 1.42, "carro");
caixa(13.5, 17.7, 4.3, 1.85, 0, 1.42, "carro");
caixa(20.5, 15.2, 1.1, 2.3, 0, 1.15, "moto");       // moto estacionada
caixa(-21.5, 14.6, 1.0, 2.2, 0, 1.12, "moto");

// ---------- Pracinha / campinho ----------
caixa(12.2, 4.6, 1.1, 1.1, 0, 0.95, "caixa-favela");
caixa(12.2, 4.6, 0.85, 0.85, 0.95, 1.72, "caixa-favela");
caixa(21.8, 10.6, 1.1, 1.1, 0, 0.95, "caixa-favela");
caixa(14.4, 7.2, 2.6, 0.55, 0, 0.62, "muro-baixo");   // muretinha do campinho (fora da boca da escadaria)
caixa(17, 11.2, 2.6, 0.55, 0, 0.62, "muro-baixo");
for (const [x, z] of [[11.6, 10.8], [22.4, 4.2], [22.4, 11], [15.5, 3.4]])
  caixa(x, z, 0.42, 0.42, 0, 2.6, "arvore");
caixa(19.8, 6.4, 0.8, 0.8, 0, 1.0, "tonel");
caixa(14.2, 8.0, 0.8, 0.8, 0, 1.0, "tonel");   // fora da faixa da escada da praça

// ---------- Cobertura espalhada: caixas, tonéis, muretas, postes ----------
// Posições fixas nos becos e vielas (sem fechar a passagem).
const COBERTURA = [
  // [x, z, tipo] — o y vem do solo do lugar
  [-19.8, 10.9, "caixa-favela"], [-11.5, 10.8, "tonel"], [-2.2, 10.9, "caixa-favela"],
  [6.8, 10.8, "tonel"], [-20.5, 3.9, "tonel"], [-11.8, 3.8, "caixa-favela"],
  [-1.8, 3.9, "muro-baixo"], [7.6, 3.8, "caixa-favela"], [-19.6, -3.1, "caixa-favela"],
  [-11.2, -3.2, "tonel"], [-2.4, -3.1, "caixa-favela"], [9.8, -3.2, "muro-baixo"],
  [20.6, -3.1, "caixa-favela"], [-20.2, -10.1, "tonel"], [-11.6, -10.2, "caixa-favela"],
  [-2.0, -10.1, "tonel"], [9.6, -10.2, "caixa-favela"], [20.4, -10.1, "muro-baixo"],
  [-12, -17.6, "caixa-favela"], [0, -17.7, "muro-baixo"], [12, -17.6, "tonel"],
  [-4.9, 13.4, "tonel"], [9.2, 13.6, "caixa-favela"], [-15.5, 13.2, "caixa-favela"],
];
for (const [x, z, tipo] of COBERTURA) {
  const y = alturaSolo(x, z);
  if (tipo === "caixa-favela") {
    caixa(x, z, 1.05, 1.05, y, y + 0.95, tipo);
    if (rnd() < 0.6) caixa(x, z, 0.8, 0.8, y + 0.95, y + 1.68, tipo);
  } else if (tipo === "tonel") {
    caixa(x, z, 0.78, 0.78, y, y + 1.0, tipo);
  } else {
    caixa(x, z, 2.2, 0.5, y, y + 0.62, tipo);
  }
}
// Postes de luz (colisão fina) na rua, na praça e nos becos.
export const POSTES = [
  [-20, 13.2], [-15.4, 13.2], [-4, 13.2], [5.4, 13.2], [12, 13.2], [20, 13.2],
  [11.4, 6.8], [22.6, 7.6], [-18.05, 10.9], [-8.05, 3.9], [1.95, -3.1], [15.95, -10.1],
  [-15.95, -10.1], [4.05, 9.2], [-8.05, -17.5], [11, -17.5],
];
for (const [x, z] of POSTES) {
  const y = alturaSolo(x, z);
  caixa(x, z, 0.3, 0.3, y, y + 5.4, "poste");
}
// Árvores nos becos e no mirante.
for (const [x, z] of [[-21.4, -17.4], [21.4, -17.4], [-21.6, 6.4], [8.9, -6.4]]) {
  const y = alturaSolo(x, z);
  caixa(x, z, 0.42, 0.42, y, y + 2.8, "arvore");
}

// Limites do mapa: cerca/muro invisível nas bordas (o visual põe casas e
// morro em volta). Alto o bastante pra tiro não sair do cenário.
caixa(0, LIMITES.z1 - 0.3, 49.2, 0.6, 0, 16, "limite");
caixa(0, LIMITES.z2 + 0.3, 49.2, 0.6, 0, 16, "limite");
caixa(LIMITES.x1 - 0.3, -1, 0.6, 40.6, 0, 16, "limite");
caixa(LIMITES.x2 + 0.3, -1, 0.6, 40.6, 0, 16, "limite");

export { CAIXAS };

// ---------- Nascimento (rua, praça, becos e alto do morro) ----------
export const NASCIMENTOS = [
  { x: -20.5, z: 15.6, y: 0 }, { x: 20.8, z: 13.4, y: 0 },
  { x: 12.6, z: 11.2, y: 0 }, { x: 21.6, z: 3.2, y: 0 },
  { x: -9.5, z: 17.6, y: 0 }, { x: 4.5, z: 18, y: 0 },
  { x: -16.1, z: 10.6, y: 1.4 }, { x: 3.9, z: 10.6, y: 1.4 },
  { x: -14, z: 4.2, y: 2.8 }, { x: 8.6, z: 3.6, y: 2.8 },
  { x: -16.1, z: -3.4, y: 4.2 }, { x: 17.7, z: -3.4, y: 4.2 },
  { x: -14, z: -10.2, y: 5.6 }, { x: 11, z: -10.4, y: 5.6 },
  { x: -10.6, z: -17.4, y: 7 }, { x: 9.8, z: -17.4, y: 7 },
];

// ---------- Física: chão, colisão, raio ----------
const dentro = (x, z, x1, x2, z1, z2) => x >= x1 && x <= x2 && z >= z1 && z <= z2;

// Altura do chão sob (x,z) para quem está com os pés em peY: o apoio mais
// alto alcançável com um degrau de até 0,68m (terraço, escadaria, laje,
// muretinha). Quem cai de cima pousa no apoio de baixo.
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

// O corpo (círculo de raio RAIO, dos pés+0,45 até pés+1,65) cabe aqui?
export function posicaoLivre(x, z, peY) {
  if (x < LIMITES.x1 + 0.3 || x > LIMITES.x2 - 0.3 ||
      z < LIMITES.z1 + 0.3 || z > LIMITES.z2 - 0.3) return false;
  for (const c of CAIXAS) {
    // Degrau de escadaria não bloqueia o corpo: quem manda no apoio é o
    // alturaChao (rampa suave). Sem isso, a caixa do degrau da frente
    // (inclusive a da escada da laje ao lado) trava o jogador no beco.
    if (c.tipo === "degrau-favela") continue;
    if (c.y1 <= peY + 0.45 || c.y0 >= peY + 1.65) continue;
    const dx = Math.max(Math.abs(x - c.x) - c.w / 2, 0);
    const dz = Math.max(Math.abs(z - c.z) - c.d / 2, 0);
    if (dx * dx + dz * dz < RAIO * RAIO) return false;
  }
  return true;
}

// Move deslizando nas paredes (subpassos + eixo a eixo) com STEP-UP:
// se o passo bate numa muretinha/degrau alcançável, sobe nele andando,
// sem precisar pular. Devolve também o y novo quando subiu um degrau.
export function moverComColisao(x, z, peY, dx, dz) {
  let y = peY;
  const dist = Math.hypot(dx, dz);
  const passos = Math.max(1, Math.ceil(dist / 0.07));
  const tentar = (nx, nz, sx, sz) => {
    if (posicaoLivre(nx, nz, y)) return true;
    // Amostra o apoio no centro e na borda do corpo (mureta de laje fica
    // na borda do raio antes de ficar sob o centro).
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

// Raio contra as caixas da favela: devolve o impacto mais perto ou null.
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

// Linha de visão livre entre dois pontos (robôs e dicas de mapa)?
export function visaoLivre(ax, ay, az, bx, by, bz) {
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  const dist = Math.hypot(dx, dy, dz);
  if (dist < 0.01) return true;
  const hit = raioPredio(ax, ay, az, dx / dist, dy / dist, dz / dist, dist);
  return !hit || hit.t >= dist - 0.45;
}

// Direção do olhar a partir de yaw/pitch (mesma convenção do prédio).
export function direcaoOlhar(yaw, pitch) {
  const cp = Math.cos(pitch);
  return { x: Math.sin(yaw) * cp, y: Math.sin(pitch), z: Math.cos(yaw) * cp };
}

// Nome da área pra HUD.
export function nomeArea(x, z, y) {
  const solo = alturaSolo(x, z);
  if (y > solo + 2.1) return "Laje";
  if (x >= PRACA.x1 && z >= PRACA.z1 && z <= PRACA.z2) return "Pracinha";
  if (z >= 12) {
    if (x > -15.5 && x < -8.5) return "Mercadinho";
    if (x > 4.8 && x < 10.5) return "Barzinho";
    return "Rua principal";
  }
  if (z < -16) return "Alto do morro";
  if (z < -9) return "Beco do alto";
  if (z < -2) return "Viela do meio";
  if (z < 5) return "Beco das flores";
  return "Escadaria da rua";
}

// ---------- Rede de caminho dos robôs (nós + arestas com visão livre) ----------
const NOS_BRUTOS = [];
// Rua principal e pracinha
for (const x of [-20, -12, -4, 4, 12, 20]) NOS_BRUTOS.push([x, 15.4, 0]);
for (const [x, z] of [[12.6, 11], [17, 9.2], [21.6, 11], [12.6, 4], [17, 5.4], [21.6, 4], [17, 7.2]])
  NOS_BRUTOS.push([x, z, 0]);
// Becos horizontais de cada nível + vielas verticais + escadarias
for (let i = 0; i < BANDAS.length; i++) {
  const banda = BANDAS[i];
  const zBeco = banda.z2 - 1.25;
  for (const x of [-20.4, -17, -11.5, -7, -2, 3, 8.6, 12.5, 17, 20.4]) {
    if (i < 2 && x >= PRACA.x1) continue; // ali é a pracinha
    NOS_BRUTOS.push([x, zBeco, banda.y]);
  }
  const zMeioCasas = (banda.z1 + banda.z2) / 2 + 0.4;
  for (const [bx1, bx2] of BECOS_X) {
    if (bx1 > 10 && i < 2) continue;
    NOS_BRUTOS.push([(bx1 + bx2) / 2, zMeioCasas, banda.y]);
  }
  // Nó no meio de cada escadaria pro robô subir degrau a degrau.
  const yBaixo = i === 0 ? 0 : BANDAS[i - 1].y;
  for (const [bx1, bx2] of BECOS_X) {
    if (bx1 > 10 && i === 0) continue;
    if (bx1 > 10 && i === 1) {
      NOS_BRUTOS.push([17, 3.8, 1.4]);
      continue;
    }
    NOS_BRUTOS.push([(bx1 + bx2) / 2, banda.z2, (yBaixo + banda.y) / 2]);
  }
}
NOS_BRUTOS.push([11.2, 9.7, 0.7]); // escada da praça
// Lajes com escada externa: topo da escada + centro da laje.
for (const c of CASAS) {
  if (!c.escadaLaje) continue;
  const e = c.escadaLaje;
  NOS_BRUTOS.push([e.x, e.zBase - 0.4, e.yBase]);
  for (const t of [0.25, 0.5, 0.75])
    NOS_BRUTOS.push([e.x, e.zBase + (e.zTopo - e.zBase) * t, e.yBase + (c.yLaje - e.yBase) * t]);
  NOS_BRUTOS.push([e.x, e.zTopo + 0.5, c.yLaje]);
  NOS_BRUTOS.push([c.x, c.z, c.yLaje]);
}
// Nó que caiu em cima de poste/caixa desliza pro ponto livre mais perto.
for (const n of NOS_BRUTOS) {
  if (posicaoLivre(n[0], n[1], n[2])) continue;
  let achou = false;
  for (let raio = 0.45; raio <= 2.2 && !achou; raio += 0.35) {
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
    if (dist > 11 || Math.abs(B.y - A.y) > 1.65) continue;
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

// Caminho mais curto (BFS) entre nós; devolve lista de índices ou null.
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
