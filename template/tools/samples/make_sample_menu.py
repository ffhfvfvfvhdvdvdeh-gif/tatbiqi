"""Generates a sample printed menu (Arabic + French, prices in MAD) to test tools/import_menu.py.

    python tools/samples/make_sample_menu.py        # -> tools/samples/menu_sample.png and .pdf

Font: IBM Plex Sans Arabic (SIL Open Font License), bundled in tools/samples/fonts/.
Needs Pillow built with libraqm for correct Arabic shaping (the default wheels have it).
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont, features

HERE = Path(__file__).resolve().parent
FONTS = HERE / "fonts"
W, H = 1240, 1754  # A4 at 150 dpi
INK, MUTED, ACCENT, LINE = (22, 26, 33), (95, 104, 117), (26, 115, 201), (205, 214, 226)

MENU = [
    ("حلويات تقليدية", "Pâtisserie traditionnelle", [
        ("مقروط بالتمر", "Makrout aux dattes (500 g)", "60 درهم"),
        ("كعب الغزال", "Cornes de gazelle (500 g)", "120 DH"),
        ("فقاص باللوز", "Fekkas aux amandes (500 g)", "50 DH"),
        ("بريوات باللوز والعسل", "Briouates amandes et miel (12 pièces)", "95,00 MAD"),
    ]),
    ("كيكات وحلويات الفران", "Gâteaux et viennoiseries", [
        ("تارت الليمون", "Tarte au citron (part)", "35 DH"),
        ("ميلفاي", "Millefeuille", "18 DH"),
        ("كيكة الشوكولاتة", "Gâteau au chocolat (8 parts)", "180 درهم"),
    ]),
    ("مشروبات", "Boissons", [
        ("أتاي بالنعناع", "Thé à la menthe (théière)", "15 DH"),
        ("عصير البرتقال", "Jus d'orange frais", "20 DH"),
    ]),
]


def font(weight: str, size: int):
    return ImageFont.truetype(str(FONTS / f"IBMPlexSansArabic-{weight}.ttf"), size, layout_engine=ImageFont.Layout.RAQM)


def main():
    if not features.check("raqm"):
        raise SystemExit("Pillow was built without libraqm: Arabic letters would not join. pip install --upgrade pillow")
    img = Image.new("RGB", (W, H), (255, 255, 255))
    d = ImageDraw.Draw(img)
    right, left = W - 90, 90
    title, sub = font("Bold", 64), font("Regular", 30)
    d.text((W // 2, 110), "حلويات دار الهناء", font=title, fill=INK, anchor="mm", direction="rtl")
    d.text((W // 2, 180), "La carte · المنيو · القنيطرة", font=sub, fill=MUTED, anchor="mm")
    d.line((left, 230, right, 230), fill=ACCENT, width=3)

    y = 290
    sec_ar, sec_fr = font("Bold", 42), font("Regular", 28)
    name_ar, name_fr, price_f = font("Bold", 36), font("Regular", 26), font("Bold", 36)
    for ar, fr, items in MENU:
        d.text((right, y), ar, font=sec_ar, fill=ACCENT, anchor="ra", direction="rtl")
        d.text((left, y + 10), fr, font=sec_fr, fill=ACCENT, anchor="la")
        y += 80
        for item_ar, item_fr, price in items:
            d.text((right, y), item_ar, font=name_ar, fill=INK, anchor="ra", direction="rtl")
            d.text((left, y), price, font=price_f, fill=INK, anchor="la")
            d.text((right, y + 52), item_fr, font=name_fr, fill=MUTED, anchor="ra")
            y += 112
        d.line((left, y - 10, right, y - 10), fill=LINE, width=2)
        y += 40
    d.text((W // 2, H - 90), "Commande : 06 12 34 56 78 · Livraison Kénitra 20 DH", font=sub, fill=MUTED, anchor="mm")

    png = HERE / "menu_sample.png"
    img.save(png)
    img.save(HERE / "menu_sample.pdf", resolution=150)
    print(f"wrote {png} and menu_sample.pdf")


if __name__ == "__main__":
    main()
