"""The forest's conifers, in the style of the player's rider.

Sources: assets/pinepeak/pines/<name>.glb — generated like the rider (concept
art in the rider's style, then image-to-3D), a few thousand triangles and a
painted texture each. A forest instances tens of thousands of trees through
one vertex-coloured, flat-shaded material, so each source is turned into
exactly that:

  * stood on z = 0 over its trunk and scaled to HEIGHT_M;
  * decimated to TRIANGLES — the budget of the pines it replaces, so the
    forest costs what it cost;
  * the texture is baked into one colour per face (averaged over the face):
    no texture to sample, and the facets read the way the rider's do.

Every tree also gets its distance versions, made from the same source so a
change of LOD never changes the tree:

  * `PINE_<NAME>_LITE` — the same decimation taken further (LITE_TRIANGLES),
    for trees a few dozen metres off;
  * `PINE_<NAME>_MID` — a lathe of the tree's own profile (radius and colour
    by height: wide at each tier's hem, narrow under the next, white on top
    and green beneath), under a hundred triangles, for the middle distance;
  * `PINE_SAPLING` — the fir's outline again in a few rings, 2.2 m tall: the
    young trees along the pistes (pinepeakNearDetail.ts);
  * `PINE_FAR` — one three-sided spire for all of them, with their average
    outline and colours: the impostor of the far slopes.

Exports public/assets/pinepeak/pines.glb (COLOR_0, no material textures).

    blender -b --factory-startup -P tools/blender/build_pines.py
"""

import os

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

ROOT = os.environ.get("SNOWDOWN_ROOT") or os.path.abspath(
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..")
)
SRC = os.path.join(ROOT, "assets", "pinepeak", "pines")
GLB_OUT = os.path.join(ROOT, "public", "assets", "pinepeak", "pines.glb")
# name: height at scale 1 (m). The library's pines stand ~10 m.
PINES = {"spruce": 11.0, "fir": 9.0}
TRIANGLES = int(os.environ.get("PINE_TRIANGLES", "980"))
LITE_TRIANGLES = 380
MID_SIDES = 5
MID_RINGS = 10
FAR_HEIGHT_M = 10.0
SAPLING_OF = "fir"
SAPLING_RINGS = 6
SAPLING_HEIGHT_M = 2.2
NEEDLE_LIFT = 1.5
NEEDLE_FLOOR = np.array([0.004, 0.022, 0.010])


def srgb_to_linear(c):
    c = np.asarray(c, dtype=np.float64)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def import_source(name):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=os.path.join(SRC, f"{name}.glb"))
    new = [o for o in bpy.data.objects if o not in before]
    meshes = [o for o in new if o.type == "MESH"]
    for o in bpy.data.objects:
        o.select_set(o in meshes)
    bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1:
        bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    ob.parent = None
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    for o in new:
        if o is not ob and o.name in bpy.data.objects:
            bpy.data.objects.remove(o, do_unlink=True)
    return ob


def stand(ob, height):
    co = [v.co for v in ob.data.vertices]
    lo = min(p.z for p in co)
    hi = max(p.z for p in co)
    # The axis is the trunk: the middle of the lowest slice above the mound.
    band = [p for p in co if lo + 0.10 * (hi - lo) < p.z < lo + 0.16 * (hi - lo)] or co
    cx = sum(p.x for p in band) / len(band)
    cy = sum(p.y for p in band) / len(band)
    s = height / (hi - lo)
    ob.data.transform(Matrix.Scale(s, 4) @ Matrix.Translation((-cx, -cy, -lo)))
    ob.data.update()


def decimate(ob, triangles):
    tris = sum(len(p.vertices) - 2 for p in ob.data.polygons)
    if tris <= triangles:
        return
    for o in bpy.data.objects:
        o.select_set(o is ob)
    bpy.context.view_layer.objects.active = ob
    # The mesh is a soup of islands; weld what touches so edges can collapse.
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
    bm.to_mesh(ob.data)
    bm.free()
    tris = sum(len(p.vertices) - 2 for p in ob.data.polygons)
    mod = ob.modifiers.new("decimate", "DECIMATE")
    mod.decimate_type = "COLLAPSE"
    mod.ratio = triangles / tris
    mod.use_collapse_triangulate = True
    bpy.ops.object.modifier_apply(modifier=mod.name)


