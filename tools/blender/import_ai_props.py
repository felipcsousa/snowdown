"""AI-generated low-poly props -> game-ready ambient props.

Turns the Hunyuan3D "LowPoly" GLBs (~1k triangles, one 4096^2 base-colour
texture, arbitrary scale/orientation) into the flat-shaded, vertex-coloured
look the rest of the PinePeak library has, and ships ONE GLB:

    public/assets/pinepeak/ambient-props.glb
      AMB_FOX AMB_IBEX AMB_SNOWMAN AMB_CAFE AMB_TOBOGGAN AMB_FIREPIT
      AMB_IGLOO AMB_SKIBENCH

The runtime reads it in pinepeakLibrary.ts (extractAmbientProps) and places
the props in pinepeakAmbientProps.ts. The source GLBs (about 10 MB each,
because of the texture) are NOT in the repo: point --src at the folder that
holds <name>.glb, e.g. fox.glb, ibex.glb, snowman.glb, cafe.glb, ...

Per prop:
  1. import the GLB, join its meshes, clear custom normals;
  2. rotate about Z (per-prop `yaw`), scale uniformly to a real-world size,
     put the origin on the ground at the footprint centre, front facing -Y
     (the prop convention: board_rack.py, snowcat.py);
  3. BAKE the texture into flat per-face colours on the full-resolution
     mesh: sample the base colour at a few points inside each triangle's UV
     footprint and average them;
  4. decimate to the prop's triangle target when above it, carrying the
     colours over by nearest surface point (a collapse would smear the UVs),
     then cluster the faces into a small palette (k-means, area weighted) and
     snap every face to its cluster centre, so it reads flat-shaded like the
     library;
  5. drop the image and the UVs; keep a linear FLOAT_COLOR corner attribute.

The glTF export drops normals on purpose (the runtime shades with
flatShading, which derives them): vertices then weld wherever a face
neighbour shares the colour, which is what keeps the whole set well under
300 KB.

Run:
  blender -b -P tools/blender/import_ai_props.py -- --src <dir with the GLBs>
          [--out public/assets/pinepeak/ambient-props.glb] [--only fox,ibex]
"""

import json
import math
import os
import struct
import sys

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

REPO = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
GLB_OUT = os.path.join(REPO, "public", "assets", "pinepeak", "ambient-props.glb")

# A source above its per-prop `tris` target (by more than SLACK) is decimated
# first; a collapse keeps the UVs well enough for a flat-colour sample.
SLACK = 1.15

# name -> source file stem, size rule, palette size, yaw (deg about Z, applied
# before the size rule so the front ends up on -Y).
#   size: ("z", m) total height | ("long", m) longest horizontal extent
PROPS = {
    "AMB_FOX": dict(src="fox", size=("z", 0.45), colors=8, yaw=0, tris=2800),
    "AMB_IBEX": dict(src="ibex", size=("z", 1.25), colors=9, yaw=90, tris=3500),
    "AMB_SNOWMAN": dict(src="snowman", size=("z", 1.7), colors=8, yaw=0, tris=1000),
    "AMB_CAFE": dict(src="cafe", size=("z", 2.4), colors=12, yaw=0, tris=1000),
    "AMB_TOBOGGAN": dict(src="toboggan", size=("long", 2.2), colors=7, yaw=0, tris=600),
    "AMB_FIREPIT": dict(src="firepit", size=("long", 3.0), colors=13, yaw=0, tris=900),
    "AMB_IGLOO": dict(src="igloo", size=("z", 2.2), colors=6, yaw=0, tris=500),
    "AMB_SKIBENCH": dict(src="skibench", size=("long", 1.6), colors=8, yaw=0, tris=600),
}


def srgb_to_linear(c):
    c = np.asarray(c, dtype=np.float64)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


