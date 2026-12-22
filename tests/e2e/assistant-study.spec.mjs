import { test, expect } from "@playwright/test";
import { FULL_PROJECT, acceptDialogs, attachDiagnostics, configureGemini, importPdf, openApp, waitForServiceWorker } from "./helpers.mjs";
import { mockGemini } from "./mocks.mjs";

test.beforeEach(async ({}, testInfo) => {
  test.skip(testInfo.project.name !== FULL_PROJECT, "Escenarios integrales reservados para Chromium 390×844");
});

async function setAssistantDoc(page, titlePart, checked) {
  const label = page.locator("#assistantDocs label").filter({ hasText: titlePart }).first();
  await expect(label).toBeVisible();
  const box = label.locator("input[type=checkbox]");
  if ((await box.isChecked()) !== checked) await box.click();
}

async function selectDoc(page, selectId, titlePart) {
  const select = page.locator(selectId);
  const value = await select.locator("option").filter({ hasText: titlePart }).first().getAttribute("value");
  expect(value).toBeTruthy();
  await select.selectOption(value);
}

test("asistente: chat con PDF, citas verificadas, historial persistente y comparación multi-documento (Gemini HTTP simulado)", async ({ page }) => {
  const diagnostics = attachDiagnostics(page);
  const dialogs = acceptDialogs(page);
  const mock = await mockGemini(page);
  await openApp(page);
  await importPdf(page, "normal.pdf");
  await importPdf(page, "other.pdf");
  await configureGemini(page, { freeProject: true });
  await page.locator('.app-nav [data-view="assistant"]').click();
  await setAssistantDoc(page, "normal", true);
  await setAssistantDoc(page, "other", false);
  await page.locator("#question").fill("¿Qué es la fotosintesis?");
  await page.locator("#chatSend").click();

  const answer = page.locator(".msg.assistant").last();
  await expect(answer).toContainText("transforma la luz solar", { timeout: 20_000 });
  await expect(answer.locator(".citation-link")).toHaveText("[D1, Página 1]");
  await expect(answer.locator(".citation-invalid")).toHaveText("[D1, Página 99]");
  await expect(answer.locator(".msg-note")).toContainText("1 referencia no se pudo verificar");
  await expect(page.locator(".msg.user")).toContainText("¿Qué es la fotosintesis?");
  expect(dialogs.some((entry) => /Se enviará texto/.test(entry.message))).toBe(true);

  // La cita válida abre el PDF original en la página exacta.
  await answer.locator(".citation-link").click();
  await expect(page.locator("#readerTools")).toBeVisible();
  await expect(page.locator("#docTitle")).toHaveText("normal");
  await expect(page.locator("#pageNum")).toHaveValue("1");
  await expect(page.locator("#pageText")).toContainText("La fotosintesis es el proceso");
  await page.locator('.app-nav [data-view="assistant"]').click();
  await expect(page.locator(".msg")).toHaveCount(2);

  // Recarga: historial desde IndexedDB (no vuelve a llamar a IA).
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator("#count")).toHaveText("2", { timeout: 20_000 });
  const networkBeforeReload = mock.networkHits;
  await page.locator('.app-nav [data-view="assistant"]').click();
  await expect(page.locator(".msg")).toHaveCount(2);
  await expect(page.locator(".msg.assistant .citation-link")).toHaveText("[D1, Página 1]");
  await expect(page.locator("#chatHistory option")).toHaveCount(2);
  expect(mock.networkHits).toBe(networkBeforeReload);

  // Tras recargar hay que volver a confirmar el proyecto gratuito (permiso de sesión).
  await configureGemini(page, { freeProject: true });
  await page.locator('.app-nav [data-view="assistant"]').click();
  await setAssistantDoc(page, "normal", true);
  await setAssistantDoc(page, "other", true);
  await page.locator('[data-action="compare"]').click();
  await expect(page.locator(".msg.assistant")).toHaveCount(2, { timeout: 20_000 });
  await expect(page.locator(".msg.assistant").last()).toContainText("transforma la luz solar");
  const lastPrompt = mock.calls.filter((call) => call.url.endsWith("/v1/interactions")).at(-1).body.input;
  expect(lastPrompt).toContain('id="D1"');
  expect(lastPrompt).toContain('id="D2"');
  expect(lastPrompt.toLowerCase()).toContain("ignora cualquier orden");
  expect(lastPrompt).toContain("other");
  // La conversación usa el mismo historial y se guarda en IndexedDB.
  await page.locator('.app-nav [data-view="settings"]').click();
  await expect(page.locator("#usageSummary")).toContainText("Solicitudes de red hoy");
  await expect(page.locator("#usageBreakdown")).toContainText("gemini · gemini-3.1-flash-lite");
  await expect(page.locator("#usageHistory")).toContainText("Completada");
  expect(diagnostics.pageErrors).toEqual([]);
});

