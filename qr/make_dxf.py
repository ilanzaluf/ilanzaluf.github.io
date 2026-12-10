"""Build laser DXF plates (mm) for Rhino / AutoCAD from the same QR as the SVG files.

Layers:
  ENGRAVE - closed outlines + solid hatch of the area the laser frosts
            (background + quiet zone; the code's dark squares stay clear)
  CUT     - rounded-rectangle outline of the plate
"""
import math
import segno
import ezdxf
from shapely.geometry import box
from shapely.ops import unary_union

URL = "HTTPS://ILANZALUF.GITHUB.IO"
PLATE, QR, R = 60.0, 50.0, 4.0   # mm

q = segno.make(URL, error="h")
m = [list(r) for r in q.matrix]
n, b = len(m), 4
size = n + 2 * b
u = QR / size
off = (PLATE - QR) / 2

# engraved cells: quiet zone + light modules
cells = [[True] * size for _ in range(size)]
for y in range(n):
    for x in range(n):
        cells[y + b][x + b] = not m[y][x]


def engraved_area(mirror):
    boxes = []
    for row_i, row in enumerate(cells):
        x = 0
        while x < size:
            if row[x]:
                s = x
                while x < size and row[x]:
                    x += 1
                xs = (size - x) if mirror else s
                x0 = off + xs * u
                y0 = PLATE - off - (row_i + 1) * u   # DXF y axis points up
                boxes.append(box(x0, y0, x0 + (x - s) * u, y0 + u))
            else:
                x += 1
    return unary_union(boxes)


def rounded_rect(w, h, r, seg=8):
    pts = []
    for cx, cy, a0 in ((w - r, r, -90), (w - r, h - r, 0), (r, h - r, 90), (r, r, 180)):
        for i in range(seg + 1):
            a = math.radians(a0 + 90 * i / seg)
            pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return pts


def write(path, mirror):
    doc = ezdxf.new("R2010", setup=True)
    doc.units = ezdxf.units.MM
    doc.header["$INSUNITS"] = 4
    doc.layers.add("ENGRAVE", color=7)
    doc.layers.add("CUT", color=1)
    msp = doc.modelspace()

    area = engraved_area(mirror)
    polys = list(area.geoms) if hasattr(area, "geoms") else [area]
    hatch = msp.add_hatch(color=7, dxfattribs={"layer": "ENGRAVE"})
    hatch.set_solid_fill(color=7)
    for p in polys:
        rings = [list(p.exterior.coords)[:-1]] + [list(i.coords)[:-1] for i in p.interiors]
        for k, ring in enumerate(rings):
            msp.add_lwpolyline(ring, close=True, dxfattribs={"layer": "ENGRAVE"})
            hatch.paths.add_polyline_path(ring, is_closed=True,
                                          flags=ezdxf.const.BOUNDARY_PATH_EXTERNAL if k == 0 else 0)

    msp.add_lwpolyline(rounded_rect(PLATE, PLATE, R), close=True, dxfattribs={"layer": "CUT"})
    doc.saveas(path)
    return area


if __name__ == "__main__":
    a = write("LASER-plate-60mm-back-MIRRORED.dxf", mirror=True)
    write("LASER-plate-60mm-front.dxf", mirror=False)

    # self-check: rasterise the front plate as seen on a dark frame and decode it
    from PIL import Image, ImageDraw, ImageOps
    import zxingcpp
    area = engraved_area(False)
    s = 20
    im = Image.new("L", (int(PLATE * s), int(PLATE * s)), 60)
    d = ImageDraw.Draw(im)
    for p in (area.geoms if hasattr(area, "geoms") else [area]):
        d.polygon([(x * s, (PLATE - y) * s) for x, y in p.exterior.coords], fill=235)
        for hole in p.interiors:
            d.polygon([(x * s, (PLATE - y) * s) for x, y in hole.coords], fill=60)
    print("front decodes:", [r.text for r in zxingcpp.read_barcodes(im)])
    im2 = Image.new("L", im.size, 60)
    d2 = ImageDraw.Draw(im2)
    for p in (a.geoms if hasattr(a, "geoms") else [a]):
        d2.polygon([(x * s, (PLATE - y) * s) for x, y in p.exterior.coords], fill=235)
        for hole in p.interiors:
            d2.polygon([(x * s, (PLATE - y) * s) for x, y in hole.coords], fill=60)
    print("mirrored (seen from front) decodes:", [r.text for r in zxingcpp.read_barcodes(ImageOps.mirror(im2))])
    ezdxf.readfile("LASER-plate-60mm-front.dxf")
    print("DXF files re-open OK")
