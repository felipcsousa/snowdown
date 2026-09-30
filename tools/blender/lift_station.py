"""PinePeak chairlift terminals: LIFT_STATION_BASE (bottom, loading only) and
LIFT_STATION_TOP (top, unloading only).

Shipped by build_pinepeak_library.py; the runtime reads both in
pinepeakLibrary.ts and places them in pinepeakStations.ts. Each variant is a
parent_to group (the BOARD_RACK shape):

  LIFT_STATION_<V>          empty on the ground at the footprint centre
  LIFT_STATION_<V>_shell    timber-and-steel terminal: gabled roof, trusses,
                            columns, glazed machine bay, drive house, hub
                            pedestal, rope-catcher ring, nets, sign brackets,
                            lamps
  LIFT_STATION_<V>_sign     the LOAD/UNLOAD board alone; ORIGIN = SIGN_PIVOT,
                            the centre of the plate, so a mirrored station can
                            counter-mirror this node and keep the text readable
  LIFT_STATION_<V>_wheel    the horizontal bullwheel alone; ORIGIN = its hub at
                            cable height, so the runtime can spin it about Z
  LIFT_STATION_<V>_ground   packed-snow pad, concrete deck, rubber mats, paint,
                            queue maze + turnstiles (BASE) / unloading wedge
                            and exit chute (TOP), fences
  LIFT_STATION_<V>_hut      the operator's cabin
  LIFT_STATION_<V>_snow     roof snow, cabin snow, snowbanks that fade to 0

The old single LIFT_STATION is gone (it was symmetric and had no loop clearance).

Frame of reference (Blender Z-up, metres, the prop convention) — FIXED CONTRACT
  * origin on the ground at the footprint centre; +Y points toward the line
  * hub at (0, WHEEL_Y=-4.3, CABLE_Z=2.8); the loading / unloading point is at
    y = WHEEL_Y + 12 = 7.7; cables at x = +-2.6; the wheel is horizontal, rope
    radius 2.6, rim 2.7
  * chairs travel the WHOLE loop inside the station: a semicircle of radius 2.6
    about the hub (chair swept annulus r 1.3..3.9) plus the straight lanes
    |x| in [1.45, 3.75] from the hub to y=10. Nothing solid may sit in that
    volume between z=0.10 (chair feet) and z=5.4 (grip top): only the wheel,
    and things above 5.4 (roof, trusses, ring). build_all() re-checks every
    triangle of every mesh at build time and raises on an intrusion.
  * the hub pedestal stays inside r = 1.2

WHICH SIDE IS THE UP LINE (derived from pinepeakStations.ts / pinepeakLifts.ts):
  The simulated rope is the UP cable; the centre line sits half a gap to the
  LEFT of travel. toWorld(faceYaw, bx, by) = (bx*cos - by*sin, -bx*sin - by*cos).
    * TOP station, faceYaw = yaw:      template +X = (cos yaw, -sin yaw) ->
      the up cable (the one chairs ARRIVE on) is +X.  Chairs on +X travel -Y
      toward the wheel: unload at (2.6, 7.7), go round, come back on -X.
    * BOTTOM station, faceYaw = yaw+pi: template +X = the return cable; the
      up cable (chairs LEAVE on) is -X.  Riders load at (-2.6, 7.7) onto the
      lane travelling +Y.  The queue therefore lives on -X at the base.
  Both variants use the same loop sense: +X lane -Y, round the back, -X lane +Y.

Run:  exec(open("tools/blender/lift_station.py").read()); build_all(); or
      blender -b -P tools/blender/lift_station.py
"""

import math
import os
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # sibling prop_build

from prop_build import Builder, fillet, palette_materials, parent_to  # noqa: E402

# ---------------------------------------------------------------------------
# the contract shared with the chair and the towers
# ---------------------------------------------------------------------------

CABLE_GAP = 5.2
CABLE_X = CABLE_GAP / 2
CABLE_Z = 2.80  # ground + 1 + SEAT_DROP_M
CHAIR_ROPE_Z = 2.25  # rope height in the chair's own frame
CHAIR_SEAT_Z = CABLE_Z - CHAIR_ROPE_Z  # 0.55: where a chair's origin sits
WHEEL_Y = -4.30
WHEEL_R = CABLE_GAP / 2 + 0.10  # 2.70 rim
LOAD_Y = WHEEL_Y + 12.0  # 7.7
WHEEL_SEGMENTS = 20
WHEEL_SPOKES = 8

# the swept volume (chairs) — nothing solid inside, between these heights
SWEPT_R = (1.30, 3.90)  # the annulus round the hub
SWEPT_LANE_X = (1.45, 3.75)  # the straight lanes
SWEPT_Y_MAX = 10.0
SWEPT_Z = (0.10, 5.40)
PEDESTAL_R_MAX = 1.20

# ---------------------------------------------------------------------------
# the terminal
# ---------------------------------------------------------------------------

XE = 5.60  # roof half-width at the eaves
ROOF_Y = (-9.40, 5.70)
Z_EAVE, Z_RIDGE = 5.50, 7.40  # roof UNDERSIDE at the eave / ridge (both >= 5.4)
ROOF_T = 0.24
COL_X = 4.35  # column centre line: outside the lane (3.75) and the annulus
COL_S = 0.40
BACK_WALL_Y = -9.00
COL_Y_ALL = (-8.50, -5.40, -1.80, 1.80, 5.30)
TRUSS_Y = (-8.50, -5.40, -1.80, 1.80, 5.45)

PEDESTAL_R = 0.50
PLINTH_R = 1.05
BEARING_R = 0.75

DRIVE = dict(x=0.0, y=-10.60, w=6.40, d=2.90, h=3.40)  # behind the back wall

# the LOAD/UNLOAD board on the front gable. It is the only modelled text in the
# template, and the template is mirrored across X for a lift whose return rope
# runs to the right of travel (pinepeakLifts.ts), which would read the letters
# backwards. It therefore ships as its own object (sign(), below) with its
# origin on SIGN_PIVOT, so the runtime can counter-mirror that one node about
# the plate's own centre: the plate is symmetric about that point and does not
# move on the facade, while the letters read the right way round.
SIGN_W_BASE, SIGN_W_TOP = 3.2, 4.6  # plate width (before its 0.4 m border)
SIGN_PIVOT = Vector((0.0, ROOF_Y[1] + 0.07, 6.30))  # centre of the plate

# ---------------------------------------------------------------------------
# materials: the library's, reused by name, plus a few station-only ones
# ---------------------------------------------------------------------------

