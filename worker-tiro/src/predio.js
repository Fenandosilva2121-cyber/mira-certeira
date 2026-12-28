// Prédio do Tiro no Prédio — mapa compartilhado entre cliente e servidor
// (cópia idêntica em worker-tiro/src/predio.js, igual ao labirinto.js).
// Coordenadas em metros: x leste, z sul, y altura dos pés. Dois andares
// (térreo y=0, superior y=3.4) ligados por duas escadas largas no lobby,
// com mezanino/balcão de vidro sobre o lobby e ponte no fundo.
// Tudo que colide e bloqueia tiro é uma CAIXA (AABB): {x,z,w,d,y0,y1,tipo}.

export const CENARIO = "predio";
export const ANDAR_Y = 3.4;
export const OLHO = 1.62;        // altura dos olhos acima dos pés
export const RAIO = 0.34;        // raio do corpo do jogador
export const LIMITE_X = 17.65;
export const LIMITE_Z = 11.65;
export const LIMITES = { x1: -18, x2: 18, z1: -12, z2: 12 };
export const ALTURA_MAXIMA = 7.6;

const CAIXAS = [];
function caixa(x, z, w, d, y0, y1, tipo) {
  CAIXAS.push({ x, z, w, d, y0, y1, tipo });
}

// Parede ao longo do eixo x (em z fixo), com portas {em, larg}.
function paredeH(z, x1, x2, base, { portas = [], tipo = "parede", altura = ANDAR_Y } = {}) {
  const cortes = [...portas].sort((a, b) => a.em - b.em);
  let atual = x1;
  for (const p of cortes) {
    const larg = p.larg || 1.7;
    if (p.em - larg / 2 > atual)
      caixa((atual + p.em - larg / 2) / 2, z, p.em - larg / 2 - atual, 0.35, base, base + altura, tipo);
    // Verga sobre a porta (não bloqueia o corpo, bloqueia tiro alto)
    caixa(p.em, z, larg, 0.35, base + 2.35, base + altura, tipo);
    atual = p.em + larg / 2;
  }
  if (x2 > atual) caixa((atual + x2) / 2, z, x2 - atual, 0.35, base, base + altura, tipo);
}
// Parede ao longo do eixo z (em x fixo), com portas {em, larg}.
function paredeV(x, z1, z2, base, { portas = [], tipo = "parede", altura = ANDAR_Y } = {}) {
  const cortes = [...portas].sort((a, b) => a.em - b.em);
  let atual = z1;
  for (const p of cortes) {
    const larg = p.larg || 1.7;
    if (p.em - larg / 2 > atual)
      caixa(x, (atual + p.em - larg / 2) / 2, 0.35, p.em - larg / 2 - atual, base, base + altura, tipo);
    caixa(x, p.em, 0.35, larg, base + 2.35, base + altura, tipo);
    atual = p.em + larg / 2;
  }
  if (z2 > atual) caixa(x, (atual + z2) / 2, 0.35, z2 - atual, base, base + altura, tipo);
}

// ---------- Casca do prédio: fachada de vidro com a cidade à noite ----------
caixa(0, -12.2, 36.8, 0.4, 0, 6.8, "janela");       // norte
caixa(0, 12.2, 36.8, 0.4, 0, 6.8, "janela");        // sul (entrada)
caixa(-18.2, 0, 0.4, 24.8, 0, 6.8, "janela");       // oeste
caixa(18.2, 0, 0.4, 24.8, 0, 6.8, "janela");        // leste
caixa(0, 0, 36.8, 24.8, 6.8, 7.15, "teto");         // laje do teto

