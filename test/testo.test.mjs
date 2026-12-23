import test from 'node:test';
import assert from 'node:assert/strict';
import { FONTI, scarica, impronta, nuovo, segnaVisto, titolo, durata } from '../testo.js';

const finta = risposte => { const viste = []; const f = async url => { viste.push(url); const r = risposte[viste.length - 1]; if (r instanceof Error) throw r; return new Response(r[1], { status: r[0] }); }; f.viste = viste; return f; };

test('prende il testo dalla fonte sempre aggiornata', async () => {
  const f = finta([[200, '\nPerché no?\n\nSì.\n']]);
  assert.deepEqual(await scarica(f), { text: 'Perché no?\n\nSì.', fresca: true });
  assert.equal(f.viste.length, 1);
});
test('oltre il limite di richieste o senza risposta passa all’altra fonte', async () => {
  for (const guasto of [[403, 'limite'], new Error('rete')]) {
    const f = finta([guasto, [200, 'ciao']]);
    assert.deepEqual(await scarica(f), { text: 'ciao', fresca: false });
    assert.equal(f.viste[1], FONTI[1].url);
  }
});
test('file mancante, vuoto o rete assente: niente', async () => {
  assert.equal(await scarica(finta([[404, '']])), null);
  assert.equal(await scarica(finta([[200, ' \n']])), null);
  assert.equal(await scarica(finta([new Error('x'), new Error('x')])), null);
});
test('una fonte che non risponde viene abbandonata', async () => {
  let n = 0;
  const f = (u, { signal }) => n++ ? Promise.resolve(new Response('ok')) : new Promise((_, no) => signal.addEventListener('abort', () => no(new Error('stop'))));
  assert.deepEqual(await scarica(f, 20), { text: 'ok', fresca: false });
});
test('riconosce il testo nuovo, anche se rimandato dopo un altro', () => {
  let v = segnaVisto(segnaVisto([], 'A'), 'B');
  assert.equal(nuovo(v, { text: 'B', fresca: true }), false);
  assert.equal(nuovo(v, { text: 'A', fresca: true }), true);
  assert.equal(nuovo(v, { text: 'A', fresca: false }), false);   // copia rimasta indietro
  assert.equal(nuovo(v, { text: 'C', fresca: false }), true);
  v = segnaVisto(v, 'A'); assert.deepEqual(v, [impronta('B'), impronta('A')]);
});
test('titolo e durata', () => {
  assert.equal(titolo('Capitolo primo\n\nTesto'), 'Capitolo primo');
  assert.equal(titolo('Quel ramo del lago di Como, che volge a mezzogiorno'), 'Quel ramo del lago di Como, che…');
  assert.equal(durata('una'), '1 parola, circa 1 minuto');
  assert.equal(durata('una '.repeat(1240)), '1240 parole, circa 6 minuti');
});
