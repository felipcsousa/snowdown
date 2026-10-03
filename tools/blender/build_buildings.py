"""The village's buildings.

Sources: assets/pinepeak/buildings/<name>.glb — generated like the staff and
the helicopter (concept art in assets/pinepeak/buildings/concept, then
image-to-3D), one textured mesh each. This script makes game assets of them:

  * squared to the axes, front to −Y (glTF +Z, the side that faces the
    plaza), walls scaled to the footprint in BUILDINGS, base on z = 0, origin
    under the middle of the walls;
  * every texture packed into ONE atlas (a tile per building, the big ones
    on bigger tiles), so the whole
    village still draws with one material however the houses are batched;
  * a second atlas with only the lit window panes, for the dusk glow;
  * a contact shell per building — rings lofted up the walls and over the
    roof, a few hundred triangles — written to villageCollisionTemplates.ts
    together with the heights the runtime needs.

Exports public/assets/pinepeak/buildings.glb (objects BLD_<NAME>).

    blender -b --factory-startup -P tools/blender/build_buildings.py
"""

import json
import math
import os
import sys

import bpy
import numpy as np
from mathutils import Matrix

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # sibling prop_build

from prop_build import export_glb, import_gltf_source, jpeg_roundtrip, texture_pixels  # noqa: E402

ROOT = os.environ.get("SNOWDOWN_ROOT") or os.path.abspath(
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..")
)
SRC_DIR = os.path.join(ROOT, "assets", "pinepeak", "buildings")
GLB_OUT = os.path.join(ROOT, "public", "assets", "pinepeak", "buildings.glb")
TS_OUT = os.path.join(
    ROOT, "src", "render", "mountain", "pinepeak", "villageCollisionTemplates.ts"
)

# name: (wall width, wall depth, quarter turns that bring the front to −Y).
# The footprint gives the building's SIZE (its area); the walls take the
# art's own proportions, and the village is laid out with what comes out
# (VILLAGE_MODEL_SIZE).
BUILDINGS = {
    "CHALET": (10.0, 8.0, 3),
    "LCHALET": (12.0, 9.0, 2),
    "HOTEL": (16.0, 11.0, 3),
    "SHOP": (10.0, 8.0, 3),
    "AFRAME": (9.0, 10.0, 3),
    "STONEHOUSE": (9.0, 9.0, 3),
    "LODGE": (30.0, 16.0, 3),
    "CHAPEL": (11.0, 10.0, 3),
}
# How far off the walls' middle a building's entrance stands (m, along x).
# The lodge is placed by its door (the day ends there), so its origin goes
# under the door rather than under the middle of its walls.
ENTRANCE_X = {"LODGE": 1.9}
# Chimney caps (x, y, z in the built model, Blender axes), read off the peaks
# the build reports. A building missing here does not smoke. The build checks
# every cap against the peaks it computes and fails when one has drifted off
# all of them (CHIMNEY_TOL) — regenerating the sources moves roofs silently.
CHIMNEYS = {
    "CHALET": [(2.8, -0.3, 11.0)],
    "LCHALET": [(3.4, 1.8, 10.3)],
    "HOTEL": [(-4.1, 0.0, 20.5), (4.7, 1.2, 20.4)],
    "SHOP": [(3.3, 0.6, 8.0)],
    "AFRAME": [(0.6, 3.5, 9.3)],
    "STONEHOUSE": [(3.2, 1.3, 14.4)],
    "LODGE": [(-11.7, 0.4, 15.4), (8.7, 0.4, 15.4)],
}
CHIMNEY_TOL = 0.5  # how far a listed cap may sit from the nearest computed peak (m)
# The atlas (px square) and each building's tile in it (x, y, width,
# height), sized by how much wall there is to paint: the lodge and the hotel
# take a quarter each, the houses share the other half. Every tile keeps a
# replicated margin so neighbours do not bleed into each other down the mip
# chain. The lit panes go in a second atlas at half the size.
ATLAS = 4096
MARGIN = 8
TILES = {
    "LODGE": (0, 0, 2048, 2048),
    "HOTEL": (2048, 0, 2048, 2048),
    "CHALET": (0, 2048, 1365, 1024),
    "LCHALET": (1365, 2048, 1365, 1024),
    "CHAPEL": (2730, 2048, 1366, 1024),
    "SHOP": (0, 3072, 1365, 1024),
    "AFRAME": (1365, 3072, 1365, 1024),
    "STONEHOUSE": (2730, 3072, 1366, 1024),
}
JPEG_QUALITY = 88
# The walls are read off the lowest part of the building (above the plinth's
# very foot, below any balcony or eave).
WALL_BAND = (0.04, 0.22)
# The contact shell is a straight wall up to here (m): past a rider's head.
WALL_TOP_M = 4.5
# Contact shell: rays per ring, rings up the building.
SHELL_RAYS = 16
SHELL_RINGS = 12


