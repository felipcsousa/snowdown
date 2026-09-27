"""Snowboard + binding for the rider (public/assets/characters/snowboard.glb).

Objects (glTF frame after export: board along Z, width along X, deck top at
y = 0, nose toward −Z):

  BOARD    1.55 m twin: sidecut (waist 25 cm), rounded nose/tail with rise,
           steel edges, black base, top sheet with a graphic.
  BINDING  base plate + highback (toward +X = heel side) + ankle and toe
           straps; origin under the boot centre, on the deck.

Materials: B_TOP (top sheet — repainted per rider), B_GRAPHIC, B_BASE,
B_EDGE, B_BIND, B_STRAP.

Run:  blender -b --factory-startup -P tools/blender/build_snowboard.py
"""

import math
import os

import bmesh
import bpy
from mathutils import Vector

ROOT = os.environ.get("SNOWDOWN_ROOT") or os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
GLB_OUT = os.path.join(ROOT, "public", "assets", "characters", "snowboard.glb")
BLEND_OUT = os.path.join(ROOT, "assets", "characters", "snowboard.blend")

LENGTH = 1.55
WAIST = 0.125  # half width at the waist
TIP_HALF = 0.148  # half width at the widest point (contact points)
EFFECTIVE = 0.58  # half length of the running edge
THICK = 0.014
RISE = 0.065


def srgb(hex_):
    out = []
    for i in (16, 8, 0):
        c = ((hex_ >> i) & 0xFF) / 255.0
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return (*out, 1.0)


def material(name, hex_, rough=0.5, metal=0.0):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = srgb(hex_)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    return m


def outline(t):
    """Half width and rise at t ∈ [−L/2, L/2] along the board (Blender Y)."""
    a = abs(t)
    half_len = LENGTH / 2
    if a <= EFFECTIVE:
        # radial sidecut: widest at the contact points, narrowest at the waist
        u = a / EFFECTIVE
        w = WAIST + (TIP_HALF - WAIST) * u * u
        return w, 0.0
    # rounded tips: an ellipse quarter from the contact point to the end
    u = min(1.0, (a - EFFECTIVE) / (half_len - EFFECTIVE))
    w = TIP_HALF * math.sqrt(max(0.0, 1.0 - u ** 2.2))
    rise = RISE * u * u
    return w, rise


def board(mats):
    bm = bmesh.new()
    rows = 64
    ts = [-(LENGTH / 2) + LENGTH * i / rows for i in range(rows + 1)]
    top_l, top_r, bot_l, bot_r = [], [], [], []
    for t in ts:
        w, z = outline(t)
        w = max(w, 0.004)
        # slight lift of the top at the edges reads as a bevel
        top_l.append(bm.verts.new((-w, t, z + THICK)))
        top_r.append(bm.verts.new((w, t, z + THICK)))
        bot_l.append(bm.verts.new((-w * 0.985, t, z)))
        bot_r.append(bm.verts.new((w * 0.985, t, z)))
    role = bm.faces.layers.int.new("role")

    def face(vs, r):
        f = bm.faces.new(vs)
        f[role] = r
        return f

    for i in range(rows):
        t_mid = (ts[i] + ts[i + 1]) / 2
        # top sheet: graphic bands at the tips and a centre stripe
        band = abs(t_mid) > LENGTH / 2 - 0.26 or abs(t_mid) < 0.05
        face([top_l[i], top_r[i], top_r[i + 1], top_l[i + 1]], 1 if band else 0)
        face([bot_l[i + 1], bot_r[i + 1], bot_r[i], bot_l[i]], 2)
        face([bot_l[i], top_l[i], top_l[i + 1], bot_l[i + 1]], 3)
        face([top_r[i], bot_r[i], bot_r[i + 1], top_r[i + 1]], 3)
    # end caps
    face([top_l[0], bot_l[0], bot_r[0], top_r[0]], 3)
    face([top_r[-1], bot_r[-1], bot_l[-1], top_l[-1]], 3)
    bm.normal_update()
    order = ["B_TOP", "B_GRAPHIC", "B_BASE", "B_EDGE"]
    for f in bm.faces:
        f.material_index = f[role]
    me = bpy.data.meshes.new("BOARD")
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new("BOARD", me)
    bpy.context.scene.collection.objects.link(ob)
    for name in order:
        me.materials.append(mats[name])
    for p in me.polygons:
        p.use_smooth = False
    return ob


def binding(mats):
    """Blender frame: X across the board (−X toe side, +X heel side), Y along
    the board, Z up. Origin at the deck top under the boot centre."""
    bm = bmesh.new()
    parts = []

    def box(mat, c, s, rx=0.0):
        before = set(bm.faces)
        from mathutils import Matrix

        m = Matrix.Translation(c) @ Matrix.Rotation(rx, 4, "Y") @ Matrix.Diagonal((*s, 1.0))
        bmesh.ops.create_cube(bm, size=1.0, matrix=m)
        parts.append((set(bm.faces) - before, mat))

    # low base plate + slim sidewalls (the boot hides most of it)
    box("B_BIND", Vector((0.01, 0, 0.008)), (0.25, 0.19, 0.016))
    for side in (-1, 1):
        box("B_BIND", Vector((0.03, side * 0.1, 0.035)), (0.2, 0.012, 0.045))
    # highback: thin plate behind the heel, leaning back, with a spine rib
    box("B_BIND", Vector((0.12, 0, 0.13)), (0.015, 0.17, 0.2), rx=-0.2)
    box("B_STRAP", Vector((0.125, 0, 0.19)), (0.018, 0.05, 0.08), rx=-0.2)
    # ankle strap over the instep + toe-cap strap (thin bands)
    box("B_STRAP", Vector((0.01, 0, 0.12)), (0.045, 0.2, 0.022))
    box("B_STRAP", Vector((-0.09, 0, 0.07)), (0.035, 0.19, 0.018))
    bm.normal_update()
    order = []
    for faces, mat in parts:
        if mat not in order:
            order.append(mat)
        for f in faces:
            f.material_index = order.index(mat)
    me = bpy.data.meshes.new("BINDING")
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new("BINDING", me)
    bpy.context.scene.collection.objects.link(ob)
    for mat in order:
        me.materials.append(mats[mat])
    for p in me.polygons:
        p.use_smooth = False
    return ob


def build():
    for coll in (bpy.data.objects, bpy.data.meshes, bpy.data.materials):
        for block in list(coll):
            coll.remove(block)
    mats = {
        "B_TOP": material("B_TOP", 0xF06A1F, 0.35),
        "B_GRAPHIC": material("B_GRAPHIC", 0x1D2026, 0.4),
        "B_BASE": material("B_BASE", 0x14161A, 0.25),
        "B_EDGE": material("B_EDGE", 0xB9C0C8, 0.25, 0.9),
        "B_BIND": material("B_BIND", 0x22262C, 0.55),
        "B_STRAP": material("B_STRAP", 0x3A3F47, 0.6),
    }
    return [board(mats), binding(mats)]


def export(objs):
    os.makedirs(os.path.dirname(GLB_OUT), exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    for ob in objs:
        ob.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=GLB_OUT,
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_animations=False,
        export_texcoords=False,
        export_yup=True,
    )
    bpy.ops.wm.save_as_mainfile(filepath=BLEND_OUT)


if __name__ == "__main__":
    export(build())
