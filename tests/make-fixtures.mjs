import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, "fixtures");
fs.mkdirSync(OUT, { recursive: true });

async function makePdf(filename, pages, { width = 595.28, height = 841.89 } = {}) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(filename.replace(/\.pdf$/i, ""));
  pdf.setAuthor("Pruebas Lectura AI Pro");
  pdf.setSubject("Documento sintético para pruebas automatizadas");
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  for (const data of pages) {
    if (data.imagePath) {
      const bytes = fs.readFileSync(data.imagePath);
      const image = await pdf.embedPng(bytes);
      const page = pdf.addPage([width, height]);
      page.drawImage(image, { x: 0, y: 0, width, height });
      continue;
    }
    const page = pdf.addPage([width, height]);
    if (data.header) {
      page.drawText(data.header, { x: 54, y: height - 45, size: 10, font, color: rgb(0.3, 0.36, 0.35) });
    }
    let y = height - 88;
    let first = true;
    for (const raw of data.lines || []) {
      const text = String(raw);
      if (!text) {
        y -= 12;
        continue;
      }
      page.drawText(text, {
        x: 54,
        y,
        size: first && data.headingFirst ? 16 : 11.5,
        font: first && data.headingFirst ? bold : font,
        color: rgb(0.08, 0.14, 0.14),
        maxWidth: width - 108,
        lineHeight: 16,
      });
      y -= first && data.headingFirst ? 28 : 20;
      first = false;
    }
    if (data.footer) {
      page.drawText(String(data.footer), { x: width / 2 - 8, y: 30, size: 9, font, color: rgb(0.4, 0.44, 0.42) });
    }
  }
  fs.writeFileSync(path.join(OUT, filename), await pdf.save());
  console.log("Generado", filename, "·", pages.length, "páginas");
}

const header = "Guia de lectura: Fotosintesis";
await makePdf("normal.pdf", [
  {
    header,
    headingFirst: true,
    lines: [
      "La fotosintesis es el proceso por el cual las plantas,",
      "algas y algunas bacterias transforman la luz solar en",
      "energia quimica.",
      "",
      "La clorofila absorbe principalmente la luz roja y azul.",
      "La energia captada se usa para convertir dioxido de",
      "carbono y agua en glucosa.",
      "",
      "El oxigeno se libera como subproducto. Este proceso",
      "ocurre en los cloroplastos de las celulas vegetales.",
    ],
    footer: "1",
  },
  {
    header,
    lines: [
      "La fotosintesis tiene dos etapas: las reacciones",
      "dependientes de la luz y el ciclo de Calvin.",
      "",
      "En las reacciones luminosas se produce ATP y NADPH.",
      "En el ciclo de Calvin se fija el dioxido de carbono",
      "para formar azucares.",
      "",
      "La tasa de fotosintesis depende de la intensidad",
      "luminosa, la concentracion de CO2 y la temperatura.",
    ],
    footer: "2",
  },
  {
    header,
    lines: [
      "Aplicaciones de estudio: la fotosintesis explica como",
      "la energia solar entra en las cadenas alimentarias.",
      "",
      "Los bosques y el fitoplancton son importantes sumideros",
      "de carbono. Comprender este proceso ayuda a evaluar",
      "el cambio climatico.",
      "",
      "Pregunta de repaso: cuales son las dos etapas de la",
      "fotosintesis?",
    ],
    footer: "3",
  },
]);

const largePages = [];
for (let n = 1; n <= 105; n++) {
  largePages.push({
    header: "Documento extenso de prueba",
    lines: [
      `Capitulo ${n}. Concepto clave numero ${n}`,
      "",
      `La pagina ${n} explica el concepto clave ${n} y su importancia`,
      "dentro del documento extenso de prueba.",
      "",
      `El tema ${n} se relaciona con el estudio de la energia,`,
      "la materia y los sistemas organizados. Esta frase generica",
      "se repite en todas las paginas para simular un libro.",
      "",
      `Idea principal de la pagina ${n}: observar, comparar y explicar.`,
      `Palabra unica de busqueda: marcador${n}.`,
    ],
    footer: String(n),
  });
}
await makePdf("large-105.pdf", largePages);

await makePdf("other.pdf", [
  {
    header: "Energia solar y sostenibilidad",
    headingFirst: true,
    lines: [
      "La energia solar es una fuente renovable que puede",
      "convertirse en electricidad mediante paneles fotovoltaicos.",
      "",
      "Los paneles fotovoltaicos transforman la luz en corriente",
      "electrica. Su rendimiento depende de la orientacion,",
      "la temperatura y la limpieza de la superficie.",
    ],
    footer: "1",
  },
  {
    header: "Energia solar y sostenibilidad",
    lines: [
      "La fotosintesis tambien aprovecha la luz solar, pero",
      "produce energia quimica almacenada en enlaces de glucosa.",
      "",
      "Ambos procesos dependen de la luz. La energia solar electrica",
      "es una tecnologia humana; la fotosintesis es un proceso biologico.",
      "",
      "La comparacion ayuda a distinguir transformacion tecnica y natural.",
    ],
    footer: "2",
  },
]);

await makePdf("scanned.pdf", [{ imagePath: path.join(OUT, "scanned-page.png") }]);

const outlinePath = path.join(OUT, "normal.pdf");
const { execFileSync } = await import("node:child_process");
try {
  const python = process.env.APP_TEST_PYTHON || "python";
  execFileSync(python, [path.join(HERE, "add-outline.py"), outlinePath], { stdio: "inherit" });
} catch (error) {
  console.warn("No se pudo añadir el índice con pypdf; normal.pdf seguirá siendo válido sin índice.");
}
