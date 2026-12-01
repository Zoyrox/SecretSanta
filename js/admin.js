// Pannello admin.
//
// REGOLA D'ORO: questo file non mostra, non scrive in console e non registra MAI chi regala a chi.
// Gli abbinamenti esistono solo in variabili locali durante l'estrazione (e, per "Nuovo codice",
// durante la rigenerazione di un singolo codice) e vengono scritti solo in forma cifrata/offuscata.
// Anche gli errori vengono segnalati con il solo codice (err.code), mai con i dati.

import { avviaAdmin, configurato } from "./firebase-client.js";
import { estrai } from "./draw.js";
import {
  generaCodice, formattaCodice, idDaCodice, cifraNome, decifraNome, normalizzaCodice, offuscaDestinatario, recuperaDestinatario, idCasuale,
} from "./crypto.js";
import { normalizzaTelefono, mostraTelefono } from "./phone.js";

const $ = (id) => document.getElementById(id);

/** Costruisce un elemento DOM (solo textContent: nessun HTML da stringhe). */
function h(tag, attrs = {}, ...figli) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const f of figli.flat()) if (f != null && f !== false) el.append(f);
  return el;
}

// ------------------------------------------------------------------ avviso e dialoghi
let timerToast;
function toast(msg, errore = false) {
  const t = $("toast");
  t.textContent = msg;
  t.className = errore ? "errore" : "";
  clearTimeout(timerToast);
  timerToast = setTimeout(() => t.classList.add("nascosto"), errore ? 6000 : 3200);
}
/** Segnala un errore senza stampare dati: solo il codice dell'errore. */
function errore(e, cosa = "Operazione non riuscita") {
  toast(`${cosa}${e && e.code ? ` (${e.code})` : ""}.`, true);
}

function dialogo({ titolo, corpo, ok = "OK", annulla = "Annulla", pericolo = false, valida }) {
  return new Promise((risolvi) => {
    const dlg = $("dlg");
    let fatto = false;
    // Se due dialoghi si aprono uno dopo l'altro, l'evento "close" del primo arriva quando il secondo è già aperto:
    // va ignorato, altrimenti chiuderebbe il secondo appena comparso.
    const alChiudere = () => { if (dlg.open) return; chiudi(false); };
    const chiudi = (v) => { if (fatto) return; fatto = true; dlg.removeEventListener("close", alChiudere); if (dlg.open) dlg.close(); risolvi(v); };
    const bOk = h("button", {
      class: "bottone " + (pericolo ? "" : "verde"), type: "button",
      onclick: () => { if (valida && !valida()) return; chiudi(true); },
    }, ok);
    const bNo = h("button", { class: "bottone chiaro", type: "button", onclick: () => chiudi(false) }, annulla);
    dlg.replaceChildren(h("h2", {}, titolo), corpo, h("div", { class: "azioni" }, annulla ? bNo : null, bOk));
    dlg.addEventListener("close", alChiudere);
    dlg.showModal();
  });
}
const conferma = (titolo, testo, ok = "Conferma", pericolo = false) =>
  dialogo({ titolo, corpo: h("div", {}, ...[].concat(testo).map((t) => h("p", {}, t))), ok, pericolo });

// ------------------------------------------------------------------ stato
let sdk;
const S = {
  edizioni: [], edId: null,
  persone: new Map(), // id -> {name, phone}
  segreti: new Map(), // id -> {code, codeHash, receiverEnc}  (restano in memoria, mai mostrati)
  codici: new Map(), // giverId -> {id, used, usedAt}
  unsubEd: null, unsubSel: [],
};
const edizione = () => S.edizioni.find((e) => e.id === S.edId) || null;

const rif = {
  ed: (id = S.edId) => sdk.fs.doc(sdk.db, "editions", id),
  persone: (id = S.edId) => sdk.fs.collection(sdk.db, "editions", id, "people"),
  segreti: (id = S.edId) => sdk.fs.collection(sdk.db, "editions", id, "secrets"),
  codice: (hash) => sdk.fs.doc(sdk.db, "codes", hash),
  evento: (id) => sdk.fs.doc(sdk.db, "events", id),
};

const urlSito = () => new URL("./", location.href).href;

// ------------------------------------------------------------------ avvio e accesso
async function avvia() {
  if (!configurato()) {
    mostraVista("accesso");
    $("btn-accedi").disabled = true;
    $("msg-accesso").textContent = "Firebase non è ancora configurato: compila js/firebase-config.js (vedi README).";
    return;
  }
  try { sdk = await avviaAdmin(); } catch {
    mostraVista("accesso");
    $("msg-accesso").textContent = "Non riesco a caricare Firebase. Controlla la connessione e ricarica.";
    return;
  }
  sdk.au.onAuthStateChanged(sdk.auth, (utente) => {
    if (!utente) { fermaAscolto(); mostraVista("accesso"); return; }
    $("utente").textContent = utente.email || "";
    $("email-negata").textContent = utente.email || "(senza email)";
    mostraVista("app");
    ascoltaEdizioni();
  });
}

