import fs from "node:fs";
import { test, expect } from "@playwright/test";
import { FULL_PROJECT, acceptDialogs, attachDiagnostics, configureGemini, importPdf, openApp, waitForServiceWorker } from "./helpers.mjs";
import { buildPodcastTurns, mockGemini } from "./mocks.mjs";

test.beforeEach(async ({}, testInfo) => {
  test.skip(testInfo.project.name !== FULL_PROJECT, "Escenarios de audio reservados para Chromium 390×844");
});

test("audiolibro WAV por rango: generación, reproductor, Media Session, descarga, posición y reproducción sin conexión (HTTP Gemini simulado)", async ({ page, context }) => {
  test.setTimeout(150_000);
  const diagnostics = attachDiagnostics(page);
  acceptDialogs(page);
  const mock = await mockGemini(page, { ttsDuration: 25 });
  await openApp(page);
  await importPdf(page, "normal.pdf");
  await configureGemini(page, { freeProject: true });
  await page.locator('.app-nav [data-view="library"]').click();
  await page.locator(".doc-card .btn.primary").click();
  await expect(page.locator("#readerTools")).toBeVisible();
  await page.locator("details.reader-options > summary").click();
  await page.locator("#from").fill("1");
  await page.locator("#to").fill("2");
  await page.locator("#to").press("Tab");
  await expect(page.locator("#ttsEstimate")).toContainText("segmento");
  await page.locator("#narrate").click();
  await page.locator('.app-nav [data-view="audio"]').click();
  const audioCard = page.locator(".audio-card").first();
  await expect(audioCard).toBeVisible({ timeout: 30_000 });
  await expect(audioCard).toContainText("normal · páginas 1–2");
  await expect(audioCard).toContainText("Audiolibro");
  expect(mock.calls.filter((call) => call.url.includes("/v1beta/interactions")).length).toBe(1);
  const ttsBody = mock.calls.find((call) => call.url.includes("/v1beta/interactions")).body;
  expect(ttsBody.model).toBe("gemini-3.8-flash-tts");
  expect(ttsBody.input[0].content[0].text).toContain("fotosintesis");
  expect(ttsBody.generation_config.speech_config[0].voice).toBe("Kore");
  await page.waitForFunction(() => document.querySelector("#audioEl")?.duration > 20, null, { timeout: 15_000 });

  await audioCard.getByRole("button", { name: "Reproducir" }).click();
  await expect.poll(() => page.evaluate(() => !document.querySelector("#audioEl").paused), { timeout: 10_000 }).toBe(true);
  await expect.poll(() => page.evaluate(() => document.querySelector("#audioEl").currentTime)).toBeGreaterThan(0.2);
  await expect.poll(() => page.evaluate(() => navigator.mediaSession?.playbackState || "none")).toBe("playing");
  await expect(page.locator("#playingTitle")).toContainText("normal · páginas 1–2");

  await page.locator("#playerExpand").click();
  await expect(page.locator("#playerSheet")).toBeVisible();
  await page.locator("#focusMode").check();
  await expect(page.locator("#playerSheet")).toHaveClass(/focus-mode/);
  await page.locator("#focusMode").uncheck();

  const beforeForward = await page.evaluate(() => document.querySelector("#audioEl").currentTime);
  await page.locator("#forward15Large").click();
  await expect.poll(() => page.evaluate(() => document.querySelector("#audioEl").currentTime)).toBeGreaterThan(beforeForward + 10);
  await page.locator("#back15Large").click();
  await expect.poll(() => page.evaluate(() => document.querySelector("#audioEl").currentTime)).toBeLessThan(beforeForward + 5);
  await page.locator("#audioRate").selectOption("1.5");
  await expect.poll(() => page.evaluate(() => document.querySelector("#audioEl").playbackRate)).toBe(1.5);

  await page.locator("#sleep").selectOption("15");
  await expect(page.locator("#sleepRemaining")).toContainText("Temporizador:");
  await page.locator("#sleep").selectOption("0");
  await expect(page.locator("#sleepRemaining")).toContainText("Temporizador desactivado.");

  // Saltar a 6 s, pausar y descargar el WAV antes de recargar.
  await page.locator("#seekBarLarge").evaluate((slider) => {
    slider.value = "6";
    slider.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await expect.poll(() => page.evaluate(() => document.querySelector("#audioEl").currentTime)).toBeGreaterThan(5.5);
  await page.locator("#playToggleLarge").click();
  await expect.poll(() => page.evaluate(() => document.querySelector("#audioEl").paused)).toBe(true);
  await page.waitForTimeout(250);
  const downloadPromise = page.waitForEvent("download");
  await page.locator("#downloadCurrent").click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/normal · páginas 1–2\.wav$/);
  const savedPath = await download.path();
  const saved = fs.readFileSync(savedPath);
  expect(saved.subarray(0, 4).toString("ascii")).toBe("RIFF");
  expect(saved.length).toBeGreaterThan(40_000);
  await page.locator("#playerClose").click();
  await expect(page.locator("#playerSheet")).not.toBeVisible();

  // Posición por audio + HTMLAudioElement + PWA offline.
  expect(await waitForServiceWorker(page)).toBe(true);
  await page.locator('.app-nav [data-view="audio"]').click();
  await context.setOffline(true);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator("#offlineBanner")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator(".audio-card")).toHaveCount(1, { timeout: 20_000 });
  await page.waitForFunction(() => document.querySelector("#audioEl")?.duration > 20, null, { timeout: 15_000 });
  await expect.poll(() => page.evaluate(() => document.querySelector("#audioEl").currentTime), { timeout: 15_000 }).toBeGreaterThan(5.5);
  await expect.poll(() => page.evaluate(() => document.querySelector("#audioEl").currentTime)).toBeLessThan(6.8);
  await page.locator("#playToggle").click();
  await expect.poll(() => page.evaluate(() => !document.querySelector("#audioEl").paused), { timeout: 10_000 }).toBe(true);
  const offlineStart = await page.evaluate(() => document.querySelector("#audioEl").currentTime);
  await expect.poll(() => page.evaluate(() => document.querySelector("#audioEl").currentTime)).toBeGreaterThan(offlineStart + 0.3);
  await page.locator("#playToggle").click();
  await context.setOffline(false);
  expect(diagnostics.pageErrors).toEqual([]);
});

