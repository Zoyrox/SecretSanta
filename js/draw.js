// Estrazione del Secret Santa.
// Casualità: crypto.getRandomValues, senza distorsioni (scarto dei valori che
// causerebbero modulo sbilanciato; Fisher-Yates; scarto delle permutazioni non valide).

/** Intero uniforme in [0, max) senza distorsione da modulo. */
export function interoCasuale(max) {
  if (!Number.isInteger(max) || max <= 0 || max > 2 ** 32) throw new RangeError("max non valido");
  const limite = Math.floor(2 ** 32 / max) * max;
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0] < limite) return buf[0] % max;
  }
}

/** Fisher-Yates sul posto. */
export function mescola(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = interoCasuale(i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/** Controlla una permutazione p (il donatore i regala a p[i]). */
export function permutazioneValida(p, vietaReciproci) {
  const n = p.length;
  const visti = new Array(n).fill(false);
  for (let i = 0; i < n; i++) {
    const r = p[i];
    if (!Number.isInteger(r) || r < 0 || r >= n || visti[r]) return false; // una sola volta ricevuto
    visti[r] = true;
    if (r === i) return false; // nessuno pesca se stesso
    if (vietaReciproci && p[r] === i) return false; // A->B e B->A
  }
  return true;
}

/**
 * Estrae gli abbinamenti per una lista di id. Restituisce una Map donatore -> destinatario.
 * Mescola e scarta finché la permutazione è valida (uniforme tra quelle valide).
 */
export function estrai(ids, { vietaReciproci = false } = {}) {
  const n = ids.length;
  if (n < 3) throw new Error("Servono almeno 3 partecipanti.");
  if (new Set(ids).size !== n) throw new Error("Identificatori duplicati.");
  const MAX_TENTATIVI = 100000;
  for (let t = 0; t < MAX_TENTATIVI; t++) {
    const p = mescola([...Array(n).keys()]);
    if (permutazioneValida(p, vietaReciproci)) {
      const m = new Map();
      for (let i = 0; i < n; i++) m.set(ids[i], ids[p[i]]);
      return m;
    }
  }
  throw new Error("Estrazione non riuscita, riprova.");
}