function mostraVista(v) {
  $("vista-accesso").classList.toggle("nascosto", v !== "accesso");
  $("vista-negato").classList.toggle("nascosto", v !== "negato");
  $("vista-app").classList.toggle("nascosto", v !== "app");
}

$("btn-accedi").addEventListener("click", async () => {
  $("msg-accesso").textContent = "";
  try {
    const provider = new sdk.au.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    await sdk.au.signInWithPopup(sdk.auth, provider);
  } catch (e) {
    if (e.code === "auth/popup-blocked") {
      try { await sdk.au.signInWithRedirect(sdk.auth, new sdk.au.GoogleAuthProvider()); return; } catch { /* sotto */ }
    }
    if (e.code !== "auth/popup-closed-by-user" && e.code !== "auth/cancelled-popup-request") {
      $("msg-accesso").textContent = `Accesso non riuscito (${e.code || e.message || "errore"}). Controlla che il dominio sia tra quelli autorizzati (vedi README).`;
    }
  }
});
const esci = () => sdk.au.signOut(sdk.auth);
$("btn-esci").addEventListener("click", esci);
$("btn-esci-negato").addEventListener("click", esci);

function fermaAscolto() {
  S.unsubEd?.(); S.unsubEd = null;
  S.unsubSel.forEach((f) => f()); S.unsubSel = [];
  S.edizioni = []; S.edId = null;
  S.persone.clear(); S.segreti.clear(); S.codici.clear();
}

