import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizzaTelefono as n } from "../js/phone.js";

test("numeri italiani senza prefisso", () => {
  assert.equal(n("333 123 4567").e164, "+393331234567");
  assert.equal(n("333-1234567").e164, "+393331234567");
  assert.equal(n("(333) 123.4567").bello, "+39 333 123 4567");
  assert.equal(n("0612345678").e164, "+390612345678");
});
test("già con prefisso", () => {
  assert.equal(n("+39 333 1234567").e164, "+393331234567");
  assert.equal(n("0039 333 1234567").e164, "+393331234567");
  assert.equal(n("393331234567").e164, "+393331234567");
  assert.equal(n("+39 333 1234567").wa, "393331234567");
});
test("numeri esteri", () => {
  assert.equal(n("+44 7911 123456").e164, "+447911123456");
  assert.equal(n("0044 7911 123456").e164, "+447911123456");
});
test("numeri non validi", () => {
  assert.equal(n("").ok, false);
  assert.equal(n("abc").ok, false);
  assert.equal(n("123").ok, false);
  assert.equal(n("+39 12").ok, false);
  assert.equal(n("333 123 4567 8901 2345").ok, false);
});
