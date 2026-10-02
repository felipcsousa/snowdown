"""PinePeak asset library: conifers and chairlift parts.

Builds assets/pinepeak/pinepeak_library.blend from scratch and exports
public/assets/pinepeak/pinepeak-library.glb. Every template is a root object
named for the runtime lookup (src/render/mountain/pinepeak/pinepeakLibrary.ts):

  PINE_A, PINE_B   near-LOD conifers (~9.5 m at scale 1), vertex-coloured:
                   jagged drooping tiers, snow on the upward faces
  PINE_FAR         distant impostor (a dozen triangles)
  BOARD_RACK       snowboard rack; a root empty over BOARD_RACK_frame (timber
                   + steel + bindings) and BOARD_RACK_boards (five
                   vertex-coloured boards — see board_rack.py)
  LIFT_CHAIR       detachable quad chair (lift_chair.py); origin = seat,
                   faces −Z (glTF), grip on the cable at (0, 2.3, 0.35)
  LIFT_TOWER_HEAD  crossarm + sheave trains; origin = midpoint between the
                   two cables at cable height, cables at x = ±2.6
  LIFT_TERMINAL    bullwheel housing; origin = bullwheel hub at cable height
  LIFT_BULLWHEEL   the wheel alone (rotated by the runtime at cable speed)
  LIFT_STATION_BASE  bottom terminal, LOADING ONLY (lift_station.py); a root
                   empty on the ground at the footprint centre, nose toward the
                   line (glTF −Z), over LIFT_STATION_BASE_shell (gabled
                   timber roof, trusses, columns, glazed machine bay, drive
                   house, hub pedestal, nets, sign stays, lamps), _sign (the
                   LOAD board; ORIGIN = the centre of the plate, so the runtime
                   can counter-mirror this node alone and keep the letters
                   readable on a mirrored station), _wheel (ORIGIN = the hub at
                   cable height: spun by the runtime), _ground (packed-snow pad,
                   deck, loading carpet + paint, the switchback queue maze on
                   the up-line side, 4 turnstiles), _hut (operator cabin,
                   window on the loading point) and _snow
  LIFT_STATION_TOP   top terminal, UNLOADING ONLY: same children as BASE
                   (LIFT_STATION_TOP_shell/_sign/_wheel/_ground/_hut/_snow) but
                   the ground is an unloading ramp under the arriving line and
                   an exit chute, and _sign carries the wider UNLOAD board. Hub
                   at (0, 2.8, +4.3) from the root in glTF axes for both, the
                   sign pivot at (0, 6.3, −5.77); chairs travel the whole loop
                   around the wheel (see lift_station.py for the swept-volume
                   contract and which X side is the up line).
                   These REPLACE the old single LIFT_STATION.
  SNOWCAT          parked piste groomer (snowcat.py); a root empty on the
                   ground at the footprint centre, front toward glTF +Z,
                   over SNOWCAT_body, _tracks and _implements (blade + tiller)

Blender is Z-up / front = +Y; glTF export turns that into Y-up / front = −Z.
Trees carry a COLOR_0 attribute (linear) and share one material; the lift
parts use a few named flat materials.

Run:  blender -b -P tools/blender/build_pinepeak_library.py
  or  exec() it from the MCP bridge (SNOWDOWN_ROOT must point at the repo).

The board rack, lift chair, lift station and snowcat live in sibling modules
(board_rack.py, lift_chair.py, lift_station.py, snowcat.py — all built with
prop_build.py); this script imports them and lists them in the GLB.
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
BLEND_OUT = os.path.join(ROOT, "assets", "pinepeak", "pinepeak_library.blend")
GLB_OUT = os.path.join(ROOT, "public", "assets", "pinepeak", "pinepeak-library.glb")

CABLE_GAP = 5.2


def srgb(hex_):
    """Hex sRGB → linear RGBA (glTF vertex colours are linear)."""
    out = []
    for i in (16, 8, 0):
        c = ((hex_ >> i) & 0xFF) / 255.0
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return (*out, 1.0)


SNOW = srgb(0xF2F6FB)
SNOW_SHADE = srgb(0xDCE6F2)
GREEN = srgb(0x24573F)
GREEN_LIGHT = srgb(0x2F6A4B)
GREEN_DEEP = srgb(0x1A4231)
UNDER = srgb(0x163527)
TRUNK = srgb(0x5B3F2C)


# --------------------------------------------------------------------------
# helpers
# --------------------------------------------------------------------------


def reset_scene():
    # Data-level wipe (not read_homefile): keeps the UI context the glTF
    # exporter needs when this runs inside an interactive session.
    for coll in (bpy.data.objects, bpy.data.meshes, bpy.data.materials, bpy.data.lights, bpy.data.cameras):
        for block in list(coll):
            coll.remove(block)
    bpy.context.scene.unit_settings.system = "METRIC"


def new_object(name, bm, material=None):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    if material:
        me.materials.append(material)
    for poly in me.polygons:
        poly.use_smooth = False
    return ob


def flat_material(name, hex_, rough=0.8, metal=0.0):
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = srgb(hex_)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    return mat


def vertex_color_material():
    mat = bpy.data.materials.get("PINE_VC") or bpy.data.materials.new("PINE_VC")
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    attr = nt.nodes.new("ShaderNodeVertexColor")
    attr.layer_name = "Col"
    nt.links.new(attr.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.92
    return mat


def paint_faces(ob, color_of_face):
    """Per-face flat colours on a CORNER colour attribute named Col."""
    me = ob.data
    attr = me.color_attributes.new("Col", "FLOAT_COLOR", "CORNER")
    me.color_attributes.active_color = attr
    for poly in me.polygons:
        col = color_of_face(poly)
        for li in poly.loop_indices:
            attr.data[li].color = col


# --------------------------------------------------------------------------
# conifers
# --------------------------------------------------------------------------


def pine(name, seed, tiers, spikes, height, base_radius, trunk_h, lean=0.0, underside=True):
    """Tiered conifer: each tier is an apex → mid ring → jagged drooping rim
    shell with a shallow underside fan. Faces are tagged by role so the snow
    pass can paint upper surfaces only."""
    rng = random.Random(seed)
    bm = bmesh.new()
    role = bm.faces.layers.int.new("role")  # 0 trunk, 1 upper, 2 skirt, 3 under
    tier_of = bm.faces.layers.int.new("tier")

    # trunk: hexagonal prism, flared foot
    tv_bottom = []
    tv_top = []
    for i in range(6):
        a = i / 6 * math.tau
        tv_bottom.append(bm.verts.new((math.cos(a) * 0.42, math.sin(a) * 0.42, -0.3)))
        tv_top.append(bm.verts.new((math.cos(a) * 0.26, math.sin(a) * 0.26, trunk_h + 0.6)))
    for i in range(6):
        j = (i + 1) % 6
        f = bm.faces.new((tv_bottom[i], tv_bottom[j], tv_top[j], tv_top[i]))
        f[role] = 0

    # tiers overlap: each tier's rim sits below the previous tier's mid ring
    crown = height - trunk_h
    step = crown / (tiers + 0.6)
    for t in range(tiers):
        k = t / max(1, tiers - 1)
        radius = base_radius * (1.0 - 0.78 * k) * rng.uniform(0.92, 1.06)
        base_z = trunk_h + t * step * 0.93
        tier_h = step * 1.75 if t < tiers - 1 else (height - base_z)
        apex_z = base_z + tier_h
        rot = rng.uniform(0, math.tau)
        cx = lean * base_z * rng.uniform(0.6, 1.0)
        cy = lean * 0.4 * base_z * rng.uniform(-1.0, 1.0)
        apex = bm.verts.new((cx * 1.1, cy * 1.1, apex_z))
        mids = []
        rim = []
        droop = 0.22 + 0.14 * (1 - k)
        for s in range(spikes):
            a = rot + s / spikes * math.tau
            mr = radius * rng.uniform(0.46, 0.56)
            mids.append(bm.verts.new((cx + math.cos(a) * mr, cy + math.sin(a) * mr, base_z + tier_h * rng.uniform(0.44, 0.52))))
            tr = radius * rng.uniform(0.94, 1.08)
            rim.append(bm.verts.new((cx + math.cos(a) * tr, cy + math.sin(a) * tr, base_z - droop * tier_h * rng.uniform(0.2, 0.35))))
            an = a + math.pi / spikes
            nr = radius * rng.uniform(0.66, 0.76)
            rim.append(bm.verts.new((cx + math.cos(an) * nr, cy + math.sin(an) * nr, base_z + tier_h * rng.uniform(0.02, 0.1))))
        under = bm.verts.new((cx * 0.5, cy * 0.5, base_z + tier_h * 0.28))
        for s in range(spikes):
            s2 = (s + 1) % spikes
            tip, notch, tip2 = rim[2 * s], rim[2 * s + 1], rim[(2 * s + 2) % (2 * spikes)]
            faces = [
                ((apex, mids[s], mids[s2]), 1),
                ((mids[s], tip, notch), 2),
                ((mids[s], notch, mids[s2]), 1),
                ((mids[s2], notch, tip2), 2),
                ((under, notch, tip), 3),
                ((under, tip2, notch), 3),
            ]
            if not underside:
                faces = [fr for fr in faces if fr[1] != 3]
            for verts, r in faces:
                f = bm.faces.new(verts)
                f[role] = r
                f[tier_of] = t
    bm.normal_update()
    # outward normals for the shell (underside faces point down)
    bmesh.ops.recalc_face_normals(bm, faces=[f for f in bm.faces if f[role] != 3])
    for f in bm.faces:
        if f[role] == 3 and f.normal.z > 0:
            f.normal_flip()

    # colours per face, from role/tier/normal + a seeded snow noise
    colors = []
    for f in bm.faces:
        r = f[role]
        t = f[tier_of]
        up = f.normal.z
        n = rng.random()
        if r == 0:
            c = TRUNK
        elif r == 3:
            c = UNDER
        elif r == 1:
            # upper cone: snow-loaded toward the crown, patchier low down
            bare = n < 0.5 * (1.0 - t / max(1, tiers - 1)) + 0.08
            c = GREEN_LIGHT if bare else (SNOW if up > 0.55 else SNOW_SHADE)
        else:
            # skirt spikes: mostly green, snow clumps on the flatter ones
            if up > 0.5 and n < 0.3:
                c = SNOW
            else:
                c = GREEN if (t % 2 == 0) else GREEN_DEEP
        colors.append(c)
    ob = new_object(name, bm, vertex_color_material())
    paint_faces(ob, lambda poly: colors[poly.index])
    return ob


def pine_far(name):
    bm = bmesh.new()
    role = bm.faces.layers.int.new("role")
    spikes = 5
    for t, (z0, h, r) in enumerate(((0.6, 6.4, 3.0), (4.2, 5.4, 1.9))):
        apex = bm.verts.new((0, 0, z0 + h))
        rim = []
        for s in range(spikes):
            a = (s + 0.5 * t) / spikes * math.tau
            rim.append(bm.verts.new((math.cos(a) * r, math.sin(a) * r, z0)))
        for s in range(spikes):
            f = bm.faces.new((apex, rim[s], rim[(s + 1) % spikes]))
            f[role] = t
    bm.normal_update()
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    colors = [SNOW if f[role] == 1 else GREEN for f in bm.faces]
    ob = new_object(name, bm, vertex_color_material())
    paint_faces(ob, lambda poly: colors[poly.index])
    return ob


# --------------------------------------------------------------------------
# chairlift parts (Blender frame: X across, +Y forward, Z up)
# --------------------------------------------------------------------------


def box(bm, center, size, rot=None):
    m = Matrix.Translation(center)
    if rot is not None:
        m = m @ rot
    m = m @ Matrix.Diagonal((*size, 1.0))
    bmesh.ops.create_cube(bm, size=1.0, matrix=m)


def soft_box(bm, center, size, radius=0.04, rot=None):
    """Box with bevelled edges (cushions, housings): catches highlights."""
    before = set(bm.verts)
    box(bm, center, size, rot)
    verts = [v for v in bm.verts if v not in before]
    edges = list({e for v in verts for e in v.link_edges})
    bmesh.ops.bevel(bm, geom=edges, offset=radius, segments=2, profile=0.5, affect="EDGES")


def tube(bm, a, b, radius, segs=6):
    a = Vector(a)
    b = Vector(b)
    d = b - a
    length = d.length
    rot = d.to_track_quat("Z", "Y").to_matrix().to_4x4()
    m = Matrix.Translation((a + b) / 2) @ rot
    bmesh.ops.create_cone(bm, cap_ends=True, segments=segs, radius1=radius, radius2=radius, depth=length, matrix=m)


def join(parts, name):
    """parts: [(bm_builder(bm), material)] → one object, one slot per material."""
    mats = []
    bm = bmesh.new()
    for build, mat in parts:
        before = set(bm.faces)
        build(bm)
        if mat not in mats:
            mats.append(mat)
        idx = mats.index(mat)
        for f in bm.faces:
            if f not in before:
                f.material_index = idx
    ob = new_object(name, bm)
    for m in mats:
        ob.data.materials.append(m)
    return ob


def tower_head(steel, orange, dark):
    half = CABLE_GAP / 2

    def arm(bm):
        box(bm, Vector((0, 0, 0.95)), (CABLE_GAP + 1.6, 0.36, 0.34))
        # diagonal braces down to each sheave train
        for sx in (-1, 1):
            tube(bm, (sx * 0.6, 0, 0.8), (sx * half, 0, 0.35), 0.07)
            tube(bm, (sx * half, 0, 0.95), (sx * half, 0, 0.1), 0.08)
        # maintenance catwalk + rail
        box(bm, Vector((0, 0.7, 0.8)), (CABLE_GAP + 1.2, 0.8, 0.06))
        tube(bm, (-(half + 0.6), 1.05, 1.8), (half + 0.6, 1.05, 1.8), 0.035)
        for x in (-(half + 0.6), -half / 2, 0, half / 2, half + 0.6):
            tube(bm, (x, 1.05, 0.8), (x, 1.05, 1.8), 0.03)

    def trains(bm):
        for sx in (-1, 1):
            # beam + 4 sheaves under the cable (cable rides on top, z = 0)
            box(bm, Vector((sx * half, 0, 0.02)), (0.16, 2.8, 0.14))
            for k in range(4):
                y = -1.05 + k * 0.7
                m = Matrix.Translation((sx * half, y, -0.18)) @ Matrix.Rotation(math.pi / 2, 4, "Y")
                bmesh.ops.create_cone(bm, cap_ends=True, segments=10, radius1=0.18, radius2=0.18, depth=0.12, matrix=m)

    def caps(bm):
        box(bm, Vector((0, 0, 1.2)), (0.7, 0.7, 0.18))

    return join([(arm, steel), (trains, dark), (caps, orange)], "LIFT_TOWER_HEAD")


def terminal(steel, orange, housing, snow, glass):
    half = CABLE_GAP / 2
    Wd = CABLE_GAP + 4.4

    def body(bm):
        # housing sits above the wheel; rounded nose toward the line (+Y)
        soft_box(bm, Vector((0, -0.5, 1.9)), (Wd, 7.6, 2.2), 0.28)
        # stepped nose: each slice narrower, reads as a rounded front
        for i in range(4):
            soft_box(bm, Vector((0, 3.6 + i * 0.4, 1.9 - i * 0.04)), (Wd - (i + 1) * 1.1, 0.42, 2.2 - i * 0.14), 0.12)
        # drive/motor room at the back
        soft_box(bm, Vector((0, -5.0, 1.7)), (3.6, 1.6, 1.8), 0.15)

    def band(bm):
        box(bm, Vector((0, 0.2, 0.86)), (Wd + 0.1, 9.2, 0.36))
        box(bm, Vector((0, -4.35, 1.9)), (2.4, 0.12, 1.4))

    def roof(bm):
        box(bm, Vector((0, 0.0, 3.2)), (Wd + 0.5, 9.4, 0.42))
        box(bm, Vector((0, 0.0, 3.52)), (Wd - 1.2, 8.0, 0.3))

    def windows(bm):
        for sx in (-1, 1):
            box(bm, Vector((sx * (Wd / 2 + 0.02), -0.8, 2.05)), (0.06, 4.8, 0.9))
        # wrap-around glass on the nose (operator's view down the line)
        box(bm, Vector((0, 4.95, 2.05)), (Wd - 4.6, 0.06, 0.7))

    def under(bm):
        # drive shaft down to the wheel hub
        tube(bm, (0, 0, 0.9), (0, 0, 0.1), 0.35, 10)
        # vertical ribs along the sides (panel seams)
        for sx in (-1, 1):
            for k in range(6):
                box(bm, Vector((sx * (Wd / 2 + 0.05), -3.6 + k * 1.2, 1.9)), (0.06, 0.1, 2.0))
        # radio mast on the roof + the station light rail over the throat
        tube(bm, (Wd / 2 - 0.8, -3.2, 3.7), (Wd / 2 - 0.8, -3.2, 6.2), 0.05)
        box(bm, Vector((0, 4.3, 0.55)), (Wd - 1.0, 0.18, 0.12))
        # cable guides at the station throat
        for sx in (-1, 1):
            box(bm, Vector((sx * half, 3.6, 0.1)), (0.2, 2.2, 0.16))

    def beacon(bm):
        box(bm, Vector((Wd / 2 - 0.8, -3.2, 6.3)), (0.2, 0.2, 0.2))

    return join(
        [
            (body, housing),
            (band, orange),
            (roof, snow),
            (windows, glass),
            (under, steel),
            (beacon, orange),
        ],
        "LIFT_TERMINAL",
    )


def bullwheel(dark, orange):
    half = CABLE_GAP / 2

    def rim(bm):
        bmesh.ops.create_cone(
            bm, cap_ends=True, segments=24, radius1=half + 0.1, radius2=half + 0.1, depth=0.28,
            matrix=Matrix.Identity(4),
        )

    def spokes(bm):
        for k in range(6):
            a = k / 6 * math.pi
            box(bm, Vector((0, 0, 0.16)), (CABLE_GAP - 0.2, 0.16, 0.08), Matrix.Rotation(a, 4, "Z"))
        bmesh.ops.create_cone(bm, cap_ends=True, segments=12, radius1=0.5, radius2=0.5, depth=0.4, matrix=Matrix.Translation((0, 0, 0.1)))

    ob = join([(rim, dark), (spokes, orange)], "LIFT_BULLWHEEL")
    return ob


def build():
    reset_scene()
    col = bpy.context.scene.collection
    objs = []
    objs.append(pine("PINE_A", seed=11, tiers=9, spikes=18, height=9.6, base_radius=3.0, trunk_h=1.3, lean=0.018))
    objs.append(pine("PINE_B", seed=23, tiers=8, spikes=20, height=8.8, base_radius=3.2, trunk_h=1.1, lean=0.028))
    # mid LOD (~200–700 m): same silhouette language, no underside, fewer spikes
    objs.append(pine("PINE_MID", seed=11, tiers=3, spikes=5, height=9.4, base_radius=3.0, trunk_h=1.3, underside=False))
    objs.append(pine_far("PINE_FAR"))

    steel = flat_material("LIFT_STEEL", 0x4A5058, 0.5, 0.45)
    dark = flat_material("LIFT_DARK", 0x2A2E35, 0.55, 0.4)
    orange = flat_material("LIFT_ORANGE", 0xF06A1F, 0.6)
    housing = flat_material("LIFT_HOUSING", 0x8B9199, 0.45, 0.35)
    snow = flat_material("LIFT_SNOW", 0xF2F6FB, 0.85)
    glass = flat_material("LIFT_GLASS", 0x2B3B4A, 0.2, 0.3)
    objs.append(tower_head(steel, orange, dark))
    objs.append(terminal(steel, orange, housing, snow, glass))
    objs.append(bullwheel(dark, orange))

    import importlib
    import sys

    tools_dir = os.path.join(ROOT, "tools", "blender")
    if tools_dir not in sys.path:
        sys.path.insert(0, tools_dir)

    # authored lift chair (see lift_chair.py). Built AFTER reset_scene and the
    # flat materials above: its palette reuses LIFT_DARK/STEEL/HOUSING/SNOW by
    # name and adds the navy cushions.
    import lift_chair

    importlib.reload(lift_chair)
    objs.append(lift_chair.build_all(lift_chair.materials()))

    # chairlift terminals (see lift_station.py) — two roots (BASE, TOP), five children each
    import lift_station

    importlib.reload(lift_station)
    objs.extend(lift_station.build_all(lift_station.materials()))

    # piste groomer (see snowcat.py) — a root empty with three children
    import snowcat

    importlib.reload(snowcat)
    objs.append(snowcat.build_all(snowcat.materials()))

    # village building types (see village_buildings.py)
    import village_buildings

    importlib.reload(village_buildings)
    objs.extend(village_buildings.build_all())
    village_buildings.write_collision_templates(ROOT)

    # snowboard rack (see board_rack.py) — a root empty with two children
    import board_rack

    importlib.reload(board_rack)
    objs.append(board_rack.build_all())

    # lay templates out on a row for the blend preview (runtime reads each
    # template's own geometry, positions are reset on export)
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
        for child in ob.children:  # BOARD_RACK, LIFT_STATION_BASE/TOP, SNOWCAT: empties with mesh children
            child.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=GLB_OUT,
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_animations=False,
        export_vertex_color="ACTIVE",
        export_normals=True,
        export_texcoords=False,
        export_yup=True,
    )
    for ob in objs:
        ob.location = (ob["preview_x"], 0, 0)
    bpy.ops.wm.save_as_mainfile(filepath=BLEND_OUT)
    return GLB_OUT


if __name__ == "__main__":
    export(build())