def bake_face_colours(ob):
    """One colour per face: the texture averaged over the face."""
    me = ob.data
    img = next(n for n in me.materials[0].node_tree.nodes if n.type == "TEX_IMAGE").image
    w, h = img.size
    px = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    px = px.reshape(h, w, 4)[:, :, :3]
    uv = me.uv_layers.active.data
    layer = me.color_attributes.new("Col", "FLOAT_COLOR", "CORNER")
    # Barycentric sample points: the centroid, toward each corner, each edge.
    weights = [(1 / 3, 1 / 3, 1 / 3), (0.6, 0.2, 0.2), (0.2, 0.6, 0.2), (0.2, 0.2, 0.6),
               (0.45, 0.45, 0.1), (0.1, 0.45, 0.45), (0.45, 0.1, 0.45)]
    for poly in me.polygons:
        loops = list(poly.loop_indices)
        a, b, c = (np.array(uv[l].uv) for l in loops[:3])
        acc = np.zeros(3)
        for wa, wb, wc in weights:
            u, v = wa * a + wb * b + wc * c
            acc += srgb_to_linear(px[min(h - 1, max(0, int(v * h))), min(w - 1, max(0, int(u * w)))])
        colour = acc / len(weights)
        # The needles come out of the bake near black once they are in their
        # own tier's shade; a forest of them reads as holes. Lift the greens.
        if colour[1] > colour[0] * 1.15 and colour[1] > colour[2] * 1.05:
            colour = np.clip(colour * NEEDLE_LIFT + NEEDLE_FLOOR, 0, 1)
        for l in loops:
            layer.data[l].color = (colour[0], colour[1], colour[2], 1.0)
    me.color_attributes.active_color = layer
    me.color_attributes.render_color_index = me.color_attributes.find(layer.name)
    # Vertex colours only: the texture stays behind.
    mat = bpy.data.materials.new("pine")
    mat.use_nodes = True
    me.materials.clear()
    me.materials.append(mat)
    for poly in me.polygons:
        poly.use_smooth = False


def face_samples(ob):
    """Per face of a textured source: centroid, normal z, area, linear colour."""
    me = ob.data
    img = next(n for n in me.materials[0].node_tree.nodes if n.type == "TEX_IMAGE").image
    w, h = img.size
    px = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    px = px.reshape(h, w, 4)[:, :, :3]
    uv = me.uv_layers.active.data
    out = []
    for poly in me.polygons:
        u = sum(uv[l].uv[0] for l in poly.loop_indices) / poly.loop_total
        v = sum(uv[l].uv[1] for l in poly.loop_indices) / poly.loop_total
        colour = srgb_to_linear(px[min(h - 1, max(0, int(v * h))), min(w - 1, max(0, int(u * w)))])
        out.append((poly.center.copy(), poly.normal.z, poly.area, colour))
    return out


def profile(ob, slices=64):
    """Radius of the tree by height (the reach of its boughs in each slice)."""
    co = [v.co for v in ob.data.vertices]
    top = max(p.z for p in co)
    radius = np.zeros(slices)
    for k in range(slices):
        z0, z1 = top * k / slices, top * (k + 1) / slices
        reach = sorted((p.x * p.x + p.y * p.y) ** 0.5 for p in co if z0 <= p.z < z1)
        radius[k] = reach[int(len(reach) * 0.85)] if reach else 0.0
    heights = (np.arange(slices) + 0.5) * top / slices
    return heights, radius, top


def band_colour(samples, z0, z1, upper):
    """Average colour of the faces between two heights: the tops of the
    boughs (snow) when `upper`, their undersides (needles) otherwise."""
    acc = np.zeros(3)
    total = 0.0
    for centre, nz, area, colour in samples:
        if not z0 <= centre.z < z1:
            continue
        if (nz > 0.15) != upper:
            continue
        acc += colour * area
        total += area
    if total <= 0:
        for centre, nz, area, colour in samples:
            if z0 <= centre.z < z1:
                acc += colour * area
                total += area
    return acc / total if total > 0 else np.array([0.05, 0.2, 0.1])


