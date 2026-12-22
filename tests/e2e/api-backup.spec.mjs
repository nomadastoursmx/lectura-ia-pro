import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { FULL_PROJECT, acceptDialogs, attachDiagnostics, configureGemini, importPdf, openApp } from "./helpers.mjs";
import { mockGemini } from "./mocks.mjs";

test.beforeEach(async ({}, testInfo) => {
  test.skip(testInfo.project.name !== FULL_PROJECT, "Escenarios de API y respaldos reservados para Chromium 390×844");
});

test("errores 429/503 y bloqueo de pago en Ajustes; consumo visible y claves fuera de localStorage (HTTP Gemini simulado)", async ({ page }) => {
  test.setTimeout(120_000);
  const diagnostics = attachDiagnostics(page);
  const dialogs = acceptDialogs(page);
  const secretKey = "clave-prueba-no-debe-persistirse-9f31";
  const mock = await mockGemini(page, { failuresLeft: 1, failureStatus: 503 });
  await openApp(page);
  await importPdf(page, "normal.pdf");
  await configureGemini(page, { freeProject: true, key: secretKey });
  await page.locator('.app-nav [data-view="settings"]').click();
  await page.locator("#testApi").click();
  await expect(page.locator("#connectionResult")).toContainText("Conexión correcta", { timeout: 20_000 });
  expect(mock.calls.filter((call) => call.url.endsWith("/v1/interactions"))).toHaveLength(2);

  mock.failNext(10, 429);
  await page.locator("#testApi").click();
  await expect(page.locator("#connectionResult")).toContainText("Error de conexión", { timeout: 25_000 });
  await expect(page.locator("#connectionResult")).toContainText("429");
  await expect(page.locator("#connectionResult")).toContainText("Límite de solicitudes o cuota");
  const afterFailureCalls = mock.calls.filter((call) => call.url.endsWith("/v1/interactions")).length;
  expect(afterFailureCalls).toBe(8, "1 fallo 503 + éxito + 3 intentos 429 por cada uno de los dos modelos = 8 solicitudes simuladas");

  // Desmarcar la confirmación gratuita y el gasto: no debe salir ninguna petición.
  await page.locator("#freeProject").uncheck();
  await page.locator("#allowPaid").uncheck();
  await page.locator("#saveSettings").click();
  const beforeBlocked = mock.networkHits;
  await page.locator("#testApi").click();
  await expect(page.locator("#toast")).toContainText("Solicitud bloqueada", { timeout: 10000 });
  await expect(page.locator("#connectionResult")).toContainText("Solicitud bloqueada");
  await page.waitForTimeout(200);
  expect(mock.networkHits).toBe(beforeBlocked);
  expect(dialogs.some((entry) => /Se enviará texto/.test(entry.message))).toBe(false);

  // Panel de consumo: solicitudes de red, fallidas y costo.
  await page.locator("#usageBreakdown").scrollIntoViewIfNeeded();
  await expect(page.locator("#usageSummary")).toContainText("Solicitudes de red hoy");
  await expect(page.locator("#usageSummary")).toContainText("Fallidas / desde caché");
  const usageSummary = await page.locator("#usageSummary").innerText();
  expect(usageSummary).toMatch(/Fallidas \/ desde caché\s*7 \/ 0/);
  await expect(page.locator("#usageBreakdown")).toContainText("gemini · gemini-3.1-flash-lite");
  await expect(page.locator("#usageBreakdown")).toContainText("fallidas");
  await expect(page.locator("#usageHistory")).toContainText("Error (rate_limit)");
  await expect(page.locator("#usageHistory")).toContainText("Error (server)");
  await expect(page.locator("#pricingNote")).toContainText("2026-12-21");
  await expect(page.locator("#pricingNote")).toContainText(/no es una factura/i);
  const persisted = await page.evaluate(() => JSON.stringify({ ...localStorage }));
  expect(persisted).not.toContain(secretKey);
  // Las claves directas sólo están en memoria: tras recargar no se restauran.
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator("#geminiKey")).toHaveValue("");
  await expect(page.locator("#freeProject")).not.toBeChecked();
  await expect(page.locator("#allowPaid")).not.toBeChecked();
  expect(diagnostics.pageErrors).toEqual([]);
});

