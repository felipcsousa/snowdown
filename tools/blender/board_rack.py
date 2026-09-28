"""PinePeak snowboard rack: five boards parked in a timber A-frame (imported by
build_pinepeak_library.py).

Two root objects, both children of an empty named BOARD_RACK (origin on the
ground at the footprint centre, FRONT facing −Y — glTF +Z, the same frame the
rest of the library is authored in):

  BOARD_RACK_frame    timber legs/rails, black steel feet and brackets, and the
                      bindings. One slot per named material (RACK_WOOD,
                      RACK_WOOD_DARK, RACK_METAL, RACK_BINDING, RACK_ACCENT,
                      RACK_SNOW).
  BOARD_RACK_boards   the five boards, VERTEX-COLOoured (RACK_BOARD_VC) so the
                      two-tone topsheets and their mountain/sun/pine motifs
                      cost one draw call. The runtime keeps the colour
                      attribute on this object only (pinepeakLibrary.ts).

The boards lean back 8° with their tails on the lower rail and their backs on
the upper one; the two rails are what the A-frame spreaders are placed around,
so moving a rail moves the boards with it. Nominal footprint 1.90 × 0.89 m,
board tops at 1.78 m — mirror in the runtime placement if you rescale.
"""

import math

import bmesh
import bpy
from mathutils import Matrix, Vector

# ---------------------------------------------------------------------------
# dimensions (metres)
# ---------------------------------------------------------------------------

BOARD_LEN = 1.55
BOARD_HALF_W = 0.134  # waist half-width; the nose widens to BOARD_NOSE_W
BOARD_NOSE_W = 0.141
BOARD_THICK = 0.014
BOARD_PITCH = 0.315  # board centres: 0, ±0.315, ±0.63
BOARD_LEAN = math.radians(10.0)  # back lean, about +X

STAND_X = 0.88  # A-frame centres
LEG = 0.09  # square timber
FOOT_Z = 0.02
APEX_Z = 1.30
APEX_Y = 0.13
FRONT_FOOT_Y = -0.36  # the stand straddles the depth: boards lean back into it
BACK_FOOT_Y = 0.62

RAIL_LOW_Z = 0.19
RAIL_LOW_Y = 0.01
RAIL_TOP_Z = 1.05
RAIL_TOP_Y = 0.22
RAIL_LEN = 1.90

SPREAD_LOW_Z = 0.20  # A-frame spreaders (the long rails bolt onto these)
SPREAD_TOP_Z = 1.05

# board tail, derived from the lower rail so the boards always rest on it
TAIL_Y = RAIL_LOW_Y + 0.02
TAIL_Z = RAIL_LOW_Z + 0.05 + BOARD_THICK / 2


def board_y_at(z):
    """Board mid-plane y at height z (the lean line)."""
    return TAIL_Y + (z - TAIL_Z) * math.tan(BOARD_LEAN)


def board_matrix(x_center, y_off=0.0, t=0.0):
    """Board-local → rack space. Local origin: the tail, base side toward −Y.

    `t` is the fraction along the board (0 = tail, 1 = nose); `y_off` lifts a
    part off the base side (bindings sit there).
    """
    return (
        Matrix.Translation((0.0, TAIL_Y, TAIL_Z))
        @ Matrix.Rotation(-BOARD_LEAN, 4, "X")
        @ Matrix.Translation((x_center, y_off, t * BOARD_LEN))
    )


def half_width(t):
    """Board half-width at t along the length (0 = tail, 1 = nose).

    Park-board outline: near-parallel running surface with a short, wide
    sidecut and rounded ends (taller nose than tail).
    """
    if t < 0.05:  # rounded tail
        return 0.004 + (BOARD_HALF_W - 0.004) * (t / 0.05) ** 0.6
    if t > 0.84:  # wider, rounder nose
        k = min(1.0, (t - 0.84) / 0.16)
        return 0.004 + (BOARD_NOSE_W - 0.004) * max(0.0, math.cos(k * math.pi / 2)) ** 0.75
    # running surface: slight waist, widest just before the nose
    k = (t - 0.05) / 0.79
    return (BOARD_HALF_W + (BOARD_NOSE_W - BOARD_HALF_W) * k) * (1.0 - 0.05 * math.sin(math.pi * k))


