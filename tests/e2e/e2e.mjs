// Test end-to-end: pagine vere nel browser (Playwright/Chromium), SDK Firebase vero contro gli emulatori.
// Esecuzione (dalla cartella tests):  npm run test:e2e
//
// Cosa verifica: percorso admin completo (edizione, partecipanti, estrazione, WhatsApp, nuovo codice,
// rifai estrazione, avviso di estrazione da rifare), nessun abbinamento visibile o registrato,
// percorso completo del partecipante su schermo da telefono, errori, rete assente, movimento ridotto,
// immagini mancanti, nomi lunghi.

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { recuperaDestinatario, decifraNome, normalizzaCodice, offuscaDestinatario } from "../../js/crypto.js";

const { chromium } = createRequire(import.meta.url)("playwright");
const QUI = path.dirname(fileURLToPath(import.meta.url));
const RADICE = path.resolve(QUI, "../..");
const SHOTS = process.env.SHOTS_DIR || path.join(QUI, "shots");
fs.mkdirSync(SHOTS, { recursive: true });

const ADMIN = "organizzatore@test.example";
const SDK_BUNDLE = fs.readFileSync(path.join(QUI, ".cache/firebase-all.js"), "utf8");
const CONFIG_TEST = `export const firebaseConfig={apiKey:"fake",authDomain:"localhost",projectId:"demo-secretsanta",appId:"x"};export const FIREBASE_SDK="11.10.0";`;
const rules = fs.readFileSync(path.join(RADICE, "firestore.rules"), "utf8").replaceAll("ADMIN_EMAIL_QUI", ADMIN);

const passi = [];
const ok = (m) => { passi.push(m); console.log("  ✓ " + m); };

// ---------------------------------------------------------------- server statico
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".webp": "image/webp", ".png": "image/png" };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (p.endsWith("/")) p += "index.html";
  const f = path.join(RADICE, p);
  if (!f.startsWith(RADICE) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end("no"); }
  res.writeHead(200, { "content-type": MIME[path.extname(f)] || "application/octet-stream" });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(5173, "127.0.0.1", r));
const SITO = "http://127.0.0.1:5173/";

// ---------------------------------------------------------------- emulatore (lettura/scrittura "da fuori")
const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8080").split(":");
const env = await initializeTestEnvironment({ projectId: "demo-secretsanta", firestore: { rules, host, port: Number(port) } });
// withSecurityRulesDisabled non restituisce il valore della funzione: lo catturo io.
const dati = async (fn) => { let out; await env.withSecurityRulesDisabled(async (ctx) => { out = await fn(ctx.firestore()); }); return out; };
const { collection, getDocs, getDoc, doc, updateDoc, Timestamp, query, where } = await import("firebase/firestore");

async function leggiTutto(edId) {
  return dati(async (db) => {
    const persone = new Map((await getDocs(collection(db, "editions", edId, "people"))).docs.map((d) => [d.id, d.data()]));
    const segreti = new Map((await getDocs(collection(db, "editions", edId, "secrets"))).docs.map((d) => [d.id, d.data()]));
    const codici = new Map((await getDocs(query(collection(db, "codes"), where("editionId", "==", edId)))).docs.map((d) => [d.id, d.data()]));
    const ed = (await getDocs(collection(db, "editions"))).docs.find((d) => d.id === edId);
    return { persone, segreti, codici, ed: ed.data() };
  });
}
/** Abbinamenti veri, letti dal test con gli stessi mezzi che userebbe il proprietario del progetto. */
async function abbinamenti(edId) {
  const { persone, segreti } = await leggiTutto(edId);
  const m = new Map();
  for (const [g, s] of segreti) m.set(g, await recuperaDestinatario(edId, g, s.receiverEnc));
  return { m, persone, segreti };
}

// ---------------------------------------------------------------- browser
const browser = await chromium.launch();
const logConsole = [];
async function nuovoContesto({ email, opzioni = {}, immagini = true } = {}) {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, ...opzioni,
  });
  if (email) await ctx.addInitScript((e) => { window.__EMAIL__ = e; }, email);
  // Un solo bundle (una sola copia di @firebase/app): le altre URL dell'SDK lo ri-esportano.
  await ctx.route("https://www.gstatic.com/firebasejs/**", (r) => r.fulfill({
    status: 200, contentType: "text/javascript",
    body: r.request().url().endsWith("/firebase-app.js") ? SDK_BUNDLE : 'export * from "https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js";',
  }));
  await ctx.route("**/js/firebase-config.js", (r) => r.fulfill({ status: 200, contentType: "text/javascript", body: CONFIG_TEST }));
  await ctx.route("https://fonts.googleapis.com/**", (r) => r.fulfill({ status: 200, contentType: "text/css", body: "" }));
  await ctx.route("https://fonts.gstatic.com/**", (r) => r.abort());
  await ctx.route("https://wa.me/**", (r) => r.fulfill({ status: 200, contentType: "text/html", body: "<title>wa</title>" }));
  if (!immagini) await ctx.route("**/assets/*.webp", (r) => r.abort());
  return ctx;
}
async function nuovaPagina(ctx, nome) {
  const p = await ctx.newPage();
  p.on("console", (m) => logConsole.push({ nome, tipo: m.type(), testo: m.text() }));
  p.on("pageerror", (e) => logConsole.push({ nome, tipo: "pageerror", testo: String(e) }));
  return p;
}
/** Aspetta che il database (non solo l'interfaccia, che si aggiorna in modo ottimistico) arrivi allo stato atteso. */
async function finche(leggi, ok, cosa) {
  let v;
  for (let i = 0; i < 60; i++) { v = await leggi(); if (ok(v)) return v; await new Promise((r) => setTimeout(r, 150)); }
  throw new Error("Il database non è arrivato allo stato atteso: " + cosa);
}
const shot = (p, nome) => p.screenshot({ path: path.join(SHOTS, nome + ".png") });