// ---------- Laje do andar superior (com o vão do lobby e das escadas) ----------
export const LAJES = [
  [-18, 18, -12, -2],          // norte (salas + fundo do corredor)
  [-18, -6.2, -2, 2],          // corredor oeste
  [-3.6, 3.6, -2, 2],          // corredor central (sobre o núcleo)
  [6.2, 18, -2, 2],            // corredor leste
  [-6.2, -3.6, -2, -1],        // patamar da escada oeste
  [3.6, 6.2, -2, -1],          // patamar da escada leste
  [-18, -6, 2, 12],            // mezanino/salas oeste
  [6, 18, 2, 12],              // mezanino/salas leste
  [-6, 6, 9.6, 12],            // ponte sobre o lobby
];
for (const [x1, x2, z1, z2] of LAJES)
  caixa((x1 + x2) / 2, (z1 + z2) / 2, x2 - x1, z2 - z1, ANDAR_Y - 0.35, ANDAR_Y, "laje");

// ---------- Escadas (rampas largas no lobby, sobem pro norte) ----------
export const RAMPAS = [
  { x1: -6.2, x2: -3.6, zBase: 8, zTopo: -1 },
  { x1: 3.6, x2: 6.2, zBase: 8, zTopo: -1 },
];
export function alturaRampa(r, z) {
  const t = (r.zBase - z) / (r.zBase - r.zTopo);
  return Math.max(0, Math.min(1, t)) * ANDAR_Y;
}
for (const r of RAMPAS) {
  const xc = (r.x1 + r.x2) / 2, larg = r.x2 - r.x1;
  // Degraus visuais/físicos em segmentos (o chão suave vem de alturaChao)
  for (let i = 0; i < 12; i++) {
    const zSeg = r.zBase - (i + 0.5) * 0.75;
    const ySeg = alturaRampa(r, zSeg);
    caixa(xc, zSeg, larg, 0.78, ySeg - 0.28, ySeg + 0.02, "degrau");
    // Guarda-corpo de vidro dos dois lados, acompanhando a subida
    for (const lado of [r.x1 + 0.07, r.x2 - 0.07])
      caixa(lado, zSeg, 0.14, 0.78, ySeg, ySeg + 1.02, "grade");
    // Depósito fechado embaixo da escada onde ela já está alta
    if (ySeg > 1.35) caixa(xc, zSeg, larg - 0.2, 0.78, 0, ySeg - 0.3, "parede-cor");
  }
}

// ---------- Núcleo dos elevadores (bloco central) ----------
caixa(0, -1.25, 6, 3.5, 0, ANDAR_Y, "elevador");
caixa(0, -1, 6, 2, ANDAR_Y, ANDAR_Y * 2, "elevador"); // superior: recuado, libera o corredor

// ---------- Paredes do térreo ----------
paredeH(-5, -18, -4, 0, { portas: [{ em: -12 }] });                    // salas norte (oeste)
paredeH(-5, 2, 18, 0, { portas: [{ em: 11 }] });                       // salas norte (leste)
// Sala de reunião com parede de vidro e porta no meio do vidro
caixa(-2.85, -5, 2.3, 0.35, 0, ANDAR_Y, "vidro");
caixa(0.85, -5, 2.3, 0.35, 0, ANDAR_Y, "vidro");
caixa(-1, -5, 1.7, 0.35, 2.35, ANDAR_Y, "vidro");
paredeV(-7, -12, -5, 0, { portas: [{ em: -8.5 }] });
paredeV(5, -12, -5, 0, { portas: [{ em: -8.5 }] });
paredeV(-10.5, -3.5, 4, 0, { portas: [{ em: 0 }] });                   // arquivo
paredeH(-3.5, -18, -10.5, 0, { portas: [{ em: -14 }] });
paredeH(4, -18, -10.5, 0, { portas: [{ em: -14 }] });
paredeV(10.5, -3.5, 4, 0, { portas: [{ em: 0 }] });                    // copa
paredeH(-3.5, 10.5, 18, 0, { portas: [{ em: 14 }] });
paredeH(4, 10.5, 18, 0, { portas: [{ em: 14 }] });
paredeV(-6, 9.65, 12, 0, { portas: [{ em: 10.5 }] });                     // escritório SO (ao sul da escada)
paredeV(6, 9.65, 12, 0, { portas: [{ em: 10.5 }] });                      // sala de espera SE (ao sul da escada)
paredeH(4, -10.5, -6.4, 0);                                            // fecha o canto do arquivo
paredeH(4, 6.4, 10.5, 0);

