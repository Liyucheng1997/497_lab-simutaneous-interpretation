from pathlib import Path
from PIL import Image, ImageDraw

root = Path(__file__).resolve().parents[1] / 'public'
for size in (192, 512):
    scale = size / 192
    image = Image.new('RGB', (size, size), '#1d1d1f')
    draw = ImageDraw.Draw(image)
    def line(points, width=11):
        pts = [(round(x*scale), round(y*scale)) for x,y in points]
        draw.line(pts, fill='#ffffff', width=round(width*scale), joint='curve')
        for x,y in (pts[0],pts[-1]):
            radius = width*scale/2
            draw.ellipse((x-radius,y-radius,x+radius,y+radius),fill='#ffffff')
    draw.arc(tuple(round(v*scale) for v in (48,43,144,139)), 180, 360, fill='#ffffff', width=round(11*scale))
    for x,y1,y2 in ((53,91,125),(139,91,125),(78,88,114),(96,76,129),(114,88,114)):
        line([(x,y1),(x,y2)])
    image.save(root / f'icon-{size}.png')
