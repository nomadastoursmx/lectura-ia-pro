import test from "node:test";
import assert from "node:assert/strict";
import "fake-indexeddb/auto";

test("una base IndexedDB v1 existente migra a v2 sin perder documentos ni estudios", async () => {
  const oldDocId = "a".repeat(64);
  const oldBlob = new Blob(["%PDF-1.4 legado"], { type: "application/pdf" });
  await new Promise((resolve, reject) => {
    const request = indexedDB.open("lectura-ai-pro", 1);
    request.onupgradeneeded = () => {
      for (const name of ["docs", "audio", "cache", "study", "meta"]) {
        request.result.createObjectStore(name, { keyPath: "id" });
      }
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction(["docs", "study", "meta"], "readwrite");
      tx.objectStore("docs").put({
        id: oldDocId,
        name: "Documento v1",
        blob: oldBlob,
        pages: ["Contenido original", "Segunda página"],
        page: 2,
        updated: 123456,
      });
      tx.objectStore("study").put({
        id: oldDocId,
        type: "cards",
        items: [{ front: "Frente", back: "Reverso", page: 2 }],
        answers: {},
      });
      tx.objectStore("meta").put({ id: "preferencia", valor: "se conserva" });
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => reject(tx.error);
    };
  });

  const storage = await import("../../storage.js?migration-test");
  assert.equal(storage.DB_VERSION, 2);
  const doc = await storage.get("docs", oldDocId);
  assert.equal(doc.name, "Documento v1");
  assert.equal(doc.pages[0], "Contenido original");
  assert.deepEqual(doc.rawPages, ["Contenido original", "Segunda página"]);
  assert.deepEqual(doc.bookmarks, []);
  assert.deepEqual(doc.ocr, {});
  assert.equal(doc.cleaned, true);
  assert.equal(doc.pageCount, 2);
  assert.equal(doc.favorite, false);
  const study = await storage.get("study", oldDocId);
  assert.equal(study.docId, oldDocId);
  assert.equal(study.items[0].type, "flashcard");
  assert.equal(study.items[0].prompt, "Frente");
  assert.equal(study.items[0].answer, "Reverso");
  assert.deepEqual(study.stats, { attempts: 0, correct: 0, streak: 0, bestStreak: 0 });
  assert.deepEqual(study.sessions, []);
  assert.equal((await storage.get("meta", "preferencia")).valor, "se conserva");
  assert.equal(await storage.get("audio", "no-existe"), undefined);
});