def lathe(name, rings, colours, sides, tip):
    """A stack of `sides`-gon bands through `rings` [(z, radius)], one colour
    per band, closed by a point at `tip`."""
    bm = bmesh.new()
    layer = bm.loops.layers.float_color.new("Col")
    import math

    def ring(z, r, turn):
        return [
            bm.verts.new((r * math.cos(turn + 2 * math.pi * i / sides), r * math.sin(turn + 2 * math.pi * i / sides), z))
            for i in range(sides)
        ]

    loops = [ring(z, r, 0.6 * k) for k, (z, r) in enumerate(rings)]
    apex = bm.verts.new((0, 0, tip))

    def paint(face, colour):
        face.smooth = False
        for loop in face.loops:
            loop[layer] = (colour[0], colour[1], colour[2], 1.0)

    for k in range(len(loops) - 1):
        a, b = loops[k], loops[k + 1]
        for i in range(sides):
            j = (i + 1) % sides
            paint(bm.faces.new((a[i], a[j], b[j])), colours[k])
            paint(bm.faces.new((a[i], b[j], b[i])), colours[k])
    last = loops[-1]
    for i in range(sides):
        paint(bm.faces.new((last[i], last[(i + 1) % sides], apex)), colours[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.color_attributes.active_color = me.color_attributes["Col"]
    me.color_attributes.render_color_index = me.color_attributes.find("Col")
    mat = bpy.data.materials.new("pine")
    me.materials.append(mat)
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def mid_rings(heights, radius, limit=None):
    """The tree's outline as alternating hems and necks, widest hem first,
    thinned to MID_RINGS by dropping the shallowest steps."""
    r = np.convolve(radius, np.ones(3) / 3, mode="same")
    # The lowest boughs: the first slice, coming up from the snow, that
    # reaches most of the way out (the widest one may sit a tier higher).
    reach = float(np.max(r[: len(r) // 2]))
    start = int(np.argmax(r[: len(r) // 2] >= 0.72 * reach))
    points = [start]
    rising = False
    for k in range(start + 1, len(r) - 1):
        if not rising and r[k] <= r[k - 1] and r[k] < r[k + 1]:
            points.append(k)
            rising = True
        elif rising and r[k] >= r[k - 1] and r[k] > r[k + 1]:
            points.append(k)
            rising = False
    while len(points) > (limit or MID_RINGS):
        # Drop the neck/hem pair with the smallest swing.
        swing = [abs(r[points[i + 1]] - r[points[i]]) for i in range(1, len(points) - 1)]
        i = int(np.argmin(swing)) + 1
        del points[i : i + 2]
    return [(float(heights[k]), float(max(r[k], 0.12))) for k in points]


def mid_version(name, source, samples, suffix="_MID", limit=None):
    heights, radius, top = profile(source)
    rings = mid_rings(heights, radius, limit)
    colours = []
    for k in range(len(rings)):
        z0 = rings[k][0]
        z1 = rings[k + 1][0] if k + 1 < len(rings) else top
        narrowing = k + 1 >= len(rings) or rings[k + 1][1] < rings[k][1]
        colours.append(band_colour(samples, z0, z1, narrowing))
    # Down to the snow: the shaded underside of the lowest boughs, so the
    # tree does not hover over its own shadow.
    under = band_colour(samples, 0.0, rings[0][0], False) * 0.8
    rings = [(0.0, 0.3)] + rings
    colours = [under] + colours
    return lathe(f"PINE_{name.upper()}{suffix}", rings, colours, MID_SIDES, top)


def far_version(profiles):
    """One spire for every tree: their average outline and colours."""
    base_r = np.mean([float(np.max(radius)) / top for _, radius, top, _ in profiles]) * FAR_HEIGHT_M
    low = np.mean([band_colour(s, 0.08 * top, 0.5 * top, True) * 0.5 + band_colour(s, 0.08 * top, 0.5 * top, False) * 0.5 for _, _, top, s in profiles], axis=0)
    high = np.mean([band_colour(s, 0.5 * top, top, True) for _, _, top, s in profiles], axis=0)
    rings = [(0.0, base_r * 0.95), (FAR_HEIGHT_M * 0.5, base_r * 0.6)]
    return lathe("PINE_FAR", rings, [low, high], 3, FAR_HEIGHT_M)


def detail_version(name, height, triangles, suffix=""):
    ob = import_source(name)
    stand(ob, height)
    decimate(ob, triangles)
    bake_face_colours(ob)
    ob.name = f"PINE_{name.upper()}{suffix}"
    ob.data.name = ob.name
    return ob


def build(export=True, names=None):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    made = []
    profiles = []
    for name, height in PINES.items():
        if names and name not in names:
            continue
        if not os.path.exists(os.path.join(SRC, f"{name}.glb")):
            print(f"build_pines: no source for {name}, skipped")
            continue
        # The untouched source gives the outline and the colours by height.
        source = import_source(name)
        stand(source, height)
        samples = face_samples(source)
        heights, radius, top = profile(source)
        profiles.append((heights, radius, top, samples))
        mid = mid_version(name, source, samples)
        if name == SAPLING_OF:
            # The young trees along the pistes: the same outline, a few
            # rings, a person and a bit tall.
            sapling = mid_version(name, source, samples, "_SAPLING", SAPLING_RINGS)
            sapling.name = sapling.data.name = "PINE_SAPLING"
            sapling.data.transform(Matrix.Scale(SAPLING_HEIGHT_M / top, 4))
            print(f"build_pines: {sapling.name} {len(sapling.data.polygons)} triangles")
            made.append(sapling)
        bpy.data.objects.remove(source, do_unlink=True)
        full = detail_version(name, height, TRIANGLES)
        lite = detail_version(name, height, LITE_TRIANGLES, "_LITE")
        for ob in (full, lite, mid):
            tris = sum(len(p.vertices) - 2 for p in ob.data.polygons)
            print(f"build_pines: {ob.name} {tris} triangles")
            made.append(ob)
    if profiles:
        far = far_version(profiles)
        print(f"build_pines: {far.name} {len(far.data.polygons)} triangles")
        made.append(far)
    if export and made:
        for o in bpy.data.objects:
            o.select_set(o in made)
        bpy.ops.export_scene.gltf(
            filepath=GLB_OUT,
            export_format="GLB",
            use_selection=True,
            export_animations=False,
            export_yup=True,
            export_vertex_color="ACTIVE",
            export_all_vertex_colors=False,
            export_materials="NONE",
            export_texcoords=False,
            export_normals=True,
        )
    return made


if __name__ == "__main__":
    build()
