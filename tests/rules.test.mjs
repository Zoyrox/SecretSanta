// Test delle regole Firestore con l'emulatore.
// Esecuzione: npm run test:rules (dalla cartella tests) oppure
//   firebase emulators:exec --only firestore --project demo-secretsanta "node --test tests/rules.test.mjs"

import { readFileSync } from "node:fs";
import { before, after, beforeEach, describe, it } from "node:test";
import { initializeTestEnvironment, assertSucceeds, assertFails } from "@firebase/rules-unit-testing";
import {
  doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection, addDoc, serverTimestamp, Timestamp, query, where,
} from "firebase/firestore";

const ADMIN = "organizzatore@test.example";
const rules = readFileSync(new URL("../firestore.rules", import.meta.url), "utf8").replaceAll("ADMIN_EMAIL_QUI", ADMIN);
let env;

before(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8080").split(":");
  env = await initializeTestEnvironment({ projectId: "demo-secretsanta", firestore: { rules, host, port: Number(port) } });
});
after(async () => env && env.cleanup());

const HASH = "a".repeat(64);
const codiceBase = (extra = {}) => ({
  editionId: "ed1", eventId: "ev1", giverId: "p1", used: false, usedAt: null,
  salt: "s", iv: "i", ct: "c", ...extra,
});

async function semina(usedAtMsFa = null) {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "codes", HASH), codiceBase(usedAtMsFa === null ? {} : {
      used: true, usedAt: Timestamp.fromMillis(Date.now() - usedAtMsFa),
    }));
    await setDoc(doc(db, "events", "ev1"), { name: "Natale", budget: "15 €" });
    await setDoc(doc(db, "editions", "ed1"), { name: "Natale", year: 2026 });
    await setDoc(doc(db, "editions", "ed1", "people", "p1"), { name: "Anna", phone: "+393331234567" });
    await setDoc(doc(db, "editions", "ed1", "secrets", "p1"), { code: "XXXXXXXXXX", receiverEnc: "zz" });
  });
}

beforeEach(async () => { await env.clearFirestore(); });

const adminDb = () => env.authenticatedContext("u-admin", { email: ADMIN, email_verified: true }).firestore();
const altroDb = () => env.authenticatedContext("u-altro", { email: "altro@test.example", email_verified: true }).firestore();
const nonVerificatoDb = () => env.authenticatedContext("u-nv", { email: ADMIN, email_verified: false }).firestore();
const anonDb = () => env.authenticatedContext("u-anon").firestore(); // accesso anonimo, senza email
const ospiteDb = () => env.unauthenticatedContext().firestore();

describe("accesso admin", () => {
  it("l'admin legge e scrive edizioni, partecipanti, segreti e codici", async () => {
    await semina();
    const db = adminDb();
    await assertSucceeds(getDoc(doc(db, "editions", "ed1")));
    await assertSucceeds(getDocs(collection(db, "editions")));
    await assertSucceeds(getDoc(doc(db, "editions", "ed1", "people", "p1")));
    await assertSucceeds(getDoc(doc(db, "editions", "ed1", "secrets", "p1")));
    await assertSucceeds(setDoc(doc(db, "editions", "ed1", "people", "p2"), { name: "Luca" }));
    await assertSucceeds(getDocs(query(collection(db, "codes"), where("editionId", "==", "ed1"))));
    await assertSucceeds(setDoc(doc(db, "codes", "b".repeat(64)), codiceBase()));
    await assertSucceeds(deleteDoc(doc(db, "codes", HASH)));
    await assertSucceeds(setDoc(doc(db, "events", "ev1"), { name: "Natale" }));
  });

  for (const [nome, get] of [
    ["un'altra email verificata", altroDb],
    ["la stessa email non verificata", nonVerificatoDb],
    ["un utente anonimo", anonDb],
    ["nessun accesso", ospiteDb],
  ]) {
    it(`accesso admin negato a: ${nome}`, async () => {
      await semina();
      const db = get();
      await assertFails(getDoc(doc(db, "editions", "ed1")));
      await assertFails(getDocs(collection(db, "editions")));
      await assertFails(getDoc(doc(db, "editions", "ed1", "people", "p1")));
      await assertFails(getDocs(collection(db, "editions", "ed1", "people")));
      await assertFails(getDoc(doc(db, "editions", "ed1", "secrets", "p1")));
      await assertFails(getDocs(collection(db, "editions", "ed1", "secrets")));
      await assertFails(setDoc(doc(db, "editions", "ed1"), { name: "x" }));
      await assertFails(setDoc(doc(db, "editions", "ed1", "secrets", "p1"), { code: "x" }));
      await assertFails(getDocs(query(collection(db, "codes"), where("editionId", "==", "ed1"))));
      await assertFails(setDoc(doc(db, "codes", "c".repeat(64)), codiceBase()));
      await assertFails(deleteDoc(doc(db, "codes", HASH)));
      await assertFails(setDoc(doc(db, "events", "ev1"), { name: "x" }));
    });
  }
});