# ---------------------------------------------------------------------------
# import + normalise
# ---------------------------------------------------------------------------


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def import_glb(path):
    """Imports one GLB and returns its meshes joined into one object."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    meshes = [o for o in bpy.data.objects if o not in before and o.type == "MESH"]
    for o in bpy.data.objects:
        if o not in before and o.type != "MESH":
            o.select_set(False)
    bpy.ops.object.select_all(action="DESELECT")
    for o in meshes:
        o.parent = None
        o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1:
        bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    # bake the import transform into the vertices; the object stays at identity
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    for o in list(bpy.data.objects):
        if o is not ob and o.type != "MESH":
            bpy.data.objects.remove(o)
    return ob


def bounds(ob):
    pts = np.array([(ob.matrix_world @ Vector(c))[:] for c in ob.bound_box])
    return pts.min(axis=0), pts.max(axis=0)


def normalise(ob, size, yaw_deg):
    """Yaw, scale to real-world size, origin on the ground at the footprint centre."""
    ob.rotation_mode = "XYZ"  # the glTF importer leaves it on quaternion
    ob.rotation_euler = (0.0, 0.0, math.radians(yaw_deg))
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=False)
    lo, hi = bounds(ob)
    ext = hi - lo
    kind, metres = size
    ref = ext[2] if kind == "z" else max(ext[0], ext[1])
    s = metres / ref
    ob.scale = (s, s, s)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    lo, hi = bounds(ob)
    ob.location = (-(lo[0] + hi[0]) / 2, -(lo[1] + hi[1]) / 2, -lo[2])
    bpy.ops.object.transform_apply(location=True, rotation=False, scale=False)


def decimate(ob, target):
    tris = sum(len(p.vertices) - 2 for p in ob.data.polygons)
    if tris <= target * SLACK:
        return tris
    mod = ob.modifiers.new("dec", "DECIMATE")
    mod.ratio = target / tris
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.modifier_apply(modifier=mod.name)
    return sum(len(p.vertices) - 2 for p in ob.data.polygons)


def triangulate(ob):
    import bmesh

    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    bm.to_mesh(ob.data)
    bm.free()


# ---------------------------------------------------------------------------
# texture -> flat per-face colours
# ---------------------------------------------------------------------------


def base_colour_image(ob):
    for slot in ob.material_slots:
        m = slot.material
        if not m or not m.use_nodes:
            continue
        for n in m.node_tree.nodes:
            if n.type == "TEX_IMAGE" and n.image:
                return n.image
    return bpy.data.images[0]


def image_array(img):
    w, h = img.size
    px = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    return px.reshape(h, w, 4)[:, :, :3], w, h


def sample_face_colours(ob, img):
    """Average of a few samples inside each triangle's UV footprint (sRGB)."""
    tex, w, h = image_array(img)
    me = ob.data
    uv = me.uv_layers.active.data
    n_loops = len(me.loops)
    uvs = np.empty(n_loops * 2, dtype=np.float32)
    me.uv_layers.active.uv.foreach_get("vector", uvs)
    uvs = uvs.reshape(-1, 2)
    starts = np.array([p.loop_start for p in me.polygons])
    tri = np.stack([uvs[starts], uvs[starts + 1], uvs[starts + 2]], axis=1)  # (F,3,2)
    weights = [
        (1 / 3, 1 / 3, 1 / 3),
        (0.6, 0.2, 0.2),
        (0.2, 0.6, 0.2),
        (0.2, 0.2, 0.6),
    ]
    acc = np.zeros((len(starts), 3))
    for wgt in weights:
        p = (tri * np.array(wgt)[None, :, None]).sum(axis=1)
        x = np.clip((p[:, 0] * w).astype(int), 0, w - 1)
        y = np.clip((p[:, 1] * h).astype(int), 0, h - 1)
        acc += tex[y, x]
    del uv
    return acc / len(weights)


