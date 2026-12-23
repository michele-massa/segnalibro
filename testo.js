/** Testo mandato da Claude: sta in testo.txt sul ramo «dati», così cambiarlo non tocca il sito. */
const REPO = 'michele-massa/segnalibro', RAMO = 'dati', FILE = 'testo.txt';
export const FONTI = [
  { url: `https://api.github.com/repos/${REPO}/contents/${FILE}?ref=${RAMO}`, headers: { Accept: 'application/vnd.github.raw+json' }, fresca: true },   // subito aggiornata, ma con un limite di richieste all'ora
  { url: `https://raw.githubusercontent.com/${REPO}/${RAMO}/${FILE}`, headers: {}, fresca: false },      // senza quel limite, ma può restare indietro di qualche minuto
];

/** → { text, fresca } oppure null se non c'è niente o manca la rete. */
export async function scarica(prendi = fetch, attesa = 10000) {
  for (const { url, headers, fresca } of FONTI) {
    const stop = new AbortController(), t = setTimeout(() => stop.abort(), attesa);
    try {
      const r = await prendi(url, { headers, cache: 'no-store', signal: stop.signal });
      if (r.status === 404) return null;
      if (r.ok) { const text = (await r.text()).trim(); return text ? { text, fresca } : null; }
    } catch { /* si prova l'altra fonte */ } finally { clearTimeout(t); }
  }
  return null;
}

export function impronta(s) { let h = 5381; for (let i = 0; i < s.length; i++) h = (h * 33 ^ s.charCodeAt(i)) >>> 0; return s.length + '-' + h.toString(36); }

/** visti: impronte già arrivate, l'ultima in fondo. La fonte lenta può ridare un testo vecchio: lì vale solo ciò che non si è mai visto. */
export function nuovo(visti, { text, fresca }) { const h = impronta(text); return fresca ? h !== visti[visti.length - 1] : !visti.includes(h); }
export function segnaVisto(visti, text) { const h = impronta(text); return [...visti.filter(v => v !== h), h].slice(-30); }

export function titolo(text, max = 34) { const r = text.trim().split('\n')[0].trim(); return r.length <= max ? r : r.slice(0, max).replace(/\s+\S*$/, '') + '…'; }
export function durata(text) { const n = text.split(/\s+/).filter(Boolean).length, m = Math.max(1, Math.round(n / 200)); return `${n.toLocaleString('it-IT')} ${n === 1 ? 'parola' : 'parole'}, circa ${m} ${m === 1 ? 'minuto' : 'minuti'}`; }
