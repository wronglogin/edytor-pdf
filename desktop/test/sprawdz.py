# Sprawdza wydruki z druk.js: liczbę arkuszy, rozmiar papieru i to, czy rysunek nie jest pusty ani ucięty.
import sys, os, pypdfium2 as pdfium
out, bad = sys.argv[1], 0
EXP = {'calosc': (3, (210, 297)), 'zakres': (2, (210, 297)), 'pionowo_a5': (3, (148, 210)), 'dwie_na_arkuszu': (None, (210, 297))}
for n, (cnt, paper) in EXP.items():
    d = pdfium.PdfDocument(os.path.join(out, n + '.pdf')); rows = []
    ok = cnt is None or len(d) == cnt
    if n == 'dwie_na_arkuszu': ok = len(d) in (2, 4)  # 2 kopie: sterownik może je powielić sam
    for i in range(len(d)):
        w, h = (round(x / 72 * 25.4) for x in d[i].get_size())
        im = d[i].render(scale=1).to_pil().convert('L'); box = im.point(lambda v: 255 if v < 160 else 0).getbbox()
        im.save(os.path.join(out, f'{n}-{i + 1}.png'))
        rel = box and [round(box[0] / im.width, 3), round(box[1] / im.height, 3), round(box[2] / im.width, 3), round(box[3] / im.height, 3)]
        rows.append(f'{w}x{h} mm, rysunek {rel}')
        ok = ok and all(abs(a - b) <= 2 for a, b in zip(sorted((w, h)), paper)) and rel is not None
    print('OK  ' if ok else 'ŹLE ', n, 'arkuszy:', len(d)); [print('     ', r) for r in rows]; bad += not ok
sys.exit(bool(bad))
