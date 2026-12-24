# Snowball's icon: a snowball growing as it rolls, on deep green.
import cairosvg

BG = "#0f5b46"

def art(scale=1.0, mono=False):
    s = scale
    X = lambda v: 512 + (v - 512) * s
    W = lambda v: v * s
    a = "#ffffff" if mono else "#f2f5f1"
    amber = "#ffffff" if mono else "#f2a541"
    parts = [
        f'<path d="M{X(170)} {X(760)} H{X(860)}" stroke="{amber}" stroke-width="{W(34)}" stroke-linecap="round"/>',
        f'<circle cx="{X(300)}" cy="{X(650)}" r="{W(92)}" fill="{a}" opacity="{1 if mono else 0.55}"/>',
        f'<circle cx="{X(580)}" cy="{X(520)}" r="{W(222)}" fill="{a}"/>',
    ]
    if not mono:
        parts.append(f'<path d="M{X(470)} {X(400)} a{W(150)} {W(150)} 0 0 1 {W(190)} -{W(40)}" stroke="#0f5b46" stroke-width="{W(22)}" fill="none" stroke-linecap="round" opacity="0.18"/>')
    return "".join(parts)

def svg(body, bg=None):
    b = f'<rect width="1024" height="1024" fill="{bg}"/>' if bg else ""
    return f'<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">{b}{body}</svg>'

files = {
    "icon.svg": svg(art(0.92), BG),
    "icon-fg.svg": svg(art(0.66)),
    "icon-bg.svg": svg("", BG),
    "icon-mono.svg": svg(art(0.66, mono=True)),
}
for name, content in files.items():
    open(name, "w").write(content)
    cairosvg.svg2png(bytestring=content.encode(), write_to=name.replace(".svg", ".png"), output_width=1024, output_height=1024)
cairosvg.svg2png(bytestring=files["icon.svg"].encode(), write_to="play-icon-512.png", output_width=512, output_height=512)
print("ok")
