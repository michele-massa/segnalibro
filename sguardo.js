/* Motore del segnalibro: dal viso alla riga che si sta leggendo.
 *
 * La stima del punto guardato con una fotocamera frontale sbaglia di 1-2 righe anche in condizioni
 * ideali, quindi «la riga più vicina allo sguardo» non basta. Qui si fa in tre passi:
 *   1. caratteristiche(): posizione e angolo della testa e degli occhi, in grandezze fisiche;
 *   2. calibra(): regressione che parte da valori plausibili. Durante la calibrazione la testa è quasi
 *      ferma, quindi i dati non dicono quanto pesa il suo movimento: senza un valore di partenza il
 *      peso sarebbe casuale e bastano pochi gradi per spostare la stima di uno schermo intero;
 *   3. Lettore: conosce l'impaginazione e come si legge (avanti nella riga, ritorno a capo, qualche
 *      passo indietro) e tiene conto che la stima verticale scivola lentamente nel tempo.
 *
 * Nessuna dipendenza e nessun accesso alla pagina: si prova con `node --test`.
 */

/* ---------- 1. caratteristiche del viso ---------- */
const occhio = (L, asp, iride, a, b, su, giu) => {
  const P = i => [L[i].x * asp, L[i].y], A = P(a), B = P(b), I = P(iride);
  const m = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2];
  let u = [B[0] - A[0], B[1] - A[1]];
  const w = Math.hypot(u[0], u[1]) || 1e-6;
  u = [u[0] / w, u[1] / w];
  const lungo = p => ((p[0] - m[0]) * u[0] + (p[1] - m[1]) * u[1]) / w;
  const sotto = p => (-(p[0] - m[0]) * u[1] + (p[1] - m[1]) * u[0]) / w;
  return { x: lungo(I), y: sotto(I), su: sotto(P(su)), apertura: sotto(P(giu)) - sotto(P(su)) };
};

/** res = risultato di FaceLandmarker, asp = larghezza/altezza del video. null se non c'è un viso utilizzabile. */
export function caratteristiche(res, asp = 1) {
  // se c'è qualcuno accanto, chi legge è il viso più grande
  const occhi = L => Math.hypot((L[263].x - L[33].x) * asp, L[263].y - L[33].y), visi = res?.faceLandmarks || [];
  const i = visi.reduce((m, L, k) => (occhi(L) > occhi(visi[m]) ? k : m), 0);
  const L = visi[i], m = res?.facialTransformationMatrixes?.[i]?.data;
  if (!L || !m) return null;
  const b = {};
  for (const c of res.faceBlendshapes?.[i]?.categories || []) b[c.categoryName] = c.score;
  const g = k => b[k] || 0;
  const s = occhio(L, asp, 468, 33, 133, 159, 145), d = occhio(L, asp, 473, 362, 263, 386, 374);
  const f = {
    X: m[12], Y: m[13], Z: -m[14],
    yaw: Math.atan2(m[8], m[10]), pitch: Math.asin(Math.max(-1, Math.min(1, -m[9]))),
    ix: (s.x + d.x) / 2, iy: (s.y + d.y) / 2, su: (s.su + d.su) / 2,
    bx: (g('eyeLookInLeft') - g('eyeLookOutLeft') + g('eyeLookOutRight') - g('eyeLookInRight')) / 2,
    by: (g('eyeLookDownLeft') + g('eyeLookDownRight') - g('eyeLookUpLeft') - g('eyeLookUpRight')) / 2,
    chiusi: (g('eyeBlinkLeft') + g('eyeBlinkRight')) / 2,
    apertura: (s.apertura + d.apertura) / 2,
  };
  return Object.values(f).every(Number.isFinite) && f.Z > 1 ? f : null;
}

/* ---------- 2. calibrazione ---------- */
// Colonne e valori di partenza in px css per cm (a 60 px/cm, la densità tipica di un telefono).
// Le deviazioni dicono quanto la calibrazione può scostarsene: poco per la testa (geometria), molto per gli occhi.
const COL = [
  f => [-f.X, f.Z * Math.tan(-f.yaw), f.Z * f.ix, f.Z * f.bx, f.Z * f.iy],
  f => [-f.Y, f.Z * Math.tan(f.pitch), f.Z * f.iy, f.Z * f.by, f.Z * f.su],
];
const PRIMA = [
  { m: [8, 55, -160, 0, 0], sd: [10, 8, 50, 12, 20] },
  { m: [35, 45, 350, 0, -60], sd: [12, 10, 120, 15, 50] },
];