// ---------- Paredes do andar superior ----------
const U = ANDAR_Y;
paredeH(-2, -18, -4, U, { portas: [{ em: -12 }, { em: -4.9, larg: 2.4 }] }); // -4.9 = topo da escada oeste
caixa(-2.65, -2, 1.9, 0.35, U, U + ANDAR_Y, "vidro");                  // reunião superior (recuo p/ porta da escada)
caixa(0.85, -2, 2.3, 0.35, U, U + ANDAR_Y, "vidro");
caixa(-1, -2, 1.7, 0.35, U + 2.35, U + ANDAR_Y, "vidro");
paredeH(-2, 2, 18, U, { portas: [{ em: 3.8 }, { em: 4.9, larg: 2.4 }, { em: 11 }] }); // 3.8 reunião, 4.9 topo da escada leste
paredeV(-7, -12, -2, U, { portas: [{ em: -7 }] });
paredeV(5, -12, -2, U, { portas: [{ em: -7 }] });
paredeV(-10.5, -2, 12, U, { portas: [{ em: 2 }, { em: 8 }] });         // sala oeste superior
paredeV(10.5, -2, 12, U, { portas: [{ em: 2 }, { em: 8 }] });          // sala leste superior

// ---------- Guarda-corpo de vidro do mezanino e da ponte ----------
caixa(0, 2, 7.2, 0.14, U, U + 1.05, "grade");                          // balcão sobre o lobby
caixa(-6, 8.8, 0.14, 1.6, U, U + 1.05, "grade");
caixa(6, 8.8, 0.14, 1.6, U, U + 1.05, "grade");
caixa(0, 9.6, 12, 0.14, U, U + 1.05, "grade");                         // ponte

// ---------- Pilares ----------
for (const [x, z] of [[-6.6, 2], [6.6, 2], [-6.6, 9.6], [6.6, 9.6],
                      [-16, -5], [16, -5], [-12, 4], [12, 4]]) {
  caixa(x, z, 0.65, 0.65, 0, ANDAR_Y, "pilar");
  caixa(x, z, 0.65, 0.65, U, U + ANDAR_Y, "pilar");
}

// ---------- Cobertura: móveis e objetos pra se esconder ----------
// Lobby: recepção, sofás, vasos, caixas
caixa(0, 8.6, 5.2, 1.1, 0, 1.12, "balcao");
caixa(-2.2, 5.2, 2.6, 1.0, 0, 0.85, "sofa");
caixa(2.2, 5.2, 2.6, 1.0, 0, 0.85, "sofa");
caixa(0, 2.6, 1.4, 1.4, 0, 0.62, "vaso");
caixa(-8.6, 10.8, 1.1, 1.1, 0, 0.95, "caixa");
caixa(-8.6, 10.8, 0.85, 0.85, 0.95, 1.75, "caixa");
caixa(8.6, 10.8, 1.1, 1.1, 0, 0.95, "caixa");
caixa(8.6, 9.5, 1.1, 1.1, 0, 0.95, "caixa");
// Sala de reunião: mesa comprida + caixas
caixa(-1, -8.6, 5.6, 1.7, 0, 0.82, "mesa");
caixa(3.6, -11, 1.1, 1.1, 0, 0.95, "caixa");
caixa(-5.6, -11, 1.1, 1.1, 0, 0.95, "caixa");
// Escritórios norte: fileiras de mesas
for (const cx of [-14.5, -11, 8.5, 12, 15.5]) {
  caixa(cx, -8.2, 2.2, 1.1, 0, 0.82, "mesa");
  caixa(cx, -10.6, 2.2, 1.1, 0, 0.82, "mesa");
}
caixa(-16.8, -6.2, 1.1, 1.1, 0, 0.95, "caixa");
caixa(16.8, -6.2, 1.1, 1.1, 0, 0.95, "caixa");
caixa(16.8, -6.2, 0.85, 0.85, 0.95, 1.75, "caixa");
// Arquivo: estantes altas (corredores de esconde-esconde)
for (const z of [-2.4, -0.4, 1.6]) caixa(-14.6, z, 5.6, 0.7, 0, 2.15, "estante");
caixa(-16.9, -4.2, 1.1, 1.1, 0, 0.95, "caixa");
// Copa: balcão, geladeira, mesas
caixa(16.9, -2.5, 1.6, 5.4, 0, 1.05, "balcao");
caixa(11.6, -2.6, 1.2, 1.2, 0, 1.95, "geladeira");
caixa(13.4, 1.6, 1.7, 1.7, 0, 0.82, "mesa");
caixa(16.4, 2.8, 1.7, 1.7, 0, 0.82, "mesa");
// Escritório SO / sala SE
for (const cx of [-15, -11.5, -8.2]) caixa(cx, 7.6, 2.2, 1.1, 0, 0.82, "mesa");
caixa(-16.8, 11, 1.1, 1.1, 0, 0.95, "caixa");
caixa(12, 8, 3.4, 1.1, 0, 0.85, "sofa");
caixa(12, 10.6, 3.4, 1.1, 0, 0.85, "sofa");
caixa(16.6, 6, 1.1, 1.1, 0, 0.95, "caixa");
caixa(16.6, 6, 0.85, 0.85, 0.95, 1.75, "caixa");
caixa(8, 6, 1.3, 1.3, 0, 0.62, "vaso");
// Corredores norte: vasos e caixas de cobertura
caixa(-8.8, -4.1, 1.2, 1.2, 0, 0.62, "vaso");
caixa(8.8, -4.1, 1.2, 1.2, 0, 0.62, "vaso");
caixa(-16.8, -4.1, 1.1, 1.1, 0, 0.95, "caixa");
caixa(16.8, -4.1, 1.1, 1.1, 0, 0.95, "caixa");

