"""PinePeak mountain-language library (P21): park + piste furniture.

Builds assets/pinepeak/park_library.blend from scratch and exports
public/assets/pinepeak/park-library.glb. Every template is a root object
named for the runtime lookup (src/render/mountain/pinepeak/parkLibrary.ts).
Same art language as pinepeak_library: low-poly, flat-shaded, a handful of
named flat materials (safety orange, park blue, dark steel, wood, bamboo)
and vertex-coloured snow.

  PARK_SIGN          two-post info sign; FACE = 2.36 × 1.56 m panel (UVs)
  START_BOARD        timber trail board with a roof; FACE = 3.4 × 2.2 m
  START_GATE         timing gate: wand posts + a 10 m banner frame;
                     FACE = 9.2 × 1.2 m banner
  FINISH_ARCH        inflatable arch (14 m span); FACE = 8 × 1.6 m banner
  BARRIER            3 m corral segment; FACE = 2.9 × 0.75 m banner
  FENCE, FENCE_LOD1  4 m bamboo rope line (orange tape)
  FLAG, FLAG_LOD1    park flag; the cloth uses material FLAG (runtime tint)
  MARKER, MARKER_LOD1  trail marker post; FACE = 0.5 m plaque
  TIMING_HUT         little timing booth for the start/finish
  SNOWBANK_A/B/C (+ _LOD1)  shaped snow mounds, vertex-coloured

Faces point to Blender −Y (glTF +Z): the runtime turns them to the riders.
Origins sit on the ground at the template's footprint centre.

Run:  /Applications/Blender.app/Contents/MacOS/Blender -b -P tools/blender/build_park_library.py
"""

import math
import os
import random

import bmesh
import bpy
from mathutils import Matrix, Vector

ROOT = os.environ.get("SNOWDOWN_ROOT") or os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "..")
)
BLEND_OUT = os.path.join(ROOT, "assets", "pinepeak", "park_library.blend")
GLB_OUT = os.path.join(ROOT, "public", "assets", "pinepeak", "park-library.glb")


def srgb(hex_):
    out = []
    for i in (16, 8, 0):
        c = ((hex_ >> i) & 0xFF) / 255.0
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return (*out, 1.0)


SNOW = srgb(0xF4F8FC)
SNOW_SHADE = srgb(0xD5E1F0)
SNOW_DEEP = srgb(0xBCCDE4)


# --------------------------------------------------------------------------
# helpers
# --------------------------------------------------------------------------


def reset_scene():
    for coll in (bpy.data.objects, bpy.data.meshes, bpy.data.materials, bpy.data.lights, bpy.data.cameras):
        for block in list(coll):
            coll.remove(block)


def flat_material(name, hex_, rough=0.8, metal=0.0):
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = srgb(hex_)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    return mat