describe("codice monouso", () => {
  it("lettura senza consumo rifiutata", async () => {
    await semina();
    await assertFails(getDoc(doc(ospiteDb(), "codes", HASH)));
  });

  it("consumo valido, poi lettura consentita", async () => {
    await semina();
    const db = ospiteDb();
    await assertSucceeds(updateDoc(doc(db, "codes", HASH), { used: true, usedAt: serverTimestamp() }));
    const snap = await assertSucceeds(getDoc(doc(db, "codes", HASH)));
    if (snap.data().used !== true) throw new Error("used dovrebbe essere true");
  });

  it("secondo utilizzo rifiutato", async () => {
    await semina();
    await assertSucceeds(updateDoc(doc(ospiteDb(), "codes", HASH), { used: true, usedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(env.unauthenticatedContext().firestore(), "codes", HASH), { used: true, usedAt: serverTimestamp() }));
  });

  it("lettura rifiutata dopo 2 minuti, consentita prima", async () => {
    await semina(3 * 60 * 1000);
    await assertFails(getDoc(doc(ospiteDb(), "codes", HASH)));
    await env.clearFirestore();
    await semina(60 * 1000);
    await assertSucceeds(getDoc(doc(ospiteDb(), "codes", HASH)));
  });

  it("non si può modificare altro né mettere un'ora diversa", async () => {
    await semina();
    const db = ospiteDb();
    const ref = doc(db, "codes", HASH);
    await assertFails(updateDoc(ref, { used: true, usedAt: Timestamp.fromMillis(Date.now()) })); // ora del client
    await assertFails(updateDoc(ref, { used: true, usedAt: serverTimestamp(), ct: "altro" }));
    await assertFails(updateDoc(ref, { used: true, usedAt: serverTimestamp(), giverId: "p9" }));
    await assertFails(updateDoc(ref, { ct: "altro" }));
    await assertFails(updateDoc(ref, { used: false }));
    await assertFails(updateDoc(ref, { used: true })); // senza usedAt
  });

  it("non si può riportare used a false né cambiare dopo il consumo", async () => {
    await semina(1000);
    const ref = doc(ospiteDb(), "codes", HASH);
    await assertFails(updateDoc(ref, { used: false, usedAt: null }));
    await assertFails(updateDoc(ref, { usedAt: serverTimestamp() }));
  });

  it("il partecipante non può elencare, creare o cancellare", async () => {
    await semina();
    const db = ospiteDb();
    await assertFails(getDocs(collection(db, "codes")));
    await assertFails(getDocs(query(collection(db, "codes"), where("used", "==", false))));
    await assertFails(setDoc(doc(db, "codes", "d".repeat(64)), codiceBase()));
    await assertFails(addDoc(collection(db, "codes"), codiceBase()));
    await assertFails(deleteDoc(doc(db, "codes", HASH)));
  });

  it("un codice inesistente non si legge né si consuma", async () => {
    await semina();
    const db = ospiteDb();
    await assertFails(getDoc(doc(db, "codes", "e".repeat(64))));
    await assertFails(updateDoc(doc(db, "codes", "e".repeat(64)), { used: true, usedAt: serverTimestamp() }));
  });
});

describe("dati dell'evento", () => {
  it("leggibili per ID, non elencabili, non scrivibili", async () => {
    await semina();
    const db = ospiteDb();
    await assertSucceeds(getDoc(doc(db, "events", "ev1")));
    await assertFails(getDocs(collection(db, "events")));
    await assertFails(setDoc(doc(db, "events", "ev1"), { budget: "1000 €" }));
    await assertFails(deleteDoc(doc(db, "events", "ev1")));
  });
});
