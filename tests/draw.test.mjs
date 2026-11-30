import { test } from "node:test";
import assert from "node:assert/strict";
import { estrai, permutazioneValida, interoCasuale } from "../js/draw.js";
import {
  generaCodice, normalizzaCodice, codiceValido, idDaCodice, cifraNome, decifraNome, ALFABETO,
  offuscaDestinatario, recuperaDestinatario, formattaCodice,
} from "../js/crypto.js";

const ids = (n) => Array.from({ length: n }, (_, i) => "p" + i);

function controlla(mappa, lista, vieta) {
  assert.equal(mappa.size, lista.length);
  const riceventi = new Set();
  for (const id of lista) {
    const r = mappa.get(id);
    assert.ok(r !== undefined, "ogni donatore ha un destinatario");
    assert.notEqual(r, id, "nessuno pesca se stesso");
    assert.ok(lista.includes(r));
    riceventi.add(r);
    if (vieta) assert.notEqual(mappa.get(r), id, "nessuna coppia reciproca");
  }
  assert.equal(riceventi.size, lista.length, "ognuno riceve esattamente una volta");
}

for (const vieta of [false, true]) {
  test(`estrazione da 3 a 12 persone, vieta reciproci = ${vieta}`, () => {
    for (let n = 3; n <= 12; n++) {
      for (let k = 0; k < 2000; k++) controlla(estrai(ids(n), { vietaReciproci: vieta }), ids(n), vieta);
    }
  });
}

test("meno di 3 persone: errore", () => {
  assert.throws(() => estrai(ids(2)));
  assert.throws(() => estrai([]));
});

test("senza divieto i reciproci possono capitare, con divieto mai", () => {
  let reciproci = 0;
  for (let k = 0; k < 3000; k++) {
    const m = estrai(ids(4), { vietaReciproci: false });
    for (const [a, b] of m) if (m.get(b) === a) reciproci++;
  }
  assert.ok(reciproci > 0, "con 4 persone e senza divieto compaiono coppie reciproche");
});

test("uniformità: n=3 senza divieto, i 2 derangement sono equiprobabili", () => {
  const conta = new Map();
  const N = 20000;
  for (let k = 0; k < N; k++) {
    const m = estrai(ids(3));
    const chiave = ids(3).map((i) => m.get(i)).join(">");
    conta.set(chiave, (conta.get(chiave) || 0) + 1);
  }
  assert.equal(conta.size, 2);
  for (const v of conta.values()) assert.ok(Math.abs(v / N - 0.5) < 0.03, `frequenza ${v / N}`);
});

test("uniformità: n=4, 9 derangement equiprobabili (chi quadro)", () => {
  const conta = new Map();
  const N = 45000;
  for (let k = 0; k < N; k++) {
    const m = estrai(ids(4));
    const chiave = ids(4).map((i) => m.get(i)).join(">");
    conta.set(chiave, (conta.get(chiave) || 0) + 1);
  }
  assert.equal(conta.size, 9);
  const atteso = N / 9;
  let chi = 0;
  for (const v of conta.values()) chi += (v - atteso) ** 2 / atteso;
  assert.ok(chi < 26.1, `chi quadro ${chi.toFixed(2)} (soglia 26.1, 8 gdl, p=0.001)`);
});

test("interoCasuale è nell'intervallo e senza distorsione evidente", () => {
  const c = new Array(7).fill(0);
  for (let i = 0; i < 70000; i++) c[interoCasuale(7)]++;
  for (const v of c) assert.ok(Math.abs(v - 10000) < 500);
  assert.throws(() => interoCasuale(0));
});

test("permutazioneValida rifiuta permutazioni sbagliate", () => {
  assert.equal(permutazioneValida([0, 2, 1], false), false); // 0 pesca se stesso
  assert.equal(permutazioneValida([1, 1, 0], false), false); // doppione
  assert.equal(permutazioneValida([1, 0, 3, 2], true), false); // reciproci
  assert.equal(permutazioneValida([1, 0, 3, 2], false), true);
  assert.equal(permutazioneValida([1, 2, 0], true), true);
});

test("codici: 10 caratteri, alfabeto senza ambigui, normalizzazione", () => {
  assert.equal(ALFABETO.length, 32);
  for (const x of "01IO") assert.ok(!ALFABETO.includes(x));
  const visti = new Set();
  for (let i = 0; i < 2000; i++) {
    const c = generaCodice();
    assert.equal(c.length, 10);
    assert.ok(codiceValido(c));
    visti.add(c);
  }
  assert.equal(visti.size, 2000);
  assert.equal(normalizzaCodice(" abcde-fghjk "), "ABCDEFGHJK");
  assert.equal(normalizzaCodice("ab cd–ef_gh jk"), "ABCDEFGHJK");
  assert.equal(normalizzaCodice(formattaCodice("ABCDEFGHJK")), "ABCDEFGHJK");
  assert.equal(codiceValido("ABCDEFGHJ0"), false);
  assert.equal(codiceValido("ABCDEFGHJ"), false);
});

test("hash SHA-256 e cifratura AES-GCM del nome", async () => {
  assert.equal(await idDaCodice("ABC"), "b5d4045c3f466fa91fe2cc6abe79232a1a57cdf104f7a26e716e0a1e2789df78");
  const c = generaCodice();
  const blob = await cifraNome("Màrïa dell'Orto 🎄", c);
  assert.equal(await decifraNome(blob, c), "Màrïa dell'Orto 🎄");
  assert.ok(!JSON.stringify(blob).includes("Orto"));
  await assert.rejects(decifraNome(blob, generaCodice()), "con un altro codice non si decifra");
});

test("offuscamento dell'abbinamento", async () => {
  const b = await offuscaDestinatario("ed1", "p1", "p7");
  assert.ok(!b.includes("p7"));
  assert.equal(await recuperaDestinatario("ed1", "p1", b), "p7");
  await assert.rejects(recuperaDestinatario("ed1", "p2", b));
});