// Cobertura do andar superior
caixa(-1, -7.4, 5.6, 1.7, U, U + 0.82, "mesa");
for (const cx of [-14.5, -11, 8.5, 12, 15.5]) {
  caixa(cx, -6, 2.2, 1.1, U, U + 0.82, "mesa");
  caixa(cx, -9.4, 2.2, 1.1, U, U + 0.82, "mesa");
}
caixa(-16.8, -3.2, 1.1, 1.1, U, U + 0.95, "caixa");
caixa(16.8, -3.2, 1.1, 1.1, U, U + 0.95, "caixa");
caixa(16.8, -3.2, 0.85, 0.85, U + 0.95, U + 1.75, "caixa");
for (const z of [0.5, 4.5, 8.5]) caixa(-14.6, z, 5.6, 0.7, U, U + 2.15, "estante");
caixa(14.2, 5, 2.6, 1.0, U, U + 0.85, "sofa");
caixa(14.2, 9, 2.6, 1.0, U, U + 0.85, "sofa");
caixa(-8.2, 5.5, 1.2, 1.2, U, U + 0.62, "vaso");
caixa(8.2, 5.5, 1.2, 1.2, U, U + 0.62, "vaso");
caixa(-8.2, 11, 1.1, 1.1, U, U + 0.95, "caixa");
caixa(8.2, 11, 1.1, 1.1, U, U + 0.95, "caixa");
caixa(0, 11.5, 2.2, 0.9, U, U + 0.62, "vaso");       // vaso na ponte

export { CAIXAS };

// ---------- Nascimento (espalhado pelos dois andares) ----------
export const NASCIMENTOS = [
  { x: 0, z: 10.8, y: 0 }, { x: -14, z: -6.4, y: 0 }, { x: 14, z: -6.4, y: 0 },
  { x: -12.4, z: 0.6, y: 0 }, { x: 14.2, z: 0.4, y: 0 }, { x: -12, z: 10.8, y: 0 },
  { x: 12, z: 6.2, y: 0 }, { x: -1, z: -10.8, y: 0 },
  { x: 0, z: 1.15, y: U }, { x: -14, z: -4, y: U }, { x: 14, z: -4, y: U },
  { x: -8.2, z: 8.6, y: U }, { x: 8.2, z: 8.6, y: U }, { x: 3, z: 10.6, y: U },
  { x: -14.2, z: 6.5, y: U }, { x: 14.2, z: 7, y: U },
];