// ------------------------------------------------------------------ ascolto dei dati
function ascoltaEdizioni() {
  S.unsubEd?.();
  S.unsubEd = sdk.fs.onSnapshot(
    sdk.fs.collection(sdk.db, "editions"),
    (snap) => {
      S.edizioni = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (b.year || 0) - (a.year || 0) || (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
      if (!S.edizioni.some((e) => e.id === S.edId)) {
        const scelta = S.edizioni.find((e) => !e.archived) || S.edizioni[0];
        selezionaEdizione(scelta ? scelta.id : null);
      }
      disegnaSelettore();
      disegna();
    },
    (e) => {
      if (e.code === "permission-denied") { fermaAscolto(); mostraVista("negato"); } else errore(e, "Non riesco a leggere le edizioni");
    },
  );
}

function selezionaEdizione(id) {
  S.unsubSel.forEach((f) => f()); S.unsubSel = [];
  S.persone.clear(); S.segreti.clear(); S.codici.clear();
  S.edId = id;
  if (!id) return;
  const { fs } = sdk;
  const gestisci = (e) => errore(e, "Lettura non riuscita");
  S.unsubSel.push(
    fs.onSnapshot(rif.persone(), (snap) => {
      S.persone = new Map(snap.docs.map((d) => [d.id, d.data()]));
      disegna();
    }, gestisci),
    fs.onSnapshot(rif.segreti(), (snap) => {
      S.segreti = new Map(snap.docs.map((d) => [d.id, d.data()]));
      disegna();
    }, gestisci),
    fs.onSnapshot(fs.query(fs.collection(sdk.db, "codes"), fs.where("editionId", "==", id)), (snap) => {
      S.codici = new Map(snap.docs.map((d) => { const x = d.data(); return [x.giverId, { id: d.id, used: !!x.used, usedAt: x.usedAt, cif: { salt: x.salt, iv: x.iv, ct: x.ct } }]; }));
      disegna();
    }, gestisci),
  );
}

function disegnaSelettore() {
  const sel = $("sel-edizione");
  sel.replaceChildren();
  if (!S.edizioni.length) { sel.append(h("option", { value: "" }, "Nessuna edizione")); return; }
  const anni = [...new Set(S.edizioni.map((e) => e.year))];
  for (const a of anni) {
    sel.append(h("optgroup", { label: String(a) },
      S.edizioni.filter((e) => e.year === a).map((e) =>
        h("option", { value: e.id, selected: e.id === S.edId }, `${e.name}${e.archived ? " (archiviata)" : ""}`))));
  }
}
$("sel-edizione").addEventListener("change", (ev) => { if (ev.target.value) { selezionaEdizione(ev.target.value); disegna(); } });

// ------------------------------------------------------------------ disegno dell'interfaccia
const fmtData = (d, ora) => {
  if (!d) return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d);
  if (!m) return d;
  const s = new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString("it-IT", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  return ora ? `${s}, ore ${ora}` : s;
};
const fmtUso = (ts) => {
  const d = ts && ts.toDate ? ts.toDate() : null;
  if (!d) return "adesso";
  return `${d.toLocaleDateString("it-IT")} alle ${d.toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" })}`;
};

function disegna() {
  const ed = edizione();
  $("contenuto").classList.toggle("nascosto", !ed);
  if (!ed) return;
  const sola = !!ed.archived;
  const nPers = S.persone.size;
  const stantio = !!ed.drawn && !!ed.stale;

  // -- scheda edizione
  $("sez-edizione").replaceChildren(
    h("h2", {}, ed.name, sola ? h("span", { class: "pill-sola-lettura" }, "Archiviata · sola lettura") : null),
    h("p", { class: "tenue" }, `Anno ${ed.year}`),
    h("p", {}, "Budget: ", h("strong", {}, ed.budget || "—")),
    h("p", {}, "Quando: ", h("strong", {}, fmtData(ed.date, ed.time) || "—")),
    h("p", {}, "Dove: ", h("strong", {}, ed.place || "—")),
    h("p", { class: "tenue" }, "Link del sito: ", h("strong", {}, urlSito())),
    h("div", { class: "riga-azioni" },
      sola ? null : h("button", { class: "bottone chiaro piccolo", type: "button", onclick: modificaEdizione }, "Modifica"),
      h("button", { class: "bottone chiaro piccolo", type: "button", onclick: copiaLink }, "Copia link"),
      h("button", { class: "bottone chiaro piccolo", type: "button", onclick: archivia }, sola ? "Riapri edizione" : "Archivia"),
      h("button", { class: "bottone chiaro piccolo", type: "button", onclick: eliminaEdizione }, "Elimina")),
  );

  // -- stato
  const usati = [...S.codici.values()].filter((c) => c.used).length;
  let stato;
  if (!ed.drawn) stato = h("div", { class: "stato neutro" }, "Estrazione non ancora fatta. Aggiungi almeno 3 partecipanti e premi «Estrai».");
  else if (stantio) stato = h("div", { class: "stato attenzione" }, "Attenzione: dopo l'estrazione hai aggiunto, rimosso o rinominato qualcuno: va rifatta tutta. L'invio dei codici è bloccato finché non premi «Rifai estrazione».");
  else stato = h("div", { class: "stato ok" }, `Estrazione fatta. Codici usati: ${usati} su ${S.codici.size}.`);
  $("sez-stato").replaceChildren(stato);

  // -- partecipanti
  $("n-persone").textContent = String(nPers);
  const ordinati = [...S.persone.entries()].sort((a, b) => (a[1].name || "").localeCompare(b[1].name || "", "it"));
  $("lista-persone").replaceChildren(
    ...(ordinati.length ? ordinati.map(([id, p]) => rigaPersona(id, p, ed, sola, stantio)) : [h("p", { class: "tenue" }, "Ancora nessun partecipante.")]),
  );
  $("form-persona").classList.toggle("nascosto", sola);

  // -- estrazione
  $("sez-estrazione").classList.toggle("nascosto", sola);
  const bE = $("btn-estrai");
  bE.textContent = ed.drawn ? "Rifai estrazione" : "Estrai";
  bE.disabled = nPers < 3;
  $("nota-estrazione").textContent = nPers < 3 ? "Servono almeno 3 partecipanti." : "";
  $("btn-gruppo").disabled = false;
  $("btn-verifica").classList.toggle("nascosto", !(ed.drawn && !stantio));
  $("btn-controlla").classList.toggle("nascosto", !(ed.drawn && !stantio && !sola));
}

function rigaPersona(id, p, ed, sola, stantio) {
  const segreto = S.segreti.get(id);
  const cod = S.codici.get(id);
  let chip;
  if (!ed.drawn) chip = h("span", { class: "chip nuovo" }, "Nessun codice: estrazione da fare");
  else if (!segreto || !cod) chip = h("span", { class: "chip nessuno" }, "Senza codice: rifai l'estrazione");
  else if (cod.used) chip = h("span", { class: "chip aperto" }, `Codice usato il ${fmtUso(cod.usedAt)}`);
  else chip = h("span", { class: "chip inattesa" }, "Codice non ancora usato");

  const puoInviare = ed.drawn && !stantio && !sola && segreto && cod && !cod.used;
  const puoRifare = ed.drawn && !stantio && !sola && segreto;
  return h("div", { class: "persona" },
    h("div", { class: "nome" }, p.name),
    h("div", { class: "tel" }, mostraTelefono(p.phone)),
    h("div", {}, chip),
    sola ? null : h("div", { class: "riga-azioni" },
      h("button", {
        class: "bottone verde piccolo", type: "button", disabled: !puoInviare,
        title: stantio ? "Rifai prima l'estrazione" : cod && cod.used ? "Codice già usato: crea un nuovo codice" : "",
        onclick: () => inviaWhatsApp(id),
      }, "Invia su WhatsApp"),
      h("button", { class: "bottone chiaro piccolo", type: "button", disabled: !puoRifare, onclick: () => nuovoCodice(id) }, "Nuovo codice"),
      h("button", { class: "bottone chiaro piccolo", type: "button", onclick: () => modificaPersona(id) }, "Modifica"),
      h("button", { class: "bottone chiaro piccolo", type: "button", onclick: () => rimuoviPersona(id), "aria-label": `Rimuovi ${p.name}` }, "Rimuovi")),
  );
}

// ------------------------------------------------------------------ edizioni
function corpoEdizione(v = {}) {
  const campo = (id, etichetta, attrs) => h("div", {}, h("label", { for: id }, etichetta), h("input", { id, class: "campo", autocomplete: "off", ...attrs }));
  const corpo = h("div", {},
    campo("e-nome", "Nome", { value: v.name || "", maxlength: 60, placeholder: "Es. Natale 2026" }),
    h("div", { class: "griglia2" },
      campo("e-anno", "Anno", { type: "number", value: v.year || new Date().getFullYear(), min: 2000, max: 2100, inputmode: "numeric" }),
      campo("e-budget", "Budget", { value: v.budget || "", maxlength: 30, placeholder: "Es. 15 €" })),
    h("div", { class: "griglia2" },
      campo("e-data", "Data dello scambio", { type: "date", value: v.date || "" }),
      campo("e-ora", "Ora (facoltativa)", { type: "time", value: v.time || "" })),
    campo("e-luogo", "Luogo", { value: v.place || "", maxlength: 80, placeholder: "Es. Sala riunioni, 3° piano" }),
  );
  return corpo;
}
const leggiEdizione = () => ({
  name: $("e-nome").value.trim(),
  year: Number($("e-anno").value) || new Date().getFullYear(),
  budget: $("e-budget").value.trim(),
  date: $("e-data").value,
  time: $("e-ora").value,
  place: $("e-luogo").value.trim(),
});
const datiEvento = (d) => ({ name: d.name, budget: d.budget, date: d.date, time: d.time, place: d.place });

$("btn-nuova-ed").addEventListener("click", async () => {
  const anno = new Date().getFullYear();
  const corpo = corpoEdizione({ name: `Secret Santa ${anno}`, year: anno });
  const sorgente = S.edizioni[0];
  const copia = h("input", { type: "checkbox", id: "e-copia", checked: !!sorgente });
  if (sorgente) corpo.append(h("label", { class: "interruttore", style: "margin-top:14px" }, copia, `Copia i partecipanti da «${sorgente.name}»`));
  const ok = await dialogo({ titolo: "Nuova edizione", corpo, ok: "Crea", valida: () => { if (!$("e-nome").value.trim()) { $("e-nome").focus(); return false; } return true; } });
  if (!ok) return;
  const d = leggiEdizione();
  const copiaPersone = sorgente && copia.checked;
  try {
    const { fs } = sdk;
    const id = idCasuale(8), pubblico = idCasuale(12);
    const batch = fs.writeBatch(sdk.db);
    batch.set(rif.ed(id), { ...d, publicId: pubblico, archived: false, drawn: false, stale: false, createdAt: fs.serverTimestamp() });
    batch.set(rif.evento(pubblico), datiEvento(d));
    if (copiaPersone) {
      const snap = await fs.getDocs(rif.persone(sorgente.id));
      snap.docs.forEach((p) => batch.set(fs.doc(rif.persone(id), idCasuale(8)), { name: p.data().name, phone: p.data().phone, createdAt: fs.serverTimestamp() }));
    }
    await batch.commit();
    selezionaEdizione(id);
    toast("Edizione creata.");
  } catch (e) { errore(e); }
});

async function modificaEdizione() {
  const ed = edizione();
  const ok = await dialogo({ titolo: "Modifica edizione", corpo: corpoEdizione(ed), ok: "Salva", valida: () => !!$("e-nome").value.trim() });
  if (!ok) return;
  const d = leggiEdizione();
  try {
    const batch = sdk.fs.writeBatch(sdk.db);
    batch.update(rif.ed(), d);
    batch.set(rif.evento(ed.publicId), datiEvento(d));
    await batch.commit();
    toast("Salvato.");
  } catch (e) { errore(e); }
}

async function archivia() {
  const ed = edizione();
  try { await sdk.fs.updateDoc(rif.ed(), { archived: !ed.archived }); toast(ed.archived ? "Edizione riaperta." : "Edizione archiviata."); } catch (e) { errore(e); }
}

async function eliminaEdizione() {
  const ed = edizione();
  if (!await conferma(`Eliminare «${ed.name}»?`, ["Verranno cancellati partecipanti, codici ed estrazione di questa edizione. Non si può annullare."], "Elimina", true)) return;
  try {
    const { fs } = sdk;
    const codici = await fs.getDocs(fs.query(fs.collection(sdk.db, "codes"), fs.where("editionId", "==", ed.id)));
    const batch = fs.writeBatch(sdk.db);
    codici.docs.forEach((d) => batch.delete(d.ref));
    S.persone.forEach((_, id) => batch.delete(fs.doc(rif.persone(), id)));
    S.segreti.forEach((_, id) => batch.delete(fs.doc(rif.segreti(), id)));
    batch.delete(rif.evento(ed.publicId));
    batch.delete(rif.ed());
    await batch.commit();
    toast("Edizione eliminata.");
  } catch (e) { errore(e); }
}

async function copiaLink() {
  try { await navigator.clipboard.writeText(urlSito()); toast("Link copiato."); } catch { toast("Non riesco a copiarlo: selezionalo a mano.", true); }
}

// ------------------------------------------------------------------ partecipanti
const pNome = $("p-nome"), pTel = $("p-tel");
function anteprimaTel(el, out) {
  const v = el.value.trim();
  if (!v) { out.textContent = ""; return null; }
  const r = normalizzaTelefono(v);
  out.textContent = r.ok ? `Verrà salvato come: ${r.bello}` : `Attenzione: ${r.errore}`;
  return r;
}
pTel.addEventListener("input", () => anteprimaTel(pTel, $("p-anteprima")));

const DOPO_ESTRAZIONE = "L'estrazione è già stata fatta: dopo questa modifica va rifatta tutta e i codici non potranno essere inviati finché non lo fai.";

$("form-persona").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const ed = edizione();
  const nome = pNome.value.trim().replace(/\s+/g, " ");
  const tel = normalizzaTelefono(pTel.value);
  if (!nome) { pNome.focus(); return toast("Scrivi il nome.", true); }
  if (!tel.ok) { pTel.focus(); return toast(tel.errore, true); }
  if ([...S.persone.values()].some((p) => p.name.toLowerCase() === nome.toLowerCase())) {
    return toast("C'è già un partecipante con questo nome: aggiungi un'iniziale per distinguerli.", true);
  }
  if (ed.drawn && !await conferma("Aggiungere dopo l'estrazione?", [DOPO_ESTRAZIONE], "Aggiungi", true)) return;
  const valoriPrima = [pNome.value, pTel.value];
  pNome.value = ""; pTel.value = ""; $("p-anteprima").textContent = ""; // subito: si può già scrivere il prossimo
  pNome.focus();
  try {
    const { fs } = sdk;
    const batch = fs.writeBatch(sdk.db);
    batch.set(fs.doc(rif.persone(), idCasuale(8)), { name: nome, phone: tel.e164, createdAt: fs.serverTimestamp() });
    if (ed.drawn) batch.update(rif.ed(), { stale: true });
    await batch.commit();
    toast(ed.drawn ? "Aggiunto. Ricorda di rifare l'estrazione." : "Aggiunto.");
  } catch (e) {
    if (!pNome.value && !pTel.value) { [pNome.value, pTel.value] = valoriPrima; anteprimaTel(pTel, $("p-anteprima")); }
    errore(e);
  }
});

