"""Genera los iconos originales de Lectura AI Pro (requiere Pillow).

Uso: python scripts/generate-icons.py
El icono combina un libro abierto color crema, una luz ámbar y ondas de voz
sobre un fondo verde profundo. Los maskable usan sangrado completo y zona segura.
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "icons"
OUT.mkdir(exist_ok=True)
S = 1024


def gradient(size, top, bottom):
    arr = np.zeros((size, size, 3), dtype=np.float32)
    for y in range(size):
        t = y / max(1, size - 1)
        arr[y, :, :] = np.array(top) * (1 - t) + np.array(bottom) * t
    return Image.fromarray(arr.astype("uint8"), "RGB").convert("RGBA")


def rounded_mask(size, radius):
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, size - 1, size - 1), radius=radius, fill=255)
    return mask


def make_art():
    """Arte del libro sobre fondo transparente, pensado a 1024 px."""
    art = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    draw = ImageDraw.Draw(art)
    ink = (8, 37, 36, 255)
    cream = (255, 241, 211, 255)
    cream_shadow = (226, 203, 160, 255)
    amber = (244, 181, 92, 255)

    # Sombra suave del libro.
    shadow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    sd.polygon([(512, 390), (264, 334), (220, 678), (512, 742), (804, 678), (760, 334)], fill=(0, 0, 0, 100))
    shadow = shadow.filter(ImageFilter.GaussianBlur(22))
    art.alpha_composite(shadow, (0, 22))
    draw = ImageDraw.Draw(art)

    # Páginas izquierda y derecha.
    left = [(512, 356), (266, 300), (226, 640), (512, 700)]
    right = [(512, 356), (758, 300), (798, 640), (512, 700)]
    for page in (left, right):
        draw.polygon(page, fill=cream)
        draw.line(page + [page[0]], fill=ink, width=24, joint="curve")

    # Curvatura central y sombra de las páginas.
    draw.polygon([(512, 356), (486, 362), (458, 664), (512, 700)], fill=(239, 218, 179, 230))
    draw.polygon([(512, 356), (538, 362), (566, 664), (512, 700)], fill=cream_shadow)
    draw.line([(512, 356), (512, 700)], fill=ink, width=22)

    # Renglones de lectura, con perspectiva sencilla.
    line_color = (20, 82, 75, 235)
    left_lines = [(326, 408, 466, 430), (305, 468, 456, 490), (286, 530, 444, 551), (271, 592, 435, 612)]
    right_lines = [(546, 430, 698, 408), (559, 490, 719, 468), (570, 551, 738, 530), (580, 612, 754, 592)]
    for x1, y1, x2, y2 in left_lines + right_lines:
        draw.line([(x1, y1), (x2, y2)], fill=line_color, width=13)

    # Luz ámbar y ondas de voz.
    cx, cy, cr = 770, 226, 66
    draw.ellipse((cx - cr, cy - cr, cx + cr, cy + cr), fill=amber, outline=ink, width=16)
    for radius in (108, 148):
        draw.arc((cx - radius, cy - radius, cx + radius, cy + radius), start=-74, end=22, fill=amber, width=16)
    for radius in (108, 148):
        draw.arc((cx - radius, cy - radius, cx + radius, cy + radius), start=112, end=196, fill=(255, 232, 191, 210), width=12)
    return art


def scaled_art(art, factor):
    size = max(1, round(S * factor))
    scaled = art.resize((size, size), Image.Resampling.LANCZOS)
    layer = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    layer.alpha_composite(scaled, ((S - size) // 2, (S - size) // 2))
    return layer


def composite_icon(art, factor, rounded, radius=214):
    bg = gradient(S, (26, 86, 79), (8, 39, 38))
    # Luz ambiental.
    glow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse((-230, -320, 610, 500), fill=(144, 219, 191, 38))
    glow = glow.filter(ImageFilter.GaussianBlur(55))
    bg.alpha_composite(glow)
    bg.alpha_composite(scaled_art(art, factor))
    if rounded:
        mask = rounded_mask(S, radius)
        shaped = Image.new("RGBA", (S, S), (0, 0, 0, 0))
        shaped.paste(bg, (0, 0), mask)
        # Borde interior tenue para separar del fondo claro del sistema.
        bd = ImageDraw.Draw(shaped)
        bd.rounded_rectangle((10, 10, S - 11, S - 11), radius=radius - 10, outline=(216, 236, 220, 62), width=8)
        return shaped
    return bg


def save_icon(image, name, size):
    image.resize((size, size), Image.Resampling.LANCZOS).save(OUT / name, optimize=True)


art = make_art()
any_icon = composite_icon(art, 0.82, rounded=True)
maskable = composite_icon(art, 0.69, rounded=False)

save_icon(any_icon, "icon-192.png", 192)
save_icon(any_icon, "icon-512.png", 512)
save_icon(maskable, "maskable-192.png", 192)
save_icon(maskable, "maskable-512.png", 512)
save_icon(composite_icon(art, 0.80, rounded=False), "apple-touch-icon.png", 180)
save_icon(any_icon, "favicon-32.png", 32)

print("Iconos generados en", OUT)