PALETTE = {
    "STA_WOOD": (0x7A5A40, 0.80, 0.0),
    "STA_WOOD_DARK": (0x5E4632, 0.82, 0.0),
    "STA_CONCRETE": (0xA7ABB2, 0.90, 0.0),
    "STA_JOINT": (0x7C818A, 0.92, 0.0),  # expansion joints in the deck
    "LIFT_GLASS": (0x2B3B4A, 0.20, 0.30),
    "STA_GLASS_LIT": (0x53749A, 0.20, 0.30),
    "LIFT_ORANGE": (0xF06A1F, 0.60, 0.0),
    "LIFT_DARK": (0x2A2E35, 0.55, 0.40),
    "LIFT_STEEL": (0x4A5058, 0.50, 0.45),
    "LIFT_HOUSING": (0x8B9199, 0.45, 0.35),
    "LIFT_SNOW": (0xF2F6FB, 0.85, 0.0),
    "STA_SNOW_PACK": (0xE3EBF4, 0.90, 0.0),  # compacted pad, a shade off the drifts
    "STA_TRACK": (0xC4D0DF, 0.92, 0.0),  # trodden strips
    "STA_RUBBER": (0x2D3036, 0.95, 0.0),  # loading mat / gate mat
    "STA_LINE": (0xF2C230, 0.70, 0.0),  # paint
}


def materials():
    return palette_materials(PALETTE)


# ---------------------------------------------------------------------------
# small helpers
# ---------------------------------------------------------------------------


class Frame:
    """A Builder seen through a yaw + offset, so a part is authored once in its
    own frame (a cabin, a gate) and dropped anywhere at any 90 degree turn."""

    def __init__(self, b, x=0.0, y=0.0, yaw=0.0):
        self.b, self.o, self.yaw = b, Vector((x, y, 0.0)), yaw
        self.R = Matrix.Rotation(yaw, 3, "Z")

    def p(self, c):
        return self.R @ Vector(c) + self.o

    def box(self, mat, c, size, rot=None, bevel=0.0):
        m3 = self.R if rot is None else self.R @ rot.to_3x3()
        self.b.box(mat, self.p(c), size, m3.to_4x4(), bevel)

    def cyl(self, mat, a, b_, r, segs=8):
        self.b.cyl(mat, self.p(a), self.p(b_), r, segs)

    def tube(self, mat, pts, r, segs=6, closed=False):
        self.b.tube(mat, [self.p(q) for q in pts], r, segs, closed)

    def lump(self, mat, c, size, sub=1):
        turned = abs(math.sin(self.yaw)) > 0.7
        self.b.lump(mat, self.p(c), (size[1], size[0], size[2]) if turned else size, sub)

    def prism(self, mat, prof, axis, c0, c1):
        """Solid from a closed 2D profile: axis "X" -> profile is (y, z) and the
        sweep runs along x from c0..c1; axis "Y" -> (x, z) swept along y."""
        def co(c, u, v):
            return self.p((c, u, v) if axis == "X" else (u, c, v))

        def build(bm):
            a = [bm.verts.new(co(c0, u, v)) for u, v in prof]
            d = [bm.verts.new(co(c1, u, v)) for u, v in prof]
            n = len(prof)
            for i in range(n):
                j = (i + 1) % n
                bm.faces.new((a[i], a[j], d[j], d[i]))
            bm.faces.new(a[::-1])
            bm.faces.new(d)

        self.b.loft(mat, build)


def rx(deg):
    return Matrix.Rotation(math.radians(deg), 4, "X")


def ry(deg):
    return Matrix.Rotation(math.radians(deg), 4, "Y")


def rz(deg):
    return Matrix.Rotation(math.radians(deg), 4, "Z")


def roof_under(x):
    return Z_EAVE + (Z_RIDGE - Z_EAVE) * (1.0 - min(abs(x), XE) / XE)


def slab_ring(b, mat, levels, cx=0.0, cy=0.0):
    """Loft rounded-rectangle plans stacked in height: levels are
    (x0, x1, y0, y1, radius, z). Same point count at every level."""
    rings = []

    def build(bm):
        for x0, x1, y0, y1, r, z in levels:
            pts = fillet([(x0, y0), (x1, y0), (x1, y1), (x0, y1)], r, 5)
            rings.append([bm.verts.new((x + cx, y + cy, z)) for x, y in pts])
        n = len(rings[0])
        for i in range(len(rings) - 1):
            a, c = rings[i], rings[i + 1]
            for k in range(n):
                k2 = (k + 1) % n
                bm.faces.new((a[k], a[k2], c[k2], c[k]))
        bm.faces.new(rings[0][::-1])
        bm.faces.new(rings[-1])

    b.loft(mat, build)


def bank(b, mat, pts, hw, h, sink=0.10):
    """A snowbank along a polyline: a low half-dome section whose width and
    height ease to zero at both ends, so it fades into the ground."""
    n = len(pts)
    rings = []

    def build(bm):
        for i, p in enumerate(pts):
            t = (pts[min(i + 1, n - 1)][0] - pts[max(i - 1, 0)][0], pts[min(i + 1, n - 1)][1] - pts[max(i - 1, 0)][1])
            ln = math.hypot(*t) or 1.0
            nx, ny = -t[1] / ln, t[0] / ln
            u = i / (n - 1)
            f = math.sin(math.pi * min(u, 1 - u) * 2.5) if min(u, 1 - u) < 0.2 else 1.0
            f = max(f, 0.0)
            wob = 0.85 + 0.15 * math.sin(i * 1.7)
            w, hh = hw * f * wob, h * f * wob
            sec = [(-w, -sink), (-0.62 * w, 0.55 * hh), (0.0, hh), (0.62 * w, 0.55 * hh), (w, -sink)]
            rings.append([bm.verts.new((p[0] + nx * s, p[1] + ny * s, z)) for s, z in sec])
        for i in range(n - 1):
            for k in range(4):
                bm.faces.new((rings[i][k], rings[i][k + 1], rings[i + 1][k + 1], rings[i + 1][k]))
        bm.faces.new(rings[0][::-1] if False else rings[0])
        bm.faces.new(rings[-1][::-1])

    b.loft(mat, build)


LETTERS = {  # 3 x 5 cells: (x, z, w, h) strokes; "N" also has a diagonal
    "L": [(0, 0, 1, 5), (0, 0, 3, 1)],
    "O": [(0, 0, 3, 1), (0, 4, 3, 1), (0, 0, 1, 5), (2, 0, 1, 5)],
    "A": [(0, 0, 1, 4), (2, 0, 1, 4), (0, 4, 3, 1), (0, 2, 3, 1)],
    "D": [(0, 0, 1, 5), (0, 0, 2, 1), (0, 4, 2, 1), (2, 1, 1, 3)],
    "U": [(0, 0, 1, 5), (2, 0, 1, 5), (0, 0, 3, 1)],
    "N": [(0, 0, 1, 5), (2, 0, 1, 5), "diag"],
}


def lettering(b, mat, text, x_c, y, z0, u):
    """Blocky raised letters on a board facing +Y. Reading left to right runs
    toward -X for a viewer on the +Y side looking at the board."""
    total = len(text) * 3 + (len(text) - 1)
    x_start = x_c + total * u / 2  # left edge, world x (reading direction is -X)
    for ci, ch in enumerate(text):
        cell0 = ci * 4
        for s in LETTERS[ch]:
            if s == "diag":
                cx, cz = cell0 + 1.5, 2.5
                ln = math.hypot(2.0, 5.0) * u
                b.box(mat, (x_start - cx * u, y, z0 + cz * u), (0.9 * u, 0.06, ln), ry(math.degrees(math.atan2(2.0, 5.0))))
                continue
            sx, sz, sw, sh = s
            b.box(mat, (x_start - (cell0 + sx + sw / 2) * u, y, z0 + (sz + sh / 2) * u), (sw * u, 0.06, sh * u))


