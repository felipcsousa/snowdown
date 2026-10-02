"""The heliski helicopter parked on the village helipad.

Source: assets/pinepeak/helicopter/helicopter_source.glb — generated like the
staff (concept art, then image-to-3D), one welded mesh with the rotor in it.
This script makes a game asset of it:

  * turned nose to −Y (glTF +Z, the project's "front"), scaled to a real
    light helicopter (LENGTH_M nose to tail), skids on z = 0, origin on the
    ground under the rotor mast;
  * the main rotor cut off as its own object (`HELI_ROTOR`, origin on the
    mast axis) so the runtime can turn it; the rest is `HELI_BODY`;
  * the texture brought down to TEX px.

Exports public/assets/pinepeak/helicopter.glb.

    blender -b --factory-startup -P tools/blender/build_helicopter.py
"""

import os

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

ROOT = os.environ.get("SNOWDOWN_ROOT") or os.path.abspath(
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..")
)
SRC = os.path.join(ROOT, "assets", "pinepeak", "helicopter", "helicopter_source.glb")
GLB_OUT = os.path.join(ROOT, "public", "assets", "pinepeak", "helicopter.glb")
# Nose to tail. The generated machine is chunkier than a real one (which runs
# 11 m): at that length it would stand over five metres tall.
LENGTH_M = 9.5
TEX = 2048
# A blade's root is within this of the mast axis.
HUB_REACH_M = 1.5
BLADE_CLEAR_M = 0.10
JPEG_QUALITY = 86


def import_source():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=SRC)
    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    for o in bpy.data.objects:
        o.select_set(o in meshes)
    bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1:
        bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    ob.parent = None
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    for o in list(bpy.data.objects):
        if o is not ob:
            bpy.data.objects.remove(o, do_unlink=True)
    return ob


def extents(points):
    lo = Vector((min(p.x for p in points), min(p.y for p in points), min(p.z for p in points)))
    hi = Vector((max(p.x for p in points), max(p.y for p in points), max(p.z for p in points)))
    return lo, hi


def rotor_cut(ob):
    """Height where the rotor ends and the mast begins, and the mast's axis.
    Coming down from the top, the blades reach far from the hub; the mast is
    the first slice that does not."""
    pts = [v.co for v in ob.data.vertices]
    lo, hi = extents(pts)
    height = hi.z - lo.z
    top = [p for p in pts if p.z > hi.z - 0.06 * height]
    # The hub sits where the topmost geometry is densest: the blades are thin.
    hub = [p for p in pts if p.z > hi.z - 0.012 * height] or top
    ax = sum(p.x for p in hub) / len(hub)
    ay = sum(p.y for p in hub) / len(hub)
    reach_full = max(((p.x - ax) ** 2 + (p.y - ay) ** 2) ** 0.5 for p in top)
    steps = 60
    cut = hi.z - 0.10 * height
    seen_blades = False
    for i in range(steps):
        z1 = hi.z - height * 0.30 * i / steps
        z0 = hi.z - height * 0.30 * (i + 1) / steps
        ring = [p for p in pts if z0 <= p.z < z1]
        if not ring:
            continue
        reach = max(((p.x - ax) ** 2 + (p.y - ay) ** 2) ** 0.5 for p in ring)
        if reach > 0.5 * reach_full:
            seen_blades = True
        elif seen_blades and reach < 0.12 * reach_full:
            cut = z1
            break
    return cut, ax, ay


def normalise(ob):
    """Nose to −Y, real size, skids on the ground, mast on the origin."""
    pts = [v.co.copy() for v in ob.data.vertices]
    cut, ax, ay = rotor_cut(ob)
    body = [p for p in pts if p.z < cut]
    lo, hi = extents(body)
    if hi.x - lo.x > hi.y - lo.y:
        ob.data.transform(Matrix.Rotation(1.5707963267948966, 4, "Z"))
        ax, ay = -ay, ax
        body = [v.co.copy() for v in ob.data.vertices if v.co.z < cut]
        lo, hi = extents(body)
    # The cabin is the bulk: the mast stands nearer the nose than the tail.
    if (ay - lo.y) > (hi.y - ay):
        ob.data.transform(Matrix.Rotation(3.141592653589793, 4, "Z"))
        ax, ay = -ax, -ay
        body = [v.co.copy() for v in ob.data.vertices if v.co.z < cut]
        lo, hi = extents(body)
    s = LENGTH_M / (hi.y - lo.y)
    all_lo, _ = extents([v.co for v in ob.data.vertices])
    ob.data.transform(Matrix.Scale(s, 4) @ Matrix.Translation((-ax, -ay, -all_lo.z)))
    ob.data.update()
    return (cut - all_lo.z) * s


