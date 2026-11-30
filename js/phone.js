// Normalizzazione dei numeri di telefono in formato internazionale (+39 se manca).

/**
 * Restituisce { ok, e164, wa, bello, errore }.
 * e164: "+393331234567"; wa: "393331234567" (per wa.me); bello: "+39 333 123 4567".
 */
export function normalizzaTelefono(input, prefissoDefault = "39") {
  let s = String(input ?? "").trim();
  if (!s) return { ok: false, errore: "Inserisci il numero." };
  if (/[^\d\s+().\-/]/.test(s)) return { ok: false, errore: "Il numero contiene caratteri non validi." };
  const haPiu = s.startsWith("+");
  let cifre = s.replace(/\D/g, "");
  if (!haPiu && cifre.startsWith("00")) cifre = cifre.slice(2); // 0039... -> 39...
  else if (!haPiu) {
    // numero senza prefisso internazionale: aggiungo quello di default.
    // Caso "39333...": già con prefisso, ma scritto senza "+".
    const sembraConPrefisso = cifre.startsWith(prefissoDefault) && cifre.length >= 11 && /^39[3]/.test(cifre) && cifre.length <= 13;
    if (!sembraConPrefisso) cifre = prefissoDefault + cifre;
  }
  if (cifre.length < 8 || cifre.length > 15) return { ok: false, errore: "Lunghezza del numero non valida." };
  if (cifre.startsWith("39")) {
    const nazionale = cifre.slice(2);
    if (nazionale.length < 6 || nazionale.length > 11) return { ok: false, errore: "Numero italiano troppo corto o troppo lungo." };
  }
  return { ok: true, e164: "+" + cifre, wa: cifre, bello: formatta(cifre) };
}

function formatta(cifre) {
  if (cifre.startsWith("39")) {
    const n = cifre.slice(2);
    if (n.startsWith("3") && n.length >= 9) return `+39 ${n.slice(0, 3)} ${n.slice(3, 6)} ${n.slice(6)}`;
    return `+39 ${n}`;
  }
  return "+" + cifre.replace(/(\d{3})(?=\d)/g, "$1 ");
}

/** Formatta un numero già salvato in E.164 per la visualizzazione. */
export function mostraTelefono(e164) {
  const r = normalizzaTelefono(e164);
  return r.ok ? r.bello : String(e164 ?? "");
}