# ---------------------------------------------------------------------------
# materials
# ---------------------------------------------------------------------------


def _srgb(hex_):
    out = []
    for i in (16, 8, 0):
        c = ((hex_ >> i) & 0xFF) / 255.0
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return (*out, 1.0)


# Borrowed from the rest of the mountain so the rack reads as resort kit, not a
# stray asset: park timber / village wood, lift dark steel, lift seat red.
PALETTE = {
    "RACK_WOOD": (0x8A5A35, 0.85, 0.0),  # PARK_WOOD
    "RACK_WOOD_DARK": (0x7B4A2B, 0.85, 0.0),  # V_WOOD
    "RACK_METAL": (0x2A2E35, 0.55, 0.4),  # LIFT_DARK
    "RACK_BINDING": (0x15181D, 0.42, 0.05),
    "RACK_ACCENT": (0xD8382B, 0.55, 0.0),  # LIFT_SEAT_RED / V_AWNING
    "RACK_SNOW": (0xF2F6FB, 0.85, 0.0),
}


def materials():
    mats = {}
    for name, (hex_, rough, metal) in PALETTE.items():
        m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
        m.use_nodes = True
        bsdf = m.node_tree.nodes["Principled BSDF"]
        bsdf.inputs["Base Color"].default_value = _srgb(hex_)
        bsdf.inputs["Roughness"].default_value = rough
        bsdf.inputs["Metallic"].default_value = metal
        mats[name] = m
    name = "RACK_BOARD_VC"
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    attr = nt.nodes.new("ShaderNodeVertexColor")
    attr.layer_name = "Col"
    nt.links.new(attr.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.34
    mats[name] = m
    return mats


# ---------------------------------------------------------------------------
# boards: one grid-built solid per board, art painted per vertex
# ---------------------------------------------------------------------------

STATIONS = 26
COLS = 6  # quads across → the topsheet motif reads as flat facets

BOARDS = (
    # light = nose half of the topsheet, dark = tail half, art = motif colour
    dict(light=0x93C7EE, dark=0x2F6FA8, art=0xF2F7FC, art2=0xBCD9F2, motif="peaks"),
    dict(light=0xE4695C, dark=0xB8342A, art=0xF7DCD2, art2=0xD99187, motif="peaks"),
    dict(light=0x2F6B4B, dark=0x23523A, art=0xEADC9E, art2=0x1B4430, motif="sun_trees"),
    dict(light=0x8E6CC4, dark=0x6B4E9E, art=0xC6B0E4, art2=0x9C7ED0, motif="peaks"),
    dict(light=0xF2B055, dark=0xE2701F, art=0xF6DCA8, art2=0x8A4A22, motif="sun_trees"),
)


def _peak(u, v, vc, half_w, rise):
    """Inside a mountain triangle: base at vc, summit at vc + rise."""
    if v < vc or v > vc + rise:
        return False
    return abs(u) <= half_w * (1.0 - (v - vc) / rise)


def _sun(u, v, cu, cv, r):
    """Disc of radius r metres, in the sheet's real proportions."""
    return ((u - cu) * BOARD_HALF_W) ** 2 + ((v - cv) * BOARD_LEN) ** 2 <= r * r


def _pines(u, v, pitch, bases, rise):
    """Row of triangular conifers along the tail: one per width slot."""
    k = (u + 1.0) / (2.0 * pitch)
    i = math.floor(k)
    if i < 0 or i >= len(bases) or k - i > 0.5:
        return False
    f = abs(k - i - 0.5) * 2.0  # 0 at the trunk, 1 at the slot edge
    return f <= 1.0 - (v - bases[i]) / rise


def art_color(u, v, spec):
    """Topsheet colour at (u = across −1..1, v = along 0..1)."""
    base = _srgb(spec["light"]) if v > 0.54 + 0.15 * u else _srgb(spec["dark"])
    motif = spec["motif"]
    if motif == "peaks":
        if _peak(u, v, 0.16, 1.00, 0.22):
            return _srgb(spec["art2"])  # far ridge, drawn first
        if _peak(u, v, 0.05, 0.85, 0.40):
            return _srgb(spec["art"])
        return base
    # sun + conifer silhouettes (the green and amber boards)
    if _sun(u, v, -0.35, 0.72, 0.15):
        return _srgb(spec["art"])
    if _pines(u, v, 0.42, (0.05, 0.12, 0.19), 0.13):
        return _srgb(spec["art2"])
    return base


def board_mesh(bm, spec, x_center):
    """One board in local space: +X across, +Y off the base side, z = 0 at the
    tail running to BOARD_LEN at the nose.

    Painted PER FACE (not per vertex) so the motif keeps crisp facets like the
    flat-shaded art language; the two-tone split still reads as a gradient
    because each quad samples its own point on the sheet. Returns the colour
    per face, in face order.
    """
    h = BOARD_THICK / 2
    verts = {}
    existing = set(bm.faces)
    cols = COLS + 1
    for i in range(STATIONS + 1):
        t = i / STATIONS
        w = half_width(t)
        for c in range(cols):
            x = (-1.0 + 2.0 * c / COLS) * w
            for layer, y in ((0, -h), (1, h)):
                verts[(layer, i, c)] = bm.verts.new(Vector((x, y, t * BOARD_LEN)))

    def quad(a, b, d, c):
        try:
            bm.faces.new((a, b, d, c))
        except ValueError:
            pass  # duplicate face at the flattened tip station

    for i in range(STATIONS):
        for c in range(COLS):
            quad(verts[(0, i, c)], verts[(0, i, c + 1)], verts[(0, i + 1, c + 1)], verts[(0, i + 1, c)])
            quad(verts[(1, i, c + 1)], verts[(1, i, c)], verts[(1, i + 1, c)], verts[(1, i + 1, c + 1)])
        quad(verts[(0, i, 0)], verts[(0, i + 1, 0)], verts[(1, i + 1, 0)], verts[(1, i, 0)])
        quad(verts[(0, i + 1, COLS)], verts[(0, i, COLS)], verts[(1, i, COLS)], verts[(1, i + 1, COLS)])
    for i in (0, STATIONS):
        quad(verts[(0, i, 0)], verts[(0, i, COLS)], verts[(1, i, COLS)], verts[(1, i, 0)])

    # sample the sheet at each face centre, still in local space — only the
    # faces this board just added (bm.faces also holds the earlier boards)
    colors = []
    for f in bm.faces:
        if f in existing:
            continue
        center = Vector((0.0, 0.0, 0.0))
        for v in f.verts:
            center += v.co
        center /= len(f.verts)
        v0 = max(0.0, min(1.0, center.z / BOARD_LEN))
        w = half_width(v0)
        u = 0.0 if w < 1e-4 else max(-1.0, min(1.0, center.x / w))
        colors.append(art_color(u, v0, spec))

    m = board_matrix(x_center)
    for vert in verts.values():
        vert.co = m @ vert.co
    return colors


def boards_object(mats, name="BOARD_RACK_boards"):
    """All five boards in one object, one CORNER colour attribute."""
    bm = bmesh.new()
    colors = []
    for k, spec in enumerate(BOARDS):
        colors.extend(board_mesh(bm, spec, (k - 2) * BOARD_PITCH))
    bm.normal_update()
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    me.materials.append(mats["RACK_BOARD_VC"])
    for p in me.polygons:
        p.use_smooth = False
    attr = me.color_attributes.new("Col", "FLOAT_COLOR", "CORNER")
    me.color_attributes.active_color = attr
    for poly, col in zip(me.polygons, colors):
        for li in poly.loop_indices:
            attr.data[li].color = col
    return ob


# ---------------------------------------------------------------------------
# frame: legs, rails, steel, bindings
# ---------------------------------------------------------------------------


class Builder:
    """Accumulates parts per material into one bmesh (one slot per material)."""

    def __init__(self, mats):
        self.bm = bmesh.new()
        self.mats = mats
        self.order = []

    def _tag(self, before, mat):
        if mat not in self.order:
            self.order.append(mat)
        idx = self.order.index(mat)
        for f in self.bm.faces:
            if f not in before:
                f.material_index = idx

    def box(self, mat, center, size, rot=None, bevel=0.0):
        before = set(self.bm.faces)
        before_verts = set(self.bm.verts)
        m = Matrix.Translation(Vector(center))
        if rot is not None:
            m = m @ rot
        m = m @ Matrix.Diagonal((*size, 1.0))
        bmesh.ops.create_cube(self.bm, size=1.0, matrix=m)
        if bevel > 0.0:
            edges = list({e for v in self.bm.verts if v not in before_verts for e in v.link_edges})
            bmesh.ops.bevel(
                self.bm, geom=edges, offset=bevel, segments=1, profile=0.5, affect="EDGES"
            )
        self._tag(before, mat)

    def beam(self, mat, a, b, width, depth=None, bevel=0.008):
        """Square-section timber running from a to b (cross-section in X)."""
        a = Vector(a)
        b = Vector(b)
        d = b - a
        length = d.length
        rot = d.to_track_quat("Z", "Y").to_matrix().to_4x4()
        # keep the section square to the ground: roll so local X stays world X
        m = Matrix.Translation((a + b) / 2) @ rot
        if abs(d.normalized().z) > 0.999:
            m = Matrix.Translation((a + b) / 2) @ Matrix.Rotation(
                math.atan2(d.y, d.x) - math.pi / 2, 4, "Z"
            )
        m = m @ Matrix.Diagonal((width, depth or width, length, 1.0))
        before = set(self.bm.faces)
        before_verts = set(self.bm.verts)
        bmesh.ops.create_cube(self.bm, size=1.0, matrix=m)
        edges = list({e for v in self.bm.verts if v not in before_verts for e in v.link_edges})
        bmesh.ops.bevel(self.bm, geom=edges, offset=bevel, segments=1, profile=0.5, affect="EDGES")
        self._tag(before, mat)

    def cyl(self, mat, a, b, radius, segs=8):
        a = Vector(a)
        b = Vector(b)
        d = b - a
        m = Matrix.Translation((a + b) / 2) @ d.to_track_quat("Z", "Y").to_matrix().to_4x4()
        before = set(self.bm.faces)
        bmesh.ops.create_cone(
            self.bm, cap_ends=True, segments=segs, radius1=radius, radius2=radius,
            depth=d.length, matrix=m,
        )
        self._tag(before, mat)

    def lump(self, mat, center, size):
        before = set(self.bm.faces)
        m = Matrix.Translation(Vector(center)) @ Matrix.Diagonal((*size, 1.0))
        bmesh.ops.create_icosphere(self.bm, subdivisions=1, radius=1.0, matrix=m)
        self._tag(before, mat)

    def build(self, name):
        me = bpy.data.meshes.new(name)
        self.bm.normal_update()
        bmesh.ops.recalc_face_normals(self.bm, faces=self.bm.faces[:])
        self.bm.to_mesh(me)
        self.bm.free()
        ob = bpy.data.objects.new(name, me)
        bpy.context.scene.collection.objects.link(ob)
        for mat in self.order:
            me.materials.append(self.mats[mat])
        for p in me.polygons:
            p.use_smooth = False
        return ob


def leg_y_at(z, back):
    """Y of an A-frame leg at height z, feet at FOOT_Z."""
    foot = BACK_FOOT_Y if back else FRONT_FOOT_Y
    return foot + (z - FOOT_Z) * (APEX_Y - foot) / (APEX_Z - FOOT_Z)


def frame(b):
    wood, dark, steel, snow = "RACK_WOOD", "RACK_WOOD_DARK", "RACK_METAL", "RACK_SNOW"
    for sx in (-1, 1):
        x = sx * STAND_X
        for back in (False, True):
            foot_y = BACK_FOOT_Y if back else FRONT_FOOT_Y
            # splayed leg, trimmed square at the ground
            b.beam(wood, (x, foot_y, FOOT_Z), (x, APEX_Y, APEX_Z), LEG, bevel=0.01)
            # steel foot plate + upstand
            b.box(steel, (x, foot_y, 0.012), (0.17, 0.24, 0.024), bevel=0.006)
            b.box(steel, (x, foot_y, 0.05), (0.115, 0.075, 0.06), bevel=0.01)
            b.lump(snow, (x, foot_y + (0.07 if back else -0.07), 0.022), (0.075, 0.07, 0.028))
        # spreaders the long rails bolt onto
        for z in (SPREAD_LOW_Z, SPREAD_TOP_Z):
            b.beam(
                dark,
                (x, leg_y_at(z, False), z),
                (x, leg_y_at(z, True), z),
                0.07, 0.08,
                bevel=0.008,
            )
        # apex collar + bolts
        b.box(steel, (x, APEX_Y, APEX_Z - 0.04), (0.14, 0.19, 0.13), bevel=0.012)
        for sx2 in (-1, 1):
            b.cyl(steel, (x + sx2 * 0.055, APEX_Y - 0.02, APEX_Z + 0.03),
                  (x + sx2 * 0.055, APEX_Y - 0.02, APEX_Z + 0.05), 0.016, 6)
    # long rails (upper rail carries the boards' backs)
    b.beam(dark, (-RAIL_LEN / 2, RAIL_LOW_Y, RAIL_LOW_Z), (RAIL_LEN / 2, RAIL_LOW_Y, RAIL_LOW_Z),
           0.075, 0.1, bevel=0.01)
    b.beam(wood, (-RAIL_LEN / 2, RAIL_TOP_Y, RAIL_TOP_Z), (RAIL_LEN / 2, RAIL_TOP_Y, RAIL_TOP_Z),
           0.085, 0.115, bevel=0.012)
    # steel brackets where each rail crosses a stand
    for sx in (-1, 1):
        for y, z, h in ((RAIL_LOW_Y, RAIL_LOW_Z, 0.12), (RAIL_TOP_Y, RAIL_TOP_Z, 0.14)):
            b.box(steel, (sx * STAND_X, y, z), (0.15, 0.17, h), bevel=0.012)
            b.cyl(steel, (sx * (STAND_X + 0.08), y, z), (sx * (STAND_X + 0.1), y, z), 0.018, 6)
    # snow on the upper rail
    for k in range(6):
        x = -0.78 + k * 0.312
        b.lump(snow, (x, RAIL_TOP_Y, RAIL_TOP_Z + 0.075), (0.17, 0.075, 0.05))
    # dividers between the boards
    for k in (-1.5, -0.5, 0.5, 1.5):
        b.box(wood, (k * BOARD_PITCH, RAIL_TOP_Y - 0.02, (RAIL_LOW_Z + RAIL_TOP_Z) / 2),
              (0.03, 0.07, RAIL_TOP_Z - RAIL_LOW_Z), bevel=0.005)


def binding(b, x_center, t, flip=1.0):
    """One binding on the base side of a leaned board, `t` along its length."""
    plastic = "RACK_BINDING"
    base = board_matrix(x_center, y_off=-(BOARD_THICK / 2 + 0.014), t=t)
    b.box(plastic, (0, 0, 0), (0.115, 0.028, 0.27), base, bevel=0.008)
    # highback, canted back over the heel edge
    b.box(
        plastic, (0, 0, 0), (0.1, 0.026, 0.19),
        base @ Matrix.Translation((0, -0.012, 0.125)) @ Matrix.Rotation(math.radians(-16), 4, "X"),
        bevel=0.008,
    )
    # ankle + toe straps
    b.box(plastic, (0, 0, 0), (0.135, 0.022, 0.05), base @ Matrix.Translation((0, -0.03, 0.075)))
    b.box(plastic, (0, 0, 0), (0.125, 0.02, 0.042), base @ Matrix.Translation((0, -0.026, -0.075)))
    # ratchets
    for z in (0.075, -0.075):
        b.box("RACK_ACCENT", (0.052 * flip, -0.03, z), (0.03, 0.03, 0.042), base)


def bindings(b):
    for k, _spec in enumerate(BOARDS):
        x = (k - 2) * BOARD_PITCH
        flip = 1.0 if k % 2 == 0 else -1.0
        binding(b, x, 0.62, flip=flip)
        binding(b, x, 0.32, flip=flip)


def build_all(mats=None):
    """Returns the BOARD_RACK empty (frame + boards parented to it)."""
    mats = mats or materials()
    b = Builder(mats)
    frame(b)
    bindings(b)
    frame_ob = b.build("BOARD_RACK_frame")
    boards_ob = boards_object(mats)
    root = bpy.data.objects.new("BOARD_RACK", None)
    bpy.context.scene.collection.objects.link(root)
    frame_ob.parent = root
    boards_ob.parent = root
    return root
