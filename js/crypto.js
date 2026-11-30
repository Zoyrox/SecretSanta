// Codici monouso e cifratura. Solo Web Crypto, nessuna dipendenza.
//
// - Codice: 10 caratteri casuali da un alfabeto di 32 simboli senza ambigui (niente 0/O, 1/I).
// - ID del documento: SHA-256 del codice normalizzato (esadecimale).
// - Nome del destinatario: AES-GCM con chiave derivata dal codice (PBKDF2).

export const ALFABETO = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 32 simboli
export const LUNGHEZZA_CODICE = 10;
const PBKDF2_ITERAZIONI = 150000;

const enc = new TextEncoder();
const dec = new TextDecoder();

export function aBase64(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
export function daBase64(b64) {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
const esadecimale = (buf) =>
  [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

/** Genera un codice di 10 caratteri (32 simboli: nessuna distorsione, 256 è multiplo di 32). */
export function generaCodice() {
  const r = new Uint8Array(LUNGHEZZA_CODICE);
  crypto.getRandomValues(r);
  let c = "";
  for (const b of r) c += ALFABETO[b & 31];
  return c;
}

/** Mostra il codice come XXXXX-XXXXX. */
export function formattaCodice(codice) {
  return codice.slice(0, 5) + "-" + codice.slice(5);
}

/** Ignora maiuscole/minuscole, spazi, trattini e ogni altro separatore. */
export function normalizzaCodice(input) {
  return String(input ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function codiceValido(normalizzato) {
  if (normalizzato.length !== LUNGHEZZA_CODICE) return false;
  for (const ch of normalizzato) if (!ALFABETO.includes(ch)) return false;
  return true;
}

/** ID del documento del codice: SHA-256 esadecimale. */
export async function idDaCodice(codiceNormalizzato) {
  const h = await crypto.subtle.digest("SHA-256", enc.encode(codiceNormalizzato));
  return esadecimale(h);
}

async function chiaveDaCodice(codiceNormalizzato, salt) {
  const base = await crypto.subtle.importKey("raw", enc.encode(codiceNormalizzato), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: PBKDF2_ITERAZIONI, hash: "SHA-256" },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/** Cifra il nome del destinatario con una chiave derivata dal codice. */
export async function cifraNome(nome, codiceNormalizzato) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await chiaveDaCodice(codiceNormalizzato, salt);
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(nome));
  return { salt: aBase64(salt), iv: aBase64(iv), ct: aBase64(new Uint8Array(ct)) };
}

export async function decifraNome({ salt, iv, ct }, codiceNormalizzato) {
  const key = await chiaveDaCodice(codiceNormalizzato, daBase64(salt));
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: daBase64(iv) }, key, daBase64(ct));
  return dec.decode(pt);
}

// --- Offuscamento degli abbinamenti salvati per l'admin -------------------------------
// Serve solo a non rendere l'abbinamento leggibile a colpo d'occhio nella console
// Firebase. NON è segretezza: chi è proprietario del progetto può sempre recuperarlo
// (vedi README). La chiave è derivata da edizione + persona.

async function chiaveOffuscamento(edizioneId, personaId) {
  const h = await crypto.subtle.digest("SHA-256", enc.encode(`secretsanta/v1/${edizioneId}/${personaId}`));
  return crypto.subtle.importKey("raw", h, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function offuscaDestinatario(edizioneId, donatoreId, destinatarioId) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await chiaveOffuscamento(edizioneId, donatoreId);
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(destinatarioId));
  const out = new Uint8Array(iv.length + ct.byteLength);
  out.set(iv, 0);
  out.set(new Uint8Array(ct), iv.length);
  return aBase64(out);
}

export async function recuperaDestinatario(edizioneId, donatoreId, blob) {
  const bytes = daBase64(blob);
  const key = await chiaveOffuscamento(edizioneId, donatoreId);
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.slice(0, 12) }, key, bytes.slice(12));
  return dec.decode(pt);
}

/** Identificatore casuale (esadecimale) per documenti e persone. */
export function idCasuale(byte = 10) {
  return esadecimale(crypto.getRandomValues(new Uint8Array(byte)));
}