def kmeans(colours, weights, k, iters=30):
    """Area-weighted k-means in sRGB, deterministic (k-means++ style seeding)."""
    k = min(k, len(colours))
    order = np.argsort(-weights)
    centres = [colours[order[0]]]
    for _ in range(1, k):
        d = np.min([((colours - c) ** 2).sum(axis=1) for c in centres], axis=0) * weights
        centres.append(colours[int(np.argmax(d))])
    centres = np.array(centres)
    for _ in range(iters):
        d = ((colours[:, None, :] - centres[None]) ** 2).sum(axis=2)
        lab = d.argmin(axis=1)
        for j in range(k):
            m = lab == j
            if m.any():
                centres[j] = (colours[m] * weights[m, None]).sum(axis=0) / weights[m].sum()
    d = ((colours[:, None, :] - centres[None]) ** 2).sum(axis=2)
    return centres, d.argmin(axis=1)


def transfer_face_colours(hi, hi_colours, lo):
    """Per-face colours of `lo` from the nearest faces of the full mesh `hi`."""
    hi_me, lo_me = hi.data, lo.data
    bvh = BVHTree.FromPolygons(
        [v.co[:] for v in hi_me.vertices], [p.vertices[:] for p in hi_me.polygons]
    )
    weights = [(1 / 3, 1 / 3, 1 / 3), (0.6, 0.2, 0.2), (0.2, 0.6, 0.2), (0.2, 0.2, 0.6)]
    out = np.zeros((len(lo_me.polygons), 3))
    for i, poly in enumerate(lo_me.polygons):
        a, b, c = (lo_me.vertices[v].co for v in poly.vertices[:3])
        acc = np.zeros(3)
        for wa, wb, wc in weights:
            _, _, idx, _ = bvh.find_nearest(a * wa + b * wb + c * wc)
            acc += hi_colours[idx]
        out[i] = acc / len(weights)
    return out


def quantise_face_colours(ob, colours, k):
    """Cluster the per-face colours and write them as a linear corner attribute."""
    me = ob.data
    areas = np.array([p.area for p in me.polygons])
    centres, lab = kmeans(colours, areas + 1e-6, k)
    snapped = centres[lab]
    for a in list(me.color_attributes):
        me.color_attributes.remove(a)
    attr = me.color_attributes.new("Color", "FLOAT_COLOR", "CORNER")
    lin = srgb_to_linear(snapped)
    buf = np.ones((len(me.loops), 4), dtype=np.float32)
    for p, c in zip(me.polygons, lin):
        buf[p.loop_start : p.loop_start + p.loop_total, :3] = c
    attr.data.foreach_set("color", buf.reshape(-1))
    me.color_attributes.active_color = attr
    me.color_attributes.render_color_index = 0
    # drop the texture: UVs, image, materials
    while me.uv_layers:
        me.uv_layers.remove(me.uv_layers[0])
    me.materials.clear()
    mat = bpy.data.materials.get("AMB_VERTEX") or bpy.data.materials.new("AMB_VERTEX")
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    bsdf.inputs["Roughness"].default_value = 0.85
    node = nt.nodes.new("ShaderNodeVertexColor")
    node.layer_name = "Color"
    nt.links.new(node.outputs["Color"], bsdf.inputs["Base Color"])
    me.materials.append(mat)
    return centres


def flat_shade(ob):
    for p in ob.data.polygons:
        p.use_smooth = False


# ---------------------------------------------------------------------------
# driver
# ---------------------------------------------------------------------------


def process(name, spec, src_dir):
    path = os.path.join(src_dir, spec["src"] + ".glb")
    if not os.path.exists(path):
        print(f"[ambient] {name}: {path} missing, skipped")
        return None
    ob = import_glb(path)
    ob.name = name
    ob.data.name = name
    ob.data.polygons.foreach_set("use_smooth", [False] * len(ob.data.polygons))
    normalise(ob, spec["size"], spec["yaw"])
    triangulate(ob)
    src_tris = len(ob.data.polygons)
    img = base_colour_image(ob)
    hi_colours = sample_face_colours(ob, img)
    hi = ob.copy()
    hi.data = ob.data.copy()
    bpy.context.collection.objects.link(hi)
    decimate(ob, spec["tris"])
    triangulate(ob)
    colours = transfer_face_colours(hi, hi_colours, ob)
    bpy.data.objects.remove(hi)
    quantise_face_colours(ob, colours, spec["colors"])
    bpy.data.images.remove(img)
    flat_shade(ob)
    ob.data.update()
    lo, hi = bounds(ob)
    tris = len(ob.data.polygons)
    print(
        f"[ambient] {name}: {src_tris} -> {tris} tris, bbox "
        f"{tuple(round(float(v), 2) for v in (hi - lo))} m"
    )
    return ob