async function modificaPersona(id) {
  const ed = edizione(), p = S.persone.get(id);
  const n = h("input", { id: "m-nome", class: "campo", value: p.name, maxlength: 40 });
  const t = h("input", { id: "m-tel", class: "campo", type: "tel", inputmode: "tel", value: mostraTelefono(p.phone) });
  const anteprima = h("p", { class: "tenue", "aria-live": "polite" });
  t.addEventListener("input", () => anteprimaTel(t, anteprima));
  const corpo = h("div", {}, h("label", { for: "m-nome" }, "Nome"), n, h("label", { for: "m-tel" }, "Telefono"), t, anteprima,
    ed.drawn ? h("p", { class: "tenue" }, "Se cambi il nome l'estrazione va rifatta; se cambi solo il telefono no.") : null);
  const ok = await dialogo({ titolo: "Modifica partecipante", corpo, ok: "Salva", valida: () => !!n.value.trim() && normalizzaTelefono(t.value).ok });
  if (!ok) return;
  const nome = n.value.trim().replace(/\s+/g, " ");
  const tel = normalizzaTelefono(t.value);
  const cambiaNome = nome !== p.name;
  if (cambiaNome && [...S.persone.entries()].some(([k, q]) => k !== id && q.name.toLowerCase() === nome.toLowerCase())) return toast("Esiste già un partecipante con questo nome.", true);
  if (cambiaNome && ed.drawn && !await conferma("Cambiare il nome dopo l'estrazione?", [DOPO_ESTRAZIONE], "Cambia", true)) return;
  try {
    const batch = sdk.fs.writeBatch(sdk.db);
    batch.update(sdk.fs.doc(rif.persone(), id), { name: nome, phone: tel.e164 });
    if (cambiaNome && ed.drawn) batch.update(rif.ed(), { stale: true });
    await batch.commit();
    toast("Salvato.");
  } catch (e) { errore(e); }
}

