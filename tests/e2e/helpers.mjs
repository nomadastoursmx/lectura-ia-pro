import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect } from "@playwright/test";

export const FIXTURES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "fixtures");
export const FULL_PROJECT = "chromium-390x844";

export function attachDiagnostics(page) {
  const pageErrors = [];
  const consoleErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  return { pageErrors, consoleErrors };
}

export function acceptDialogs(page, log = []) {
  page.on("dialog", async (dialog) => {
    log.push({ type: dialog.type(), message: dialog.message() });
    await dialog.accept().catch(() => {});
  });
  return log;
}

export async function openApp(page) {
  await page.goto("./", { waitUntil: "domcontentloaded" });
  await page.locator("#import").waitFor({ state: "visible" });
  await page.waitForFunction(() => {
    const docs = document.querySelector("#docs");
    return Boolean(docs && docs.childElementCount > 0);
  });
}

export async function importPdf(page, filename, { expectIncrease = true } = {}) {
  const before = await page.locator(".doc-card").count();
  await page.locator("#file").setInputFiles(path.join(FIXTURES, filename));
  if (expectIncrease) {
    await expect(page.locator(".doc-card")).toHaveCount(before + 1, { timeout: 60_000 });
  } else {
    await expect(page.locator("#toast")).toContainText("duplicado", { timeout: 30_000 });
  }
}

export async function configureGemini(page, { freeProject = true, allowPaid = false, key = "clave-solo-de-prueba", dailyLimit = null } = {}) {
  await page.locator('.app-nav [data-view="settings"]').click();
  await expect(page.locator("#settings")).toBeVisible();
  await page.locator("#geminiKey").fill(key);
  if (freeProject) await page.locator("#freeProject").check();
  else await page.locator("#freeProject").uncheck();
  if (allowPaid) await page.locator("#allowPaid").check();
  else await page.locator("#allowPaid").uncheck();
  if (dailyLimit !== null) await page.locator("#dailyLimit").fill(String(dailyLimit));
  await page.locator("#saveSettings").click();
}

export async function openFirstDoc(page) {
  await page.locator(".doc-card .btn.primary").first().click();
  await expect(page.locator("#readerTools")).toBeVisible({ timeout: 15_000 });
}

export async function waitForServiceWorker(page) {
  return page.evaluate(async () => {
    if (!("serviceWorker" in navigator)) return false;
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise((resolve) => {
        navigator.serviceWorker.addEventListener("controllerchange", resolve, { once: true });
        setTimeout(resolve, 5000);
      });
    }
    return Boolean(navigator.serviceWorker.controller);
  });
}

/** WAV PCM mono 16-bit con tono suave; duración controlable para probar saltos y posición. */
export function wavBuffer({ seconds = 8, sampleRate = 8000 } = {}) {
  const samples = Math.round(seconds * sampleRate);
  const dataSize = samples * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write("RIFF", 0, "ascii");
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write("WAVE", 8, "ascii");
  buffer.write("fmt ", 12, "ascii");
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36, "ascii");
  buffer.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < samples; i++) {
    const value = Math.round(Math.sin((2 * Math.PI * 220 * i) / sampleRate) * 1800);
    buffer.writeInt16LE(value, 44 + i * 2);
  }
  return buffer;
}

export const wavBase64 = (options = {}) => wavBuffer(options).toString("base64");

export async function setDeepSeekInputs(page) {
  // helper reservado para pruebas de proveedores personalizados si se añaden en el futuro
}