def post_run(b, mat, p0, p1, h=1.05, spacing=1.6, r=0.045, cap=None):
    """Stanchion posts along a run, ends included. Returns the post positions."""
    ln = math.hypot(p1[0] - p0[0], p1[1] - p0[1])
    n = max(1, round(ln / spacing))
    out = []
    for k in range(n + 1):
        t = k / n
        x, y = p0[0] + (p1[0] - p0[0]) * t, p0[1] + (p1[1] - p0[1]) * t
        b.cyl(mat, (x, y, 0.0), (x, y, h), r, 4)
        if cap and (k % 2 == 0 or k == n):
            b.cyl(cap, (x, y, h), (x, y, h + 0.07), r * 1.5, 4)
        out.append((x, y))
    return out


def rail_run(b, mat, p0, p1, zs=(1.02, 0.56), r=0.028):
    for z in zs:
        b.cyl(mat, (p0[0], p0[1], z), (p1[0], p1[1], z), r, 4)


def fence(b, p0, p1, cap=True):
    post_run(b, "LIFT_STEEL", p0, p1, cap="LIFT_ORANGE" if cap else None)
    rail_run(b, "LIFT_HOUSING", p0, p1)


# ---------------------------------------------------------------------------
# the wheel (its own object) and the machinery under it
# ---------------------------------------------------------------------------


def lathe(b, mat, profile, segs=WHEEL_SEGMENTS):
    """Revolve a closed (r, z) profile about the local Z axis (hub-local)."""
    def build(bm):
        rings = []
        for k in range(segs):
            ang = k / segs * math.tau
            c, s = math.cos(ang), math.sin(ang)
            rings.append([bm.verts.new((r * c, r * s, z)) for r, z in profile])
        n = len(profile)
        for k in range(segs):
            r0, r1 = rings[k], rings[(k + 1) % segs]
            for i in range(n):
                j = (i + 1) % n
                bm.faces.new((r0[i], r0[j], r1[j], r1[i]))
    b.loft(mat, build)


def wheel(b):
    """The bullwheel, HORIZONTAL, hub-local (z = 0 is the rope): a steel rim
    ABOVE the rope with a dark rope-groove liner exactly at r = 2.6 (the V
    notch's apex sits over the rope), an orange cap on the top of the rim,
    eight spokes and a hub, all above z = 0. Nothing hangs below z = -0.03, so
    the grips and hangers of the chairs going round never meet it."""
    steel, dark, orange, galv = "LIFT_STEEL", "LIFT_DARK", "LIFT_ORANGE", "LIFT_HOUSING"
    # rope liner: a V groove open downwards, centred on the rope at r = 2.6
    lathe(b, dark, [(2.52, -0.03), (2.575, -0.03), (2.60, 0.045), (2.625, -0.03), (2.68, -0.03),
                    (2.68, 0.10), (2.52, 0.10)])
    lathe(b, steel, [(2.42, 0.10), (2.80, 0.10), (2.80, 0.30), (2.42, 0.30)])  # rim body
    lathe(b, orange, [(2.42, 0.30), (2.80, 0.30), (2.80, 0.35), (2.42, 0.35)])  # orange top band
    for k in range(WHEEL_SPOKES):
        ang = k / WHEEL_SPOKES * math.tau + 0.20
        b.box(steel, (math.cos(ang) * 1.55, math.sin(ang) * 1.55, 0.20), (1.95, 0.15, 0.12),
              Matrix.Rotation(ang, 4, "Z"))
    b.cyl(steel, (0, 0, 0.04), (0, 0, 0.30), 0.66, 12)
    b.cyl(galv, (0, 0, 0.30), (0, 0, 0.38), 0.34, 8)


def machinery(b):
    """Under the wheel: a hub pedestal (r <= 1.2, so no chair ever meets it)."""
    steel, dark, concrete, galv = "LIFT_STEEL", "LIFT_DARK", "STA_CONCRETE", "LIFT_HOUSING"
    z = CABLE_Z
    hy = WHEEL_Y
    b.cyl(concrete, (0, hy, 0.0), (0, hy, 0.34), PLINTH_R, 12)
    b.cyl(steel, (0, hy, 0.34), (0, hy, z - 0.18), PEDESTAL_R, 10)
    b.cyl(dark, (0, hy, z - 0.62), (0, hy, z - 0.16), BEARING_R, 8)
    for k in range(4):
        a = k / 4 * math.tau + math.pi / 4
        b.cyl(galv, (math.cos(a) * 0.95, hy + math.sin(a) * 0.95, 0.34),
              (math.cos(a) * 0.52, hy + math.sin(a) * 0.52, 1.55), 0.06, 5)  # gusset braces


# ---------------------------------------------------------------------------
# the shell
# ---------------------------------------------------------------------------


def columns(cy_list, sx):
    return [(sx * COL_X, y) for y in cy_list]