async function rimuoviPersona(id) {
  const ed = edizione(), p = S.persone.get(id);
  if (!await conferma(`Rimuovere ${p.name}?`, ed.drawn ? [DOPO_ESTRAZIONE] : ["Verrà tolto dall'elenco."], "Rimuovi", true)) return;
  try {
    const { fs } = sdk;
    const batch = fs.writeBatch(sdk.db);
    batch.delete(fs.doc(rif.persone(), id));
    const seg = S.segreti.get(id);
    if (seg) { batch.delete(fs.doc(rif.segreti(), id)); batch.delete(rif.codice(seg.codeHash)); }
    if (ed.drawn) batch.update(rif.ed(), { stale: true });
    await batch.commit();
    toast(ed.drawn ? "Rimosso. Ricorda di rifare l'estrazione." : "Rimosso.");
  } catch (e) { errore(e); }
}

// ------------------------------------------------------------------ estrazione
$("btn-estrai").addEventListener("click", async () => {
  const ed = edizione();
  const n = S.persone.size;
  if (n < 3) return toast("Servono almeno 3 partecipanti.", true);
  const vieta = $("vieta-reciproci").checked;
  let ok;
  if (ed.drawn) {
    const usati = [...S.codici.values()].filter((c) => c.used).length;
    ok = await conferma("Rifare l'estrazione?", [
      usati === 0 ? "Nessuno ha ancora aperto il proprio codice." : `${usati} ${usati === 1 ? "persona ha" : "persone hanno"} già aperto il codice (su ${S.codici.size}).`,
      "Tutti i vecchi codici verranno annullati e smetteranno di funzionare: dovrai inviare a tutti i nuovi codici.",
      vieta ? "Scambi reciproci: vietati." : "Scambi reciproci: consentiti.",
    ], "Rifai estrazione", true);
  } else {
    ok = await conferma("Fare l'estrazione?", [
      `Partecipanti: ${n}. Scambi reciproci: ${vieta ? "vietati" : "consentiti"}.`,
      "Verranno creati i codici personali. Gli abbinamenti non saranno mostrati a nessuno, nemmeno a te.",
    ], "Estrai");
  }
  if (!ok) return;
  $("btn-estrai").disabled = true;
  try { await eseguiEstrazione(vieta); toast("Estrazione fatta. Ora puoi inviare i codici."); } catch (e) { errore(e, "Estrazione non riuscita"); }
  disegna();
});