def import_source(name):
    path = os.path.join(SRC_DIR, name.lower() + ".glb")
    if not os.path.exists(path):
        return None
    # The buildings are re-squared from their own vertices, so keep the mesh
    # where the image-to-3D left it rather than letting it jump.
    return import_gltf_source(path, name="BLD_" + name, keep_world=True)


def coords(ob):
    co = np.empty(len(ob.data.vertices) * 3, dtype=np.float64)
    ob.data.vertices.foreach_get("co", co)
    return co.reshape(-1, 3)


def wall_points(co):
    lo, hi = co[:, 2].min(), co[:, 2].max()
    z0, z1 = lo + (hi - lo) * WALL_BAND[0], lo + (hi - lo) * WALL_BAND[1]
    return co[(co[:, 2] >= z0) & (co[:, 2] <= z1)]


def square_up(ob):
    """Turns the building so its walls run along the axes: the yaw at which
    the walls' bounding rectangle is smallest."""
    pts = wall_points(coords(ob))[:, :2]
    best, best_area = 0.0, float("inf")
    for step in range(180):
        a = math.radians(step * 0.5)
        c, s = math.cos(a), math.sin(a)
        x = pts[:, 0] * c - pts[:, 1] * s
        y = pts[:, 0] * s + pts[:, 1] * c
        area = (x.max() - x.min()) * (y.max() - y.min())
        if area < best_area - 1e-9:
            best, best_area = a, area
    ob.data.transform(Matrix.Rotation(best, 4, "Z"))


