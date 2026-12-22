"""Empaqueta el código fuente en Lectura_AI_Pro_v1.1.0.zip sin artefactos locales.

Uso: python scripts/package-zip.py [ruta-de-salida]
"""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
import sys

ROOT = Path(__file__).resolve().parents[1]
EXCLUDED_TOP = {"node_modules", "_site", "test-results", "playwright-report", ".git", ".wrangler"}
OUTPUT = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else ROOT.parent / "Lectura_AI_Pro_v1.1.0.zip"

if OUTPUT.exists():
    OUTPUT.unlink()
count = 0
with ZipFile(OUTPUT, "w", ZIP_DEFLATED, compresslevel=9) as archive:
    for file in sorted(ROOT.rglob("*")):
        if not file.is_file():
            continue
        relative = file.relative_to(ROOT)
        if relative.parts[0] in EXCLUDED_TOP:
            continue
        if file.name in {"Thumbs.db", ".DS_Store"}:
            continue
        archive.write(file, Path("lectura-ai-pro") / relative)
        count += 1

print(f"{OUTPUT} · {count} archivos · {OUTPUT.stat().st_size} bytes")