function risolvi(A, b) {
  const n = b.length;
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
    [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]];
    for (let r = i + 1; r < n; r++) {
      const f = A[r][i] / (A[i][i] || 1e-12);
      for (let c = i; c < n; c++) A[r][c] -= f * A[i][c];
      b[r] -= f * b[i];
    }
  }
  const x = Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = b[i];
    for (let c = i + 1; c < n; c++) s -= A[i][c] * x[c];
    x[i] = s / (A[i][i] || 1e-12);
  }
  return x;
}
/* Regressione con valori di partenza. peso = 1/varianza di ogni campione, già corretto per il fatto che
 * fotogrammi vicini si somigliano e quindi contano meno di campioni indipendenti. */
function regressione(C, Y, prima, scala, peso) {
  const k = prima.m.length, n = C.length, pm = prima.m.map(v => v * scala);
  const mu = Array(k).fill(0);
  C.forEach(r => r.forEach((v, j) => (mu[j] += v / n)));
  const R = Y.map((y, i) => y - C[i].reduce((a, v, j) => a + pm[j] * (v - mu[j]), 0));
  const my = R.reduce((a, v) => a + v, 0) / n;
  const A = Array.from({ length: k }, () => Array(k).fill(0)), b = Array(k).fill(0);
  C.forEach((r, i) => {
    for (let p = 0; p < k; p++) {
      const zp = r[p] - mu[p];
      b[p] += peso * zp * (R[i] - my);
      for (let q = 0; q < k; q++) A[p][q] += peso * zp * (r[q] - mu[q]);
    }
  });
  for (let p = 0; p < k; p++) A[p][p] += 1 / (prima.sd[p] * scala) ** 2;
  const w = risolvi(A, b).map((v, j) => v + pm[j]);
  return { w, c: my - w.reduce((a, v, j) => a + v * mu[j], 0) };
}
const applica = (mod, r) => r.reduce((a, v, j) => a + v * mod.w[j], mod.c);
const media = v => v.reduce((a, x) => a + x, 0) / (v.length || 1);
export const quantile = (v, q) => { const s = [...v].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))] ?? 0; };

/** Punto dello schermo (px css) previsto dal modello. */
export const prevedi = (M, f) => [applica(M.x, COL[0](f)), applica(M.y, COL[1](f))];

/**
 * campioni: [{t, f}] con f da caratteristiche(); punto(t): dove stava il pallino all'istante t, [x, y, riga] o null.
 * Restituisce il modello oppure {errore}.
 */
