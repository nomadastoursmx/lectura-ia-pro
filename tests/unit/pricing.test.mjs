import test from "node:test";
import assert from "node:assert/strict";
import {
  calculateCost,
  getTextRate,
  isDeepSeekPeak,
  isKnownFree,
  providerRate,
  pricingSummary,
  PRICING_AS_OF,
} from "../../pricing.js";

const DAY = "2026-12-21T12:00:00Z";
const NEXT_YEAR = "2027-01-01T12:00:00Z";

test("tarifas Gemini vigentes y programadas para 2027", () => {
  assert.equal(PRICING_AS_OF, "2026-12-21");
  const at = new Date(DAY);
  assert.ok(Math.abs(calculateCost({ provider: "gemini", model: "gemini-3.8-flash", usage: { input: 1e6, output: 1e6 }, at }) - 4.5) < 1e-9);
  assert.ok(Math.abs(calculateCost({ provider: "gemini", model: "gemini-3.8-flash", usage: { input: 1e6, output: 1e6 }, at: new Date(NEXT_YEAR) }) - 9) < 1e-9);
  assert.ok(Math.abs(calculateCost({ provider: "gemini", model: "gemini-3.1-flash-lite", usage: { input: 1e6, output: 1e6 }, at }) - 1.75) < 1e-9);
  assert.ok(Math.abs(calculateCost({ provider: "gemini", model: "gemini-3.8-flash-tts", kind: "tts", usage: { input: 1e6, output: 1e6 }, at }) - 9.5) < 1e-9);
  assert.ok(Math.abs(calculateCost({ provider: "gemini", model: "gemini-3.8-flash-tts", kind: "tts", usage: { input: 1e6, output: 1e6 }, at: new Date(NEXT_YEAR) }) - 19) < 1e-9);
  assert.ok(Math.abs(calculateCost({ provider: "gemini", model: "gemini-3.8-flash-lite-tts", kind: "tts", usage: { input: 1e6, output: 1e6 }, at }) - 6.5) < 1e-9);
});

test("nivel gratuito declarado sólo aplica a modelos conocidos y del tipo correcto", () => {
  for (const model of ["gemini-3.1-flash-lite", "gemini-3.8-flash", "gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts"]) {
    assert.equal(isKnownFree("gemini", model), true);
  }
  assert.equal(isKnownFree("gemini", "gemini-futuro-desconocido"), false);
  assert.equal(isKnownFree("deepseek", "deepseek-flash"), false);
  assert.equal(isKnownFree("gemini", "gemini-3.8-flash-tts", "text"), false);
  assert.equal(isKnownFree("gemini", "gemini-3.8-flash", "tts"), false);
  assert.equal(calculateCost({ provider: "gemini", model: "gemini-3.8-flash", usage: { input: 1e6, output: 0 }, at: new Date(DAY), free: true }), 0);
  assert.equal(calculateCost({ provider: "gemini", model: "gemini-desconocido", usage: { input: 1e6, output: 0 }, at: new Date(DAY), free: true }), null);
});

test("DeepSeek distingue peak, off-peak, cache hit y cache miss", () => {
  const peak = new Date("2026-12-21T02:00:00Z"); // lunes UTC
  const offPeak = new Date("2026-12-19T02:00:00Z"); // sábado UTC
  assert.equal(peak.getUTCDay(), 1);
  assert.equal(offPeak.getUTCDay(), 6);
  assert.equal(isDeepSeekPeak(peak), true);
  assert.equal(isDeepSeekPeak(offPeak), false);
  const usage = { input: 10, output: 3, cacheHit: 4, cacheMiss: 6 };
  const expectedPeak = (4 * 0.006 + 6 * 0.3 + 3 * 1.2) / 1e6;
  const expectedOff = (4 * 0.003 + 6 * 0.15 + 3 * 0.6) / 1e6;
  assert.ok(Math.abs(calculateCost({ provider: "deepseek", model: "deepseek-flash", usage, at: peak }) - expectedPeak) < 1e-12);
  assert.ok(Math.abs(calculateCost({ provider: "deepseek", model: "deepseek-flash", usage, at: offPeak }) - expectedOff) < 1e-12);
  assert.equal(getTextRate("deepseek", "deepseek-flash", peak).period, "peak");
  assert.equal(getTextRate("deepseek", "deepseek-flash", offPeak).period, "off-peak");
});

test("proveedores personalizados sin precio no inventan costo", () => {
  assert.equal(calculateCost({ provider: "custom", model: "m", usage: { input: 1000, output: 500 } }), null);
  const custom = calculateCost({ provider: "custom", model: "m", usage: { input: 1e6, output: 1e6 }, customInputPrice: 2, customOutputPrice: 4 });
  assert.equal(custom, 6);
  assert.equal(calculateCost({ provider: "desconocido", model: "m", usage: { input: 10, output: 10 } }), null);
});

test("resumen de precios contiene los cuatro modelos Gemini y tarifas", () => {
  const rows = pricingSummary(new Date(DAY));
  assert.equal(rows.length, 4);
  assert.ok(rows.every((row) => row.rate && row.rate.input > 0 && row.rate.output > 0));
  assert.deepEqual(providerRate("gemini", "gemini-3.8-flash", "text", new Date(DAY)), { input: 0.75, output: 3.75 });
});