def shell(b, v):
    top = v == "TOP"
    wood, wood_d = "STA_WOOD", "STA_WOOD_DARK"
    glass, lit = "LIFT_GLASS", "STA_GLASS_LIT"
    dark, steel, galv, concrete, orange = (
        "LIFT_DARK", "LIFT_STEEL", "LIFT_HOUSING", "STA_CONCRETE", "LIFT_ORANGE")
    y0, y1 = ROOF_Y
    ym, yl = (y0 + y1) / 2, y1 - y0
    zr = Z_RIDGE

    # --- the roof: a shallow gable, standing-seam sheet, deep fascia -------
    b.extrude_profile(
        dark,
        [(-XE, Z_EAVE), (0.0, zr), (XE, Z_EAVE), (XE, Z_EAVE + ROOF_T), (0.0, zr + ROOF_T), (-XE, Z_EAVE + ROOF_T)],
        ym, yl / 2, axis="Y")
    for sx in (-1, 1):  # timber fascia boards on the eaves
        b.box(wood_d, (sx * (XE + 0.02), ym, Z_EAVE + 0.02), (0.10, yl + 0.10, 0.50))
    sl = math.atan2(zr - Z_EAVE, XE)
    for sy, yy in ((-1, y0), (1, y1)):  # ... raking barge boards on the gable ends
        for sx in (-1, 1):
            b.box(wood_d, (sx * XE / 2, yy + sy * 0.03, roof_under(XE / 2) + 0.06),
                  (XE / math.cos(sl) + 0.1, 0.10, 0.36), ry(sx * math.degrees(sl)))
    # ridge cap
    b.box(steel, (0, ym, zr + ROOF_T + 0.02), (0.36, yl + 0.06, 0.12))

    # --- structure: columns, eave beams, tie-beam trusses ------------------
    col_lists = {-1: COL_Y_ALL, 1: COL_Y_ALL}
    if top:  # the exit corridor leaves through the +X side between y=-1.8 and 5.3
        col_lists[1] = (-8.50, -5.40, -1.80, 5.30)
    for sx in (-1, 1):
        for y in col_lists[sx]:
            b.box(wood, (sx * COL_X, y, Z_EAVE / 2 + 0.12), (COL_S, COL_S, Z_EAVE + 0.20))
            b.box(steel, (sx * COL_X, y, 0.10), (COL_S + 0.24, COL_S + 0.24, 0.20))  # foot plate
            b.box(steel, (sx * COL_X, y, Z_EAVE - 0.10), (COL_S + 0.20, COL_S + 0.20, 0.16))  # cap
        b.box(wood, (sx * COL_X, ym + 0.15, Z_EAVE + 0.02), (0.34, yl - 0.4, 0.34))  # eave beam
        for y in (col_lists[sx][0], col_lists[sx][-1]):
            pass
    for y in TRUSS_Y:
        # tie beam across, its underside at 5.47 (above the 5.4 grip line)
        b.box(wood, (0, y, 5.62), (2 * COL_X + 0.2, 0.22, 0.30))
        kp_top = roof_under(0.0) - 0.02
        b.box(wood, (0, y, (5.77 + kp_top) / 2), (0.20, 0.20, kp_top - 5.77))  # king post
        for sx in (-1, 1):
            b.cyl(wood, (sx * 3.10, y, 5.77), (0.0, y, kp_top - 0.35), 0.075, 6)  # strut
            b.box(steel, (sx * COL_X, y, 5.62), (0.26, 0.26, 0.36))  # shoe
    # purlins along the line
    for sx in (-1, 1):
        for xx in (2.0, 4.2):
            b.box(wood_d, (sx * xx, ym, roof_under(xx) - 0.05), (0.14, yl - 0.3, 0.12))

    # --- machine bay: rear walls, glazed sides, back wall ------------------
    bw = BACK_WALL_Y
    b.extrude_profile(
        wood,
        [(-XE + 0.4, 0.0), (XE - 0.4, 0.0), (XE - 0.4, roof_under(XE - 0.4)), (0.0, zr), (-XE + 0.4, roof_under(XE - 0.4))],
        bw, 0.15, axis="Y")
    # vertical battens on the back wall
    for k in range(9):
        xx = -3.6 + k * 0.9
        b.box(wood_d, (xx, bw - 0.17, 2.6), (0.10, 0.06, 4.6))
    # glazed side walls of the rear bay between the first two columns (y -8.5..-5.4)
    by0, by1 = -8.50, -5.40
    for sx in (-1, 1):
        xw = sx * (COL_X + 0.12)
        b.box(wood, (xw, (by0 + by1) / 2, 0.75), (0.16, by1 - by0 - COL_S, 1.50))
        b.box(glass, (xw, (by0 + by1) / 2, 3.15), (0.10, by1 - by0 - COL_S, 3.10))
        b.box(lit, (xw + sx * 0.02, (by0 + by1) / 2, 4.55), (0.10, by1 - by0 - COL_S, 0.30))
        for k in range(4):
            yy = by0 + COL_S / 2 + (by1 - by0 - COL_S) * k / 3
            b.box(wood_d, (xw + sx * 0.03, yy, 3.15), (0.14, 0.08, 3.15))
        b.box(wood_d, (xw + sx * 0.03, (by0 + by1) / 2, 1.58), (0.16, by1 - by0 - COL_S, 0.08))
        b.box(wood, (xw, (by0 + by1) / 2, 5.20), (0.16, by1 - by0 - COL_S, 0.60))
    # back wall clerestory glazing (glass band you see from the front)
    b.box(glass, (0, bw + 0.17, 5.4), (5.2, 0.06, 0.9))
    for k in range(6):
        b.box(wood_d, (-2.5 + k, bw + 0.19, 5.4), (0.07, 0.06, 0.94))

    # --- safety netting between columns (rails + a sparse mesh) ------------
    def net(sx, ya, yb):
        x = sx * (COL_X + 0.02)
        for z in (1.15, 1.85, 2.55, 3.25, 3.95, 4.65):
            b.cyl(steel, (x, ya + COL_S / 2, z), (x, yb - COL_S / 2, z), 0.018, 4)
        n = max(2, int((yb - ya) / 0.9))
        for k in range(n + 1):
            yy = ya + COL_S / 2 + (yb - ya - COL_S) * k / n
            b.cyl(steel, (x, yy, 0.55), (x, yy, 4.75), 0.015, 4)
        b.box(orange, (x, (ya + yb) / 2, 1.0), (0.05, yb - ya - COL_S, 0.10))  # kick rail, hi-vis
    for sx in (-1, 1):
        lst = col_lists[sx]
        for a, c in zip(lst[1:], lst[2:]):
            if not top and sx == -1 and c > 2.0:
                continue  # base: the queue enters the lane here
            net(sx, a, c)

    # --- drive house behind the back wall ----------------------------------
    d = DRIVE
    dx, dy, dw, dd, dh = d["x"], d["y"], d["w"], d["d"], d["h"]
    b.box(concrete, (dx, dy, 0.14), (dw + 0.5, dd + 0.5, 0.28))
    b.box(wood, (dx, dy, 0.28 + (dh - 0.28) / 2), (dw, dd, dh - 0.28), bevel=0.05)
    b.box(dark, (dx, dy, dh + 0.06), (dw + 0.4, dd + 0.4, 0.14))  # flat roof slab
    b.box(wood_d, (dx, dy - dd / 2 - 0.01, dh - 0.26), (dw + 0.02, 0.10, 0.45))  # fascia band
    for k in range(7):  # louvred vent bank on the rear face
        b.box(steel, (dx - 1.5, dy - dd / 2 - 0.05, 1.05 + k * 0.17), (2.0, 0.08, 0.05), rx(20))
    b.box(dark, (dx - 1.5, dy - dd / 2 - 0.02, 1.62), (2.2, 0.06, 1.35))  # vent backing
    b.box(dark, (dx + 1.55, dy - dd / 2 - 0.03, 1.15), (1.5, 0.08, 2.1))  # roll-up door
    for k in range(6):
        b.box(steel, (dx + 1.55, dy - dd / 2 - 0.08, 0.35 + k * 0.32), (1.4, 0.03, 0.05))
    for sx in (-1, 1):  # roof vent stacks
        xx = dx + sx * 2.0
        b.cyl(galv, (xx, dy + 0.4, dh + 0.12), (xx, dy + 0.4, dh + 1.0), 0.20, 8)
        b.cyl(steel, (xx, dy + 0.4, dh + 1.0), (xx, dy + 0.4, dh + 1.14), 0.30, 8)
    b.cyl(galv, (dx - 2.2, dy - 0.3, dh + 0.12), (dx - 2.2, dy - 0.3, dh + 0.62), 0.12, 6)
    # a cable tray/conduit from the drive house to the back wall
    b.box(steel, (dx + 1.0, bw - 0.45, 3.6), (0.8, 0.9, 0.25))
    # the drive house sits against the back wall: a short passage
    b.box(wood_d, (dx, bw - 0.9, dh - 0.02), (dw, 0.4, 0.10))

    # --- wheel machinery + rope-catcher ring above the wheel ---------------
    machinery(b)
    ring_r, ring_z = 2.80, 5.62
    b.tube(steel, [(math.cos(k / 24 * math.tau) * ring_r, WHEEL_Y + math.sin(k / 24 * math.tau) * ring_r, ring_z)
                   for k in range(24)], 0.075, segs=5, closed=True)
    for k in range(4):
        a = k / 4 * math.tau
        x, y = math.cos(a) * ring_r, WHEEL_Y + math.sin(a) * ring_r
        b.cyl(galv, (x, y, ring_z), (x, y, roof_under(x) - 0.02), 0.045, 5)

    # --- signage: the board is sign()'s own object, only its stays are here --
    w_ = (SIGN_W_TOP if top else SIGN_W_BASE) + 0.4
    for sx in (-1, 1):  # brackets back to the front truss
        b.box(steel, (sx * (w_ / 2 - 0.2), 5.62, 5.70), (0.10, 0.34, 0.10))
    # lift-name plate on the back gable (blank plate + orange stripe: no textures)
    b.box(dark, (0, bw - 0.20, 6.55), (3.0, 0.08, 0.60))
    b.box(orange, (0, bw - 0.25, 6.55), (2.6, 0.03, 0.10))

    # --- lamp posts --------------------------------------------------------
    lamps = ((-10.0, 3.4), (-4.9, -7.4), (4.9, 9.2)) if not top else ((-4.9, 9.2), (4.9, -7.4), (9.6, 6.2))
    for lx, ly in lamps:
        b.cyl(steel, (lx, ly, 0.0), (lx, ly, 4.4), 0.06, 6)
        b.box(steel, (lx, ly, 0.10), (0.26, 0.26, 0.20))
        head_dx = -0.45 if lx > 0 else 0.45
        b.cyl(steel, (lx, ly, 4.35), (lx + head_dx, ly, 4.55), 0.04, 5)
        b.box(lit, (lx + head_dx, ly, 4.50), (0.42, 0.22, 0.09))
        b.box(dark, (lx + head_dx, ly, 4.57), (0.46, 0.26, 0.05))