export function calibra(campioni, punto, { W, H, scala = 1 }) {
  const visti = campioni.filter(c => c.f);
  if (visti.length < 40 || visti.length < campioni.length * .6) return { errore: 'viso' };
  // Guardando in basso le palpebre scendono: «occhi chiusi» va deciso rispetto a questa persona, non con una soglia fissa.
  const soglia = Math.max(.45, Math.min(.85, quantile(visti.map(c => c.f.chiusi), .8) + .25));
  const buoni = visti.filter(c => c.f.chiusi < soglia);
  const passi = buoni.slice(1).map((c, i) => c.t - buoni[i].t), dt = Math.min(250, quantile(passi, .5) || 33);
  const abbina = rit => buoni.map(c => ({ f: c.f, p: punto(c.t - rit) })).filter(c => c.p);
  const errori = (S, mod, k) => S.map(s => applica(mod, COL[k](s.f)) - s.p[k]);
  const stima = (S, k) => {
    let T = S, mod, sig = 50;
    for (let giro = 0; giro < 4; giro++) {
      mod = regressione(T.map(s => COL[k](s.f)), T.map(s => s.p[k]), PRIMA[k], scala, Math.min(1, dt / 250) / sig ** 2);
      const e = errori(S, mod, k).map(Math.abs), m = quantile(e, .5) * 1.48;
      sig = Math.max(12, Math.min(80, m));
      const nuovi = S.filter((s, i) => e[i] <= Math.max(20, 2.5 * m));   // scarta i momenti in cui gli occhi non seguivano il pallino
      if (nuovi.length < S.length * .5) break;
      T = nuovi;
    }
    return mod;
  };
  // Il ritardo fra occhio, fotocamera ed elaborazione cambia da telefono a telefono: lo si misura.
  let rit = 180, best = 1e9;
  for (let r = 60; r <= 420; r += 30) {
    const S = abbina(r);
    if (S.length < 40) continue;
    const e = quantile(errori(S, stima(S, 0), 0).map(Math.abs), .6);
    if (e < best) { best = e; rit = r; }
  }
  const S = abbina(rit);
  if (S.length < 40) return { errore: 'viso' };
  const M = { x: stima(S, 0), y: stima(S, 1), rit, soglia, W, H };
  // Quanto sbaglia davvero: ogni riga è prevista da un modello che non l'ha vista.
  const righe = [...new Set(S.map(s => s.p[1]))], ey = [], jit = [];
  for (const r of righe) {
    const dentro = S.filter(s => s.p[1] === r), fuori = S.filter(s => s.p[1] !== r);
    if (dentro.length < 3 || fuori.length < 30) continue;
    const e = errori(dentro, stima(fuori, 1), 1), m = quantile(e, .5);
    ey.push(m); jit.push(...e.map(v => Math.abs(v - m)));
  }
  M.errY = Math.sqrt(media(ey.map(e => e * e)));      // scostamento tipico di una riga intera
  M.jitY = quantile(jit, .5) * 1.48;                  // tremolio dentro la riga
  // La regressione restringe l'escursione: qui si misura cosa risponde il modello per un punto noto.
  M.ox = risposta(S.map(s => s.p[0]), S.map(s => applica(M.x, COL[0](s.f))));
  M.oy = risposta(S.map(s => s.p[1]), S.map(s => applica(M.y, COL[1](s.f))));
  M.testa = { yaw: quantile(S.map(s => s.f.yaw), .5), pitch: quantile(S.map(s => s.f.pitch), .5) };
  // Se la stima non segue il pallino né in orizzontale né in verticale, usarla sarebbe peggio che niente.
  if (M.ox.r < .5 || M.oy.r < .5) return { errore: 'segnale', rx: M.ox.r, ry: M.oy.r };
  return M;
}
function risposta(vero, detto) {
  const mv = media(vero), md = media(detto);
  let svv = 0, svd = 0, sdd = 0;
  vero.forEach((v, i) => { svv += (v - mv) ** 2; svd += (v - mv) * (detto[i] - md); sdd += (detto[i] - md) ** 2; });
  const g = Math.max(.3, svd / (svv || 1)), a = md - g * mv;
  return { a, g, s: Math.sqrt(media(vero.map((v, i) => (detto[i] - a - g * v) ** 2))), r: svd / Math.sqrt(svv * sdd || 1) };
}

/* ---------- 3. lettura ---------- */
const K = {
  tx: .21, ty: 1.2,          // secondi fra due osservazioni indipendenti
  sx: .7, sy: 2,             // quanto allargare il tremolio misurato in calibrazione
  minx: 32, miny: 20, minb: 60, tb: 6, kb: 1.5,
  ind: .25, riga: .02, salto: .01,   // passi indietro, cambi di riga, salti altrove: volte al secondo
  tdx: 7, tdy: 60, lim: 9,
  capo: 1.1, ist: 1.24, rip: .5, vel: 7,
};
const PASSI = [[1, .4], [2, .4], [3, .2]];   // salti in avanti, in celle

/**
 * Filtro bayesiano su «a che punto della pagina sono gli occhi» insieme a «di quanto la stima verticale è fuori».
 * righe: [{top, bot, x0, x1}] in px di pagina, in ordine di lettura.
 */
export class Lettore {
  constructor(M, k = {}) {
    this.M = M; this.k = k = { ...K, ...k };
    this.vel = k.vel;                              // celle al secondo, si adatta a chi legge
    this.dx = 0; this.dy = 0;                    // scostamenti appresi
    this.sx = Math.max(k.minx, k.sx * M.ox.s);
    this.sy = Math.max(k.miny, k.sy * M.jitY);        // tremolio
    this.sb = Math.hypot(k.kb * M.errY, k.minb);            // quanto può essere fuori, piano piano, la stima verticale
    this.righe = []; this.P = null;
  }

