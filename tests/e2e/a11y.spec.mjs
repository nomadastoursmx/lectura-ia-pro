import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { FULL_PROJECT, acceptDialogs, importPdf, openApp, openFirstDoc } from "./helpers.mjs";

test.beforeEach(async ({}, testInfo) => {
  test.skip(testInfo.project.name !== FULL_PROJECT, "Auditoría axe reservada para Chromium 390×844");
});

test("accesibilidad automatizada axe: sin violaciones críticas o serias en las vistas principales", async ({ page }) => {
  test.setTimeout(120_000);
  acceptDialogs(page);
  await openApp(page);
  await importPdf(page, "normal.pdf");
  const views = [
    ["library", async () => page.locator('.app-nav [data-view="library"]').click()],
    ["reader", async () => { await page.locator('.app-nav [data-view="library"]').click(); await openFirstDoc(page); }],
    ["assistant", async () => page.locator('.app-nav [data-view="assistant"]').click()],
    ["study", async () => page.locator('.app-nav [data-view="study"]').click()],
    ["audio", async () => page.locator('.app-nav [data-view="audio"]').click()],
    ["settings", async () => page.locator('.app-nav [data-view="settings"]').click()],
  ];
  const serious = [];
  for (const [name, navigate] of views) {
    await navigate();
    await page.waitForTimeout(350);
    const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    const important = result.violations.filter((violation) => ["critical", "serious"].includes(violation.impact));
    console.log("AXE", name, "violations", result.violations.map((v) => `${v.impact}:${v.id}(${v.nodes.length})`).join(", ") || "ninguna");
    for (const violation of important) {
      serious.push({ view: name, id: violation.id, impact: violation.impact, help: violation.help, nodes: violation.nodes.slice(0, 3).map((node) => ({ target: node.target, summary: node.failureSummary })) });
    }
  }
  if (serious.length) console.log("AXE-SERIOUS", JSON.stringify(serious, null, 2));
  expect(serious).toEqual([]);
});
