"""Makes every icon size from Steven's badge and the flat crown. Run: python3 scripts/make-icons.py (needs Pillow and Node Playwright)."""
import subprocess, json
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "icons"
OUT.mkdir(parents=True, exist_ok=True)
BG = (28, 28, 28, 255)
badge = Image.open(ROOT / "art" / "hem-crown-badge.png").convert("RGBA")
badge = badge.crop(badge.getchannel("A").getbbox())


def place(size, share, bg):
    """The badge, centered, filling `share` of a square."""
    canvas = Image.new("RGBA", (size, size), bg)
    scale = size * share / max(badge.size)
    art = badge.resize((round(badge.width * scale), round(badge.height * scale)), Image.LANCZOS)
    canvas.alpha_composite(art, ((size - art.width) // 2, (size - art.height) // 2))
    return canvas


for s in (192, 512):
    place(s, 0.98, (0, 0, 0, 0)).save(OUT / f"badge-{s}.png")
    # Android crops icons to its own shape. The badge stays inside the safe middle 80%.
    place(s, 0.8, BG).convert("RGB").save(OUT / f"badge-maskable-{s}.png")
place(180, 0.94, BG).convert("RGB").save(OUT / "badge-apple-180.png")
place(720, 1, (0, 0, 0, 0)).save(OUT / "badge-opening.webp", quality=88)

js = """
const {chromium}=require('playwright');const fs=require('fs');
(async()=>{const b=await chromium.launch();const [svg,out,sizes]=JSON.parse(process.argv[1]);
const src=fs.readFileSync(svg,'utf8');
for(const s of sizes){const p=await b.newPage({viewport:{width:s,height:s}});
await p.setContent(`<style>*{margin:0}body{width:${s}px;height:${s}px;display:grid;place-items:center;background:transparent}svg{width:${Math.round(s*.94)}px}</style>${src}`);
await p.screenshot({path:`${out}/crown-${s}.png`,omitBackground:true});}
await b.close()})();"""
subprocess.run(["node", "-e", js, json.dumps([str(ROOT / "art/crown.svg"), str(OUT), [16, 32, 48, 512]])], check=True)
(OUT / "crown.svg").write_bytes((ROOT / "art/crown.svg").read_bytes())
