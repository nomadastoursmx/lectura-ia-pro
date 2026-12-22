import { test, expect } from "@playwright/test";
import { FULL_PROJECT, acceptDialogs, attachDiagnostics, importPdf, openApp, openFirstDoc } from "./helpers.mjs";

test.beforeEach(async ({}, testInfo) => {
  test.skip(testInfo.project.name !== FULL_PROJECT, "Documento extenso reservado para Chromium 390×844");
});

test("PDF de 105 páginas: importación secuencial, navegación rápida, búsqueda, limpieza y persistencia del progreso", async ({ page }) => {
  test.setTimeout(150_000);
  const diagnostics = attachDiagnostics(page);
  acceptDialogs(page);
  await openApp(page);
  const started = Date.now();
  await importPdf(page, "large-105.pdf");
  expect(Date.now() - started).toBeLessThan(60_000);
  await expect(page.locator("#statDocs")).toHaveText("1");
  await openFirstDoc(page);
  await expect(page.locator("#docMeta")).toContainText("105 páginas");
  await expect(page.locator("#pageTotal")).toHaveText("105");
  await expect(page.locator("#pageNum")).toHaveAttribute("max", "105");
  await expect(page.locator("#pageText")).toContainText("Capitulo 1");
  await expect(page.locator("#pageText")).not.toContainText("Documento extenso de prueba");

  await page.locator("#pageNum").fill("87");
  await page.locator("#pageNum").press("Tab");
  await expect(page.locator("#pageNum")).toHaveValue("87");
  await expect(page.locator("#pageText")).toContainText("marcador87");
  await expect(page.locator("#pageText")).toContainText("Capitulo 87");

  await page.locator("#panelToggle").click();
  await page.locator('[data-panel="search"]').click();
  await page.locator("#docSearchInput").fill("marcador105");
  await page.locator("#docSearchInput").press("Enter");
  await expect(page.locator(".search-result")).toHaveCount(1);
  await expect(page.locator(".search-result")).toContainText("Página 105");
  await page.locator(".search-result").click();
  await expect(page.locator("#pageNum")).toHaveValue("105");
  await expect(page.locator("#pageText")).toContainText("marcador105");
  await expect(page.locator("#pageText mark")).toContainText("marcador105");

  // Desactivar la limpieza muestra el encabezado original en el documento extenso.
  await page.locator("#cleanToggle").uncheck();
  await expect(page.locator("#pageText")).toContainText("Documento extenso de prueba");
  await page.locator("#cleanToggle").check();
  await expect(page.locator("#pageText")).not.toContainText("Documento extenso de prueba");
  await page.locator("#pageNum").fill("42");
  await page.locator("#pageNum").press("Tab");
  await expect(page.locator("#pageNum")).toHaveValue("42");

  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator("#count")).toHaveText("1", { timeout: 20_000 });
  await page.locator('.app-nav [data-view="library"]').click();
  const stored = await page.evaluate(async () => {
    const request = indexedDB.open("lectura-ai-pro");
    const db = await new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const tx = db.transaction("docs", "readonly");
    const rows = await new Promise((resolve, reject) => {
      const getAll = tx.objectStore("docs").getAll();
      getAll.onsuccess = () => resolve(getAll.result);
      getAll.onerror = () => reject(getAll.error);
    });
    db.close();
    return {
      page: rows[0]?.page,
      pageCount: rows[0]?.pageCount,
      rawPages: rows[0]?.rawPages?.length,
      hasOcr: Boolean(rows[0]?.ocr),
      bookmarkCount: rows[0]?.bookmarks?.length,
    };
  });
  expect(stored.page).toBe(42);
  expect(stored.pageCount).toBe(105);
  expect(stored.rawPages).toBe(105);
  await openFirstDoc(page);
  await expect(page.locator("#pageNum")).toHaveValue("42");
  await expect(page.locator("#pageText")).toContainText("marcador42");
  expect(diagnostics.pageErrors).toEqual([]);
});