// ---------- Física: chão, colisão, raio ----------
const dentro = (x, z, x1, x2, z1, z2) => x >= x1 && x <= x2 && z >= z1 && z <= z2;

// Altura do chão sob (x,z) para quem está com os pés em peY: o apoio mais
// alto que dá pra alcançar com um degrau de até 0,68m (subir escada,
// muretinha de laje, vaso). Quem cai de cima pousa no apoio de baixo.
export const DEGRAU_MAX = 0.68;
export function alturaChao(x, z, peY) {
  let melhor = 0;
  const teto = peY + DEGRAU_MAX;
  for (const [x1, x2, z1, z2] of LAJES)
    if (dentro(x, z, x1, x2, z1, z2) && ANDAR_Y <= teto && ANDAR_Y > melhor)
      melhor = ANDAR_Y;
  for (const r of RAMPAS) {
    if (x >= r.x1 && x <= r.x2 && z >= r.zTopo - 0.4 && z <= r.zBase + 0.4) {
      const y = alturaRampa(r, z);
      if (y <= teto && y > melhor) melhor = y;
    }
  }
  for (const c of CAIXAS) {
    if (c.y1 <= teto && c.y1 > melhor && c.y1 > 0.05 &&
        dentro(x, z, c.x - c.w / 2, c.x + c.w / 2, c.z - c.d / 2, c.z + c.d / 2))
      melhor = c.y1;
  }
  return melhor;
}