async function eseguiEstrazione(vietaReciproci) {
  const { fs } = sdk;
  const ed = edizione();
  const ids = [...S.persone.keys()];
  const mappa = estrai(ids, { vietaReciproci }); // solo locale: non viene mai mostrata né registrata
  const batch = fs.writeBatch(sdk.db);
  for (const c of S.codici.values()) batch.delete(rif.codice(c.id)); // annulla tutti i vecchi codici
  for (const [donatore, destinatario] of mappa) {
    const codice = generaCodice();
    const hash = await idDaCodice(codice);
    const cifrato = await cifraNome(S.persone.get(destinatario).name, codice);
    batch.set(rif.codice(hash), {
      editionId: ed.id, eventId: ed.publicId, giverId: donatore,
      used: false, usedAt: null, ...cifrato, createdAt: fs.serverTimestamp(),
    });
    batch.set(fs.doc(rif.segreti(), donatore), {
      code: codice, codeHash: hash, receiverEnc: await offuscaDestinatario(ed.id, donatore, destinatario),
    });
  }
  batch.update(rif.ed(), { drawn: true, stale: false, drawnAt: fs.serverTimestamp(), vietaReciproci });
  await batch.commit();
}

// ------------------------------------------------------------------ verifica dell'estrazione
// Controlla nel browser che l'estrazione sia valida e coerente con i codici, e mostra SOLO l'esito:
// mai chi regala a chi, mai nomi.
async function calcolaVerifica(ed) {
  const ids = [...S.persone.keys()];
  const problemi = new Set();
  const riceventi = new Map();
  for (const id of ids) {
    const seg = S.segreti.get(id), cod = S.codici.get(id);
    if (!seg || !cod) { problemi.add("a qualcuno manca il codice"); continue; }
    let r;
    try { r = await recuperaDestinatario(ed.id, id, seg.receiverEnc); } catch { problemi.add("alcuni dati dell'estrazione non si leggono"); continue; }
    if (!S.persone.has(r)) problemi.add("un destinatario non è più nell'elenco");
    if (r === id) problemi.add("qualcuno ha estratto se stesso");
    riceventi.set(id, r);
    try {
      const norm = normalizzaCodice(seg.code);
      if ((await idDaCodice(norm)) !== cod.id) problemi.add("un codice da inviare non corrisponde a quello salvato");
      const nome = await decifraNome(cod.cif, norm);
      if (!S.persone.has(r) || S.persone.get(r).name !== nome) problemi.add("un codice mostrerebbe un nome sbagliato");
    } catch { problemi.add("un codice non si apre"); }
  }
  const conta = new Map();
  for (const r of riceventi.values()) conta.set(r, (conta.get(r) || 0) + 1);
  if (riceventi.size !== ids.length || conta.size !== ids.length || [...conta.values()].some((n) => n !== 1)) {
    problemi.add("qualcuno riceve più di un regalo oppure nessuno");
  }
  if (ed.vietaReciproci) for (const [g, r] of riceventi) if (riceventi.get(r) === g) { problemi.add("ci sono scambi reciproci, che avevi vietato"); break; }
  return { n: ids.length, problemi: [...problemi] };
}