def normalise(ob, name, width, depth, turns):
    square_up(ob)
    if turns:
        ob.data.transform(Matrix.Rotation(turns * math.pi / 2, 4, "Z"))
    walls = wall_points(coords(ob))
    lo, hi = walls[:, :2].min(axis=0), walls[:, :2].max(axis=0)
    # The art keeps its own proportions: the footprint keeps its AREA and
    # takes the walls' aspect, so nothing is stretched.
    aspect = (hi[0] - lo[0]) / (hi[1] - lo[1])
    area = width * depth
    width = round(math.sqrt(area * aspect), 1)
    depth = round(area / width, 1)
    sx, sy = width / (hi[0] - lo[0]), depth / (hi[1] - lo[1])
    sz = (sx + sy) / 2
    cx, cy = (lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2
    base = coords(ob)[:, 2].min()
    ob.data.transform(
        Matrix.Translation((-ENTRANCE_X.get(name, 0.0), 0.0, 0.0))
        @ Matrix.Diagonal((sx, sy, sz, 1.0))
        @ Matrix.Translation((-cx, -cy, -base))
    )
    ob.data.update()
    return width, depth


def source_pixels(ob, width, height):
    """The building's texture, resampled to fill its tile (less the margin)."""
    return texture_pixels(ob, (width - 2 * MARGIN, height - 2 * MARGIN))


def lit_mask(px):
    """The panes painted as lit glass: bright, warm, saturated yellow."""
    r, g, b = px[..., 0], px[..., 1], px[..., 2]
    lit = (r > 0.80) & (g > 0.52) & (b < 0.50) & (r - b > 0.38) & (g - b > 0.16)
    return np.where(lit, np.clip((r - b - 0.38) * 4.0, 0.0, 1.0), 0.0)


def into_tile(ob, rect):
    """Moves the UVs into this building's tile of the atlas."""
    x, y, w, h = rect
    uv = ob.data.uv_layers.active.data
    flat = np.empty(len(uv) * 2, dtype=np.float32)
    uv.foreach_get("uv", flat)
    flat = np.clip(flat.reshape(-1, 2), 0.0, 1.0)
    flat[:, 0] = (x + MARGIN + flat[:, 0] * (w - 2 * MARGIN)) / ATLAS
    flat[:, 1] = (y + MARGIN + flat[:, 1] * (h - 2 * MARGIN)) / ATLAS
    uv.foreach_set("uv", flat.ravel())


def save_jpeg(pixels, name, size=None):
    h, w = pixels.shape[:2]
    img = bpy.data.images.new(name + "_src", w, h, alpha=False)
    img.pixels.foreach_set(pixels.astype(np.float32).ravel())
    if size:
        img.scale(size, size)
    out = jpeg_roundtrip(img, name, JPEG_QUALITY, color_mode="RGB", view_transform="Standard")
    bpy.data.images.remove(img)
    return out


def atlas_material(colour, glow):
    mat = bpy.data.materials.new("V_ATLAS")
    mat.use_nodes = True
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    bsdf = next(n for n in nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Roughness"].default_value = 0.85
    bsdf.inputs["Metallic"].default_value = 0.0
    tex = nodes.new("ShaderNodeTexImage")
    tex.image = colour
    links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    lit = nodes.new("ShaderNodeTexImage")
    lit.image = glow
    links.new(lit.outputs["Color"], bsdf.inputs["Emission Color"])
    bsdf.inputs["Emission Strength"].default_value = 1.0
    return mat


def hull2d(points):
    pts = sorted(set((round(float(x), 4), round(float(y), 4)) for x, y in points))
    if len(pts) < 3:
        return pts

    def half(seq):
        out = []
        for p in seq:
            while len(out) >= 2 and (
                (out[-1][0] - out[-2][0]) * (p[1] - out[-2][1])
                - (out[-1][1] - out[-2][1]) * (p[0] - out[-2][0])
            ) <= 0:
                out.pop()
            out.append(p)
        return out[:-1]

    return half(pts) + half(reversed(pts))


def reach(hull, angle):
    """How far the hull extends from the origin along `angle`."""
    dx, dy = math.cos(angle), math.sin(angle)
    best = 0.0
    for i in range(len(hull)):
        ax, ay = hull[i]
        bx, by = hull[(i + 1) % len(hull)]
        ex, ey = bx - ax, by - ay
        den = dx * ey - dy * ex
        if abs(den) < 1e-9:
            continue
        t = (ax * ey - ay * ex) / den
        u = (ax * dy - ay * dx) / den
        if t > 0 and -1e-6 <= u <= 1 + 1e-6:
            best = max(best, t)
    return best


def contact_shell(ob):
    """Rings up the building, each the outline of what stands at that height
    and above the ring below it: walls, the eaves' overhang, the roof's
    slopes, the chimney. Star-shaped about the building's axis."""
    co = coords(ob)
    edges = np.empty(len(ob.data.edges) * 2, dtype=np.int32)
    ob.data.edges.foreach_get("vertices", edges)
    edges = edges.reshape(-1, 2)
    a_co, b_co = co[edges[:, 0]], co[edges[:, 1]]
    top = co[:, 2].max()
    # The straight part is the box around everything below WALL_TOP_M: its
    # faces square to the building, like its walls. The rays pass through
    # the box's corners and face centres, so the rings do not chamfer it.
    foot = co[co[:, 2] <= WALL_TOP_M][:, :2]
    (x0, y0), (x1, y1) = foot.min(axis=0), foot.max(axis=0)
    low = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
    keys = sorted(
        [math.atan2(y, x) % (2 * math.pi) for x, y in low]
        + [0.0, math.pi / 2, math.pi, 3 * math.pi / 2]
    )
    angles = []
    for i, a in enumerate(keys):
        nxt = keys[(i + 1) % len(keys)] + (2 * math.pi if i == len(keys) - 1 else 0.0)
        angles += [a, (a + nxt) / 2]
    assert len(angles) == SHELL_RAYS
    # Up to where a rider reaches, the shell is a straight prism around
    # everything that stands there (a convex wall: nothing to catch on, and
    # no facet that leans over the rider). Above it, the rings follow the
    # building.
    upper = SHELL_RINGS - 2
    heights = [0.0, WALL_TOP_M] + [
        WALL_TOP_M + (top - WALL_TOP_M) * i / upper for i in range(1, upper + 1)
    ]
    step = (top - WALL_TOP_M) / upper
    positions, indices = [], []
    for index, z in enumerate(heights):
        if index < 2:
            hull = low
        else:
            # What stands around this height: the vertices near it and the
            # section the plane cuts (flat walls have no vertices of their own).
            band = co[(co[:, 2] >= z - step * 0.5) & (co[:, 2] <= z + step * 0.5)][:, :2]
            da, db = a_co[:, 2] - z, b_co[:, 2] - z
            cut = da * db < 0
            t = (da[cut] / (da[cut] - db[cut]))[:, None]
            section = a_co[cut][:, :2] + (b_co[cut][:, :2] - a_co[cut][:, :2]) * t
            band = np.concatenate([band, section])
            hull = hull2d(band) if len(band) >= 3 else []
        for ray in angles:
            r = reach(hull, ray) if len(hull) >= 3 else 0.0
            r = max(r, 0.05)
            positions += [
                round(r * math.cos(ray), 3),
                round(z, 3),
                round(-r * math.sin(ray), 3),
            ]
    n = SHELL_RAYS
    for ring in range(SHELL_RINGS - 1):
        for i in range(n):
            a, b = ring * n + i, ring * n + (i + 1) % n
            c, d = a + n, b + n
            indices += [a, b, c, b, d, c]
    centre = len(positions) // 3
    positions += [0.0, round(top, 3), 0.0]
    last = (SHELL_RINGS - 1) * n
    for i in range(n):
        indices += [last + i, last + (i + 1) % n, centre]
    return positions, indices


def peaks(ob):
    """Tops that stand clear of what surrounds them (chimneys, spires): the
    build prints them, CHIMNEYS picks the ones that smoke."""
    co = coords(ob)
    cell = 0.4
    lo = co[:, :2].min(axis=0)
    ij = np.floor((co[:, :2] - lo) / cell).astype(int)
    shape = ij.max(axis=0) + 1
    field = np.zeros(shape)
    np.maximum.at(field, (ij[:, 0], ij[:, 1]), co[:, 2])
    out = []
    reach_cells = 5
    for i in range(shape[0]):
        for j in range(shape[1]):
            z = field[i, j]
            if z <= 0:
                continue
            i0, i1 = max(0, i - reach_cells), min(shape[0], i + reach_cells + 1)
            j0, j1 = max(0, j - reach_cells), min(shape[1], j + reach_cells + 1)
            around = field[i0:i1, j0:j1]
            if z < around.max():
                continue
            rim = np.concatenate([around[0], around[-1], around[:, 0], around[:, -1]])
            if z - np.median(rim) > 0.7:
                x, y = lo[0] + (i + 0.5) * cell, lo[1] + (j + 0.5) * cell
                out.append((round(float(x), 1), round(float(y), 1), round(float(z), 1)))
    return out


def check_chimneys(found):
    """Fails the build when a CHIMNEYS cap has drifted off every peak.

    CHIMNEYS is read by hand off the peaks the build prints, and the
    generated TS hands the caps to the runtime smoke — so a regenerated
    source GLB can move a roof and strand its smoke in mid-air silently.
    Every listed cap must still have a computed peak within CHIMNEY_TOL of
    it; the error names the nearest peaks so the re-copy is obvious.
    """
    for name, caps in CHIMNEYS.items():
        tops = found.get(name, [])
        for cap in caps:
            near = sorted(tops, key=lambda p: math.dist(p, cap))
            if near and math.dist(near[0], cap) <= CHIMNEY_TOL:
                continue
            raise ValueError(
                f"build_buildings: stale CHIMNEYS['{name}'] cap {cap} — no computed "
                f"peak within {CHIMNEY_TOL} m (nearest: {near[:3] or 'none'}); "
                f"re-copy the peaks the build prints for {name} into CHIMNEYS"
            )


def write_templates(shells, sizes, found):
    check_chimneys(found)
    with open(TS_OUT, "w") as f:
        f.write("// Generated by tools/blender/build_buildings.py. Do not hand edit.\n")
        f.write("export type VillageModel = " + " | ".join(f"'{n}'" for n in shells) + ";\n")
        f.write(
            "/** Wall footprint and full height of each model, in metres. */\n"
            "export const VILLAGE_MODEL_SIZE: Record<VillageModel, "
            "{ width: number; depth: number; height: number }> = "
        )
        f.write(json.dumps(sizes, separators=(",", ":")) + ";\n")
        f.write(
            "/** Chimney caps, in the model's frame (x across, y up, z toward the front). */\n"
            "export const VILLAGE_MODEL_CHIMNEYS: Record<VillageModel, "
            "ReadonlyArray<readonly [number, number, number]>> = "
        )
        smoke = {n: [[x, z, -y] for x, y, z in CHIMNEYS.get(n, [])] for n in shells}
        f.write(json.dumps(smoke, separators=(",", ":")) + ";\n")
        f.write(
            "export const VILLAGE_COLLISION_TEMPLATES: Record<VillageModel, "
            "{positions: number[]; indices: number[]}> = "
        )
        f.write(json.dumps(shells, separators=(",", ":")) + ";\n")


def build(export=True):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    colour = np.zeros((ATLAS, ATLAS, 4), dtype=np.float32)
    colour[..., 3] = 1.0
    glow = np.zeros_like(colour)
    glow[..., 3] = 1.0
    objects, shells, sizes, found = [], {}, {}, {}
    for name, (width, depth, turns) in BUILDINGS.items():
        ob = import_source(name)
        if ob is None:
            print(f"build_buildings: no source for {name}, skipped")
            continue
        width, depth = normalise(ob, name, width, depth, turns)
        x0, y0, w, h = TILES[name]
        px = source_pixels(ob, w, h)
        into_tile(ob, TILES[name])
        tile = np.pad(px, ((MARGIN, MARGIN), (MARGIN, MARGIN), (0, 0)), mode="edge")
        colour[y0 : y0 + h, x0 : x0 + w] = tile
        mask = lit_mask(tile)
        glow[y0 : y0 + h, x0 : x0 + w, :3] = mask[..., None]
        co = coords(ob)
        height = float(co[:, 2].max())
        shells[name] = dict(zip(("positions", "indices"), contact_shell(ob)))
        sizes[name] = {"width": width, "depth": depth, "height": round(height, 2)}
        objects.append(ob)
        span = co.max(axis=0) - co.min(axis=0)
        tops = peaks(ob)
        found[name] = tops
        print(
            f"build_buildings: {name} walls {width} x {depth}, overall "
            f"{span[0]:.1f} x {span[1]:.1f} x {height:.1f} m, "
            f"tris {len(ob.data.polygons)}, lit {mask.mean() * 100:.1f}%, "
            f"contact tris {len(shells[name]['indices']) // 3}"
        )
        print(f"build_buildings: {name} peaks {tops}")
    mat = atlas_material(save_jpeg(colour, "village_atlas"), save_jpeg(glow, "village_glow", ATLAS // 2))
    for ob in objects:
        ob.data.materials.clear()
        ob.data.materials.append(mat)
        for poly in ob.data.polygons:
            # Shared vertices, no normals: the runtime shades these flat from
            # the surface itself, at a fraction of the file.
            poly.use_smooth = True
    if export:
        export_glb(
            objects,
            GLB_OUT,
            export_normals=False,
            export_image_format="JPEG",
            export_jpeg_quality=JPEG_QUALITY,
        )
        # The runtime's tables cover the whole set: an incomplete one (a
        # pilot build) leaves them alone.
        if len(shells) == len(BUILDINGS):
            write_templates(shells, sizes, found)
    return objects


if __name__ == "__main__":
    build(export=os.environ.get("BUILDINGS_EXPORT", "1") == "1")
