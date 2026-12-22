import { test, expect } from "@playwright/test";
import { FULL_PROJECT, acceptDialogs, attachDiagnostics, importPdf, openApp, openFirstDoc } from "./helpers.mjs";

test.beforeEach(async ({}, testInfo) => {
  test.skip(testInfo.project.name !== FULL_PROJECT, "OCR real reservado para Chromium 390×844");
});

test("OCR real en español con Tesseract.js: página escaneada, barra de progreso, persistencia y omisión de resultados válidos", async ({ page }) => {
  test.setTimeout(240_000);
  const diagnostics = attachDiagnostics(page);
  acceptDialogs(page);
  await openApp(page);
  await importPdf(page, "scanned.pdf");
  await openFirstDoc(page);
  await expect(page.locator("#pageText")).toHaveText("");
  await expect(page.locator("#pageNotice")).toContainText("no tiene texto seleccionable");

  await page.locator("#ocrOpen").click();
  await expect(page.locator("#ocrDialog")).toBeVisible();
  await expect(page.locator("#ocrScope")).toHaveValue("current");
  await expect(page.locator("#ocrInfo")).toContainText("no tiene texto suficiente");
  await page.locator("#ocrLang").selectOption("spa");
  await page.locator("#ocrStart").click();
  await expect(page.locator("#ocrCancel")).toBeEnabled({ timeout: 15_000 });
  await expect(page.locator("#ocrStatus")).toContainText("OCR completado", { timeout: 180_000 });
  await expect(page.locator("#ocrProgress")).toHaveJSProperty("value", 100);
  await expect(page.locator("#ocrStart")).toBeEnabled();
  await expect(page.locator("#ocrCancel")).toBeDisabled();

  // Los distintos alcances detectan el resultado válido y no lo vuelven a procesar.
  await page.locator("#ocrScope").selectOption("selected");
  await expect(page.locator("#ocrPagesWrap")).toBeVisible();
  await page.locator("#ocrPages").fill("1");
  await expect(page.locator("#ocrInfo")).toContainText("ya tienen resultado OCR válido");
  await page.locator("#ocrScope").selectOption("missing");
  await expect(page.locator("#ocrInfo")).toContainText("0 página(s) por procesar");
  await page.locator("#ocrScope").selectOption("all");
  await expect(page.locator("#ocrInfo")).toContainText("0 página(s) por procesar");

  await page.locator("#ocrClose").click();
  await expect(page.locator("#ocrDialog")).not.toBeVisible();
  const text = await page.locator("#pageText").innerText();
  expect(text.toLowerCase()).toContain("fotosintesis");
  expect(text.toLowerCase()).toMatch(/energia|quimica|plantas/);
  await expect(page.locator("#pageNotice")).toContainText("Texto obtenido mediante OCR local");
  const confidence = await page.locator("#pageNotice").innerText();
  expect(confidence).toMatch(/confianza \d+%/);

  // Un resultado OCR válido no se vuelve a procesar por defecto.
  await page.locator("#ocrOpen").click();
  await expect(page.locator("#ocrInfo")).toContainText("ya tiene un resultado OCR válido");
  await page.locator("#ocrStart").click();
  await expect(page.locator("#ocrStatus")).toContainText("ya tiene un resultado OCR válido");
  await page.locator("#ocrClose").click();

  // El resultado queda en IndexedDB y sobrevive a una recarga.
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator("#count")).toHaveText("1", { timeout: 20_000 });
  await page.locator('.app-nav [data-view="library"]').click();
  await openFirstDoc(page);
  await expect(page.locator("#pageText")).toContainText(/fotosintesis/i);
  const doc = await page.evaluate(async () => {
    const request = indexedDB.open("lectura-ai-pro");
    const db = await new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const tx = db.transaction("docs", "readonly");
    const rows = await new Promise((resolve, reject) => {
      const get = tx.objectStore("docs").getAll();
      get.onsuccess = () => resolve(get.result);
      get.onerror = () => reject(get.error);
    });
    db.close();
    return { ocrValid: rows[0]?.ocr?.[0]?.valid, lang: rows[0]?.ocr?.[0]?.lang, hasRawPages: Array.isArray(rows[0]?.rawPages) && rows[0].rawPages.length === 1 };
  });
  expect(doc.ocrValid).toBe(true);
  expect(doc.lang).toBe("spa");
  expect(doc.hasRawPages).toBe(true);
  expect(diagnostics.pageErrors).toEqual([]);
});