# ---------------------------------------------------------------------------
# the LOAD/UNLOAD board, as an object of its own
# ---------------------------------------------------------------------------


def sign(b, v):
    """The board on the front gable: plate, orange band and raised letters.

    Authored around its own ORIGIN (SIGN_PIVOT, the centre of the plate) rather
    than in station coordinates, so the object's node IS the pivot and the
    runtime can counter-mirror it about that one point. The plate is symmetric
    about the pivot, so mirroring leaves it exactly where it is on the facade;
    only the letters, which are not, change.

    This is the only modelled text in the template, and the only thing in it
    that reads wrong when the runtime mirrors the whole station across X for a
    lift whose return rope runs to the right of travel (pinepeakLifts.ts).
    """
    top = v == "TOP"
    text = "UNLOAD" if top else "LOAD"
    w = (SIGN_W_TOP if top else SIGN_W_BASE) + 0.4
    b.box("LIFT_DARK", (0.0, 0.0, 0.0), (w, 0.14, 1.10))
    b.box("LIFT_ORANGE", (0.0, 0.08, 0.44), (w, 0.04, 0.22))  # name-plate band
    lettering(b, "LIFT_SNOW", text, 0.0, 0.11, -0.44, 0.10)


# ---------------------------------------------------------------------------
# the ground plane
# ---------------------------------------------------------------------------


def pad_bounds(top):
    return ((-8.0, 10.5, -12.4, 10.7, 3.0) if top else (-10.5, 7.0, -12.4, 11.3, 5.5))