def split_rotor(ob, cut_z):
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    uv = bm.loops.layers.uv.active
    img = next(n for n in ob.data.materials[0].node_tree.nodes if n.type == "TEX_IMAGE").image
    w, h = img.size
    px = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    px = px.reshape(h, w, 4)

    def is_red(island):
        r = g = b = 0.0
        n = 0
        for face in island:
            for loop in face.loops:
                u, v = loop[uv].uv
                c = px[min(h - 1, max(0, int(v * h))), min(w - 1, max(0, int(u * w)))]
                r, g, b, n = r + c[0], g + c[1], b + c[2], n + 1
        return r > 1.5 * g and r > 1.5 * b

    high = set(f for f in bm.faces if all(v.co.z >= cut_z for v in f.verts))
    # The mesh is a soup of islands (each blade its own). An island up here
    # belongs to the rotor if it starts near the hub; the tail fin's tip is
    # up here too, and starts metres away.
    above = set()
    todo = set(high)
    while todo:
        island = {todo.pop()}
        front = list(island)
        while front:
            face = front.pop()
            for v in face.verts:
                for other in v.link_faces:
                    if other in todo:
                        todo.discard(other)
                        island.add(other)
                        front.append(other)
        nearest = min((v.co.x ** 2 + v.co.y ** 2) ** 0.5 for f in island for v in f.verts)
        # …or floats clear above the cut (an outer length of blade): the fin
        # is cut through, so its tip sits right on the cut.
        floor = min(v.co.z for f in island for v in f.verts)
        # …or it is a length of blade further out. Chips of the tail fin
        # float up here as well; the fin is painted red, the blades are not.
        if nearest < HUB_REACH_M or (floor > cut_z + BLADE_CLEAR_M and not is_red(island)):
            above |= island
    above = list(above)
    ret = bmesh.ops.split(bm, geom=above)
    keep = set(f for f in ret["geom"] if isinstance(f, bmesh.types.BMFace))
    rotor_bm = bmesh.new()
    # Two meshes out of one: copy, then delete the other half from each.
    bm.to_mesh(ob.data)
    rotor_me = ob.data.copy()
    rotor_bm.from_mesh(rotor_me)
    rotor_bm.faces.ensure_lookup_table()
    bm.faces.ensure_lookup_table()
    is_rotor = [f in keep for f in bm.faces]
    bmesh.ops.delete(bm, geom=[f for f, r in zip(bm.faces, is_rotor) if r], context="FACES")
    bmesh.ops.delete(rotor_bm, geom=[f for f, r in zip(rotor_bm.faces, is_rotor) if not r], context="FACES")
    bm.to_mesh(ob.data)
    rotor_bm.to_mesh(rotor_me)
    bm.free()
    rotor_bm.free()
    rotor = bpy.data.objects.new("HELI_ROTOR", rotor_me)
    bpy.context.scene.collection.objects.link(rotor)
    rotor_me.name = "HELI_ROTOR"
    ob.name = "HELI_BODY"
    ob.data.name = "HELI_BODY"
    return rotor


def shrink_texture(ob):
    mat = ob.data.materials[0]
    tex = next(n for n in mat.node_tree.nodes if n.type == "TEX_IMAGE")
    img = tex.image
    if max(img.size) > TEX:
        img.scale(TEX, TEX)
    settings = bpy.context.scene.render.image_settings
    was = (settings.file_format, settings.quality)
    settings.file_format = "JPEG"
    settings.quality = JPEG_QUALITY
    path = os.path.join(bpy.app.tempdir, "helicopter.jpg")
    img.save_render(path)
    settings.file_format, settings.quality = was
    small = bpy.data.images.load(path)
    small.name = "helicopter"
    small.pack()
    tex.image = small
    mat.name = "helicopter"
    bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Roughness"].default_value = 0.7
    bsdf.inputs["Metallic"].default_value = 0.0


def build(export=True):
    ob = import_source()
    cut_z = normalise(ob)
    shrink_texture(ob)
    rotor = split_rotor(ob, cut_z)
    lo, hi = extents([v.co for v in ob.data.vertices])
    r_lo, r_hi = extents([v.co for v in rotor.data.vertices])
    print(
        f"build_helicopter: body {hi.x - lo.x:.2f} x {hi.y - lo.y:.2f} x {hi.z - lo.z:.2f} m, "
        f"rotor span {max(r_hi.x - r_lo.x, r_hi.y - r_lo.y):.2f} m at z {cut_z:.2f}, "
        f"tris {len(ob.data.polygons)} + {len(rotor.data.polygons)}"
    )
    if export:
        for o in bpy.data.objects:
            o.select_set(o in (ob, rotor))
        bpy.ops.export_scene.gltf(
            filepath=GLB_OUT,
            export_format="GLB",
            use_selection=True,
            export_animations=False,
            export_yup=True,
            export_image_format="JPEG",
            export_jpeg_quality=JPEG_QUALITY,
        )
    return ob, rotor


if __name__ == "__main__":
    build(export=os.environ.get("HELI_EXPORT", "1") == "1")
