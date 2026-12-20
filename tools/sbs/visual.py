"""Compare fixed 1024x768 SBS captures. Regions are inclusive of idle motion."""
import json
from pathlib import Path
from sys import argv
from PIL import Image, ImageStat

root = Path(argv[1])
regions = {
    "morning": {"Shadow": (430, 560, 900, 710)},
    "evening": {"Shadow": (140, 560, 580, 710)},
    "pier": {"Player": (465, 370, 545, 545), "Sleeve": (556, 415, 573, 458),
             "Shadow": (435, 620, 590, 719), "HUD": (0, 596, 138, 768)},
    "sea": {"Ship": (0, 600, 150, 768), "Navigator": (810, 0, 1024, 208)},
    "town": {"Left": (170, 500, 398, 690), "Right": (625, 480, 925, 695)},
    "store": {},
    "dialog": {"Portrait": (50, 50, 230, 290), "Text": (35, 580, 990, 720)},
}
html = ['<!doctype html><meta charset="utf-8"><title>Visual comparison</title>',
        '<style>body{background:#16191d;color:#eee;font:16px system-ui;margin:2%}'
        'img{max-width:49%;vertical-align:top}h3{margin-bottom:6px}</style>',
        '<h1>Original (left) and port (right)</h1>',
        '<p>Mean luma on a 0–255 scale. Camera angles, poses and text can differ. '
        'Use the crops to check alignment before interpreting the numbers.</p>']
failures = []
for scene, boxes in regions.items():
    if "--town" in argv and scene != "town":
        continue
    names = [f"{scene}-{game}.png" for game in ("original", "port")]
    images = [Image.open(root / name).convert("RGB") for name in names]
    if any(im.size != (1024, 768) for im in images):
        raise ValueError(f"{scene} requires 1024×768 captures")
    title = {"morning": "Oxbay pier · 07:00 · Morning", "evening": "Oxbay pier · 18:00 · Red Sky",
             "pier": "Oxbay pier · 12:00 · Blue Sky", "sea": "Oxbay · sailing HUD"}.get(scene, scene.title())
    html.append(f"<h2>{title}</h2>")
    state = json.loads((root / f"{scene}.json").read_text(encoding="utf-8"))
    times = [round(state[key]["hour"] * 60) % 1440 for key in ("original", "port")]
    html.append("<p>Game clocks: " + " / ".join(f"{t//60:02}:{t%60:02}" for t in times) + "</p>")
    if scene == "sea":
        html.append("<p>Compare instrument placement. Ship speed, heading and contacts can differ.</p>")
    html.extend(f'<img src="{name}">' for name in names)
    for label, box in boxes.items():
        crops = [im.crop(box) for im in images]
        a, b = [ImageStat.Stat(im.convert("L")).mean[0] for im in crops]
        html.append(f"<h3>{label} · {a:.1f} vs {b:.1f} ({b-a:+.1f})</h3>")
        if scene == "town":
            # Stay below the pedestrian route and above the navigation caption.
            dark = [100 * sum(c.convert("L").histogram()[:40]) / (c.width * c.height) for c in crops]
            html.append(f"<p>Pixels below 40 luma: {dark[0]:.1f}% vs {dark[1]:.1f}%</p>")
            if abs(a - b) > 6 or abs(dark[0] - dark[1]) > 4:
                failures.append(f"{label} ground: luma {a:.1f} vs {b:.1f}, dark {dark[0]:.1f}% vs {dark[1]:.1f}%")
        for i, crop in enumerate(crops):
            name = f"{scene}-{label}-{i}.png"
            crop.save(root / name)
            html.append(f'<img width="{crop.width * 2}" src="{name}">')
report = root / "visual.html"
report.write_text("\n".join(html), encoding="utf-8")
print(report)
if failures:
    raise SystemExit(f"Oxbay gate mismatch ({report}): " + "; ".join(failures))