def export(objs, out):
    os.makedirs(os.path.dirname(out), exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    for ob in objs:
        ob.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=out,
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_animations=False,
        export_vertex_color="ACTIVE",
        export_normals=False,
        export_texcoords=False,
        export_yup=True,
        export_image_format="NONE",
    )
    shrink_colours(out)
    print(f"[ambient] wrote {out} ({os.path.getsize(out) / 1024:.0f} KB)")


def shrink_colours(path):
    """Rewrites COLOR_0 from 4 x uint16 to 4 x uint8 (normalised) in the GLB.

    Blender writes vertex colours as unsigned shorts; bytes are plenty for a
    palette of a dozen flat colours and cut 4 of every 20 vertex bytes.
    Assumes what the exporter writes: one bufferView per accessor, no stride.
    """
    raw = open(path, "rb").read()
    jlen = struct.unpack_from("<I", raw, 12)[0]
    doc = json.loads(raw[20 : 20 + jlen])
    blen = struct.unpack_from("<I", raw, 20 + jlen)[0]
    binary = raw[28 + jlen : 28 + jlen + blen]
    colour_accessors = {
        prim["attributes"]["COLOR_0"]
        for mesh in doc["meshes"]
        for prim in mesh["primitives"]
        if "COLOR_0" in prim["attributes"]
    }
    views = doc["bufferViews"]
    chunks = []
    for i, view in enumerate(views):
        data = binary[view["byteOffset"] : view["byteOffset"] + view["byteLength"]]
        acc = next(
            (a for k, a in enumerate(doc["accessors"]) if a["bufferView"] == i and k in colour_accessors),
            None,
        )
        if acc and acc["componentType"] == 5123:
            shorts = struct.unpack(f"<{len(data) // 2}H", data)
            data = bytes(round(v / 65535 * 255) for v in shorts)
            acc["componentType"] = 5121
        chunks.append(data)
    out = bytearray()
    for view, data in zip(views, chunks):
        while len(out) % 4:
            out.append(0)
        view["byteOffset"] = len(out)
        view["byteLength"] = len(data)
        out += data
    while len(out) % 4:
        out.append(0)
    doc["buffers"][0]["byteLength"] = len(out)
    js = json.dumps(doc, separators=(",", ":")).encode()
    js += b" " * (-len(js) % 4)
    total = 12 + 8 + len(js) + 8 + len(out)
    with open(path, "wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, total))
        f.write(struct.pack("<II", len(js), 0x4E4F534A) + js)
        f.write(struct.pack("<II", len(out), 0x004E4942) + bytes(out))


def build(src_dir, only=None):
    clear_scene()
    objs = []
    for i, (name, spec) in enumerate(PROPS.items()):
        if only and spec["src"] not in only:
            continue
        ob = process(name, spec, src_dir)
        if ob:
            objs.append(ob)
    return objs


def arg(flag, default=None):
    if "--" not in sys.argv:
        return default
    a = sys.argv[sys.argv.index("--") + 1 :]
    return a[a.index(flag) + 1] if flag in a else default


if __name__ == "__main__":
    src = arg("--src")
    if not src:
        raise SystemExit("usage: blender -b -P import_ai_props.py -- --src <dir>")
    only = arg("--only")
    objs = build(src, set(only.split(",")) if only else None)
    if objs:
        export(objs, arg("--out", GLB_OUT))