  impagina(righe) {
    const dove = this.P ? this.punto() : null;
    this.righe = righe;
    this.alt = quantile(righe.map(r => r.bot - r.top), .5) || 30;
    const passo = this.alt = righe.length > 1 ? Math.max(12, quantile(righe.slice(1).map((r, i) => r.top - righe[i].top), .3)) : this.alt;
    this.cw = Math.max(18, passo * .85);         // larghezza di una cella: 3-4 lettere
    this.da = []; this.xc = []; this.rc = [];
    righe.forEach((r, k) => {
      const n = Math.max(1, Math.round((r.x1 - r.x0) / this.cw));
      this.da.push(this.xc.length);
      for (let c = 0; c < n; c++) { this.xc.push(r.x0 + (c + .5) * (r.x1 - r.x0) / n); this.rc.push(k); }
    });
    this.da.push(this.xc.length);
    const nb = Math.max(3, Math.ceil(2.4 * this.sb / (passo * .5)));
    this.nb = 2 * nb + 1; this.pb = passo * .5;
    this.b = Array.from({ length: this.nb }, (_, i) => (i - nb) * this.pb);
    if (dove) this.vai(dove.riga);
  }

  /** Mette la lettura su una riga. forza: quanto è sicuro (1 = l'ha detto l'utente). */
  vai(riga, x = null, forza = .9) {
    if (!this.righe.length) return;
    riga = Math.max(0, Math.min(this.righe.length - 1, riga));
    this.w0 = Math.max(0, riga - 8); this.w1 = Math.min(this.righe.length, riga + 9);
    this.u0 = this.da[this.w0]; this.u1 = this.da[this.w1];
    const U = this.u1 - this.u0, q = new Float64Array(U), a = this.da[riga] - this.u0, n = this.da[riga + 1] - this.da[riga];
    for (let u = 0; u < U; u++) {
      const d = this.rc[u + this.u0] - riga;
      let p = Math.abs(d) <= 3 ? (1 - forza) / (7 * n) : 1e-6;
      if (d === 0) p += x === null ? forza * Math.exp(-(u - a) / 1.5) / 2 : forza * Math.exp(-(((this.xc[u + this.u0] - x) / (1.5 * this.cw)) ** 2));
      q[u] = p;
    }
    const B = this.pesiB();
    this.P = new Float64Array(U * this.nb);
    for (let u = 0; u < U; u++) for (let j = 0; j < this.nb; j++) this.P[u * this.nb + j] = q[u] * B[j];
    this.norma(); this.mostrata = riga; this.riassumi();
  }
  pesiB() { const v = this.b.map(b => Math.exp(-.5 * (b / this.sb) ** 2)), s = v.reduce((a, x) => a + x, 0); return v.map(x => x / s); }
  norma() { let s = 0; for (const p of this.P) s += p; if (!(s > 0)) return false; for (let i = 0; i < this.P.length; i++) this.P[i] /= s; return true; }

  /** L'utente ha toccato la riga dove sta leggendo: si riparte da lì e si impara di quanto la stima era fuori. */
  tocco(riga, x, gaze, scroll) {
    if (gaze) {
      const r = this.righe[riga], y = (r.top + r.bot) / 2 - scroll;
      this.dy += .8 * (gaze[1] - this.M.oy.a - this.M.oy.g * y - this.dy);
      const m = 4 * this.sb; this.dy = Math.max(-m, Math.min(m, this.dy));
    }
    this.vai(riga, x, .97);
  }

  finestra(v0, v1) {      // righe da considerare: quelle visibili più quelle attorno alla posizione attuale
    const r = this.mostrata;
    let a = Math.max(0, Math.min(v0 - 2, r - 3)), b = Math.min(this.righe.length, Math.max(v1 + 3, r + 4));
    if (b - a > 70) { a = Math.max(0, v0 - 2); b = Math.min(this.righe.length, v1 + 3); }
    if (a === this.w0 && b === this.w1) return;
    const u0 = this.da[a], u1 = this.da[b], N = new Float64Array((u1 - u0) * this.nb);
    const da = Math.max(u0, this.u0), al = Math.min(u1, this.u1);
    for (let u = da; u < al; u++) for (let j = 0; j < this.nb; j++) N[(u - u0) * this.nb + j] = this.P[(u - this.u0) * this.nb + j];
    this.w0 = a; this.w1 = b; this.u0 = u0; this.u1 = u1; this.P = N;
    if (!this.norma()) { const B = this.pesiB(); for (let u = 0; u < u1 - u0; u++) for (let j = 0; j < this.nb; j++) N[u * this.nb + j] = B[j]; this.norma(); }
  }