test("respaldo: exportación sin secretos, validación, importación transaccional en contexto limpio y restauración de tema/historial", async ({ page, browser, baseURL }) => {
  test.setTimeout(150_000);
  const diagnostics = attachDiagnostics(page);
  acceptDialogs(page);
  const secretKey = "clave-prueba-respaldo-7c02";
  await mockGemini(page);
  await openApp(page);
  await importPdf(page, "normal.pdf");
  await configureGemini(page, { freeProject: true, key: secretKey });
  await page.locator('.app-nav [data-view="assistant"]').click();
  const label = page.locator("#assistantDocs label").filter({ hasText: "normal" }).first();
  if (!(await label.locator("input").isChecked())) await label.locator("input").check();
  await page.locator("#question").fill("¿Qué es la fotosintesis?");
  await page.locator("#chatSend").click();
  await expect(page.locator(".msg.assistant")).toContainText("transforma la luz solar", { timeout: 20_000 });
  await page.locator('.app-nav [data-view="settings"]').click();
  await page.locator("#themePreference").selectOption("dark");
  await page.locator("#backupIncludeCache").uncheck();
  const downloadPromise = page.waitForEvent("download");
  await page.locator("#export").click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^lectura-ai-pro-respaldo-\d{4}-\d{2}-\d{2}\.json$/);
  const backupPath = path.join(os.tmpdir(), "lectura-ai-pro-backup-e2e-" + Date.now() + ".json");
  await download.saveAs(backupPath);
  const backupText = fs.readFileSync(backupPath, "utf8");
  const backup = JSON.parse(backupText);
  expect(backup.format).toBe("lectura-ai-pro-backup");
  expect(backup.version).toBe(2);
  expect(backup.data.docs).toHaveLength(1);
  expect(backup.data.chats).toHaveLength(1);
  expect(backup.data.usage.length).toBeGreaterThanOrEqual(1);
  expect(backup.data.cache).toBeUndefined();
  expect(backup.preferences.ui.theme).toBe("dark");
  expect(backup.preferences.ai.geminiKey).toBeUndefined();
  expect(backup.preferences.ai.allowPaid).toBeUndefined();
  expect(backup.preferences.ai.freeProject).toBeUndefined();
  expect(backupText).not.toContain(secretKey);
  expect(backupText).not.toContain('"geminiKey"');
  expect(backup.data.docs[0].blob).toMatch(/^data:application\/pdf;base64,/);

  // Contexto nuevo y limpio = dispositivo distinto. Importar mediante el diálogo real.
  const freshContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    acceptDownloads: true,
    baseURL,
  });
  const fresh = await freshContext.newPage();
  const freshDiagnostics = attachDiagnostics(fresh);
  acceptDialogs(fresh);
  await fresh.goto("./", { waitUntil: "domcontentloaded" });
  await fresh.locator("#import").waitFor();
  await expect(fresh.locator("#count")).toHaveText("0");
  await fresh.locator('.app-nav [data-view="settings"]').click();
  await fresh.locator("#backupFile").setInputFiles(backupPath);
  await expect(fresh.locator("#backupDialog")).toBeVisible({ timeout: 15_000 });
  await expect(fresh.locator("#backupSummary")).toContainText("Respaldo válido");
  await expect(fresh.locator("#backupSummary")).toContainText("Nuevos: 4");
  await fresh.locator("#backupMode").selectOption("skip");
  await fresh.locator("#backupApply").click();
  await fresh.waitForLoadState("domcontentloaded");
  await expect(fresh.locator("#count")).toHaveText("1", { timeout: 25_000 });
  await expect(fresh.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(fresh.locator(".doc-title")).toHaveText("normal");
  await expect(fresh.locator("#toast")).toContainText("Respaldo aplicado");
  await fresh.locator('.app-nav [data-view="assistant"]').click();
  await expect(fresh.locator(".msg")).toHaveCount(2);
  await expect(fresh.locator(".msg.assistant .citation-link")).toContainText("[D1, Página 1]");
  await fresh.locator('.app-nav [data-view="settings"]').click();
  await expect(fresh.locator("#geminiKey")).toHaveValue("");
  expect(diagnostics.pageErrors).toEqual([]);
  expect(freshDiagnostics.pageErrors).toEqual([]);
  await freshContext.close();
  fs.rmSync(backupPath, { force: true });
});