def ground(b, v):
    top = v == "TOP"
    conc, joint, snow_p, track = "STA_CONCRETE", "STA_JOINT", "STA_SNOW_PACK", "STA_TRACK"
    rubber, line, steel, galv, orange, dark = "STA_RUBBER", "STA_LINE", "LIFT_STEEL", "LIFT_HOUSING", "LIFT_ORANGE", "LIFT_DARK"
    x0, x1, y0, y1, pr = pad_bounds(top)

    # the compacted pad: a soft chamfered lip, buried 0.14 at its edge, so it
    # never reads as a slab (the banks in `snow` cover the rest)
    slab_ring(b, snow_p, [(x0 - 0.9, x1 + 0.9, y0 - 0.9, y1 + 0.9, pr + 0.9, -0.16),
                          (x0 + 0.2, x1 - 0.2, y0 + 0.2, y1 - 0.2, max(pr - 0.2, 0.5), -0.005)])
    # the poured deck under the terminal, with expansion joints
    dx0, dx1, dy0, dy1 = (-6.4, 6.6, -9.8, 9.4)
    slab_ring(b, conc, [(dx0 - 0.08, dx1 + 0.08, dy0 - 0.08, dy1 + 0.08, 1.1, -0.06),
                        (dx0, dx1, dy0, dy1, 1.0, 0.02)])
    for xx in (-4.3, -2.15, 0.0, 2.15, 4.3):
        b.box(joint, (xx, (dy0 + dy1) / 2, 0.022), (0.05, dy1 - dy0 - 0.4, 0.012))
    for yy in (-7.6, -5.4, -3.2, -1.0, 1.2, 3.4, 5.6, 7.6):
        b.box(joint, (0, yy, 0.022), (dx1 - dx0 - 0.4, 0.05, 0.012))

    if not top:
        # ---- boarding: rubber pen + carpet under the up lane -------------
        b.box(rubber, (-6.65, 5.9, 0.025), (6.3, 4.6, 0.05))  # pen mat x -9.8..-3.5, y 3.6..8.2
        b.box(rubber, (-2.60, 6.0, 0.025), (2.4, 4.9, 0.05))  # loading carpet under the lane
        # the "load here" line and the boarding stripe
        b.box(line, (-2.60, 7.70, 0.056), (2.25, 0.22, 0.014))  # loading point
        b.box(line, (-2.60, 5.90, 0.056), (2.25, 0.14, 0.014))  # wait line
        for k in range(3):  # chevrons pointing +Y along the lane
            yy = 6.35 + 0.45 * k
            for s in (-1, 1):
                b.box(line, (-2.60 + s * 0.42, yy, 0.056), (0.90, 0.12, 0.014), rz(-s * 30))
        b.box(line, (-6.65, 3.75, 0.056), (6.3, 0.10, 0.014))  # gate-line paint

        # ---- the switchback queue maze on the up (-X) side --------------
        CX0, CX1 = -10.2, -4.9
        CY0, CY1 = -7.6, 3.4
        yb_ = [-6.0 + 1.6 * i for i in range(5)]  # baffle rows
        gap = 1.3
        # trodden strips through the channels
        chan = [(CY0, yb_[0])] + [(yb_[i], yb_[i + 1]) for i in range(4)] + [(yb_[4], CY1)]
        for i, (ca, cb) in enumerate(chan[:-1]):
            b.box(track, ((CX0 + CX1) / 2, (ca + cb) / 2, 0.0), (CX1 - CX0 - 0.7, 0.85, 0.02))
        b.box(track, (-7.5, 1.9, 0.0), (4.6, 1.3, 0.02))
        # outer walls: left, right (right leaves a gate opening at the top), bottom with the entry gap
        fence(b, (CX0, CY0), (CX0, CY1))
        fence(b, (CX1, CY0), (CX1, CY1))
        ent = -8.6  # entry gap from CX0 to ent along the bottom
        fence(b, (ent, CY0), (CX1, CY0))
        # baffles: even rows leave the gap on the right (+X), odd on the left
        for i, yy in enumerate(yb_):
            if i % 2 == 0:
                fence(b, (CX0, yy), (CX1 - gap, yy))
            else:
                fence(b, (CX0 + gap, yy), (CX1, yy))
        # the entry portal: two posts and a header board, so the single door reads
        for xx in (CX0 + 0.05, ent):
            b.cyl(steel, (xx, CY0 - 0.30, 0.0), (xx, CY0 - 0.30, 2.30), 0.07, 6)
        b.box("STA_WOOD_DARK", ((CX0 + ent) / 2, CY0 - 0.30, 2.30), (ent - CX0 + 0.5, 0.14, 0.50))
        b.box(orange, ((CX0 + ent) / 2, CY0 - 0.38, 2.30), (ent - CX0 + 0.1, 0.03, 0.14))
        # entry arrow chevrons on the ground
        for k in range(2):
            for s in (-1, 1):
                b.box(line, (CX0 + 0.85 + s * 0.40, CY0 - 1.0 - 0.5 * k, 0.03), (0.8, 0.12, 0.014), rz(-s * 30))

        # ---- the turnstile row: 4 gates across the queue end ------------
        gy = CY1
        gx = [-9.8 + 1.15 * k for k in range(5)]  # 5 housings, 4 openings
        for x in gx:
            b.box(dark, (x, gy, 0.55), (0.24, 0.62, 1.10))
            b.box(orange, (x, gy, 1.13), (0.26, 0.64, 0.05))  # cap
        for k in range(4):
            xc = (gx[k] + gx[k + 1]) / 2
            hub_x = gx[k] + 0.17
            hz = 0.98
            b.box(galv, (hub_x, gy - 0.34, hz), (0.10, 0.10, 0.10))
            for a in (0, 120, 240):  # three-arm tripod, the arms in the x-z plane
                ar = math.radians(a + 20)
                b.cyl(galv, (hub_x, gy - 0.34, hz), (hub_x + 0.46 * math.cos(ar), gy - 0.34, hz + 0.46 * math.sin(ar)), 0.030, 5)
            b.box(orange, (xc, gy - 0.34, 0.03), (0.6, 0.30, 0.02))  # a green-ish arrow plate: orange reads at distance
        # fence the pen: left side, hut side rail, and the lane-side fence
        fence(b, (CX0, CY1), (CX0, 8.0))
        fence(b, (CX0, 8.0), (-8.3, 8.0))
        fence(b, (-5.7, 8.0), (-3.95, 8.0))
        fence(b, (CX1, CY1), (CX1, 5.2))  # between the queue and the lane
        fence(b, (CX1 + 0.3, CY1), (gx[-1] + 0.15, CY1)) if False else None
        # ---- return (+X) side: nothing but fence -------------------------
        fence(b, (4.95, 5.9), (4.95, 10.2))
        fence(b, (4.95, 10.2), (4.0, 10.2))
    else:
        # ---- unloading: lane carpet, exit wedge, chute --------------------
        b.box(rubber, (2.60, 6.1, 0.025), (2.4, 5.6, 0.05))  # carpet under the arriving lane
        b.extrude_profile(rubber, [(3.4, 0.0), (3.4, 0.05), (9.0, 0.075), (9.0, 0.0)], 2.6, 1.15, axis="X")  # under-lane wedge
        b.box(line, (2.60, 7.70, 0.083), (2.25, 0.22, 0.012))  # unload line
        for k in range(3):  # chevrons pointing -Y, toward the wedge
            yy = 6.6 - 0.5 * k
            for s in (-1, 1):
                b.box(line, (2.60 + s * 0.42, yy, 0.081), (0.90, 0.12, 0.012), rz(s * 30))
        # the unloading ramp: a rubber-topped berm alongside the lane, high at the
        # line end (0.40 m) and sloping down away from it; beyond the lane's swept edge
        b.extrude_profile(rubber, [(3.2, 0.0), (9.0, 0.0), (9.0, 0.40)], 5.15, 1.30, axis="X")  # x 3.85..6.45
        sl_ = math.degrees(math.atan2(0.40, 5.8))
        b.box(line, (5.15, 7.70, 0.4 * (7.70 - 3.2) / 5.8 + 0.008), (2.6, 0.16, 0.012), rx(-sl_))  # unload line on the ramp
        b.box(line, (5.15, 5.0, 0.4 * (5.0 - 3.2) / 5.8 + 0.008), (2.6, 0.10, 0.012), rx(-sl_))
        b.box(joint, (3.93, 6.1, 0.13), (0.10, 5.8, 0.26))  # kerb along the lane side
        b.box(joint, (6.53, 7.35, 0.13), (0.10, 3.5, 0.26))
        # chute: guide rails leaving the ramp toward +X
        b.box(track, (7.6, 3.2, 0.0), (4.4, 2.2, 0.02))
        fence(b, (6.6, 2.0), (10.0, 0.9))
        fence(b, (6.6, 5.6), (10.0, 5.0))
        fence(b, (3.95, 1.7), (6.6, 2.0))
        fence(b, (3.95, 5.6), (6.6, 5.6))
        # exit arrow sign at the mouth
        b.cyl(steel, (9.7, -0.2, 0.0), (9.7, -0.2, 2.1), 0.05, 6)
        b.box(orange, (9.7, -0.2, 2.1), (0.12, 1.1, 0.50))
        b.box("LIFT_SNOW", (9.7, -0.25, 2.1), (0.14, 0.7, 0.14))
        # return (-X) side: fence only
        fence(b, (-4.95, 5.9), (-4.95, 10.2))
        fence(b, (-4.95, 10.2), (-4.0, 10.2))
    # bollards at the pad corners of the return side
    for x, y in ((-6.7, -9.4), (6.7, -9.4)):
        b.cyl(steel, (x, y, 0.0), (x, y, 0.95), 0.085, 6)
        b.cyl(orange, (x, y, 0.95), (x, y, 1.07), 0.10, 6)


# ---------------------------------------------------------------------------
# the operator's cabin
# ---------------------------------------------------------------------------

