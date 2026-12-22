"""Genera la imagen de una página escaneada sintética para las pruebas OCR."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "fixtures"
OUT.mkdir(exist_ok=True)
img = Image.new("RGB", (1200, 1600), (250, 249, 244))
draw = ImageDraw.Draw(img)
font_path = Path("C:/Windows/Fonts/arial.ttf")
if not font_path.exists():
    font_path = Path("C:/Windows/Fonts/DejaVuSans.ttf")
font = ImageFont.truetype(str(font_path), 66)
small = ImageFont.truetype(str(font_path), 42)
lines = [
    "La fotosintesis transforma",
    "la luz solar en energia",
    "quimica dentro de las plantas.",
    "",
    "Las plantas producen oxigeno",
    "y usan dioxido de carbono.",
    "",
    "Este texto sirve para probar",
    "el reconocimiento OCR en espanol.",
]
y = 230
for line in lines:
    if line:
        draw.text((110, y), line, font=font, fill=(15, 20, 20))
    y += 110
draw.text((110, 1390), "Pagina de prueba - Lectura AI Pro", font=small, fill=(50, 60, 60))
# Ruido muy leve para simular un escaneo real sin perjudicar el OCR.
px = img.load()
for y in range(0, img.height, 11):
    for x in range(0, img.width, 13):
        r, g, b = px[x, y]
        delta = ((x * 7 + y * 3) % 9) - 4
        px[x, y] = (max(0, min(255, r + delta)), max(0, min(255, g + delta)), max(0, min(255, b + delta)))
img.save(OUT / "scanned-page.png", optimize=True)
print("Imagen escaneada:", OUT / "scanned-page.png")