test("podcast: guion editable, regeneración de turno, cancelación/reanudación TTS, audio y transcripción (HTTP Gemini simulado)", async ({ page }) => {
  test.setTimeout(150_000);
  const diagnostics = attachDiagnostics(page);
  acceptDialogs(page);
  const mock = await mockGemini(page, { ttsDuration: 8, ttsDelayMs: 1200 });
  await openApp(page);
  await importPdf(page, "normal.pdf");
  await configureGemini(page, { freeProject: true });
  await page.locator('.app-nav [data-view="audio"]').click();
  await expect(page.locator("#podScriptEditor")).toBeVisible();

  await page.locator("#podTopics").fill("clorofila y etapas");
  await page.locator("#podGenerateScript").click();
  const editor = page.locator("#podScriptEditor");
  await expect(editor).toHaveValue(/Ana:/, { timeout: 20_000 });
  await expect(editor).toHaveValue(/Luis:/);
  await expect(page.locator("#podTurnSelect option")).toHaveCount(5);
  await expect(page.locator("#podStatus")).toContainText("Guion listo");

  // Edición manual antes de generar audio.
  const initial = await editor.inputValue();
  await editor.fill(initial.replace("Hoy hablamos", "Hoy conversamos"));
  await page.locator("#podSaveDraft").click();
  await expect(page.locator("#podStatus")).toContainText("Borrador guardado con 4 intervenciones");
  await expect(editor).toHaveValue(/Hoy conversamos/);

  // Regenerar sólo el turno de Luis (índice 1), conservando el participante.
  await page.locator("#podTurnSelect").selectOption("1");
  await page.locator("#podRegenerateTurn").click();
  await expect(editor).toHaveValue(/Intervención regenerada por la prueba/, { timeout: 20_000 });
  await expect(page.locator("#podStatus")).toContainText("Intervención 2 regenerada");

  // Guion más largo para provocar dos segmentos TTS y probar cancelar/reanudar.
  const regenerated = "Intervención regenerada por la prueba sobre la clorofila y la luz.";
  const longTurns = buildPodcastTurns().map((turn, index) => ({
    speaker: turn.speaker,
    text: ((index === 1 ? regenerated : turn.text) + " ").repeat(4).trim().slice(0, 400),
  }));
  await editor.fill(longTurns.map((turn) => turn.speaker + ": " + turn.text).join("\n\n"));
  await page.locator("#podSaveDraft").click();
  await expect(page.locator("#podStatus")).toContainText("Borrador guardado con 4 intervenciones");

  await page.locator("#podGenerateAudio").click();
  await expect(page.locator("#jobPanel")).toBeVisible({ timeout: 10_000 });
  await expect(page.locator("#jobTitle")).toContainText("Podcast · normal");
  await page.locator("#jobToggle").click();
  await expect(page.locator("#jobDetail")).toContainText("Pausado", { timeout: 15_000 });
  await expect(page.locator("#jobToggle")).toHaveText("Reanudar");
  await page.locator("#jobToggle").click();
  const audioCard = page.locator(".audio-card");
  await expect(audioCard).toHaveCount(1, { timeout: 45_000 });
  await expect(audioCard).toContainText("normal · Podcast");
  await expect(audioCard).toContainText("Podcast");
  const podcastTts = mock.calls.filter((call) => call.url.includes("/v1beta/interactions")).map((call) => call.body);
  const lastBody = podcastTts.at(-1);
  expect(lastBody.response_format).toEqual({ type: "audio" });
  expect(lastBody.input[0].type).toBe("user_input");
  const twoVoiceBody = podcastTts.find((body) => Array.isArray(body.generation_config?.speech_config?.speakers));
  expect(twoVoiceBody, "algún segmento debe usar la configuración oficial de dos hablantes").toBeTruthy();
  expect(twoVoiceBody.generation_config.speech_config.speakers).toHaveLength(2);
  expect(twoVoiceBody.generation_config.speech_config.speakers[0].speaker).toBe("Ana");
  expect(twoVoiceBody.generation_config.speech_config.speakers[1].speaker).toBe("Luis");
  expect(mock.calls.some((call) => call.url.includes("/v1/interactions") && call.body.input.startsWith("Eres guionista de podcasts. Reescribe"))).toBe(true);

  const transcriptDownload = page.waitForEvent("download");
  await audioCard.getByRole("button", { name: "Transcripción" }).click();
  const transcript = await transcriptDownload;
  expect(transcript.suggestedFilename()).toContain("transcripción.txt");
  const transcriptText = fs.readFileSync(await transcript.path(), "utf8");
  expect(transcriptText).toContain("Ana:");
  expect(transcriptText).toContain("Intervención regenerada por la prueba");
  expect(transcriptText).toContain("Luis:");

  const wavDownload = page.waitForEvent("download");
  await audioCard.getByRole("button", { name: "Descargar WAV" }).click();
  const wav = await wavDownload;
  expect(wav.suggestedFilename()).toBe("normal · Podcast.wav");
  expect(fs.readFileSync(await wav.path()).subarray(0, 4).toString("ascii")).toBe("RIFF");
  expect(diagnostics.pageErrors).toEqual([]);
});
