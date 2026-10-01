"""PinePeak mountain-language library (P21): park + piste furniture.

Builds assets/pinepeak/park_library.blend from scratch and exports
public/assets/pinepeak/park-library.glb. Every template is a root object
named for the runtime lookup (src/render/mountain/pinepeak/parkLibrary.ts).
Same art language as pinepeak_library: low-poly, flat-shaded, a handful of
named flat materials (safety orange, park blue, dark steel, wood, bamboo)
and vertex-coloured snow.

  PARK_SIGN          two-post info sign; FACE = 2.36 × 1.56 m panel (UVs)
  START_BOARD        timber trail board with a roof; FACE = 3.4 × 2.2 m
  START_GATE         timing gate: open passage + a 10 m banner frame;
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


def crafted_part(name, build, material):
    ob = part(name, build, material)
    bevel = ob.modifiers.new("Small manufactured edges", "BEVEL")
    bevel.width = 0.012
    bevel.segments = 1
    bevel.limit_method = "ANGLE"
    return ob


def start_board(M):
    def timber(bm):
        for x in (-1.9, 1.9):
            box(bm, Vector((x, 0.1, 1.48)), (0.24, 0.24, 3.45))
        # Timber backing, substantial top and bottom rails.
        box(bm, Vector((0, 0.20, 1.95)), (3.65, 0.16, 2.42))
        for z in (0.77, 3.13):
            box(bm, Vector((0, 0.02, z)), (3.8, 0.18, 0.14))
        for x in (-1.78, 1.78):
            box(bm, Vector((x, 0.02, 1.95)), (0.13, 0.18, 2.35))
        # Filled gable: no empty triangular wireframe above the information.
        front = [bm.verts.new((x,0.115,z)) for x,z in [(-1.9,3.18),(1.9,3.18),(0,3.78)]]
        back = [bm.verts.new((x,0.245,z)) for x,z in [(-1.9,3.18),(1.9,3.18),(0,3.78)]]
        bm.faces.new(front)
        bm.faces.new(list(reversed(back)))
        for i in range(3):
            j = (i+1)%3
            bm.faces.new([front[i],back[i],back[j],front[j]])
        bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))

    def roof(bm):
        for side in (-1, 1):
            rot = Matrix.Rotation(side * math.radians(16), 4, "Y")
            box(bm, Vector((side * 1.0, 0.10, 3.54)), (2.2, 0.90, 0.10), rot)
            box(bm, Vector((side * 2.0, 0.10, 3.25)), (0.10, 0.95, 0.13))
        cyl(bm, (0,-0.37,3.86), (0,0.57,3.86), 0.07, 10)

    def hardware(bm):
        for x in (-1.9, 1.9):
            for z in (0.80, 3.02):
                box(bm, Vector((x,-0.055,z)), (0.28,0.04,0.20))
                for dx in (-0.075,0.075):
                    cyl(bm,(x+dx,-0.08,z),(x+dx,-0.10,z),0.024,8)
            box(bm,Vector((x,0.1,0.04)),(0.46,0.48,0.12))
        for x in (-1.69,1.69):
            for z in (0.92,2.98):
                cyl(bm,(x,-0.07,z),(x,-0.10,z),0.021,8)

    def cap(bm):
        for side in (-1,1):
            rot = Matrix.Rotation(side * math.radians(16),4,"Y")
            box(bm,Vector((side*1.0,0.10,3.63)),(2.17,0.88,0.075),rot)
        for x in (-1.9,1.9):
            snow_cap(bm,Vector((x,0.10,0.02)),0.40,0.38,0.10)

    return root_of("START_BOARD",[
        crafted_part("START_BOARD_timber",timber,M["wood"]),
        crafted_part("START_BOARD_roof",roof,M["dark"]),
        crafted_part("START_BOARD_hardware",hardware,M["steel"]),
        part("START_BOARD_snow",cap,M["snow"]),
        face_plane("FACE",3.4,2.2,(0,-0.085,1.95),M["face"]),
    ])


def start_gate(M):
    def structure(bm):
        for x in (-5.0,5.0):
            cyl(bm,(x,0,-0.3),(x,0,4.9),0.17,16)
        # Two horizontal rails with rear diagonal bracing.
        for z in (3.45,4.85):
            cyl(bm,(-5,0.10,z),(5,0.10,z),0.075,10)
        for i in range(10):
            x=-5+i
            cyl(bm,(x,0.22,3.50),(x+1,0.22,4.80),0.025,6)

    def backing(bm):
        box(bm,Vector((0,0.06,4.15)),(9.55,0.12,1.30))
        for z in (3.50,4.80):
            box(bm,Vector((0,-0.04,z)),(9.64,0.08,0.06))
        for x in (-4.78,4.78):
            box(bm,Vector((x,-0.04,4.15)),(0.07,0.08,1.30))

    def fittings(bm):
        for x in (-5,5):
            for z in (3.50,4.78):
                cyl(bm,(x,0,z-0.11),(x,0,z+0.11),0.205,12)
                box(bm,Vector((x,-0.15,z)),(0.42,0.08,0.12))
            box(bm,Vector((x,0,0.10)),(0.72,0.64,0.20))
            for dx in (-0.23,0.23):
                for y in (-0.20,0.20):
                    cyl(bm,(x+dx,y,0.20),(x+dx,y,0.26),0.033,8)
        for x in (-4.5,-2.25,0,2.25,4.5):
            for z in (3.58,4.72):
                cyl(bm,(x,-0.025,z),(x,-0.055,z),0.023,8)

    def caps(bm):
        for x in (-5,5):
            cyl(bm,(x,0,4.90),(x,0,4.97),0.18,16)

    return root_of("START_GATE",[
        crafted_part("START_GATE_structure",structure,M["dark"]),
        crafted_part("START_GATE_backing",backing,M["dark"]),
        crafted_part("START_GATE_fittings",fittings,M["steel"]),
        part("START_GATE_caps",caps,M["orange"]),
        face_plane("FACE",9.2,1.2,(0,-0.06,4.15),M["face"]),
    ])


def finish_arch(M):
    def tube(bm):
        # Slim steel arch, with reinforced collars at the panel suspension points.
        for i in range(24):
            a = math.pi*i/24
            b = math.pi*(i+1)/24
            cyl(bm,(-math.cos(a)*7,0,math.sin(a)*6.2),
                (-math.cos(b)*7,0,math.sin(b)*6.2),0.22,12)

    def fittings(bm):
        for x in (-7,7):
            box(bm,Vector((x,0,0.14)),(1.0,0.9,0.28))
            cyl(bm,(x,0,0.28),(x,0,0.70),0.28,12)
            for dx in (-0.34,0.34):
                for y in (-0.28,0.28):
                    cyl(bm,(x+dx,y,0.28),(x+dx,y,0.35),0.045,8)
        for x in (-3.6,-1.2,1.2,3.6):
            top = math.sqrt(1-(x/7)**2)*6.2
            cyl(bm,(x,0.10,4.95),(x,0.10,top),0.04,8)
            box(bm,Vector((x,0.10,4.95)),(0.18,0.22,0.16))
        for x in (-3.85,-1.9,0,1.9,3.85):
            for z in (3.32,4.78):
                cyl(bm,(x,-0.09,z),(x,-0.12,z),0.024,8)

    def banner_frame(bm):
        box(bm,Vector((0,0.10,4.05)),(8.4,0.20,1.9))
        for z in (3.12,4.98):
            box(bm,Vector((0,-0.02,z)),(8.46,0.14,0.075))
        for x in (-4.19,4.19):
            box(bm,Vector((x,-0.02,4.05)),(0.075,0.14,1.86))

    def accents(bm):
        for x in (-7,7):
            cyl(bm,(x,0,0.75),(x,0,1.10),0.235,12)

    def base(bm):
        for x in (-7,7):
            snow_cap(bm,Vector((x,0,0.04)),0.72,0.64,0.16)

    return root_of("FINISH_ARCH",[
        part("FINISH_ARCH_tube",tube,M["dark"]),
        crafted_part("FINISH_ARCH_hardware",fittings,M["steel"]),
        crafted_part("FINISH_ARCH_frame",banner_frame,M["dark"]),
        part("FINISH_ARCH_accents",accents,M["orange"]),
        part("FINISH_ARCH_snow",base,M["snow"]),
        face_plane("FACE",8.0,1.6,(0,-0.105,4.05),M["face"]),
    ])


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