  /** Un fotogramma: gaze = [x, y] previsti dal modello, dt in secondi, scroll e finestra visibile in px. */
  passo(gaze, dt, scroll, vTop, vBot) {
    if (!this.P) return;
    dt = Math.min(dt, .5);
    let v0 = this.righe.length, v1 = 0;
    this.righe.forEach((r, k) => { const c = (r.top + r.bot) / 2 - scroll; if (c > vTop && c < vBot) { if (k < v0) v0 = k; v1 = k + 1; } });
    if (v0 >= v1) return;
    this.finestra(v0, v1);
    const prima = this.mediaU, n = Math.max(1, Math.ceil(dt * this.vel / .7));
    for (let i = 0; i < n; i++) this.avanza(dt / n, v0, v1);
    if (gaze) this.osserva(gaze, dt, scroll, v0, v1);
    this.riassumi();
    // velocità di lettura, solo dove il movimento è quello di una lettura
    const d = (this.mediaU - prima) / dt;
    if (gaze && Number.isFinite(d) && Math.abs(d) < 40) { this.vel += (Math.max(-5, Math.min(25, d)) - this.vel) * dt / 25; this.vel = Math.max(4, Math.min(14, this.vel)); }
  }

  avanza(dt, v0, v1) {
    const { P, nb, u0, u1, da, rc } = this, U = u1 - u0, N = new Float64Array(P.length);
    const avanti = this.vel / 1.8 * dt, indietro = this.k.ind * dt, riga = this.k.riga * dt, salto = this.k.salto * dt;
    let tot = 0;
    const inizi = new Float64Array(nb);
    const metti = (u, j0, f) => { if (u < 0 || u >= U) return; const a = u * nb; for (let j = 0; j < nb; j++) N[a + j] += P[j0 + j] * f; };
    for (let u = 0; u < U; u++) {
      const j0 = u * nb, k = rc[u + u0], fine = da[k + 1] - u0, prox = k + 1 < this.w1 ? fine : -1, rest = fine - u;
      for (let j = 0; j < nb; j++) inizi[j] += P[j0 + j];
      metti(u, j0, 1 - avanti - indietro - riga - salto);
      // chi legge spesso va a capo prima di fissare le ultime lettere
      const capo = prox >= 0 && rest <= 3 ? Math.min(.95, [0, .75, .45, .2][rest] * this.k.capo) : 0;
      if (capo) { metti(prox, j0, avanti * capo * .6); metti(prox + 1, j0, avanti * capo * .4); }
      for (const [s, p] of PASSI) metti(Math.min(u + s, prox >= 0 ? U - 1 : fine - 1), j0, avanti * (1 - capo) * p);
      metti(Math.max(0, u - 1), j0, indietro * .5); metti(Math.max(0, u - 3), j0, indietro * .5);
      for (const [s, p] of [[-2, .15], [-1, .35], [0, .2], [2, .2], [3, .1]]) { const q = k + s; metti(q >= this.w0 && q < this.w1 ? da[q] - u0 : u, j0, riga * p); }
    }
    const q = salto / (v1 - v0);
    for (let k = v0; k < v1; k++) { const a = (da[k] - u0) * nb; for (let j = 0; j < nb; j++) N[a + j] += inizi[j] * q; }
    // la stima verticale scivola piano e tende a tornare verso zero
    const d = Math.min(.24, 2 * this.sb ** 2 / this.k.tb * dt / (2 * this.pb ** 2)), B = this.b, s2 = this.sb ** 2;
    for (let u = 0; u < U; u++) {
      const a = u * nb; let pr = N[a];
      for (let j = 0; j < nb; j++) {
        const qui = N[a + j], dopo = j + 1 < nb ? N[a + j + 1] : 0, kb = B[j] * this.pb / (2 * s2);
        let v = qui * (1 - 2 * d) + (j ? pr * d * (1 - (B[j - 1] * this.pb) / (2 * s2)) : qui * d * (1 + kb)) + (j + 1 < nb ? dopo * d * (1 + (B[j + 1] * this.pb) / (2 * s2)) : qui * d * (1 - kb));
        pr = qui; P[a + j] = v > 0 ? v : 0; tot += P[a + j];
      }
    }
    if (tot > 0) for (let i = 0; i < P.length; i++) P[i] /= tot;
  }