HUT = {
    # world x, y, yaw so local +Y (the big window) faces the loading point
    "BASE": dict(x=-6.9, y=9.4, yaw=-math.pi / 2),
    "TOP": dict(x=8.0, y=8.0, yaw=math.pi / 2),
}
HUT_W, HUT_D, HUT_H = 2.8, 2.3, 2.5


def hut(b, v):
    h = HUT[v]
    f = Frame(b, h["x"], h["y"], h["yaw"])
    wood, dark, glass, lit = "STA_WOOD", "STA_WOOD_DARK", "LIFT_GLASS", "STA_GLASS_LIT"
    concrete, galv, steel, orange = "STA_CONCRETE", "LIFT_HOUSING", "LIFT_STEEL", "LIFT_ORANGE"
    w, d, hh = HUT_W / 2, HUT_D / 2, HUT_H
    f.box(concrete, (0, 0, 0.11), (HUT_W + 0.5, HUT_D + 0.5, 0.22))
    f.box(wood, (0, 0, 0.22 + (hh - 0.22) / 2), (HUT_W, HUT_D, hh - 0.22), bevel=0.05)
    for sx in (-1, 1):
        for sy in (-1, 1):
            f.box(dark, (sx * w, sy * d, 0.22 + (hh - 0.22) / 2), (0.14, 0.14, hh - 0.22))  # corner posts
    f.box(dark, (0, 0, 0.30), (HUT_W + 0.05, HUT_D + 0.05, 0.16))  # base rail
    f.box(dark, (0, 0, hh - 0.08), (HUT_W + 0.05, HUT_D + 0.05, 0.14))  # eave rail
    # the big window, facing +Y (the loading point)
    f.box(dark, (0, d, 1.55), (2.20, 0.10, 1.10))
    f.box(glass, (0, d + 0.02, 1.55), (2.00, 0.10, 0.92))
    f.box(lit, (0, d + 0.03, 1.94), (2.00, 0.10, 0.14))
    for xx in (-0.5, 0.5):
        f.box(dark, (xx, d + 0.05, 1.55), (0.06, 0.08, 0.96))
    f.box(dark, (0, d + 0.10, 0.94), (2.40, 0.22, 0.07))  # sill / counter
    # side windows, both ends
    for sx in (-1, 1):
        f.box(dark, (sx * w, 0.1, 1.55), (0.10, 1.00, 0.90))
        f.box(glass, (sx * (w + 0.02), 0.1, 1.55), (0.10, 0.84, 0.74))
        f.box(dark, (sx * (w + 0.05), 0.1, 1.55), (0.08, 0.05, 0.78))
    # door on the -Y face, with a step and a rail
    f.box(dark, (0.55, -d, 1.05), (0.95, 0.10, 1.90))
    f.box(lit, (0.55, -d - 0.02, 1.45), (0.55, 0.06, 0.62))
    f.box(galv, (0.25, -d - 0.07, 1.0), (0.05, 0.05, 0.25))
    f.box(concrete, (0.55, -d - 0.45, 0.10), (1.30, 0.70, 0.20))
    f.cyl(galv, (1.10, -d - 0.70, 0.20), (1.10, -d - 0.70, 1.05), 0.04, 5)
    # gable: wood block under two overhanging roof planes and a ridge cap
    f.prism(wood, [(-d, hh), (d, hh), (0.0, hh + 0.80)], "X", -w, w)
    run = d + 0.40
    ang = math.degrees(math.atan2(0.80, d))
    ln = run / math.cos(math.radians(ang))
    for s in (-1, 1):
        f.box(dark, (0, s * (run / 2 - 0.08), hh + 0.40 + 0.06), (HUT_W + 0.7, ln + 0.06, 0.12), rx(-s * ang))
    f.box(steel, (0, 0, hh + 0.80 + 0.08), (HUT_W + 0.72, 0.16, 0.10))
    f.cyl(steel, (-w + 0.45, -0.4, hh + 0.5), (-w + 0.45, -0.4, hh + 1.35), 0.11, 6)  # stove flue
    f.cyl(steel, (-w + 0.45, -0.4, hh + 1.35), (-w + 0.45, -0.4, hh + 1.45), 0.17, 6)
    # a little "lift operator" board over the window
    f.box(orange, (0, d + 0.10, 2.22), (1.1, 0.06, 0.12))


# ---------------------------------------------------------------------------
# snow
# ---------------------------------------------------------------------------


def snow(b, v):
    top = v == "TOP"
    s = "LIFT_SNOW"
    y0, y1 = ROOF_Y
    ym, yl = (y0 + y1) / 2, y1 - y0
    # roof: a deep blanket on each slope with a rolled lip overhanging the eave
    slope = math.atan2(Z_RIDGE - Z_EAVE, XE)
    run = XE / math.cos(slope)
    for sx in (-1, 1):
        cx = sx * (XE / 2 + 0.05)
        cz = (roof_under(cx) + roof_under(cx)) / 2 + ROOF_T + 0.10
        b.box(s, (cx, ym, cz), (run + 0.10, yl - 0.10, 0.26), ry(sx * math.degrees(slope)), bevel=0.05)
        lip_x = sx * (XE + 0.28)
        b.tube(s, [(lip_x, y0 + 0.5, Z_EAVE + 0.34), (lip_x + sx * 0.03, ym, Z_EAVE + 0.36), (lip_x, y1 - 0.5, Z_EAVE + 0.34)],
               [0.20, 0.30, 0.20], segs=6)
    b.box(s, (0, ym, Z_RIDGE + ROOF_T + 0.16), (0.9, yl - 0.3, 0.24))
    # drive house roof
    d = DRIVE
    b.lump(s, (d["x"], d["y"], d["h"] + 0.28), (d["w"] + 0.2, d["d"] + 0.2, 0.42), 1)
    # cabin roof: gable snow, both planes + the ridge
    h = HUT[v]
    f = Frame(b, h["x"], h["y"], h["yaw"])
    ang = math.degrees(math.atan2(0.80, HUT_D / 2))
    for sy in (-1, 1):
        f.box(s, (0, sy * 0.72, HUT_H + 0.52), (HUT_W + 0.6, 1.58, 0.20), rx(-sy * ang), bevel=0.04)
    f.box(s, (0, 0, HUT_H + 0.98), (HUT_W + 0.6, 0.60, 0.16))

    # snowbanks fade in and out around the pad edge
    x0, x1, y0p, y1p, pr = pad_bounds(top)
    inset = 0.55
    poly = fillet([(x0 + inset, y0p + inset), (x1 - inset, y0p + inset), (x1 - inset, y1p - inset), (x0 + inset, y1p - inset)],
                  max(pr - inset, 0.6), 6)
    poly = poly[2:] + poly[:2]

    zones = [(-6.4, 6.4, 0.0, 99)]  # nothing across the line (chairs carry on past y=10)
    if not top:
        zones += [(-11.0, -8.3, -8.9, -6.2),  # the queue entry
                  (-9.0, -4.0, 7.5, 12.0)]  # the cabin and the pen head
    else:
        zones += [(3.5, 12.0, -1.5, 9.0)]  # the exit chute and hut
    def keep(p):
        return not any(a <= p[0] <= b_ and c <= p[1] <= d_ for a, b_, c, d_ in zones)
    runs, cur = [], []
    for p in poly + poly[:1]:
        if keep(p):
            cur.append(p)
        elif cur:
            runs.append(cur)
            cur = []
    if cur:
        if runs and keep(poly[0]):  # the run wraps round the start
            runs[0] = cur + runs[0]
        else:
            runs.append(cur)
    for i, r in enumerate(runs):
        if len(r) >= 3:
            bank(b, s, r, 0.80 + 0.12 * (i % 3), 0.42 + 0.10 * (i % 3))