def vc_material(name):
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    attr = nt.nodes.new("ShaderNodeVertexColor")
    attr.layer_name = "Col"
    nt.links.new(attr.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.9
    return mat


def mesh_object(name, bm, material):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    me.materials.append(material)
    for poly in me.polygons:
        poly.use_smooth = False
    return ob


def box(bm, center, size, rot=None):
    m = Matrix.Translation(center)
    if rot is not None:
        m = m @ rot
    m = m @ Matrix.Diagonal((*size, 1.0))
    bmesh.ops.create_cube(bm, size=1.0, matrix=m)


def cyl(bm, a, b, radius, segs=6, r2=None):
    a = Vector(a)
    b = Vector(b)
    d = b - a
    rot = d.to_track_quat("Z", "Y").to_matrix().to_4x4()
    m = Matrix.Translation((a + b) / 2) @ rot
    bmesh.ops.create_cone(
        bm, cap_ends=True, segments=segs, radius1=radius, radius2=r2 if r2 is not None else radius,
        depth=d.length, matrix=m,
    )


def part(name, build, material):
    bm = bmesh.new()
    build(bm)
    return mesh_object(name, bm, material)


def face_plane(name, width, height, center, material):
    """UV'd panel facing −Y (the canvas the runtime paints)."""
    bpy.ops.mesh.primitive_plane_add(size=1.0, location=(0, 0, 0))
    ob = bpy.context.active_object
    ob.name = name
    ob.data.name = name
    ob.data.materials.append(material)
    # plane is XY facing +Z: stand it up facing −Y
    ob.data.transform(Matrix.Rotation(math.radians(90), 4, "X"))
    ob.data.transform(Matrix.Diagonal((width, 1.0, height, 1.0)))
    ob.data.transform(Matrix.Translation(center))
    return ob


def root_of(name, children):
    root = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(root)
    for c in children:
        c.parent = root
    return root


def snow_cap(bm, center, sx, sy, h):
    """Soft lump of snow resting on a ledge (flattened ico)."""
    m = Matrix.Translation(center) @ Matrix.Diagonal((sx, sy, h, 1.0))
    bmesh.ops.create_icosphere(bm, subdivisions=1, radius=1.0, matrix=m)


# --------------------------------------------------------------------------
# templates
# --------------------------------------------------------------------------


def park_sign(M):
    def posts(bm):
        for x in (-1.1, 1.1):
            cyl(bm, (x, 0.05, -0.3), (x, 0.05, 2.75), 0.065, 6)

    def board(bm):
        box(bm, Vector((0, 0.1, 1.85)), (2.56, 0.1, 1.76))
        # top rail
        box(bm, Vector((0, 0.08, 2.78)), (2.7, 0.16, 0.08))

    def cap(bm):
        snow_cap(bm, Vector((0, 0.08, 2.84)), 1.35, 0.14, 0.09)
        for x in (-1.1, 1.1):
            snow_cap(bm, Vector((x, 0.05, -0.05)), 0.35, 0.35, 0.18)

    kids = [
        part("PARK_SIGN_posts", posts, M["orange"]),
        part("PARK_SIGN_board", board, M["dark"]),
        part("PARK_SIGN_snow", cap, M["snow"]),
        face_plane("FACE", 2.36, 1.56, (0, 0.04, 1.85), M["face"]),
    ]
    return root_of("PARK_SIGN", kids)


def start_board(M):
    def posts(bm):
        for x in (-1.9, 1.9):
            box(bm, Vector((x, 0.1, 1.45)), (0.16, 0.16, 3.4))

    def frame(bm):
        box(bm, Vector((0, 0.16, 1.95)), (3.7, 0.08, 2.5))
        # peaked roof
        for s in (-1, 1):
            rot = Matrix.Rotation(s * math.radians(24), 4, "Y")
            box(bm, Vector((s * 1.02, 0.12, 3.45)), (2.3, 0.7, 0.08), rot)

    def cap(bm):
        for s in (-1, 1):
            rot = Matrix.Rotation(s * math.radians(24), 4, "Y")
            m = Matrix.Translation((s * 1.02, 0.12, 3.53)) @ rot @ Matrix.Diagonal((1.15, 0.36, 0.07, 1.0))
            bmesh.ops.create_icosphere(bm, subdivisions=1, radius=1.0, matrix=m)
        for x in (-1.9, 1.9):
            snow_cap(bm, Vector((x, 0.1, -0.1)), 0.45, 0.45, 0.25)

    kids = [
        part("START_BOARD_posts", posts, M["wood"]),
        part("START_BOARD_frame", frame, M["dark"]),
        part("START_BOARD_snow", cap, M["snow"]),
        face_plane("FACE", 3.4, 2.2, (0, 0.1, 1.95), M["face"]),
    ]
    return root_of("START_BOARD", kids)


def start_gate(M):
    def steel(bm):
        # tall banner posts
        for x in (-5.0, 5.0):
            cyl(bm, (x, 0, -0.3), (x, 0, 4.9), 0.14, 8)
        # wand posts (the timing gate proper)
        for x in (-0.85, 0.85):
            box(bm, Vector((x, 0, 0.55)), (0.18, 0.18, 1.1))

    def banner_frame(bm):
        box(bm, Vector((0, 0.02, 4.15)), (10.1, 0.12, 1.5))

    def wand(bm):
        cyl(bm, (-0.8, -0.05, 0.85), (0.8, -0.05, 0.85), 0.035, 6)
        for x in (-5.0, 5.0):
            snow_cap(bm, Vector((x, 0, 4.95)), 0.2, 0.2, 0.08)

    def base(bm):
        for x in (-5.0, 5.0, -0.85, 0.85):
            snow_cap(bm, Vector((x, 0, -0.05)), 0.45, 0.45, 0.22)

    kids = [
        part("START_GATE_steel", steel, M["dark"]),
        part("START_GATE_frame", banner_frame, M["blue"]),
        part("START_GATE_wand", wand, M["orange"]),
        part("START_GATE_snow", base, M["snow"]),
        face_plane("FACE", 9.2, 1.2, (0, -0.06, 4.15), M["face"]),
    ]
    return root_of("START_GATE", kids)


def finish_arch(M):
    def tube(bm):
        segs = 14
        span = 7.0
        rise = 6.2
        prev = None
        for i in range(segs + 1):
            a = math.pi * i / segs
            p = Vector((-math.cos(a) * span, 0, math.sin(a) * rise))
            if prev is not None:
                cyl(bm, prev, p, 0.72, 8, 0.72)
            prev = p

    def feet(bm):
        for x in (-7.0, 7.0):
            box(bm, Vector((x, 0, 0.35)), (1.9, 1.6, 0.7))

    def banner_frame(bm):
        box(bm, Vector((0, 0.1, 4.05)), (8.4, 0.1, 1.9))

    def straps(bm):
        # the banner hangs from the arch on four straps
        for x in (-3.6, -1.2, 1.2, 3.6):
            top = math.sin(math.acos(max(-1.0, min(1.0, -x / 7.0)))) * 6.2
            cyl(bm, (x, 0.1, 4.95), (x, 0.1, top - 0.5), 0.03, 4)

    def base(bm):
        for x in (-7.0, 7.0):
            snow_cap(bm, Vector((x, 0, 0.05)), 1.3, 1.1, 0.35)

    kids = [
        part("FINISH_ARCH_tube", tube, M["orange"]),
        part("FINISH_ARCH_feet", feet, M["dark"]),
        part("FINISH_ARCH_frame", banner_frame, M["white"]),
        part("FINISH_ARCH_straps", straps, M["dark"]),
        part("FINISH_ARCH_snow", base, M["snow"]),
        face_plane("FACE", 8.0, 1.6, (0, 0.02, 4.05), M["face"]),
    ]
    return root_of("FINISH_ARCH", kids)


def barrier(M):
    def frame(bm):
        for x in (-1.45, 1.45):
            box(bm, Vector((x, 0, 0.55)), (0.08, 0.08, 1.2))
            box(bm, Vector((x, 0.18, 0.02)), (0.1, 0.5, 0.06))
        for z in (1.12, 0.12):
            box(bm, Vector((0, 0, z)), (2.95, 0.06, 0.06))

    kids = [
        part("BARRIER_frame", frame, M["steel"]),
        face_plane("FACE", 2.9, 0.78, (0, -0.04, 0.62), M["face"]),
    ]
    return root_of("BARRIER", kids)


def fence(M, name, lod=0):
    segs = 5 if lod == 0 else 4

    def poles(bm):
        for x in (-2.0, 2.0):
            cyl(bm, (x, 0, -0.3), (x, 0, 1.3), 0.035, segs)
            if lod == 0:
                # bamboo knuckles
                for z in (0.35, 0.8):
                    cyl(bm, (x, 0, z), (x, 0, z + 0.04), 0.045, segs)

    def tape(bm):
        for z in (1.08, 0.62):
            box(bm, Vector((0, 0, z)), (4.0, 0.012, 0.09))
        if lod == 0:
            # a little sag in the middle
            box(bm, Vector((0, 0, 1.03)), (1.4, 0.013, 0.09))

    kids = [part(f"{name}_poles", poles, M["bamboo"]), part(f"{name}_tape", tape, M["orange"])]
    return root_of(name, kids)


def flag(M, name, lod=0):
    def pole(bm):
        cyl(bm, (0, 0, -0.4), (0, 0, 1.95), 0.028, 5 if lod == 0 else 4)
        if lod == 0:
            bmesh.ops.create_icosphere(bm, subdivisions=0, radius=0.05, matrix=Matrix.Translation((0, 0, 1.98)))

    def cloth(bm):
        # triangular pennant off the pole (+X), gently cambered
        v = [
            bm.verts.new((0.02, 0, 1.9)),
            bm.verts.new((0.02, 0, 1.28)),
            bm.verts.new((0.62, -0.06, 1.62)),
        ]
        # single-sided: the runtime renders the cloth double-sided
        bm.faces.new(v)

    kids = [part(f"{name}_pole", pole, M["dark"]), part(f"{name}_cloth", cloth, M["flag"])]
    return root_of(name, kids)


def marker(M, name, lod=0):
    def post(bm):
        box(bm, Vector((0, 0, 0.8)), (0.09, 0.09, 1.9))
        if lod == 0:
            snow_cap(bm, Vector((0, 0, 1.78)), 0.08, 0.08, 0.04)

    kids = [part(f"{name}_post", post, M["orange"])]
    if lod == 0:
        kids.append(face_plane("FACE", 0.5, 0.5, (0, -0.06, 1.45), M["face"]))
    else:
        kids.append(face_plane("FACE", 0.5, 0.5, (0, -0.06, 1.45), M["face"]))
    return root_of(name, kids)


def timing_hut(M):
    def body(bm):
        box(bm, Vector((0, 0, 1.15)), (2.2, 1.8, 2.3))

    def roof(bm):
        for s in (-1, 1):
            rot = Matrix.Rotation(s * math.radians(28), 4, "Y")
            box(bm, Vector((s * 0.6, 0, 2.6)), (1.45, 2.1, 0.1), rot)

    def glass(bm):
        box(bm, Vector((0, -0.91, 1.45)), (1.5, 0.04, 0.7))

    def snow(bm):
        for s in (-1, 1):
            rot = Matrix.Rotation(s * math.radians(28), 4, "Y")
            m = Matrix.Translation((s * 0.6, 0, 2.7)) @ rot @ Matrix.Diagonal((0.72, 1.02, 0.08, 1.0))
            bmesh.ops.create_icosphere(bm, subdivisions=1, radius=1.0, matrix=m)

    kids = [
        part("TIMING_HUT_body", body, M["orange"]),
        part("TIMING_HUT_roof", roof, M["dark"]),
        part("TIMING_HUT_glass", glass, M["glass"]),
        part("TIMING_HUT_snow", snow, M["snow"]),
    ]
    return root_of("TIMING_HUT", kids)


def snowbank(M, name, seed, length, width, height, lod=0):
    rnd = random.Random(seed)
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=2 if lod == 0 else 1, radius=1.0)
    for v in bm.verts:
        x, y, z = v.co
        # squash to a mound, flat bottom, lumpy top
        z = max(z, -0.25)
        n = 1.0 + (rnd.random() - 0.5) * (0.12 if lod == 0 else 0.08)
        v.co = Vector((x * length / 2 * n, y * width / 2 * n, (z + 0.25) / 1.25 * height * n))
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.01)
    ob = mesh_object(name, bm, M["snowvc"])
    me = ob.data
    attr = me.color_attributes.new("Col", "FLOAT_COLOR", "CORNER")
    me.color_attributes.active_color = attr
    sun = Vector((0.45, -0.35, 0.82)).normalized()
    for poly in me.polygons:
        lit = poly.normal.dot(sun)
        col = SNOW if lit > 0.45 else SNOW_SHADE if lit > 0.05 else SNOW_DEEP
        for li in poly.loop_indices:
            attr.data[li].color = col
    return ob