  osserva([gx, gy], dt, scroll, v0, v1) {
    const { P, nb, u0, u1, M } = this, ax = Math.min(1, dt / this.k.tx), ay = Math.min(1, dt / this.k.ty);
    const lim = z => Math.min(z * z, this.k.lim);
    for (let k = this.w0; k < this.w1; k++) {
      const r = this.righe[k], y = M.oy.a + M.oy.g * ((r.top + r.bot) / 2 - scroll) + this.dy, vis = k >= v0 && k < v1 ? 0 : -6 * Math.min(1, dt / .3);
      const ly = this.b.map(b => Math.exp(-.5 * ay * lim((gy - y - b) / this.sy) + vis));
      for (let u = this.da[k] - u0; u < this.da[k + 1] - u0; u++) {
        const lx = Math.exp(-.5 * ax * lim((gx - this.dx - M.ox.a - M.ox.g * this.xc[u + u0]) / this.sx));
        for (let j = 0; j < nb; j++) P[u * nb + j] *= lx * ly[j];
      }
    }
    if (!this.norma()) { this.vai(this.mostrata, null, .5); return; }
    // scostamento orizzontale e verticale di lungo periodo
    let mx = 0, mb = 0;
    for (let u = 0; u < u1 - u0; u++) for (let j = 0; j < nb; j++) { const p = P[u * nb + j]; mx += p * this.xc[u + u0]; mb += p * this.b[j]; }
    const ex = gx - this.dx - M.ox.a - M.ox.g * mx;
    this.dx += Math.max(-150, Math.min(150, ex)) * dt / this.k.tdx;
    this.dy += mb * dt / this.k.tdy;
  }

  riassumi() {
    const { P, nb, u0, u1 } = this, L = new Float64Array(this.w1 - this.w0);
    let mu = 0;
    this.cella = new Float64Array(u1 - u0);
    for (let u = 0; u < u1 - u0; u++) { let s = 0; for (let j = 0; j < nb; j++) s += P[u * nb + j]; this.cella[u] = s; L[this.rc[u + u0] - this.w0] += s; mu += s * (u + u0); }
    this.mediaU = mu; this.pRiga = L;
    let m = 0;
    for (let k = 1; k < L.length; k++) if (L[k] > L[m]) m = k;
    m += this.w0;
    const ora = L[this.mostrata - this.w0] || 0, nuova = L[m - this.w0];
    // si cambia riga solo quando la nuova è chiaramente più probabile: niente sfarfallio
    if (m !== this.mostrata && nuova > ora * this.k.ist + .04) this.mostrata = m;
  }

  /** Senza più immagini da aspettare non serve prudenza: il segno va sulla riga più probabile. */
  fissa() { const L = this.pRiga; let m = 0; for (let k = 1; k < L.length; k++) if (L[k] > L[m]) m = k; this.mostrata = m + this.w0; }
  /** Dopo una pausa: metà «dall'inizio della riga segnata», metà «da dove si pensava fosse». */
  riparti() {
    const o = this.copia(), f = this.k.rip;
    this.vai(this.mostrata, null, .9);
    for (let u = Math.max(o.u0, this.u0); u < Math.min(o.u1, this.u1); u++) for (let j = 0; j < this.nb; j++) {
      const i = (u - this.u0) * this.nb + j; this.P[i] = f * this.P[i] + (1 - f) * o.P[(u - o.u0) * this.nb + j];
    }
    this.norma(); this.riassumi();
  }

