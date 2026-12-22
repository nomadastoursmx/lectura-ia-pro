import { test, expect } from "@playwright/test";
import { FULL_PROJECT, acceptDialogs, attachDiagnostics, importPdf, openApp, openFirstDoc } from "./helpers.mjs";

test.beforeEach(async ({}, testInfo) => {
  test.skip(testInfo.project.name !== FULL_PROJECT, "Escenario integral reservado para Chromium 390×844");
});

test("biblioteca y lector: duplicados, limpieza, búsqueda, índice, miniaturas, marcadores, zoom y persistencia", async ({ page }) => {
  const diagnostics = attachDiagnostics(page);
  acceptDialogs(page);
  await openApp(page);
  await importPdf(page, "normal.pdf");
  await importPdf(page, "normal.pdf", { expectIncrease: false });
  await expect(page.locator("#statDocs")).toHaveText("1");
  await openFirstDoc(page);
  await expect(page.locator("#pageText")).toContainText("La fotosintesis es el proceso");
  await expect(page.locator("#pageText")).not.toContainText("Guia de lectura");

  // Limpieza reversible: el texto original incluye encabezado y saltos de línea.
  await page.locator("#cleanToggle").uncheck();
  await expect(page.locator("#pageText")).toContainText("Guia de lectura: Fotosintesis");
  await page.locator("#cleanToggle").check();
  await expect(page.locator("#pageText")).not.toContainText("Guia de lectura: Fotosintesis");
  await expect(page.locator("#pageNotice")).toHaveText("");

  // Navegación rápida y persistencia de página.
  await page.locator("#pageNum").fill("3");
  await page.locator("#pageNum").press("Tab");
  await expect(page.locator("#pageNum")).toHaveValue("3");
  await expect(page.locator("#pageText")).toContainText("Aplicaciones de estudio");
  await page.locator("#prev").click();
  await expect(page.locator("#pageNum")).toHaveValue("2");
  await expect(page.locator("#pageText")).toContainText("dos etapas");

  // PDF.js real: canvas y zoom.
  await page.locator("#toggleText").click();
  await page.waitForFunction(() => document.querySelector("#pdfCanvas")?.width > 100);
  await expect(page.locator("#pdfStage")).toBeVisible();
  await page.locator("#zoomIn").click();
  await expect(page.locator("#zoomLabel")).toHaveText("125%");
  await expect(page.locator("#pdfCanvasWrap")).toHaveAttribute("data-zoom", "125");
  await page.locator("#zoomIn").click();
  await expect(page.locator("#zoomLabel")).toHaveText("150%");
  await page.locator("#zoomFit").click();
  await expect(page.locator("#zoomLabel")).toHaveText("100%");
  await page.locator("#toggleText").click();
  await expect(page.locator("#pageText")).toBeVisible();

  // Panel lateral: índice embebido real.
  await page.locator("#panelToggle").click();
  await expect(page.locator("#readerPanel")).toBeVisible();
  await page.locator('[data-panel="toc"]').click();
  await expect(page.locator("#sideContent")).toContainText("Fotosintesis: introduccion");
  await expect(page.locator("#sideContent .side-list-item")).toHaveCount(3);
  await page.locator("#sideContent .side-list-item button").first().click();
  await expect(page.locator("#pageNum")).toHaveValue("1");

  // Búsqueda en el documento y salto resaltado.
  await page.locator("#panelToggle").click();
  await page.locator('[data-panel="search"]').click();
  await page.locator("#docSearchInput").fill("clorofila");
  await page.locator("#docSearchInput").press("Enter");
  await expect(page.locator(".search-result")).toHaveCount(1);
  await expect(page.locator(".search-result")).toContainText("Página 1");
  await page.locator(".search-result").click();
  await expect(page.locator("#pageNum")).toHaveValue("1");
  await expect(page.locator("#pageText mark")).toContainText(/clorofila/i);

  // Marcador de página y salto desde el panel.
  if (!(await page.locator("#readerPanel").isVisible())) await page.locator("#panelToggle").click();
  await page.locator('[data-panel="marks"]').click();
  await page.locator("#sideContent button.primary").click();
  await expect(page.locator("#sideContent .side-list-item")).toHaveCount(1);
  await page.locator("#next").click();
  await expect(page.locator("#pageNum")).toHaveValue("2");
  const markJump = page.locator("#sideContent .side-list-item button.link-btn").first();
  await markJump.click();
  await expect(page.locator("#pageNum")).toHaveValue("1");
  if (!(await page.locator("#readerPanel").isVisible())) await page.locator("#panelToggle").click();
  await page.locator('[data-panel="marks"]').click();
  await expect(page.locator("#sideContent .side-list-item")).toHaveCount(1);

  // Miniaturas bajo demanda y salto.
  await page.locator('[data-panel="thumbs"]').click();
  await expect(page.locator(".thumb-btn canvas")).toHaveCount(3, { timeout: 20_000 });
  await page.locator(".thumb-btn").nth(1).click();
  await expect(page.locator("#pageNum")).toHaveValue("2");

  // Guardar progreso antes de volver a la biblioteca.
  const savedPage = await page.locator("#pageNum").inputValue();
  await page.locator('.app-nav [data-view="library"]').click();
  await expect(page.locator(".doc-card")).toHaveCount(1);

  // Organización: carpeta, categoría, etiquetas y favorito.
  await page.getByRole("button", { name: /Organizar/ }).click();
  await expect(page.locator("#docDialog")).toBeVisible();
  await page.locator("#docRename").fill("Fotosíntesis · guía");
  await page.locator("#docFolder").fill("Ciencias");
  await page.locator("#docCategory").fill("Apuntes");
  await page.locator("#docTags").fill("biologia, examen");
  await page.locator("#docFavorite").check();
  await page.locator("#docForm button[type=submit]").click();
  await expect(page.locator("#docDialog")).not.toBeVisible();
  await expect(page.locator(".doc-title")).toHaveText("Fotosíntesis · guía");
  await expect(page.locator("#filterFolder")).toContainText("Ciencias");
  await expect(page.locator("#filterTag")).toContainText("biologia");
  await expect(page.locator(".fav-btn")).toHaveAttribute("aria-pressed", "true");

  await page.locator("#search").fill("biologia");
  await expect(page.locator(".doc-card")).toHaveCount(1);
  await page.locator("#search").fill("no existe esta etiqueta");
  await expect(page.locator("#docs .empty-state")).toBeVisible();
  await page.locator("#clearFilters").click();
  await expect(page.locator(".doc-card")).toHaveCount(1);
  await page.locator("#filterFolder").selectOption("Ciencias");
  await page.locator("#filterCategory").selectOption("Apuntes");
  await page.locator("#filterTag").selectOption("biologia");
  await page.locator("#filterFavorites").check();
  await expect(page.locator(".doc-card")).toHaveCount(1);

  // Tema de lectura persistente.
  await page.locator('.app-nav [data-view="settings"]').click();
  await page.locator("#themePreference").selectOption("reading");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "reading");

  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator("#count")).toHaveText("1", { timeout: 20_000 });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "reading");
  await expect(page.locator(".doc-title")).toHaveText("Fotosíntesis · guía");
  await expect(page.locator(".fav-btn")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#filterFolder")).toContainText("Ciencias");
  await page.locator('.app-nav [data-view="library"]').click();
  await openFirstDoc(page);
  await expect(page.locator("#pageNum")).toHaveValue(savedPage);
  await page.locator("#panelToggle").click();
  await page.locator('[data-panel="marks"]').click();
  await expect(page.locator("#sideContent .side-list-item")).toHaveCount(1);
  await expect(page.locator("#readerPanel")).toContainText("Página 1");

  expect(diagnostics.pageErrors).toEqual([]);
});