# ---------------------------------------------------------------------------
# the swept-volume check
# ---------------------------------------------------------------------------


def in_swept(x, y):
    dx, dy = x, y - WHEEL_Y
    if dy <= 0.0:  # behind the hub: the half annulus
        return SWEPT_R[0] <= math.hypot(dx, dy) <= SWEPT_R[1]
    return y <= SWEPT_Y_MAX and SWEPT_LANE_X[0] <= abs(x) <= SWEPT_LANE_X[1]


WHEEL_SWEPT_R = (1.30, 3.90)  # under the rope: the chairs' hangers/grips go round here
WHEEL_SWEPT_Z = (0.10, CABLE_Z - 0.05)  # world z, 0.10 .. 2.75


def in_wheel_swept(x, y):
    return WHEEL_SWEPT_R[0] <= math.hypot(x, y - WHEEL_Y) <= WHEEL_SWEPT_R[1]


def _first_intrusion(ob, zlo, zhi, inside):
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    mw = ob.matrix_world
    hit = None
    for f in bm.faces:
        vs = [mw @ v.co for v in f.verts]
        if max(v.z for v in vs) < zlo or min(v.z for v in vs) > zhi:
            continue
        e = max((vs[0] - vs[1]).length, (vs[1] - vs[2]).length, (vs[2] - vs[0]).length)
        n = max(1, math.ceil(e / 0.2))
        for i in range(n + 1):
            for j in range(n + 1 - i):
                a, c = i / n, j / n
                p = vs[0] * a + vs[1] * c + vs[2] * (1 - a - c)
                if zlo <= p.z <= zhi and inside(p.x, p.y):
                    hit = p
                    break
            if hit:
                break
        if hit:
            break
    bm.free()
    return hit


def assert_clear(objs):
    """Raise if any triangle of any mesh enters the chair swept volume: the
    station (everything but the wheel) between the chair feet and the grip
    top; the wheel between the feet and just under the rope (annulus
    r 1.3..3.9 around the hub, z 0.10..2.75)."""
    assert PEDESTAL_R_MAX >= max(PEDESTAL_R, PLINTH_R, BEARING_R), "hub pedestal outside r=1.2"
    for ob in objs:
        if ob.type != "MESH":
            continue
        if ob.name.endswith("_wheel"):
            p = _first_intrusion(ob, WHEEL_SWEPT_Z[0], WHEEL_SWEPT_Z[1], in_wheel_swept)
            if p:
                raise ValueError(
                    f"{ob.name}: wheel geometry below the rope inside the chair swept region at "
                    f"({p.x:.2f}, {p.y:.2f}, {p.z:.2f}) - r {WHEEL_SWEPT_R} z {WHEEL_SWEPT_Z}")
            continue
        p = _first_intrusion(ob, SWEPT_Z[0], SWEPT_Z[1], in_swept)
        if p:
            raise ValueError(
                f"{ob.name}: geometry inside the chair swept volume at "
                f"({p.x:.2f}, {p.y:.2f}, {p.z:.2f}) - move it outside "
                f"r {SWEPT_R}, lanes |x| {SWEPT_LANE_X}, z {SWEPT_Z}")


# ---------------------------------------------------------------------------
# chairs (eyeball aid only: the runtime supplies the real ones)
# ---------------------------------------------------------------------------


def chairs(root, variant):
    """Two chairs ON THE LOOP: one on the straight lane, one halfway round the
    wheel. The loop runs +X lane (-Y) -> round the back -> -X lane (+Y)."""
    import importlib

    import lift_chair

    importlib.reload(lift_chair)
    proto = lift_chair.build_all()
    hub = Vector((0.0, WHEEL_Y, 0.0))
    out = []

    def place(ob, phi_deg=None, lane=None):
        if lane is not None:  # (x, y, yaw)
            x, y, yaw = lane
            fwd = Vector((-math.sin(yaw), math.cos(yaw), 0.0))
            grip = Vector((x, y, 0.0))
        else:
            phi = math.radians(phi_deg)
            grip = hub + Vector((math.cos(phi), math.sin(phi), 0.0)) * CABLE_X
            yaw = phi + math.pi
            fwd = Vector((-math.sin(yaw), math.cos(yaw), 0.0))
        org = grip + fwd * 0.35  # the grip is 0.35 behind the chair origin
        ob.location = (org.x, org.y, CHAIR_SEAT_Z)
        ob.rotation_euler = (0.0, 0.0, yaw)
        ob.parent = root

    lane_x = -CABLE_X if variant == "BASE" else CABLE_X
    lane_yaw = 0.0 if variant == "BASE" else math.pi
    for i, spec in enumerate(({"lane": (lane_x, 3.0, lane_yaw)}, {"phi_deg": -90.0})):
        ob = proto if i == 0 else proto.copy()
        if i:
            ob.data = proto.data
            bpy.context.scene.collection.objects.link(ob)
        ob.name = f"LIFT_STATION_{variant}_chair_{i}"
        place(ob, **spec)
        out.append(ob)
    return out


# ---------------------------------------------------------------------------
# assembly
# ---------------------------------------------------------------------------


def build_variant(variant, mats=None, location=(0.0, 0.0, 0.0), include_chairs=False):
    mats = mats or materials()
    pre = f"LIFT_STATION_{variant}"
    built = []
    for suffix, fn in (("shell", shell), ("sign", sign), ("wheel", None), ("ground", ground),
                       ("hut", hut), ("snow", snow)):
        b = Builder(mats)
        if suffix == "wheel":
            wheel(b)
        else:
            fn(b, variant)
        ob = b.build(f"{pre}_{suffix}")
        if suffix == "wheel":
            ob.location = (0.0, WHEEL_Y, CABLE_Z)
        elif suffix == "sign":
            ob.location = SIGN_PIVOT  # the node's own pivot: the centre of the plate
        built.append(ob)
    bpy.context.view_layer.update()
    assert_clear(built)
    root = parent_to(built, pre, location)
    if include_chairs:
        chairs(root, variant)
    return root


def build_all(mats=None, include_chairs=False):
    """Both terminals, as [BASE, TOP]. Materials are shared."""
    mats = mats or materials()
    return [build_variant(v, mats, include_chairs=include_chairs) for v in ("BASE", "TOP")]


if __name__ == "__main__":
    for st in build_all():
        print(st.name, sum(sum(len(p.vertices) - 2 for p in c.data.polygons) for c in st.children if c.type == "MESH"), "tris")
