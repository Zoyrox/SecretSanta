// Percorso del partecipante: codice -> avviso -> consumo -> caricamento -> pacco -> rivelazione.
//
// Il risultato NON viene salvato sul dispositivo: niente localStorage/sessionStorage/IndexedDB,
// niente URL con il nome, Firestore resta con cache in memoria.

import { avviaFirestore, configurato } from "./firebase-client.js";
import { avviaNeve, creaCoriandoli, movimentoRidotto } from "./effetti.js";
import { normalizzaCodice, codiceValido, idDaCodice, decifraNome, ALFABETO, LUNGHEZZA_CODICE } from "./crypto.js";
import { creaRivelazione, precaricaImmagini, attendi } from "./rivelazione.js";

const $ = (id) => document.getElementById(id);
const schermate = ["s-codice", "s-avviso", "s-caricamento", "s-rivelazione", "s-errore"];

function mostra(id) {
  for (const s of schermate) $(s).classList.toggle("attiva", s === id);
  window.scrollTo({ top: 0 });
}

avviaNeve($("neve"));
const coriandoli = creaCoriandoli($("coriandoli"));
const immaginiPronte = precaricaImmagini();

const rivelazione = creaRivelazione({
  sezione: $("s-rivelazione"),
  scena: $("scena"),
  testoNome: $("nome-testo"),
  nomeSr: $("nome-sr"),
  coriandoli,
});

// ---------------------------------------------------------------- Firebase
let sdk = null;
async function ottieniSdk() {
  if (!configurato()) throw erroreApp("config");
  if (sdk) return sdk;
  try {
    sdk = await avviaFirestore();
  } catch {
    throw erroreApp("rete");
  }
  return sdk;
}
const erroreApp = (tipo) => Object.assign(new Error(tipo), { tipo });

const CODICI_RETE = new Set(["unavailable", "deadline-exceeded", "cancelled", "aborted", "failed-precondition", "resource-exhausted", "internal", "unknown"]);
const eNegato = (e) => e && (e.code === "permission-denied" || e.code === "not-found");

function conTimeout(promessa, ms) {
  let t;
  const scaduto = new Promise((_, no) => { t = setTimeout(() => no(erroreApp("rete")), ms); });
  return Promise.race([promessa, scaduto]).finally(() => clearTimeout(t));
}

/** Consuma il codice: used false -> true con usedAt dell'ora del server. 'ok' oppure 'negato'. */
async function consuma({ db, fs }, ref) {
  if (navigator.onLine === false) throw erroreApp("rete");
  try {
    // Una transazione non lascia scritture in coda se la rete cade (a differenza di updateDoc).
    await conTimeout(fs.runTransaction(db, async (tx) => { tx.update(ref, { used: true, usedAt: fs.serverTimestamp() }); }), 20000);
    return "ok";
  } catch (e) {
    if (eNegato(e)) return "negato"; // codice sbagliato, oppure già usato
    throw erroreApp("rete");
  }
}

/** Legge il documento (consentito solo dopo il consumo ed entro 2 minuti). null se negato. */
async function leggi({ fs }, ref, tentativi = 3) {
  for (let i = 0; i < tentativi; i++) {
    try {
      const snap = await conTimeout(fs.getDocFromServer(ref), 15000);
      return snap.exists() ? snap : null;
    } catch (e) {
      if (eNegato(e)) return null;
      if (i === tentativi - 1) throw erroreApp("rete");
      await attendi(1200);
    }
  }
  return null;
}

let tentatoConsumo = false; // in questa pagina abbiamo già provato a consumare il codice

async function scopri(codiceNorm) {
  const conn = await ottieniSdk();
  const ref = conn.fs.doc(conn.db, "codes", await idDaCodice(codiceNorm));
  const esito = await consuma(conn, ref);
  if (esito === "ok") tentatoConsumo = true;
  // Se il consumo è negato proviamo comunque a leggere: riesce solo se il codice è stato
  // consumato da meno di 2 minuti (caso "la rete è caduta dopo il consumo, riprovo").
  const snap = await leggi(conn, ref);
  if (!snap) throw erroreApp(tentatoConsumo ? "gia-usato-qui" : "codice");
  const dati = snap.data();
  let nome;
  try { nome = await decifraNome(dati, codiceNorm); } catch { throw erroreApp("dati"); }
  return { nome, eventId: dati.eventId, conn };
}

// ---------------------------------------------------------------- schermata 1: codice
let codiceNorm = "";
const campo = $("codice");
const erroreCodice = $("errore-codice");

function erroreSulCampo(msg) {
  erroreCodice.textContent = msg;
  campo.classList.remove("sbagliato");
  void campo.offsetWidth;
  if (msg) campo.classList.add("sbagliato");
}
campo.addEventListener("input", () => erroreSulCampo(""));

$("form-codice").addEventListener("submit", (ev) => {
  ev.preventDefault();
  const n = normalizzaCodice(campo.value);
  if (!n) return erroreSulCampo("Scrivi il codice che ti ha mandato l'organizzatore.");
  if ([...n].some((c) => !ALFABETO.includes(c))) {
    return erroreSulCampo("Nel codice non ci sono mai 0, O, 1 né I. Ricontrolla le lettere.");
  }
  if (n.length !== LUNGHEZZA_CODICE) {
    return erroreSulCampo(`Il codice ha ${LUNGHEZZA_CODICE} caratteri, tu ne hai scritti ${n.length}.`);
  }
  codiceNorm = n;
  mostra("s-avviso");
});