$("btn-verifica").addEventListener("click", async () => {
  const ed = edizione();
  let esito;
  try { esito = await calcolaVerifica(ed); } catch (e) { return errore(e, "Verifica non riuscita"); }
  const ok = esito.problemi.length === 0;
  await dialogo({
    titolo: ok ? "Verifica superata" : "Verifica NON superata",
    corpo: ok
      ? h("div", {},
          h("p", {}, `Su ${esito.n} partecipanti: ognuno regala a una persona diversa e riceve da una sola.`),
          h("p", {}, "Nessuno ha estratto se stesso" + (ed.vietaReciproci ? " e non ci sono scambi reciproci" : "") + "."),
          h("p", {}, "Ogni codice mostrerà il nome giusto."),
          h("p", { class: "tenue" }, "Il controllo è fatto nel tuo browser: non vedi né viene registrato chi regala a chi."))
      : h("div", {}, h("p", {}, "Ho trovato dei problemi:"), h("ul", {}, esito.problemi.map((x) => h("li", {}, x))), h("p", {}, "Premi «Rifai estrazione» e rimanda i nuovi codici.")),
    ok: "Ok", annulla: "", pericolo: !ok,
  });
});

// ------------------------------------------------------------------ "Ha estratto me?"
// Eccezione voluta dall'organizzatore, che partecipa anche lui: scegli chi sei tu e quale persona
// controllare. La risposta è solo sì/no su quella persona (più se ha già aperto il codice): non viene
// mai mostrato altro dell'abbinamento. Nulla viene registrato.
$("btn-controlla").addEventListener("click", async () => {
  const ed = edizione();
  const ordinati = [...S.persone.entries()].sort((a, b) => (a[1].name || "").localeCompare(b[1].name || "", "it"));
  const scelte = (id) => h("select", { id, class: "campo" }, h("option", { value: "" }, "Scegli…"), ordinati.map(([k, p]) => h("option", { value: k }, p.name)));
  const selIo = scelte("c-io"), selAltro = scelte("c-altro");
  const corpo = h("div", {},
    h("p", {}, "Scopri se una persona ha estratto proprio te. La risposta è solo sì o no: non vedi nessun altro abbinamento."),
    h("label", { for: "c-io" }, "Tu sei"), selIo,
    h("label", { for: "c-altro" }, "Persona da controllare"), selAltro,
    h("p", { class: "tenue", style: "margin-top:12px" }, "Attenzione: se la risposta è sì, saprai chi ti fa il regalo. Se è no, non scopri nulla di più."));
  const ok = await dialogo({ titolo: "Ha estratto me?", corpo, ok: "Controlla", valida: () => selIo.value && selAltro.value && selIo.value !== selAltro.value });
  if (!ok) return;
  const io = selIo.value, altro = selAltro.value;
  let risposta;
  try {
    const seg = S.segreti.get(altro);
    if (!seg || ed.stale) return toast("Rifai prima l'estrazione.", true);
    risposta = (await recuperaDestinatario(ed.id, altro, seg.receiverEnc)) === io; // solo locale
  } catch (e) { return errore(e, "Controllo non riuscito"); }
  const nome = S.persone.get(altro).name;
  const cod = S.codici.get(altro);
  await dialogo({
    titolo: risposta ? "Sì, ha estratto te" : "No, non ha estratto te",
    corpo: h("div", {},
      h("p", {}, risposta ? `${nome} deve fare il regalo a te.` : `${nome} non deve fare il regalo a te. Non so e non ti dico a chi lo fa.`),
      h("p", { class: "tenue" }, cod && cod.used ? `${nome} ha già aperto il suo codice.` : `${nome} non ha ancora aperto il suo codice.`)),
    ok: "Ok", annulla: "",
  });
});

