"""Añade un índice PDF real a normal.pdf usando pypdf (si está disponible)."""
import sys
from pathlib import Path
try:
    from pypdf import PdfReader, PdfWriter
except Exception:
    sys.exit(0)

path = Path(sys.argv[1])
reader = PdfReader(str(path))
if len(reader.outline) > 0 if hasattr(reader, "outline") else False:
    sys.exit(0)
writer = PdfWriter(clone_from=str(path))
writer.add_outline_item("Fotosintesis: introduccion", 0)
writer.add_outline_item("Etapas de la fotosintesis", 1)
writer.add_outline_item("Aplicaciones y repaso", 2)
with open(path, "wb") as handle:
    writer.write(handle)
print("Índice añadido a normal.pdf")