  punto() { return { riga: this.mostrata, p: this.pRiga?.[this.mostrata - this.w0] || 0 }; }
  copia() { return { P: this.P.slice(), w0: this.w0, w1: this.w1, u0: this.u0, u1: this.u1, mostrata: this.mostrata }; }
  ripristina(c) { Object.assign(this, c, { P: c.P.slice() }); this.riassumi(); }
}

/* ---------- segnalibro: attenzione, pausa e ripresa ---------- */
const PAUSA = 600, RIPRESA = 400, CHIUSI = 1500, INDIETRO = 200;

/** Riceve i fotogrammi e decide quando mettere il segno e quando riprendere. */
export class Segnalibro {
  constructor(M, k) {
    this.M = M; this.lettore = new Lettore(M, k);
    this.testa = { ...M.testa };                 // posizione normale della testa, segue piano la postura
    this.stato = 'leggo'; this.gaze = null; this.storia = [];
    this.t = null; this.via = 0; this.qui = 0; this.chiusiDa = 0;
  }

  /** f = caratteristiche() o null se non c'è un viso. scorre = l'utente sta scorrendo la pagina. Restituisce 'pausa', 'ripresa' o null. */
  fotogramma({ t, f, scroll, vTop, vBot, scorre }) {
    const dt = this.t === null ? .033 : (t - this.t) / 1000, L = this.lettore;
    this.t = t;
    let vede = false, chiusi = false;
    this.gaze = null;
    if (f && f.chiusi >= this.M.soglia) { chiusi = true; this.chiusiDa ||= t; } else this.chiusiDa = 0;
    if (f && !chiusi) {
      const g = this.gaze = prevedi(this.M, f);
      vede = Math.abs(f.yaw - this.testa.yaw) < .3 && Math.abs(f.pitch - this.testa.pitch) < .3 && this.dentro(g);
    }
    // un battito di ciglia non è né guardare né distogliere lo sguardo
    if (!chiusi || t - this.chiusiDa > CHIUSI) {
      if (vede) { this.via = 0; this.qui ||= t; } else { this.qui = 0; this.via ||= t; }
    }
    if (this.stato === 'leggo') {
      if (this.via && t - this.via > PAUSA) { this.pausa(this.via); return 'pausa'; }
      if (!this.via) {
        if (vede) { const a = Math.min(1, dt / 20); this.testa.yaw += (f.yaw - this.testa.yaw) * a; this.testa.pitch += (f.pitch - this.testa.pitch) * a; }
        L.passo(vede && !scorre ? this.gaze : null, dt, scroll, vTop, vBot);
        if (!this.storia.length || t - this.storia.at(-1).t >= 100) { this.storia.push({ t, c: L.copia() }); if (this.storia.length > 25) this.storia.shift(); }
      }
    } else if (this.qui && t - this.qui > RIPRESA) { this.riprendi(); return 'ripresa'; }
    return null;
  }

  /** Punto dello schermo guardato, corretto con gli scostamenti appresi. */
  sguardo([x, y] = this.gaze) { const { M, lettore: L } = this; return [(x - L.dx - M.ox.a) / M.ox.g, (y - L.dy - M.oy.a) / M.oy.g]; }
  dentro(g) {
    const { M, lettore: L } = this, [px, py] = this.sguardo(g);
    const mx = Math.max(.45 * M.W, 4 * L.sx), my = Math.max(.35 * M.H, 3 * L.sb);
    return px > -mx && px < M.W + mx && py > -my && py < M.H + my;
  }

  /** Mette il segno dov'era la lettura poco prima dell'istante dato: gli ultimi sguardi se ne stavano già andando. */
  pausa(quando = this.t) {
    if (this.stato !== 'leggo') return;
    const s = this.storia.findLast(s => s.t <= quando - INDIETRO) || this.storia[0];
    if (s) { this.lettore.ripristina(s.c); this.lettore.fissa(); }
    this.stato = 'pausa'; this.storia = []; this.qui = 0;
  }
  /** Si riprende dal segno, che la pagina mostra: gli occhi ripartono da lì o da dove il lettore ricorda. */
  riprendi() { this.stato = 'leggo'; this.via = 0; this.storia = []; this.lettore.riparti(); }
  tocco(riga, x, scroll) { this.lettore.tocco(riga, x, this.gaze, scroll); this.stato = 'leggo'; this.storia = []; this.via = 0; }
}