$("btn-indietro").addEventListener("click", () => { mostra("s-codice"); campo.focus(); });

// ---------------------------------------------------------------- schermata 2-3: scopri e caricamento
const FRASI = ["Accendo le lucine…", "Cerco il tuo pacco sotto l'albero…", "Fiocco di neve dopo fiocco di neve…", "Ci siamo quasi…"];
let giro = 0;
let inCorso = false;

async function avvia() {
  if (inCorso || !codiceValido(codiceNorm)) return;
  inCorso = true;
  mostra("s-caricamento");
  const testo = $("testo-caricamento");
  testo.textContent = FRASI[0];
  const timer = setInterval(() => { giro = (giro + 1) % FRASI.length; testo.textContent = FRASI[giro]; }, 1100);
  const inizio = Date.now();
  try {
    const risultato = await scopri(codiceNorm);
    const minimo = movimentoRidotto() ? 0 : 2400; // il caricamento natalizio dura almeno un momento
    await attendi(Math.max(0, minimo - (Date.now() - inizio)));
    clearInterval(timer);
    await preparaRivelazione(risultato);
  } catch (e) {
    clearInterval(timer);
    mostraErrore(e.tipo || "rete");
  } finally {
    inCorso = false;
  }
}
$("btn-scopri").addEventListener("click", avvia);

const MESSAGGI = {
  codice: {
    testo: "Questo codice non funziona: o è scritto male, oppure è già stato usato. Ricontrolla le lettere. Se sei sicuro che sia giusto, scrivi all'organizzatore: se serve ti dà un nuovo codice.",
    riprova: false,
  },
  "gia-usato-qui": {
    testo: "Il codice risulta già usato e i 2 minuti per rileggere il nome sono passati. Nessun problema: scrivi all'organizzatore e ti darà un nuovo codice.",
    riprova: false,
  },
  rete: {
    testo: "Non riesco a collegarmi a internet. Controlla la connessione e riprova. Se avevi già toccato «Scopri», il nome si può rileggere solo entro 2 minuti dall'uso del codice: dopo, serve un nuovo codice dall'organizzatore.",
    riprova: true,
  },
  dati: { testo: "Qualcosa non quadra con questo codice. Scrivi all'organizzatore: ti darà un nuovo codice.", riprova: false },
  config: { testo: "Il sito non è ancora configurato (mancano le impostazioni di Firebase). Avvisa l'organizzatore.", riprova: false },
};

function mostraErrore(tipo) {
  const m = MESSAGGI[tipo] || MESSAGGI.rete;
  $("msg-errore").textContent = m.testo;
  $("btn-riprova").classList.toggle("nascosto", !m.riprova);
  mostra("s-errore");
}
$("btn-riprova").addEventListener("click", avvia);
$("btn-torna").addEventListener("click", () => { codiceNorm = ""; tentatoConsumo = false; campo.value = ""; mostra("s-codice"); campo.focus(); });

// ---------------------------------------------------------------- schermata 4: pacco e rivelazione
function formattaData(d, ora) {
  if (!d) return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d);
  if (!m) return d;
  const data = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  let s = data.toLocaleDateString("it-IT", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  if (ora) s += `, ore ${ora}`;
  return s;
}

async function caricaEvento({ db, fs }, eventId) {
  for (let i = 0; i < 3; i++) {
    try {
      const snap = await conTimeout(fs.getDoc(fs.doc(db, "events", eventId)), 8000);
      if (snap.exists()) return snap.data();
      return null;
    } catch { await attendi(800); }
  }
  return null;
}

function mostraInfo(ev) {
  const box = $("info-evento");
  if (!ev) {
    for (const id of ["riga-budget", "riga-data", "riga-luogo"]) $(id).classList.add("nascosto");
    $("info-mancante").classList.remove("nascosto");
  } else {
    $("info-titolo").textContent = ev.name || "Secret Santa";
    const imposta = (riga, dd, val) => { $(riga).classList.toggle("nascosto", !val); $(dd).textContent = val || ""; };
    imposta("riga-budget", "info-budget", ev.budget);
    imposta("riga-data", "info-data", formattaData(ev.date, ev.time));
    imposta("riga-luogo", "info-luogo", ev.place);
  }
  box.classList.remove("nascosto");
  box.scrollIntoView({ behavior: movimentoRidotto() ? "auto" : "smooth", block: "end" });
}

async function preparaRivelazione({ nome, eventId, conn }) {
  const ok = await Promise.race([immaginiPronte, attendi(4000).then(() => false)]);
  $("scena").classList.toggle("senza-immagini", !ok);
  try { await Promise.race([document.fonts.load("700 40px Caveat", nome), attendi(1500)]); } catch { /* usa il carattere di riserva */ }

  rivelazione.preparaNome(nome);
  const eventoPromessa = eventId ? caricaEvento(conn, eventId) : Promise.resolve(null);

  const sez = $("s-rivelazione");
  sez.dataset.fase = "pacco"; sez.dataset.titolo = "pacco"; sez.dataset.lista = "no"; sez.dataset.nome = "no";
  mostra("s-rivelazione");
  rivelazione.adattaNome();

  if (movimentoRidotto()) {
    rivelazione.finaleSubito();
    mostraInfo(await eventoPromessa);
    return;
  }

  const pacco = $("pacco");
  pacco.focus({ preventScroll: true });
  pacco.addEventListener("click", async () => {
    await rivelazione.sequenza();
    mostraInfo(await eventoPromessa);
  }, { once: true });
}