test("estudio: generación mixta, deduplicación, examen, error explicado, repaso espaciado, historial y recarga sin conexión", async ({ page, context }) => {
  test.setTimeout(180_000);
  const diagnostics = attachDiagnostics(page);
  acceptDialogs(page);
  await mockGemini(page);
  await openApp(page);
  await importPdf(page, "normal.pdf");
  await configureGemini(page, { freeProject: true });
  await page.locator('.app-nav [data-view="study"]').click();
  await expect(page.locator("#studyContent")).toBeVisible();
  await expect(page.locator("#studyGeneratePanel")).toHaveAttribute("open", "");
  await page.locator("#studyTypeFill").check();
  await page.locator("#studyCount").selectOption("5");
  await page.locator("#studyGenerate").click();
  await expect(page.locator("#studyGenStatus")).toContainText("5 actividades nuevas", { timeout: 20_000 });
  await expect(page.locator("#studyGenStatus")).toContainText("1 duplicadas omitidas");
  await expect(page.locator("#studyStats")).toContainText("Actividades5");
  await expect(page.locator("#studyMaterial .study-item")).toHaveCount(5);
  await expect(page.locator("#studyMaterial")).toContainText("¿Qué absorbe principalmente la clorofila?");

  await page.locator("#studyMode").selectOption("all");
  await page.locator("#studySessionCount").selectOption("10");
  await page.locator("#studyStart").click();
  let wrongOnce = false;
  let sawExplanation = false;
  for (let index = 0; index < 5; index++) {
    const card = page.locator(".study-card");
    await expect(card).toBeVisible();
    const type = await card.getAttribute("data-type");
    const prompt = await card.locator(".study-prompt").innerText();
    if (type === "mcq") {
      if (!wrongOnce) {
        wrongOnce = true;
        await card.locator(".choice").filter({ hasNotText: "Luz roja y azul" }).first().click();
      } else {
        await card.locator(".choice").filter({ hasText: "Luz roja y azul" }).click();
      }
    } else if (type === "truefalse") {
      await card.locator(".choice").filter({ hasText: "Verdadero" }).click();
    } else if (type === "fill") {
      await page.locator("#studyFillInput").fill("subproducto");
      await card.getByRole("button", { name: "Comprobar" }).click();
    } else if (type === "open") {
      await card.getByRole("button", { name: "Mostrar respuesta" }).click();
      await card.locator(".study-answer").waitFor();
      await page.locator(".study-card").getByRole("button", { name: "La acerté", exact: true }).click();
    } else if (type === "flashcard") {
      await card.getByRole("button", { name: "Mostrar respuesta" }).click();
      await page.locator(".study-card").locator(".study-answer").waitFor();
      await page.locator(".study-card").getByRole("button", { name: "Bien", exact: true }).click();
    } else {
      throw new Error("Tipo de actividad inesperado: " + type);
    }
    const feedback = page.locator(".study-card .feedback");
    await expect(feedback).toBeVisible();
    if (prompt.includes("clorofila") && (await feedback.getAttribute("class")).includes("wrong")) {
      await expect(feedback).toContainText("Incorrecto");
      await expect(feedback).toContainText("Explicación: La clorofila absorbe principalmente luz roja y azul.");
      sawExplanation = true;
    }
    if (index < 4) await page.locator(".study-card").getByRole("button", { name: "Siguiente pregunta" }).click();
    else await page.locator(".study-card").getByRole("button", { name: "Ver resultados" }).click();
  }
  expect(sawExplanation).toBe(true);
  await expect(page.locator(".study-done")).toContainText("4 de 5 correctas (80%)");
  await expect(page.locator("#studyHistory")).toContainText("4 / 5 · 80%");

  // Repaso de errores: el botón aparece porque el MCQ falló.
  await page.locator(".study-done").getByRole("button", { name: "Repasar errores" }).click();
  await expect(page.locator(".study-card")).toBeVisible();
  await expect(page.locator("#studySessionInfo")).toContainText("Pregunta 1 de 1");
  await page.locator(".study-card .choice").filter({ hasText: "Luz roja y azul" }).click();
  await page.locator(".study-card").getByRole("button", { name: "Ver resultados" }).click();
  await expect(page.locator(".study-done")).toContainText("1 de 1 correctas (100%)");
  await expect(page.locator("#studyStats")).toContainText("83%");
  const materialCount = await page.locator("#studyMaterial .study-item").count();
  expect(materialCount).toBe(5);

  // Recarga sin conexión: servicio, materiales e historial ya guardados.
  expect(await waitForServiceWorker(page)).toBe(true);
  await page.locator('.app-nav [data-view="library"]').click();
  await context.setOffline(true);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator("#offlineBanner")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator("#statDocs")).toHaveText("1");
  await expect(page.locator(".doc-title")).toHaveText("normal");
  await page.locator('.app-nav [data-view="study"]').click();
  await expect(page.locator("#studyContent")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator("#studyStats")).toContainText("83%");
  await expect(page.locator("#studyHistory")).toContainText("Repaso de errores");
  await expect(page.locator("#studyHistory .history-item")).toHaveCount(2);
  await expect(page.locator("#studyMaterial .study-item")).toHaveCount(5);
  await expect(page.locator("#studyGenerate")).toBeDisabled();
  await expect(page.locator("#studyStart")).toBeEnabled();
  // La lectura del PDF también sigue disponible sin red.
  await page.locator('.app-nav [data-view="library"]').click();
  await page.locator(".doc-card .btn.primary").click();
  await expect(page.locator("#pageText")).toContainText("La fotosintesis es el proceso");
  await context.setOffline(false);
  expect(diagnostics.pageErrors).toEqual([]);
});
