import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test, expect } from "@playwright/test";
import { FULL_PROJECT, acceptDialogs, configureGemini, importPdf, openApp, openFirstDoc } from "./helpers.mjs";
import { mockGemini } from "./mocks.mjs";

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "docs", "capturas");

async function hideToast(page) {
  await page.evaluate(() => {
    const toast = document.querySelector("#toast");
    if (toast) toast.hidden = true;
  });
  await page.waitForTimeout(120);
}

async function scrollToTop(page) {
  await page.evaluate(() => window.scrollTo({ top: 0, left: 0, behavior: "auto" }));
  await page.waitForTimeout(150);
}

test.beforeEach(async ({}, testInfo) => {
  test.skip(testInfo.project.name !== FULL_PROJECT, "Capturas reales reservadas para Chromium 390×844 / escritorio");
});

test("capturas reales de la interfaz con datos sintéticos (salida en docs/capturas)", async ({ page }) => {
  test.setTimeout(180_000);
  fs.mkdirSync(OUT, { recursive: true });
  acceptDialogs(page);
  await mockGemini(page);
  await openApp(page);
  await importPdf(page, "normal.pdf");
  await importPdf(page, "other.pdf");
  await page.locator('.app-nav [data-view="library"]').click();

  // Organizar el documento principal para mostrar una tarjeta rica en la biblioteca.
  const normalCard = page.locator(".doc-card").filter({ hasText: "normal" }).first();
  await normalCard.getByRole("button", { name: /Organizar/ }).click();
  await page.locator("#docRename").fill("Fotosíntesis · guía de estudio");
  await page.locator("#docFolder").fill("Ciencias");
  await page.locator("#docCategory").fill("Apuntes");
  await page.locator("#docTags").fill("biologia, examen");
  await page.locator("#docFavorite").check();
  await page.locator("#docForm button[type=submit]").click();
  await expect(page.locator("#docDialog")).not.toBeVisible();
  await expect(page.locator(".doc-title").first()).toContainText("Fotosíntesis");
  await hideToast(page);
  await page.locator("#docs").evaluate((element) => {
    const top = element.getBoundingClientRect().top + window.scrollY - 78;
    window.scrollTo({ top, left: 0, behavior: "auto" });
  });
  await page.waitForTimeout(180);
  await page.screenshot({ path: path.join(OUT, "01-biblioteca-movil.png") });

  // Lector en móvil: texto limpio de la página 1, sin toasts.
  await page.locator(".doc-card").filter({ hasText: "Fotosíntesis" }).first().locator(".btn.primary").click();
  await expect(page.locator("#readerTools")).toBeVisible();
  await expect(page.locator("#pageText")).toContainText("La fotosintesis es el proceso");
  await hideToast(page);
  await page.locator("#pageText").evaluate((element) => {
    const top = element.getBoundingClientRect().top + window.scrollY - 82;
    window.scrollTo({ top, left: 0, behavior: "auto" });
  });
  await page.waitForTimeout(180);
  await page.screenshot({ path: path.join(OUT, "02-lector-movil.png") });
  await scrollToTop(page);

  // Asistente: respuesta con una cita válida y una no verificable.
  await configureGemini(page, { freeProject: true });
  await page.locator('.app-nav [data-view="assistant"]').click();
  const normalLabel = page.locator("#assistantDocs label").filter({ hasText: "Fotosíntesis" }).first();
  const otherLabel = page.locator("#assistantDocs label").filter({ hasText: "other" }).first();
  if (!(await normalLabel.locator("input").isChecked())) await normalLabel.locator("input").check();
  if (await otherLabel.locator("input").isChecked()) await otherLabel.locator("input").uncheck();
  await page.locator("#question").fill("¿Qué es la fotosíntesis?");
  await page.locator("#chatSend").click();
  await expect(page.locator(".msg.assistant .citation-link")).toBeVisible({ timeout: 20_000 });
  await hideToast(page);
  await page.locator(".msg.assistant").last().scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollBy({ top: -80, left: 0, behavior: "auto" }));
  await page.waitForTimeout(180);
  await page.screenshot({ path: path.join(OUT, "03-asistente-movil.png") });

  // Escritorio (1440×900): estudio y ajustes; después biblioteca.
  await page.setViewportSize({ width: 1440, height: 1080 });
  await page.locator('.app-nav [data-view="study"]').click();
  await expect(page.locator("#studyContent")).toBeVisible();
  if (!(await page.locator("#studyTypeFill").isChecked())) await page.locator("#studyTypeFill").check();
  await page.locator("#studyCount").selectOption("5");
  await page.locator("#studyGenerate").click();
  await expect(page.locator("#studyGenStatus")).toContainText("5 actividades nuevas", { timeout: 25_000 });
  await page.locator("#studyMode").selectOption("all");
  await page.locator("#studyStart").click();
  await expect(page.locator(".study-card")).toBeVisible();
  await page.locator("#studyGeneratePanel").evaluate((details) => { details.open = false; });
  await hideToast(page);
  await scrollToTop(page);
  await page.screenshot({ path: path.join(OUT, "04-estudio-escritorio.png") });

  await page.locator('.app-nav [data-view="settings"]').click();
  await hideToast(page);
  await scrollToTop(page);
  await page.screenshot({ path: path.join(OUT, "05-ajustes-escritorio.png") });
  await page.locator("#usageSummary").scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollBy({ top: -90, left: 0, behavior: "auto" }));
  await page.waitForTimeout(180);
  await page.locator("#usageSummary").scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(OUT, "06-consumo-escritorio.png") });

  await page.locator('.app-nav [data-view="library"]').click();
  await hideToast(page);
  await scrollToTop(page);
  await page.screenshot({ path: path.join(OUT, "07-biblioteca-escritorio.png") });
});