try {
  // ============================================================== ADMIN
  console.log("\nAdmin");
  // -- account sbagliato
  {
    const ctx = await nuovoContesto({ email: "altro@test.example" });
    const p = await nuovaPagina(ctx, "admin-altro");
    await p.goto(SITO + "admin.html");
    await p.click("#btn-accedi");
    await p.waitForSelector("#vista-negato:not(.nascosto)");
    assert.equal(await p.locator("#vista-app").isVisible(), false);
    ok("un'altra email verificata vede «Account non autorizzato» e nessun dato");
    await shot(p, "admin-0-non-autorizzato");
    await ctx.close();
  }

  const ctxA = await nuovoContesto({ email: ADMIN });
  const admin = await nuovaPagina(ctxA, "admin");
  await admin.goto(SITO + "admin.html");
  await admin.click("#btn-accedi");
  await admin.waitForSelector("#vista-app:not(.nascosto)");
  ok("accesso admin con la email autorizzata");

  // -- nuova edizione
  await admin.click("#btn-nuova-ed");
  await admin.fill("#e-nome", "Natale test");
  await admin.fill("#e-anno", "2026");
  await admin.fill("#e-budget", "15 €");
  await admin.fill("#e-data", "2026-12-19");
  await admin.fill("#e-ora", "13:00");
  await admin.fill("#e-luogo", "Sala riunioni, 3° piano");
  await admin.click("dialog .bottone.verde");
  await admin.waitForSelector("#sez-edizione h2");
  assert.match(await admin.textContent("#sez-edizione"), /Natale test/);
  ok("edizione creata (nome, budget, data, luogo)");

  // -- partecipanti
  const PERSONE = [
    ["Anna Bianchi", "333 111 2233", "+39 333 111 2233"],
    ["Luca Verdi", "+39 348-1234567", "+39 348 123 4567"],
    ["Giulia Neri", "0039 349 7654321", "+39 349 765 4321"],
    ["Paolo Gialli", "(320) 555.1212", "+39 320 555 1212"],
    ["Maria Maddalena De Santis-Villaverde", "3391112222", "+39 339 111 2222"],
    ["Pneumonoultramicroscopicsilicovolcano", "+44 7911 123456", "+447 911 123 456"],
  ];
  for (const [n, t, atteso] of PERSONE) {
    await admin.fill("#p-nome", n);
    await admin.fill("#p-tel", t);
    const anteprima = await admin.textContent("#p-anteprima");
    assert.ok(anteprima.includes(atteso), `anteprima "${anteprima}" dovrebbe contenere ${atteso}`);
    await admin.click("#form-persona button[type=submit]");
    await admin.waitForFunction((x) => document.querySelector("#lista-persone").textContent.includes(x), n);
  }
  const testoLista = await admin.textContent("#lista-persone");
  for (const [, , atteso] of PERSONE) assert.ok(testoLista.includes(atteso), `lista senza ${atteso}`);
  ok("6 partecipanti aggiunti; numeri normalizzati e mostrati per controllo");

  // numero non valido rifiutato
  await admin.fill("#p-nome", "Errore");
  await admin.fill("#p-tel", "12");
  await admin.click("#form-persona button[type=submit]");
  assert.ok(!(await admin.textContent("#lista-persone")).includes("Errore"));
  ok("un numero non valido non viene salvato");
  await admin.fill("#p-nome", ""); await admin.fill("#p-tel", "");

  assert.equal(await admin.locator("#lista-persone button:has-text('WhatsApp')").first().isDisabled(), true);
  ok("prima dell'estrazione l'invio su WhatsApp è bloccato");

  // -- estrazione
  await admin.check("#vieta-reciproci");
  await admin.click("#btn-estrai");
  await admin.click("dialog .bottone.verde");
  await admin.waitForSelector("#sez-stato .stato.ok");
  const edId = (await dati(async (db) => (await getDocs(collection(db, "editions"))).docs[0].id));
  await finche(() => leggiTutto(edId), (x) => x.codici.size === 6 && x.segreti.size === 6, "6 codici dopo l'estrazione");
  let { m, persone } = await abbinamenti(edId);
  const ids = [...persone.keys()];
  assert.equal(m.size, 6);
  assert.deepEqual([...new Set(m.values())].sort(), [...ids].sort(), "ognuno riceve esattamente una volta");
  for (const [g, r] of m) { assert.notEqual(g, r); assert.notEqual(m.get(r), g, "nessuna coppia reciproca"); }
  ok("estrazione dal pannello: permutazione valida, nessun auto-regalo, nessuna coppia reciproca (verificato dal test leggendo il database)");
  await shot(admin, "admin-1-dopo-estrazione");

  // -- nessun abbinamento visibile nel pannello
  {
    const { segreti, codici } = await leggiTutto(edId);
    const html = await admin.content();
    const testo = await admin.evaluate(() => document.body.innerText);
    for (const s of segreti.values()) {
      assert.ok(!html.includes(s.code) && !testo.includes(s.code), "il codice non deve comparire nel DOM");
      assert.ok(!html.includes(s.receiverEnc), "l'abbinamento offuscato non deve comparire nel DOM");
    }
    for (const c of codici.values()) assert.ok(!html.includes(c.ct), "il testo cifrato non deve comparire nel DOM");
    const nomi = [...persone.values()].map((p) => p.name);
    const righe = await admin.locator(".persona").allTextContents();
    assert.equal(righe.length, 6);
    for (const r of righe) {
      const presenti = nomi.filter((n) => r.includes(n) && !nomi.some((altro) => altro !== n && altro.includes(n) && r.includes(altro)));
      assert.equal(presenti.length, 1, "ogni riga contiene solo il nome della propria persona: " + r);
    }
    // nessuna riga contiene il nome del destinatario (a meno che sia lo stesso testo: impossibile, nessuno pesca se stesso)
    for (const [g, r] of m) {
      const riga = righe.find((x) => x.includes(persone.get(g).name));
      assert.ok(!riga.includes(persone.get(r).name) || persone.get(r).name.includes(persone.get(g).name) || persone.get(g).name.includes(persone.get(r).name));
    }
    ok("nel pannello non compare nessun abbinamento (né nomi accanto, né codici, né dati cifrati nel DOM)");
  }

  // -- verifica dell'estrazione: solo l'esito, mai chi regala a chi
  {
    const nomi = [...persone.values()].map((p) => p.name);
    const leggiEsito = async () => {
      await admin.click("#btn-verifica");
      await admin.waitForSelector("dialog[open]");
      const t = await admin.textContent("dialog");
      assert.ok(!nomi.some((n) => t.includes(n)), "l'esito della verifica non deve contenere nomi");
      await admin.click("dialog .bottone");
      await admin.waitForSelector("dialog[open]", { state: "detached" }).catch(() => {});
      return t;
    };
    assert.match(await leggiEsito(), /Verifica superata/);
    ok("«Verifica estrazione»: esito positivo, senza nomi né abbinamenti");

    // prova negativa: simulo un'estrazione corrotta (due persone con lo stesso destinatario)
    const [gA, gB] = [...m.keys()];
    const originale = (await leggiTutto(edId)).segreti.get(gB).receiverEnc;
    await dati((db) => updateDoc(doc(db, "editions", edId, "secrets", gB), { receiverEnc: "x" }));
    await dati(async (db) => updateDoc(doc(db, "editions", edId, "secrets", gB), { receiverEnc: await offuscaDestinatario(edId, gB, m.get(gA)) }));
    await admin.waitForTimeout(900);
    const t2 = await leggiEsito();
    assert.match(t2, /Verifica NON superata/);
    assert.match(t2, /più di un regalo|se stesso|nome sbagliato/);
    await dati((db) => updateDoc(doc(db, "editions", edId, "secrets", gB), { receiverEnc: originale }));
    await admin.waitForTimeout(900);
    assert.match(await leggiEsito(), /Verifica superata/);
    ok("«Verifica estrazione»: riconosce un'estrazione corrotta (destinatario ripetuto) e poi torna positiva dopo il ripristino");
  }

  // -- «Ha estratto me?»: sì/no su una sola persona, mai altro
  {
    const nomi = [...persone.values()].map((p) => p.name);
    const io = [...m.keys()][0];
    const donatore = [...m].find(([, r]) => r === io)[0]; // chi ha estratto "io"
    const altro = [...m.keys()].find((x) => x !== io && x !== donatore); // uno che NON ha estratto "io"
    const controlla = async (chi) => {
      await admin.click("#btn-controlla");
      await admin.waitForSelector("dialog[open]");
      await admin.selectOption("#c-io", io);
      await admin.selectOption("#c-altro", chi);
      await admin.click("dialog .bottone.verde");
      await admin.waitForFunction(() => /(Sì|No), (ha|non ha) estratto te/.test(document.querySelector("dialog")?.textContent || ""));
      const t = await admin.textContent("dialog");
      await admin.click("dialog .bottone");
      await admin.waitForSelector("dialog[open]", { state: "detached" }).catch(() => {});
      return t;
    };
    const si = await controlla(donatore);
    assert.match(si, /Sì, ha estratto te/);
    assert.ok(si.includes(persone.get(donatore).name + " deve fare il regalo a te"));
    const no = await controlla(altro);
    assert.match(no, /No, non ha estratto te/);
    // la risposta "no" non rivela a chi lo fa: nessun altro nome oltre a quello controllato
    assert.ok(!nomi.filter((n) => n !== persone.get(altro).name && !persone.get(altro).name.includes(n) && !n.includes(persone.get(altro).name)).some((n) => no.includes(n)), "il «no» non deve contenere altri nomi");
    ok("«Ha estratto me?»: sì per chi mi ha estratto, no per un altro, e il «no» non rivela altri nomi");
  }

  // -- WhatsApp
  {
    const [g0] = [...m.keys()];
    const nome0 = persone.get(g0).name;
    const { segreti } = await leggiTutto(edId);
    const riga = admin.locator(".persona", { hasText: nome0 }).first();
    const [popup] = await Promise.all([ctxA.waitForEvent("page"), riga.locator("button:has-text('WhatsApp')").click()]);
    const url = popup.url();
    const u = new URL(url);
    assert.equal(u.origin + u.pathname, "https://wa.me/" + persone.get(g0).phone.replace("+", ""));
    const testo = u.searchParams.get("text");
    assert.ok(testo.includes(nome0) && testo.includes(SITO) && testo.includes(segreti.get(g0).code.slice(0, 5) + "-" + segreti.get(g0).code.slice(5)));
    assert.match(testo, /UNA SOLA VOLTA/);
    for (const n of [...persone.values()].map((p) => p.name).filter((n) => n !== nome0 && !nome0.includes(n))) assert.ok(!testo.includes(n), "il messaggio non contiene altri nomi");
    await popup.close();
    ok("«Invia su WhatsApp» apre wa.me/<numero>?text=… con saluto, link, codice personale e avviso monouso");

    const [popup2] = await Promise.all([ctxA.waitForEvent("page"), admin.click("#btn-gruppo")]);
    const u2 = new URL(popup2.url());
    assert.equal(u2.origin + u2.pathname, "https://wa.me/");
    const t2 = u2.searchParams.get("text");
    assert.ok(t2.includes(SITO));
    for (const s of segreti.values()) assert.ok(!t2.includes(s.code), "nessun codice nel messaggio di gruppo");
    await popup2.close();
    ok("«Messaggio per il gruppo» apre wa.me/?text=… con link e spiegazione, senza codici");
  }

  // ============================================================== PARTECIPANTE
  console.log("\nPartecipante");
  const { segreti } = await leggiTutto(edId);
  const nomeDi = (id) => persone.get(id).name;
  const codiceDi = (id) => segreti.get(id).code;
  const [g1, g2, g3, g4, g5, g6] = ids;

  // -- codice sbagliato / mal scritto
  {
    const ctx = await nuovoContesto();
    const p = await nuovaPagina(ctx, "part-sbagliato");
    await p.goto(SITO);
    await shot(p, "part-0-codice");
    await p.fill("#codice", "abc");
    await p.click("#form-codice button");
    assert.match(await p.textContent("#errore-codice"), /10 caratteri/);
    await p.fill("#codice", "ABCDE-0OIL1");
    await p.click("#form-codice button");
    assert.match(await p.textContent("#errore-codice"), /0, O, 1/);
    ok("codice troppo corto o con caratteri ambigui: messaggio chiaro, nessuna chiamata al database");
    await p.fill("#codice", "ZZZZZ-ZZZZZ");
    await p.click("#form-codice button");
    await p.click("#btn-scopri", { force: true });
    await p.waitForSelector("#s-errore.attiva", { timeout: 15000 });
    assert.match(await p.textContent("#msg-errore"), /scritto male|già stato usato/);
    await shot(p, "part-1-codice-errato");
    ok("codice inesistente: «scritto male oppure già usato»");
    await ctx.close();
  }

  // -- percorso completo (telefono), con codice scritto in minuscolo, con spazi e trattini
  const attesoNome = nomeDi(m.get(g1));
  {
    const ctx = await nuovoContesto();
    const p = await nuovaPagina(ctx, "part-completo");
    await p.goto(SITO);
    const c = codiceDi(g1);
    await p.fill("#codice", " " + c.slice(0, 3).toLowerCase() + " " + c.slice(3, 7).toLowerCase() + "-" + c.slice(7).toLowerCase());
    await p.click("#form-codice button");
    await p.waitForSelector("#s-avviso.attiva");
    assert.match(await p.textContent("#s-avviso"), /una volta sola/);
    assert.match(await p.textContent("#s-avviso"), /non chiudere la pagina/);
    await shot(p, "part-2-avviso");
    // al semplice caricamento / conferma il codice NON è consumato
    let cod = (await leggiTutto(edId)).codici;
    assert.ok([...cod.values()].every((x) => x.used === false));
    ok("lettura dell'avviso: il codice non è ancora consumato");

    await p.click("#btn-scopri", { force: true });
    await p.waitForSelector("#s-caricamento.attiva");
    await shot(p, "part-3-caricamento");
    assert.equal(await p.locator("#s-caricamento img").count(), 0);
    ok("caricamento natalizio senza personaggi");
    await p.waitForSelector("#s-rivelazione.attiva", { timeout: 20000 });
    cod = (await leggiTutto(edId)).codici;
    const usati = [...cod.values()].filter((x) => x.used);
    assert.equal(usati.length, 1);
    assert.ok(usati[0].usedAt && usati[0].usedAt.toDate);
    ok("«Scopri» consuma il codice (used=true, usedAt dell'ora del server)");
    await shot(p, "part-4-pacco");

    await p.click("#pacco", { force: true });
    await p.waitForTimeout(1050);
    await shot(p, "part-5-coperchio");
    await p.waitForTimeout(1500);
    await shot(p, "part-6-legge");
    await p.waitForTimeout(1500);
    await shot(p, "part-7-alza-gli-occhi");
    await p.waitForSelector("#s-rivelazione[data-fase=scrive]", { timeout: 8000 });
    await shot(p, "part-8-scrive");
    await p.waitForSelector("#s-rivelazione[data-fase=fine]", { timeout: 8000 });
    await p.waitForTimeout(1200);
    await shot(p, "part-9-finale");
    const nomeMostrato = await p.evaluate(() => document.querySelector("#nome-testo").textContent);
    assert.equal(nomeMostrato, attesoNome);
    assert.equal(await p.textContent("#nome-sr"), attesoNome);
    ok(`la rivelazione mostra il nome corretto («${attesoNome}») su foglio vuoto, con scrittura a mano`);
    const info = await p.textContent("#info-evento");
    assert.ok(info.includes("15 €") && info.includes("Sala riunioni, 3° piano") && /19 dicembre 2026/.test(info) && info.includes("13:00"), info);
    ok("compaiono budget, data e luogo");
    await shot(p, "part-10-info");

    // nulla salvato sul dispositivo
    const salvato = await p.evaluate(async () => ({
      ls: Object.keys(localStorage).length, ss: Object.keys(sessionStorage).length,
      idb: ((await indexedDB.databases?.()) || []).map((d) => d.name), url: location.href, cookie: document.cookie,
    }));
    // L'SDK Firebase tiene da solo un piccolo database "heartbeat" (data dell'ultimo avvio): non contiene dati nostri.
    const idbNostri = salvato.idb.filter((n) => !/^firebase-heartbeat-database$/.test(n));
    assert.deepEqual([salvato.ls, salvato.ss, idbNostri.length], [0, 0, 0], JSON.stringify(salvato));
    assert.ok(!salvato.url.includes(encodeURIComponent(attesoNome)) && !salvato.url.includes("#") && !salvato.url.includes("?"));
    ok("nulla viene salvato sul dispositivo (localStorage, sessionStorage, IndexedDB, URL)");

    // ---- stessa pagina nuova, subito dopo: la rilettura entro 2 minuti funziona (nuovo tentativo dopo rete caduta)
    const p2 = await nuovaPagina(ctx, "part-riprova-2min");
    await p2.goto(SITO);
    await p2.fill("#codice", c);
    await p2.click("#form-codice button");
    await p2.click("#btn-scopri", { force: true });
    await p2.waitForSelector("#s-rivelazione.attiva", { timeout: 20000 });
    assert.equal(await p2.evaluate(() => document.querySelector("#nome-testo").textContent), attesoNome);
    ok("entro 2 minuti dal consumo il nome si può rileggere (rete caduta dopo il consumo)");
    await ctx.close();

    // ---- dopo 2 minuti: rifiutato. Simulo spostando usedAt indietro di 3 minuti.
    await dati(async (db) => {
      const docs = (await getDocs(query(collection(db, "codes"), where("editionId", "==", edId)))).docs;
      for (const d of docs) if (d.data().used) await updateDoc(d.ref, { usedAt: Timestamp.fromMillis(Date.now() - 3 * 60000) });
    });
    const ctx3 = await nuovoContesto();
    const p3 = await nuovaPagina(ctx3, "part-doppio");
    await p3.goto(SITO);
    await p3.fill("#codice", c);
    await p3.click("#form-codice button");
    await p3.click("#btn-scopri", { force: true });
    await p3.waitForSelector("#s-errore.attiva", { timeout: 15000 });
    assert.match(await p3.textContent("#msg-errore"), /già stato usato/);
    assert.equal(await p3.locator("#nome-testo").textContent(), "");
    await shot(p3, "part-11-gia-usato");
    ok("secondo utilizzo dopo i 2 minuti: rifiutato con messaggio chiaro, nome mai mostrato");
    await ctx3.close();
  }

  // -- il pannello admin mostra «usato» con data e ora, ma non l'abbinamento
  {
    await admin.waitForFunction((n) => [...document.querySelectorAll(".persona")].some((r) => r.textContent.includes(n) && /Codice usato il .* alle /.test(r.textContent)), nomeDi(g1), { timeout: 8000 });
    const riga = await admin.locator(".persona", { hasText: nomeDi(g1) }).first().textContent();
    assert.match(riga, /Codice usato il \d{1,2}\/\d{1,2}\/\d{4} alle \d{2}:\d{2}/);
    assert.ok(!riga.includes(attesoNome));
    ok("il pannello mostra «Codice usato il … alle …» in tempo reale, senza l'abbinamento");
    await shot(admin, "admin-2-stato-usato");
  }

  // -- rete assente, poi ripristinata
  {
    const ctx = await nuovoContesto();
    const p = await nuovaPagina(ctx, "part-offline");
    await p.goto(SITO);
    await p.fill("#codice", codiceDi(g2));
    await p.click("#form-codice button");
    await p.waitForSelector("#s-avviso.attiva");
    await ctx.setOffline(true);
    await p.click("#btn-scopri", { force: true });
    await p.waitForSelector("#s-errore.attiva", { timeout: 20000 });
    assert.match(await p.textContent("#msg-errore"), /collegarmi a internet/);
    assert.equal(await p.locator("#btn-riprova").isVisible(), true);
    await shot(p, "part-12-rete");
    let usatiG2 = [...(await leggiTutto(edId)).codici.values()].filter((x) => x.used).length;
    assert.equal(usatiG2, 1, "senza rete il codice non viene consumato (solo quello del test precedente)");
    await ctx.setOffline(false);
    await p.click("#btn-riprova");
    await p.waitForSelector("#s-rivelazione.attiva", { timeout: 20000 });
    assert.equal(await p.evaluate(() => document.querySelector("#nome-testo").textContent), nomeDi(m.get(g2)));
    ok("senza rete: messaggio chiaro, codice non consumato; tornata la rete «Riprova» funziona");
    await ctx.close();
  }

  // -- movimento ridotto: direttamente l'immagine finale con il nome
  {
    const ctx = await nuovoContesto({ opzioni: { reducedMotion: "reduce" } });
    const p = await nuovaPagina(ctx, "part-ridotto");
    await p.goto(SITO);
    await p.fill("#codice", codiceDi(g3));
    await p.click("#form-codice button");
    await p.click("#btn-scopri", { force: true });
    await p.waitForSelector("#s-rivelazione.attiva", { timeout: 20000 });
    await p.waitForTimeout(400);
    assert.equal(await p.locator(".pacco-davanti").isVisible(), false);
    assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector(".fd")).opacity), "1");
    assert.equal(await p.evaluate(() => document.querySelector("#nome-testo").textContent), nomeDi(m.get(g3)));
    assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector("#neve")).display), "none");
    await shot(p, "part-13-movimento-ridotto");
    ok("prefers-reduced-motion: scena finale subito, con nome, senza neve né animazioni");
    await ctx.close();
  }

  // -- immagini mancanti: lista disegnata in CSS con il nome
  {
    const ctx = await nuovoContesto({ immagini: false });
    const p = await nuovaPagina(ctx, "part-senza-immagini");
    await p.goto(SITO);
    await p.fill("#codice", codiceDi(g4));
    await p.click("#form-codice button");
    await p.click("#btn-scopri", { force: true });
    await p.waitForSelector("#s-rivelazione.attiva", { timeout: 20000 });
    await p.click("#pacco", { force: true });
    await p.waitForSelector("#s-rivelazione[data-fase=fine]", { timeout: 15000 });
    await p.waitForTimeout(1500);
    assert.equal(await p.evaluate(() => document.querySelector("#scena").classList.contains("senza-immagini")), true);
    assert.equal(await p.locator(".lista-css").isVisible(), true);
    assert.equal(await p.evaluate(() => document.querySelector("#nome-testo").textContent), nomeDi(m.get(g4)));
    await shot(p, "part-14-senza-immagini");
    ok("immagini mancanti: compare la lista disegnata in CSS con il nome");
    await ctx.close();
  }

  // -- nomi lunghi su schermo piccolo (320 px) e su schermo largo
  for (const [etichetta, larghezza, altezza] of [["320px", 320, 640], ["tablet", 820, 1100]]) {
    for (const lungo of [ids.find((x) => nomeDi(x).startsWith("Maria Maddalena")), ids.find((x) => nomeDi(x).startsWith("Pneumono"))]) {
      const giver = [...m].find(([, r]) => r === lungo)[0];
      // il codice del donatore potrebbe essere già usato: ne creo uno nuovo dal pannello? Più semplice: nuovo codice via UI.
      await admin.evaluate(() => { document.querySelector("#toast").textContent = ""; });
      await admin.locator(".persona", { hasText: nomeDi(giver) }).first().locator("button:has-text('Nuovo codice')").click();
      await admin.click("dialog .bottone.verde");
      await admin.waitForFunction(() => document.querySelector("#toast") && /Nuovo codice creato/.test(document.querySelector("#toast").textContent));
      const nuovo = (await leggiTutto(edId)).segreti.get(giver).code;
      const ctx = await nuovoContesto({ opzioni: { viewport: { width: larghezza, height: altezza } } });
      const p = await nuovaPagina(ctx, "part-lungo");
      await p.goto(SITO);
      await p.fill("#codice", nuovo);
      await p.click("#form-codice button");
      await p.click("#btn-scopri", { force: true });
      await p.waitForSelector("#s-rivelazione.attiva", { timeout: 20000 });
      await p.click("#pacco", { force: true });
      await p.waitForSelector("#s-rivelazione[data-fase=fine]", { timeout: 15000 });
      await p.waitForTimeout(800);
      const r = await p.evaluate(() => {
        const t = document.querySelector("#nome-testo"), a = t.parentElement, s = document.querySelector("#scena").getBoundingClientRect();
        const tb = t.getBoundingClientRect(), ab = a.getBoundingClientRect();
        return { sw: t.scrollWidth, cw: a.clientWidth, sh: t.scrollHeight, ch: a.clientHeight, dentro: tb.left >= ab.left - 6 && tb.right <= ab.right + 6 && tb.top >= ab.top - 6 && tb.bottom <= ab.bottom + 6, font: getComputedStyle(t).fontSize, scrollOrizz: document.documentElement.scrollWidth > innerWidth, nome: t.textContent, sx: s.width };
      });
      assert.ok(r.dentro && r.sw <= r.cw + 1 && r.sh <= r.ch + 1, `nome fuori dal foglio: ${JSON.stringify(r)}`);
      assert.equal(r.scrollOrizz, false, "nessuno scorrimento orizzontale");
      await shot(p, `part-15-lungo-${etichetta}-${nomeDi(lungo).slice(0, 5)}`);
      ok(`${etichetta}: «${r.nome.slice(0, 22)}…» sta nel foglio (carattere ${r.font})`);
      await ctx.close();
    }
  }

  // ============================================================== NUOVO CODICE, MODIFICHE, RIFAI
  console.log("\nGestione dopo l'estrazione");
  {
    // Nuovo codice: stesso abbinamento, vecchio codice annullato
    const prima = await leggiTutto(edId);
    const vecchio = prima.segreti.get(g5);
    const destPrima = await recuperaDestinatario(edId, g5, vecchio.receiverEnc);
    await admin.evaluate(() => { document.querySelector("#toast").textContent = ""; });
    await admin.locator(".persona", { hasText: nomeDi(g5) }).first().locator("button:has-text('Nuovo codice')").click();
    await admin.click("dialog .bottone.verde");
    await admin.waitForFunction(() => /Nuovo codice creato/.test(document.querySelector("#toast").textContent));
    const dopo = await leggiTutto(edId);
    const nuovo = dopo.segreti.get(g5);
    assert.notEqual(nuovo.code, vecchio.code);
    assert.ok(!dopo.codici.has(vecchio.codeHash), "il vecchio codice è annullato");
    assert.ok(dopo.codici.has(nuovo.codeHash));
    assert.equal(await recuperaDestinatario(edId, g5, nuovo.receiverEnc), destPrima, "stesso abbinamento");
    const nomeDecifrato = await decifraNome(dopo.codici.get(nuovo.codeHash), normalizzaCodice(nuovo.code));
    assert.equal(nomeDecifrato, persone.get(destPrima).name);
    ok("«Nuovo codice»: vecchio codice annullato, nuovo codice con lo stesso abbinamento (mai mostrato)");
  }

  {
    // Aggiungere qualcuno dopo l'estrazione: avviso e blocco dell'invio
    await admin.fill("#p-nome", "Sara Dopo");
    await admin.fill("#p-tel", "3335550000");
    await admin.click("#form-persona button[type=submit]");
    assert.match(await admin.textContent("dialog"), /va rifatta tutta/);
    await admin.click("dialog .bottone:not(.verde):not(.chiaro)");
    await admin.waitForSelector("#sez-stato .stato.attenzione");
    assert.match(await admin.textContent("#sez-stato"), /va rifatta tutta/);
    const abilitati = await admin.locator("#lista-persone button:has-text('WhatsApp'):enabled").count();
    assert.equal(abilitati, 0);
    assert.equal(await admin.locator("#lista-persone button:has-text('Nuovo codice'):enabled").count(), 0);
    await shot(admin, "admin-3-da-rifare");
    ok("persona aggiunta dopo l'estrazione: avviso «va rifatta tutta» e invio dei codici bloccato");

    // Rifai estrazione: conferma con numero di codici già aperti; vecchi codici annullati
    const vecchi = [...(await leggiTutto(edId)).codici.keys()];
    await admin.uncheck("#vieta-reciproci");
    await admin.click("#btn-estrai");
    const conf = await admin.textContent("dialog");
    assert.match(conf, /hanno già aperto il codice|ha già aperto il codice/);
    assert.match(conf, /Scambi reciproci: consentiti/);
    await shot(admin, "admin-4-conferma-rifai");
    await admin.click("dialog .bottone:not(.verde):not(.chiaro)");
    await admin.waitForSelector("#sez-stato .stato.ok");
    const rifatto = await finche(() => leggiTutto(edId), (x) => x.codici.size === 7 && x.segreti.size === 7 && !vecchi.some((v) => x.codici.has(v)), "7 codici nuovi dopo il rifacimento");
    assert.equal(rifatto.persone.size, 7);
    assert.equal(rifatto.codici.size, 7);
    for (const v of vecchi) assert.ok(!rifatto.codici.has(v), "tutti i vecchi codici sono annullati");
    assert.equal([...rifatto.codici.values()].filter((c) => c.used).length, 0);
    const m2 = (await abbinamenti(edId)).m;
    assert.deepEqual([...new Set(m2.values())].sort(), [...rifatto.persone.keys()].sort());
    for (const [g, r] of m2) assert.notEqual(g, r);
    await admin.waitForFunction(() => [...document.querySelectorAll("#lista-persone button")].filter((b) => b.textContent.includes("WhatsApp") && !b.disabled).length === 7, null, { timeout: 8000 });
    ok("«Rifai estrazione»: mostra quante persone hanno già aperto il codice, annulla tutti i vecchi codici, nuova estrazione valida con 7 persone; invio sbloccato");
  }

  {
    // Rimuovere dopo l'estrazione
    const prima = await leggiTutto(edId);
    const sara = [...prima.persone].find(([, p]) => p.name === "Sara Dopo")[0];
    await admin.locator(".persona", { hasText: "Sara Dopo" }).first().locator("button[aria-label^='Rimuovi']").click();
    await admin.click("dialog .bottone:not(.verde):not(.chiaro)");
    await admin.waitForSelector("#sez-stato .stato.attenzione");
    const dopo = await finche(() => leggiTutto(edId), (x) => !x.persone.has(sara) && !x.segreti.has(sara), "persona rimossa");
    assert.ok(!dopo.persone.has(sara) && !dopo.segreti.has(sara));
    assert.equal(await admin.locator("#lista-persone button:has-text('WhatsApp'):enabled").count(), 0);
    ok("persona rimossa dopo l'estrazione: avviso e invio bloccato");
    // ripristino per i test successivi
    await admin.click("#btn-estrai");
    await admin.click("dialog .bottone:not(.verde):not(.chiaro)");
    await admin.waitForSelector("#sez-stato .stato.ok");
  }

  // -- edizioni archiviate: consultabili, mai con gli abbinamenti
  {
    await admin.click("#sez-edizione button:has-text('Archivia')");
    await admin.waitForSelector(".pill-sola-lettura");
    assert.equal(await admin.locator("#form-persona").isVisible(), false);
    assert.equal(await admin.locator("#sez-estrazione").isVisible(), false);
    assert.equal(await admin.locator("#lista-persone button").count(), 0);
    const html = await admin.content();
    const { segreti: sg, codici } = await leggiTutto(edId);
    for (const s of sg.values()) assert.ok(!html.includes(s.code));
    assert.match(await admin.textContent("#sel-edizione"), /archiviata/);
    await shot(admin, "admin-5-archiviata");
    ok("edizione archiviata: consultabile in sola lettura, senza azioni e senza abbinamenti");
    await admin.click("#sez-edizione button:has-text('Riapri')");
    await admin.waitForSelector("#form-persona:not(.nascosto)");
    // nuova edizione copiando i partecipanti
    await admin.click("#btn-nuova-ed");
    await admin.fill("#e-nome", "Natale 2027");
    await admin.fill("#e-anno", "2027");
    await admin.click("dialog .bottone.verde");
    await admin.waitForFunction(() => document.querySelector("#sez-edizione h2")?.textContent.includes("2027"));
    await admin.waitForFunction(() => document.querySelector("#n-persone").textContent === "6");
    assert.match(await admin.textContent("#sel-edizione"), /Natale 2027/);
    ok("nuova edizione per anno, con copia dei partecipanti; l'edizione precedente resta consultabile");
  }

  // ============================================================== CONSOLE
  console.log("\nConsole e log");
  {
    const adminLog = logConsole.filter((l) => l.nome === "admin");
    assert.equal(adminLog.length, 0, "il pannello admin non scrive nulla in console: " + JSON.stringify(adminLog));
    const errori = logConsole.filter((l) => ["pageerror", "error"].includes(l.tipo) && !/Failed to load resource|net::ERR|403|Unable to|permission/i.test(l.testo));
    assert.equal(errori.length, 0, JSON.stringify(errori));
    const tutto = JSON.stringify(logConsole);
    for (const s of (await leggiTutto(edId)).segreti.values()) assert.ok(!tutto.includes(s.code));
    ok("nessun messaggio in console dal pannello admin, nessun errore JavaScript, nessun codice nei log");
  }

  console.log(`\nTUTTO OK: ${passi.length} verifiche superate. Screenshot in ${SHOTS}`);
} catch (e) {
  console.error("\n✗ FALLITO:", e && e.message ? e.message : e, e && e.stack ? e.stack.split("\n").filter((l) => l.includes("e2e.mjs")).slice(0, 2).join(" | ") : "");
  for (const c of browser.contexts()) for (const pg of c.pages()) {
    try { console.error("avviaAdmin:", await pg.evaluate(() => import("/js/firebase-client.js").then((m) => m.avviaAdmin()).then(() => "ok", (e) => String(e) + " " + (e.stack || "").slice(0, 400)))); } catch { /* ignora */ }
    try { console.error("Pagina", pg.url(), "->", JSON.stringify((await pg.evaluate(() => document.body.innerText)).slice(0, 1500))); } catch { /* chiusa */ }
  }
  if (logConsole.length) console.error("Console del browser (ultime):", JSON.stringify(logConsole.slice(-12), null, 1));
  process.exitCode = 1;
} finally {
  await browser.close();
  await env.cleanup();
  server.close();
}