// ------------------------------------------------------------------ nuovo codice (stesso abbinamento, senza mostrarlo)
async function nuovoCodice(id) {
  const ed = edizione(), p = S.persone.get(id), seg = S.segreti.get(id);
  if (!seg || ed.stale) return toast("Rifai prima l'estrazione.", true);
  if (!await conferma(`Nuovo codice per ${p.name}?`, ["Il vecchio codice smette di funzionare. Il nuovo mostrerà lo stesso abbinamento, che non vedrai."], "Crea nuovo codice")) return;
  try {
    const { fs } = sdk;
    const destinatarioId = await recuperaDestinatario(ed.id, id, seg.receiverEnc);
    const destinatario = S.persone.get(destinatarioId);
    if (!destinatario) return toast("Dati cambiati dopo l'estrazione: rifai l'estrazione.", true);
    const codice = generaCodice();
    const hash = await idDaCodice(codice);
    const batch = fs.writeBatch(sdk.db);
    batch.delete(rif.codice(seg.codeHash));
    batch.set(rif.codice(hash), {
      editionId: ed.id, eventId: ed.publicId, giverId: id,
      used: false, usedAt: null, ...(await cifraNome(destinatario.name, codice)), createdAt: fs.serverTimestamp(),
    });
    batch.update(fs.doc(rif.segreti(), id), { code: codice, codeHash: hash });
    await batch.commit();
    toast(`Nuovo codice creato per ${p.name}. Usa «Invia su WhatsApp».`);
  } catch (e) { errore(e, "Non sono riuscito a creare il nuovo codice"); }
}

// ------------------------------------------------------------------ WhatsApp
function apriWhatsApp(numero, testo) {
  const url = `https://wa.me/${numero || ""}?text=${encodeURIComponent(testo)}`;
  // Niente "noopener" nelle opzioni: farebbe restituire sempre null e il pannello navigherebbe da solo.
  const w = window.open(url, "_blank");
  if (w) w.opener = null;
  else location.href = url; // popup bloccato: apro WhatsApp in questa scheda
}

function inviaWhatsApp(id) {
  const ed = edizione(), p = S.persone.get(id), seg = S.segreti.get(id);
  if (!seg || ed.stale || !ed.drawn) return toast("Rifai prima l'estrazione.", true);
  const r = normalizzaTelefono(p.phone);
  if (!r.ok) return toast("Il numero di telefono non è valido: correggilo.", true);
  const testo = [
    `Ciao ${p.name}! 🎅`,
    `Ecco il tuo codice personale per il Secret Santa «${ed.name}»:`,
    "",
    `*${formattaCodice(seg.code)}*`,
    "",
    `1️⃣ Apri il sito: ${urlSito()}`,
    "2️⃣ Scrivi il codice e tocca «Scopri».",
    "",
    "⚠️ Il codice funziona UNA SOLA VOLTA: aprilo quando puoi guardare lo schermo con calma e non chiudere la pagina finché non hai letto il nome. Se lo perdi, scrivimi e te ne do uno nuovo.",
  ].join("\n");
  apriWhatsApp(r.wa, testo);
}

$("btn-gruppo").addEventListener("click", () => {
  const ed = edizione();
  const testo = [
    `🎄 Secret Santa «${ed.name}»! 🎅`,
    "",
    "Ognuno di voi riceverà in privato un codice personale. Poi:",
    `1️⃣ apri ${urlSito()}`,
    "2️⃣ scrivi il tuo codice e tocca «Scopri»",
    "3️⃣ apri il pacco e scopri a chi devi fare il regalo 🎁",
    "",
    "⚠️ Il codice funziona una volta sola: aprilo quando puoi guardare lo schermo con calma e non chiudere la pagina finché non hai letto il nome.",
  ].join("\n");
  apriWhatsApp("", testo);
});

avvia();