// O corpo (círculo de raio RAIO, dos pés+0,45 até pés+1,65) cabe aqui?
export function posicaoLivre(x, z, peY) {
  if (Math.abs(x) > LIMITE_X || Math.abs(z) > LIMITE_Z) return false;
  for (const c of CAIXAS) {
    // Degrau de escada não bloqueia o corpo: quem manda no apoio é o
    // alturaChao (rampa suave). Sem isso, a caixa do degrau da frente
    // trava o jogador no meio da escadaria.
    if (c.tipo === "degrau") continue;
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

// Raio contra as caixas do prédio: devolve o impacto mais perto ou null.
export function raioPredio(ox, oy, oz, dx, dy, dz, maxDist = 80) {
  let melhorT = maxDist, melhorCaixa = null;
  for (const c of CAIXAS) {
    const minx = c.x - c.w / 2, maxx = c.x + c.w / 2;
    const miny = c.y0, maxy = c.y1;
    const minz = c.z - c.d / 2, maxz = c.z + c.d / 2;
    let t0 = 0, t1 = melhorT;
    // Método das lajes (slab) por eixo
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

// Direção do olhar a partir de yaw/pitch (convenção do Labirinto Online:
// frente = (sin yaw, cos yaw) no plano; pitch positivo olha pra cima).
export function direcaoOlhar(yaw, pitch) {
  const cp = Math.cos(pitch);
  return { x: Math.sin(yaw) * cp, y: Math.sin(pitch), z: Math.cos(yaw) * cp };
}

// Nome da área pra HUD ("Lobby", "Arquivo"…).
export function nomeArea(x, z, y) {
  const cima = y > 2.2;
  if (Math.abs(x) < 6.4 && z > 1.6 && z < 9.4 && !cima) return "Lobby";
  if (Math.abs(x) < 6 && z >= 9.4 && cima) return "Ponte";
  if (Math.abs(x) < 6.4 && z >= 8 && !cima) return "Recepção";
  if (z < -5 && !cima) return x < -7 ? "Escritório" : x > 5 ? "Escritório" : "Sala de reunião";
  if (z < -2 && cima) return x < -7 ? "Escritório" : x > 5 ? "Escritório" : "Sala de reunião";
  if (x < -10.5 && z >= -5 && z < 4 && !cima) return "Arquivo";
  if (x > 10.5 && z >= -5 && z < 4 && !cima) return "Copa";
  if (x < -6 && z >= 4 && !cima) return "Escritório";
  if (x > 6 && z >= 4 && !cima) return "Sala de espera";
  if (cima && Math.abs(x) >= 6 && z >= 2) return "Mezanino";
  if (cima) return "Corredor superior";
  if (Math.abs(x) > 3.4 && Math.abs(x) < 6.4 && z > -1.4 && z < 8.4) return "Escada";
  return "Corredor";
}

// ---------- Rede de caminho dos robôs (nós + arestas com visão livre) ----------
const NOS_BRUTOS = [
  // térreo: lobby e recepção
  [0, 10.6, 0], [0, 6.8, 0], [0, 3.8, 0], [-2.6, 1.2, 0], [2.6, 1.2, 0],
  [-8.4, 2.2, 0], [8.4, 2.2, 0], [-8.4, -2.2, 0], [8.4, -2.2, 0],
  // corredor norte e portas
  [-14, -4.1, 0], [-12, -4.1, 0], [-7.4, -4.1, 0], [-1, -4.1, 0], [7.4, -4.1, 0], [11, -4.1, 0], [14, -4.1, 0],
  [-12, -5.8, 0], [-1, -5.8, 0], [11, -5.8, 0],
  // salas norte
  [-12, -9.4, 0], [-14.8, -7, 0], [-1, -10.8, 0], [2.8, -7, 0],
  [11, -9.4, 0], [15, -7, 0],
  // arquivo / copa
  [-10.5, 0, 0], [-11.2, -2.9, 0], [-12.4, -1.4, 0], [-12.4, 0.6, 0],
  [-12.4, 2.6, 0], [-16.4, 0.6, 0], [-14, 4.8, 0],
  [10.5, 0, 0], [13.6, -2.4, 0], [14.8, 0.4, 0], [14, 4.8, 0], [14, -2.9, 0],
  // escritório SO / sala SE
  [-6, 10.5, 0], [-11, 10.4, 0], [-15, 6, 0], [-8.4, 6, 0],
  [6, 10.5, 0], [12, 9.3, 0], [15.4, 6.2, 0], [8.4, 7.8, 0],
  // escadas (oeste e leste)
  [-4.9, 7.4, 0.25], [-4.9, 4.6, 1.3], [-4.9, 1.8, 2.35], [-4.9, -0.6, 3.4],
  [4.9, 7.4, 0.25], [4.9, 4.6, 1.3], [4.9, 1.8, 2.35], [4.9, -0.6, 3.4],
  // andar superior: corredor e balcão
  [0, 0.9, U], [-8.4, 0.6, U], [8.4, 0.6, U], [-14, 2.5, U], [14, 0.6, U],
  [-12, -2.8, U], [-12, -1.2, U], [3.8, -2.8, U], [4.3, -1.2, U],
  [11, -2.8, U], [11.4, -1.2, U],
  [-12, -7.8, U], [-1, -10.6, U], [11, -7.8, U], [15, -3.4, U], [-15, -3.4, U],
  // mezaninos e salas laterais superiores
  [-8.2, 4, U], [-8.2, 8.6, U], [8.2, 4, U], [8.2, 8.6, U],
  [-10.5, 2, U], [-10.5, 8, U], [10.5, 2, U], [10.5, 8, U],
  [-12.8, 6.5, U], [-16.2, 6.5, U], [-16.2, 10.6, U], [-11.2, 10.6, U], [12.8, 6.5, U], [16.2, 10.6, U],
  [0, 10.4, U], [-4, 10.4, U], [4, 10.4, U],
];
export const NOS = NOS_BRUTOS.map(([x, z, y], i) => ({ i, x, z, y }));

export const ARESTAS = NOS.map(() => []);
for (let a = 0; a < NOS.length; a++) {
  for (let b = a + 1; b < NOS.length; b++) {
    const A = NOS[a], B = NOS[b];
    const dist = Math.hypot(B.x - A.x, B.z - A.z);
    if (dist > 10.5 || Math.abs(B.y - A.y) > 1.35) continue;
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
