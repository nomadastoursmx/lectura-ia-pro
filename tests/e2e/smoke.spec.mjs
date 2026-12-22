import { test, expect } from "@playwright/test";
import { acceptDialogs, attachDiagnostics, importPdf, openApp, openFirstDoc, waitForServiceWorker } from "./helpers.mjs";

test("smoke: carga, importa PDF, lee, cambia tema, persiste y registro PWA bajo subdirectorio", async ({ page }) => {
  const diagnostics = attachDiagnostics(page);
  acceptDialogs(page);
  await openApp(page);
  await expect(page).toHaveTitle(/Lectura AI Pro/);
  await expect(page.locator("#count")).toHaveText("0");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await importPdf(page, "normal.pdf");
  await expect(page.locator("#statDocs")).toHaveText("1");
  await openFirstDoc(page);
  await expect(page.locator("#pageText")).toContainText("fotosintesis");

  await page.locator("#next").click();
  await expect(page.locator("#pageNum")).toHaveValue("2");
  await expect(page.locator("#pageText")).toContainText("dos etapas");
  await page.locator("#next").click();
  await expect(page.locator("#pageNum")).toHaveValue("3");

  const initialTheme = await page.locator("html").getAttribute("data-theme");
  await page.locator("#theme").click();
  await expect(page.locator("html")).not.toHaveAttribute("data-theme", initialTheme);
  const changedTheme = await page.locator("html").getAttribute("data-theme");

  const beforeReload = await page.locator("#pageNum").inputValue();
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator("#count")).toHaveText("1", { timeout: 20000 });
  await expect(page.locator("html")).toHaveAttribute("data-theme", changedTheme);
  await page.locator('.app-nav [data-view="library"]').click();
  await openFirstDoc(page);
  await expect(page.locator("#pageNum")).toHaveValue(beforeReload);
  await expect(page.locator("#pageText")).toContainText("Aplicaciones de estudio");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);

  const sw = await waitForServiceWorker(page);
  expect(sw).toBe(true);
  const scope = await page.evaluate(async () => (await navigator.serviceWorker.ready).scope);
  expect(scope).toMatch(/\/lectura-ai-pro\/$/);
  const manifest = await page.evaluate(async () => {
    const link = document.querySelector('link[rel="manifest"]');
    return (await fetch(link.href)).json();
  });
  expect(manifest.start_url).toBe("./");
  expect(manifest.scope).toBe("./");
  expect(manifest.icons.some((icon) => icon.purpose === "maskable")).toBe(true);
  expect(manifest.icons.some((icon) => icon.purpose === "any")).toBe(true);
  expect(diagnostics.pageErrors).toEqual([]);
});
