// node --test
// Un lettore finto con la geometria di un viso vero davanti a un telefono: serve a non tornare indietro sui difetti già corretti.
import test from 'node:test';
import assert from 'node:assert/strict';
import { calibra, prevedi, Segnalibro } from '../sguardo.js';

const W = 390, H = 844, PPC = 60;      // px css, px per cm
function caso(seme) { let s = seme >>> 0; const r = () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32; return { r, g: () => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r()) }; }

/** Cosa misura la fotocamera se la persona guarda (gx, gy) con la testa in quella posa. */
function viso(gx, gy, { X = 0, Y = -4, Z = 32, yaw = 0, pitch = .12 } = {}, c, { chiusi = 0, rumore = 1 } = {}) {
  const ax = Math.atan((-(gx - W / 2) / PPC - X) / Z) - yaw, ay = Math.atan((gy / PPC + .6 + Y) / Z) - pitch;
  const n = () => c.g() * rumore;
  return { X, Y, Z, yaw: yaw + n() * .004, pitch: pitch + n() * .006, ix: .38 * ax + n() * .004, iy: .17 * ay + n() * .005, su: -.12 + .05 * ay + n() * .004, bx: -1.4 * ax + n() * .03, by: 1.3 * ay + n() * .04, chiusi: chiusi || .1 + .3 * Math.max(0, ay), apertura: .25 };
}
const RIGHE = [.08, .2, .32, .44, .56, .68, .8, .92];
function calibrazione(c, { fps = 30, ritardo = 150, falso = false } = {}) {
  const t0 = i => 700 + i * 2000, punto = t => { for (let i = 0; i < 8; i++) { const k = (t - t0(i)) / 1500; if (k >= 0 && k <= 1) return [(.08 + .84 * k) * W, RIGHE[i] * H]; } return null; };
  const campioni = [];
  let g = [W / 2, H / 2];
  for (let t = 0; t < 17000; t += 1000 / fps) { g = punto(t - ritardo) || g; const [x, y] = falso ? [c.r() * W, c.r() * H] : g; campioni.push({ t, f: viso(x, y, {}, c) }); }
  return calibra(campioni, punto, { W, H });
}
const pagina = (n, c) => Array.from({ length: n }, (_, i) => ({ top: 80 + i * 37, bot: 117 + i * 37, x0: 18, x1: i % 7 === 6 ? 90 + c.r() * 200 : 300 + c.r() * 70 }));

/** Legge la pagina. In «via» = [inizio, fine] ms guarda altrove. */
function leggi(M, righe, c, { ms = 40000, fps = 30, deriva = 60, via = [], posa = t => ({ yaw: .03 * Math.sin(t / 3000), pitch: .12 + .02 * Math.sin(t / 4100), Y: -4 + .4 * Math.sin(t / 5200) }) } = {}) {
  const S = new Segnalibro(M); S.lettore.impagina(righe); S.lettore.vai(0);
  let k = 0, x = 40, fine = 0, scroll = 0, ultimo = -1e9;
  const err = [], eventi = [];
  for (let t = 0; t < ms; t += 1000 / fps) {
    const lontano = t > via[0] && t < via[1];
    if (!lontano && t > fine) {
      x += 45 + c.r() * 40; if (x > righe[k].x1 - 10) { k++; x = 35 + c.r() * 25; }
      if (k >= righe.length) break;
      fine = t + 200 + c.g() * 40;
      if (righe[k].top - scroll > H * .7) { scroll = righe[k].top - 200; ultimo = t; }
    }
    const y = righe[k].top + 18 - scroll + deriva * Math.sin(t / 7000), ciglia = t % 4000 < 150;
    const f = lontano ? viso(-1700, 300, { ...posa(t), yaw: .4 }, c) : viso(x, y, posa(t), c, { chiusi: ciglia ? .95 : 0 });
    const ev = S.fotogramma({ t, f, scroll, vTop: 61, vBot: H, scorre: t - ultimo < 250 });
    if (ev) eventi.push({ ev, t, scarto: S.lettore.mostrata - k });
    if (!lontano && t > 1500) err.push(Math.abs(S.lettore.mostrata - k));
  }
  return { entro1: err.filter(e => e <= 1).length / err.length, medio: err.reduce((a, b) => a + b, 0) / err.length, eventi, S, k };
}