# --------------------------------------------------------------------------


def build():
    reset_scene()
    M = {
        "orange": flat_material("PARK_ORANGE", 0xF06A1F, 0.6),
        "blue": flat_material("PARK_BLUE", 0x2F7DFF, 0.55),
        "dark": flat_material("PARK_DARK", 0x23272E, 0.55, 0.3),
        "steel": flat_material("PARK_STEEL", 0x8A939D, 0.45, 0.45),
        "wood": flat_material("PARK_WOOD", 0x8A5A35, 0.85),
        "bamboo": flat_material("PARK_BAMBOO", 0xC8A44E, 0.7),
        "white": flat_material("PARK_WHITE", 0xF2F2F2, 0.6),
        "glass": flat_material("PARK_GLASS", 0x2B3B4A, 0.2, 0.3),
        "snow": flat_material("PARK_SNOW", 0xF2F6FB, 0.85),
        "face": flat_material("FACE", 0xFFFFFF, 0.7),
        "flag": flat_material("FLAG", 0xFFFFFF, 0.7),
        "snowvc": vc_material("PARK_SNOW_VC"),
    }
    objs = [
        park_sign(M),
        start_board(M),
        start_gate(M),
        finish_arch(M),
        barrier(M),
        fence(M, "FENCE"),
        fence(M, "FENCE_LOD1", lod=1),
        flag(M, "FLAG"),
        flag(M, "FLAG_LOD1", lod=1),
        marker(M, "MARKER"),
        marker(M, "MARKER_LOD1", lod=1),
        timing_hut(M),
    ]
    for name, seed, l, w, h in (
        ("SNOWBANK_A", 3, 4.2, 2.2, 1.1),
        ("SNOWBANK_B", 7, 3.0, 2.6, 1.4),
        ("SNOWBANK_C", 11, 5.5, 1.8, 0.8),
    ):
        objs.append(snowbank(M, name, seed, l, w, h))
        objs.append(snowbank(M, f"{name}_LOD1", seed, l, w, h, lod=1))
    for i, ob in enumerate(objs):
        ob["preview_x"] = i * 12.0
    return objs


def export(objs):
    os.makedirs(os.path.dirname(GLB_OUT), exist_ok=True)
    os.makedirs(os.path.dirname(BLEND_OUT), exist_ok=True)
    for ob in objs:
        ob.location = (0, 0, 0)
    bpy.ops.object.select_all(action="DESELECT")
    for ob in objs:
        ob.select_set(True)
        for c in ob.children:
            c.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=GLB_OUT,
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_animations=False,
        export_vertex_color="ACTIVE",
        export_normals=True,
        export_texcoords=True,
        export_yup=True,
    )
    for ob in objs:
        ob.location = (ob["preview_x"], 0, 0)
    bpy.ops.wm.save_as_mainfile(filepath=BLEND_OUT)
    return GLB_OUT


if __name__ == "__main__":
    export(build())