test('calibrare a testa ferma e poi muoverla di pochi gradi non manda lo sguardo fuori schermo', () => {
  const c = caso(1), M = calibrazione(c);
  assert.ok(!M.errore, JSON.stringify(M));
  for (const posa of [{ yaw: .05 }, { yaw: -.05 }, { pitch: .17 }, { pitch: .07 }, { Y: -5 }, { X: 1 }, { Z: 36 }]) {
    let ex = 0, ey = 0;
    for (let i = 0; i < 40; i++) { const [x, y] = prevedi(M, viso(195, 420, posa, c)); ex += (x - 195) / 40; ey += (y - 420) / 40; }
    assert.ok(Math.abs(ex) < 130 && Math.abs(ey) < 170, `${JSON.stringify(posa)}: ${ex | 0}, ${ey | 0}`);
  }
});
test('segue la lettura riga per riga anche se la stima verticale scivola', () => {
  for (const seme of [2, 3, 4]) { const c = caso(seme), r = leggi(calibrazione(c), pagina(60, c), c); assert.ok(r.entro1 > .85, `seme ${seme}: entro una riga ${r.entro1.toFixed(2)}, medio ${r.medio.toFixed(2)}`); assert.equal(r.eventi.length, 0, 'nessuna pausa mentre si legge'); }
});
test('funziona anche su un telefono lento, a 8 fotogrammi al secondo', () => {
  const c = caso(5), M = calibrazione(c, { fps: 8 }); assert.ok(!M.errore, JSON.stringify(M));
  const r = leggi(M, pagina(60, c), c, { fps: 8 }); assert.ok(r.entro1 > .8, r.entro1.toFixed(2));
});
test('guardando altrove mette il segno al punto giusto e riprende da solo', () => {
  for (const seme of [6, 7, 8]) {
    const c = caso(seme), r = leggi(calibrazione(c), pagina(60, c), c, { via: [15000, 19000], ms: 26000 });
    assert.deepEqual(r.eventi.map(e => e.ev), ['pausa', 'ripresa']);
    assert.ok(r.eventi[0].t < 16000 && Math.abs(r.eventi[0].scarto) <= 1, JSON.stringify(r.eventi));
  }
});
test('occhi chiusi a lungo o viso assente = pausa, un battito di ciglia no', () => {
  const c = caso(9), M = calibrazione(c), S = new Segnalibro(M); S.lettore.impagina(pagina(20, c)); S.lettore.vai(0);
  const passa = (da, a, f) => { let e = null; for (let t = da; t < a; t += 33) e = S.fotogramma({ t, f: f(), scroll: 0, vTop: 61, vBot: H, scorre: false }) || e; return e; };
  assert.equal(passa(0, 1000, () => viso(100, 100, {}, c)), null);
  assert.equal(passa(1000, 1300, () => viso(100, 100, {}, c, { chiusi: .95 })), null);
  assert.equal(passa(1300, 2000, () => viso(100, 100, {}, c)), null);
  assert.equal(passa(2000, 4500, () => viso(100, 100, {}, c, { chiusi: .95 })), 'pausa');
  assert.equal(passa(4500, 5500, () => viso(100, 100, {}, c)), 'ripresa');
  assert.equal(passa(5500, 6500, () => null), 'pausa');
});
test('il tocco sposta la lettura e corregge la stima', () => {
  const c = caso(10), M = calibrazione(c), S = new Segnalibro(M), R = pagina(20, c); S.lettore.impagina(R); S.lettore.vai(3);
  for (let t = 0; t < 500; t += 33) S.fotogramma({ t, f: viso(100, R[9].top + 118, {}, c), scroll: 0, vTop: 61, vBot: H });
  S.tocco(9, 100, 0); assert.equal(S.lettore.mostrata, 9);
  for (let t = 500; t < 1500; t += 33) S.fotogramma({ t, f: viso(100, R[9].top + 118, {}, c), scroll: 0, vTop: 61, vBot: H });
  assert.ok(Math.abs(S.lettore.mostrata - 9) <= 1);
});
test('la calibrazione rifiuta dati inutilizzabili invece di fingere che vada bene', () => {
  const c = caso(11);
  assert.equal(calibrazione(c, { falso: true }).errore, 'segnale');
  assert.equal(calibra(Array.from({ length: 300 }, (_, i) => ({ t: i * 33, f: null })), () => null, { W, H }).errore, 'viso');
});
