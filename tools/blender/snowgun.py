"""Snow guns: the tripod, the tower and the mobile fan gun.

Modelled from the design sheet (front / back / left / right / top / three-
quarter for each of the three mounts). All three carry the SAME gun head — a
0.96 m fan in a yellow faceted drum, pitched 26° up — so the head is authored
once in head() and each mount supplies only its own pedestal and base.

Standalone, like snowcat.py: nothing here is wired into pinepeak_library.blend
or pinepeak-library.glb, and that build artefact is deliberately left alone.
`export_glb()` instead writes three standalone files to
public/assets/pinepeak/{tripod,tower,mobile}_gun.glb, so the guns are loadable
today without touching the shipping library. Folding them into it is a
deliberate later step: add build_all() to build_pinepeak_library.py and teach
extractPinePeakLibrary the TRIPOD_GUN / TOWER_GUN / MOBILE_GUN names — each
root is a parent_to group, the same shape as BOARD_RACK, so the collect() that
already exists reads it.

Frame of reference (Blender Z-up, metres, the frame props are authored in):
  * 1 unit = 1 m, calibrated against a 1.75 m rider and the 2.30 m LIFT_CHAIR
  * origin on the ground at the footprint centre, FRONT facing −Y — the prop
    convention (board_rack.py, village_buildings.py)
  * the head has its OWN frame: the drum lies along −Y, the origin is the
    pitch pivot, and every head part is authored flat and then tipped by
    HEAD_TILT. That is why the head is one object and the mount another — the
    head can be re-aimed at runtime without rebuilding the base.

Nominal envelope (W × H × L in Blender axes), all three carrying the same head:
  TRIPOD_GUN  2.67 × 2.92 × 2.52
  TOWER_GUN   2.96 × 5.57 × 2.56
  MOBILE_GUN  2.38 × 2.85 × 3.86 (drawbar out)

Run:  exec(open("tools/blender/snowgun.py").read()); build_all()
      blender -b -P tools/blender/snowgun.py     # prints a per-gun report
      ...; export_glb()                          # one GLB per gun
"""

import math
import os
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

# `blender -b -P` defines __file__, but a bridge that exec()s this source does
# not — fall back to the repo layout so the documented exec() really is enough
_HERE = globals().get("__file__") or os.path.join(
    os.environ.get("SNOWDOWN_ROOT", ""), "tools", "blender", "snowgun.py")
sys.path.insert(0, os.path.dirname(os.path.abspath(_HERE)))  # sibling prop_build

from prop_build import Builder, palette_materials, parent_to  # noqa: E402

# ---------------------------------------------------------------------------
# the shared head
# ---------------------------------------------------------------------------

HEAD_R = 0.480  # drum radius → 0.96 m across the water nozzles
HEAD_SEGS = 12  # the drum is visibly faceted in the sheet, not a smooth tube
HEAD_TILT = math.radians(26.0)

DRUM_Y = (-0.530, 0.700)  # the yellow shell — it starts BEHIND the fan chamber,
# because a drum that runs to the face ring caps the throat and the fan,
# which is the whole face, disappears inside it
TAIL_Y = (0.700, 0.930)  # the dark motor cap off the back
SHROUD_Y = (-0.970, -0.870)  # the dark face ring, proud of the drum
SHROUD_R = 0.485
THROAT_R = 0.355  # the bore the fan blows out of
CHAMBER_Y = -0.585  # the back wall of the fan chamber
FAN_Y = -0.750  # the fan plane, standing clear of the wall and the ring
NOZZLE_R = 0.425  # the ring of water nozzles on the face ring
NOZZLE_N = 16
NOZZLE_LEN = 0.055

BLADE_N = 10  # the fan: ten paddles round a hub
BLADE_PITCH = 0.52  # their scoop, in radians
HUB_R = 0.105

# the snow blanket: (along the drum, inner radius, half-angle in degrees,
# thickness). The arc is centred on the top and stays NARROW — the drum has to
# keep its yellow flanks showing either side of it, or the gun stops reading as
# a yellow machine with snow on it and becomes a white lump with a yellow end.
# The half-angle therefore peaks over the middle of the drum and tucks in again
# at the tail, so the blanket is a rounded drift rather than a flaring cone.
SNOW = [
    (-0.930, 0.470, 24.0, 0.042),  # a thin cap over the face ring, clear of the fan
    (-0.620, 0.472, 30.0, 0.060),
    (-0.260, 0.474, 36.0, 0.078),
    (0.100, 0.476, 41.0, 0.095),
    (0.450, 0.478, 44.0, 0.105),
    (0.720, 0.478, 44.0, 0.100),
    (0.960, 0.450, 40.0, 0.080),
]

# the yoke: the cradle the drum rocks in. Authored in the head's frame, so it
# pitches with the head — only the trunnion it hangs from stays in the world.
YOKE_TRUNNION_Z = -0.400  # the pivot boss, which sets every mount's height
YOKE_Y = 0.080  # the cradle sits behind the fan so it never masks the blades
YOKE_BAND_Y = (0.300, -0.100)  # the two clamp bands around the drum

BEACON_Y = 0.600  # the amber strobe, on top at the tail
BEACON_R = 0.065

# ---------------------------------------------------------------------------
# the tripod mount
# ---------------------------------------------------------------------------

TRIPOD_PIVOT_Z = 2.050
TRIPOD_TABLE_Z = (1.460, 1.620)  # the turntable the head swings on
TRIPOD_TABLE_R = 0.340
TRIPOD_POST_Z = (1.200, 1.460)
TRIPOD_POST_R = 0.200
TRIPOD_HUB_Z = (1.050, 1.250)  # the casting the three legs come off
TRIPOD_HUB = 0.230  # half-size, square

PUMP_CENTER = (0.0, 0.420, 0.920)  # the yellow pump cabinet, behind the column
PUMP_SIZE = (0.950, 0.700, 0.620)
PUMP_TOP = PUMP_CENTER[2] + PUMP_SIZE[2] / 2

LEG_N = 3
# one leg forward, two aft — the top view. The angles are the direction the leg
# RUNS in, measured so 0 is the nose, which is what `tripod` turns into a foot.
LEG_ANGLES = (0.0, 120.0, 240.0)
LEG_ROOT_R = 0.200
LEG_ROOT_Z = 1.120
LEG_FOOT_R = 1.300
LEG_FOOT_Z = 0.075  # the ankle block the strut lands on
STRUT_W = 0.125  # the square section, dark above and pale below
STRUT_SPLIT = 0.56  # where the strut changes material
PAD = (0.430, 0.250, 0.055)  # the foot plate

# ---------------------------------------------------------------------------
# the tower mount
# ---------------------------------------------------------------------------

TOWER_DECK_Z = 3.100  # the maintenance deck
TOWER_PIVOT_Z = 4.700
TOWER_TABLE_Z = (4.150, 4.310)
TOWER_TABLE_R = 0.360
TOWER_POST_Z = (TOWER_DECK_Z + 0.080, 4.150)
TOWER_POST = 0.310  # half-size, square

DECK_TOP = TOWER_DECK_Z + 0.080
DECK = (2.900, 2.500)  # x, y of the deck plate
RAIL_H = 0.980
RAIL_TOE = 0.120
RAIL_R = 0.032

MAST_Z = (0.620, TOWER_DECK_Z)  # the column
MAST_BOT = 0.330  # half-size at the foot
MAST_TOP = 0.250  # half-size at the head, so the mast tapers
PLINTH_Z = (0.000, 0.620)  # the concrete footing
PLINTH_BOT = 0.800
PLINTH_TOP = 0.640

CABINETS = ((-0.980, -0.300), (0.980, -0.300))  # the two pump cabinets
CABINET_SIZE = (0.700, 0.560, 0.780)
CABINET_TOP = DECK_TOP + CABINET_SIZE[2]

LADDER_X = 0.150
LADDER_Y = 0.330  # on the rear face of the mast
LADDER_W = 0.440
LADDER_Z = (0.780, TOWER_DECK_Z)
LADDER_RUNGS = 9

BRACE_Z = TOWER_DECK_Z - 1.250  # where the deck struts meet the mast
BRACES = ((-1.0, -1.0), (-1.0, 1.0), (1.0, -1.0), (1.0, 1.0))

# ---------------------------------------------------------------------------
# the mobile mount
# ---------------------------------------------------------------------------

MOBILE_PIVOT_Z = 1.980
MOBILE_TABLE_Z = (1.420, 1.580)
MOBILE_TABLE_R = 0.340
MOBILE_POST_Z = (1.100, 1.420)
MOBILE_POST = 0.240

HOPPER_CENTER = (0.0, 0.020, 0.840)
HOPPER_SIZE = (0.950, 1.350, 0.520)
HOPPER_TOP = HOPPER_CENTER[2] + HOPPER_SIZE[2] / 2

WHEEL_R = 0.400
WHEEL_W = 0.280
WHEEL_X = 0.950
WHEEL_Y = 0.100
AXLE_Z = WHEEL_R

FRAME_Z = (0.360, 0.580)  # the chassis beam, crossing AT the axle like a real
# road trailer: carried higher, the beam, the fender, the wheel and the jack
# pads all land in one column from the front and read as a stack of slabs
FRAME_Y = (-1.280, 1.480)
SPINE_X = 0.200  # half-width of the centre spine
RAIL_X = 0.1150  # half-width of the two side rails the wheels sit on
BUMPER_W = 1.900  # narrower than the track, so the wheels stay in shot
JACK = ((-1.000, -1.100), (1.000, -1.100), (-1.000, 1.220), (1.000, 1.220))
JACK_POST = 0.095
JACK_PAD = (0.380, 0.270, 0.050)
JACK_TOP = 0.560  # where the post hangs off the frame
JACK_PAD_Z = 0.028

TOW_Y = 2.320  # the drawbar, reaching out behind
TOW_Z = 0.470
TOW = (0.170, 0.130)

# ---------------------------------------------------------------------------
# materials — the library's housing yellow, its iron and galvanised steel, and
# a concrete and a grating tone the lift parts never needed
# ---------------------------------------------------------------------------

PALETTE = {
    "GUN_YELLOW": (0xE9A525, 0.55, 0.10),
    "GUN_YELLOW_D": (0xC28A16, 0.60, 0.10),  # louvres, recessed panels
    "GUN_DARK": (0x33383F, 0.55, 0.40),  # LIFT_DARK: frame, yoke, chassis
    "GUN_STEEL": (0x8B9199, 0.45, 0.35),  # LIFT_HOUSING: mast, railings, hubs
    "GUN_PALE": (0xB9BEC4, 0.60, 0.15),  # the pale lower leg struts
    "GUN_BLACK": (0x1A1D22, 0.55, 0.10),  # tyres, fan blades, the chamber
    "GUN_BRASS": (0xB08A3A, 0.40, 0.70),  # the water nozzles
    "GUN_ORANGE": (0xF06A1F, 0.60, 0.0),  # LIFT_ORANGE: the strobe, markers
    "GUN_RED": (0xD8382B, 0.55, 0.0),  # LIFT_SEAT_RED: the rear light bar
    "GUN_SNOW": (0xF2F6FB, 0.85, 0.0),  # LIFT_SNOW
    "GUN_CONCRETE": (0x9AA0A6, 0.90, 0.0),  # the tower footing
    "GUN_GRATE": (0x5A6169, 0.60, 0.30),  # the deck grating
}


def materials():
    return palette_materials(PALETTE)


# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------


class Frame:
    """A rigid local frame: author a part flat, get it into the world.

    The head pitches, so its parts are built in a frame where the drum lies
    along −Y and the origin is the pivot, then pushed through one matrix. Box
    rotations compose the same way, so a call site never has to know the tilt.
    """

    def __init__(self, builder, matrix):
        self.b = builder
        self.m = matrix
        # Builder.box COMPOSES its `rot` onto a translation of the centre, so
        # what it needs from us is the rotation alone — handing it the full
        # matrix would apply the pivot's offset to the centre a second time
        self.r = matrix.to_3x3().to_4x4()

    def point(self, p):
        return self.m @ Vector(p)

    def box(self, mat, center, size, rot=None, bevel=0.0):
        self.b.box(mat, self.point(center), size,
                   rot=None if rot is None else self.r @ rot, bevel=bevel)

    def cyl(self, mat, a, c, radius, segs=8):
        self.b.cyl(mat, self.point(a), self.point(c), radius, segs)

    def tube(self, mat, pts, radius, segs=8):
        self.b.tube(mat, [self.point(p) for p in pts], radius, segs)

    def loft(self, mat, build):
        """Run a local-frame callback, then transform everything it created.

        `build(bm, made)` must append every vert it creates to `made` — the
        verts are what gets transformed, and they are exactly the ones the op
        returned, which is the only safe way to identify new geometry.
        """
        made = []

        def run(bm):
            build(bm, made)
            if made:
                bmesh.ops.transform(bm, matrix=self.m, verts=made)

        self.b.loft(mat, run)


def head_matrix(pivot_z, y=0.0, x=0.0, tilt=HEAD_TILT):
    """Where the head's local frame sits in the world, nose up by `tilt`."""
    return (Matrix.Translation(Vector((x, y, pivot_z)))
            @ Matrix.Rotation(-tilt, 4, "X"))


def ring(fr, mat, center, r_out, r_in, depth, segs=12):
    """A flat annulus with thickness, axis along the frame's Y: the face ring
    round the fan, the clamp bands on the drum, a flange."""
    cy = center[1]
    y0, y1 = cy - depth / 2, cy + depth / 2

    def build(bm, made):
        for k in range(segs):
            a = k / segs * math.tau
            ca, sa = math.cos(a), math.sin(a)
            made.extend([
                bm.verts.new((ca * r_out, y0, sa * r_out)),
                bm.verts.new((ca * r_out, y1, sa * r_out)),
                bm.verts.new((ca * r_in, y1, sa * r_in)),
                bm.verts.new((ca * r_in, y0, sa * r_in)),
            ])
        for k in range(segs):
            a = made[k * 4:k * 4 + 4]
            c = made[((k + 1) % segs) * 4:((k + 1) % segs) * 4 + 4]
            for f in range(4):
                g = (f + 1) % 4
                bm.faces.new((a[f], a[g], c[g], c[f]))
        bm.faces.new(made[:4])
        bm.faces.new(made[-4:][::-1])

    fr.loft(mat, build)


def crescent(r_out, r_in, a0, a1, cy, cz, segs=8):
    """Closed outline of an arc band in the (y, z) plane — a wheel fender."""
    pts = []
    for k in range(segs + 1):
        a = a0 + (a1 - a0) * k / segs
        pts.append((cy + math.cos(a) * r_out, cz + math.sin(a) * r_out))
    for k in range(segs, -1, -1):
        a = a0 + (a1 - a0) * k / segs
        pts.append((cy + math.cos(a) * r_in, cz + math.sin(a) * r_in))
    return pts


def beam(b, mat, a, c, w, h=None):
    """A rectangular beam between two points, square to its own run.

    `to_track_quat` is the same trick Builder.cyl uses: it lays the length on
    Z and squares the section across it, so the beam lands on BOTH its ends
    however it is aimed. A plain atan2 about X only works while the run stays
    in one plane — used for the tripod legs and the tower struts, both of which
    splay in X as well as Y, that silently leaves them floating off their hub.
    """
    a, c = Vector(a), Vector(c)
    d = c - a
    b.box(mat, (a + c) / 2, (w, h or w, d.length), d.to_track_quat("Z", "Y").to_matrix().to_4x4())


def railing(b, mat, a, c, height=RAIL_H):
    """A railing run: posts, a top rail, a mid rail and a toe board."""
    a, c = Vector(a), Vector(c)
    d = c - a
    n = max(2, int(round(d.length / 0.780)) + 1)
    for k in range(n):
        p = a + d * (k / (n - 1))
        b.cyl(mat, p, p + Vector((0, 0, height)), RAIL_R, 6)
    for z in (height, height * 0.52):
        b.cyl(mat, a + Vector((0, 0, z)), c + Vector((0, 0, z)), RAIL_R * 0.90, 6)
    mid = (a + c) / 2 + Vector((0, 0, RAIL_TOE / 2))
    b.box(mat, mid, (d.length, 0.045, RAIL_TOE), Matrix.Rotation(math.atan2(d.y, d.x), 4, "Z"))


def turntable(b, z0, z1, r):
    """The collar the head swings on: a dark drum ringed with yellow quadrants."""
    dark, yellow, steel = "GUN_DARK", "GUN_YELLOW", "GUN_STEEL"
    b.cyl(dark, (0, 0, z0), (0, 0, z1), r, 12)
    for k in range(4):
        a = math.radians(45 + 90 * k)
        b.box(yellow, (math.cos(a) * r, math.sin(a) * r, (z0 + z1) / 2),
              (0.16, 0.10, z1 - z0 - 0.10), Matrix.Rotation(a, 4, "Z"), bevel=0.02)
    b.cyl(steel, (0, 0, z1), (0, 0, z1 + 0.045), r * 0.55, 10)
    for k in range(8):  # the bolt circle, so the collar reads as a machine joint
        a = k / 8 * math.tau
        b.cyl(steel, (math.cos(a) * (r - 0.045), math.sin(a) * (r - 0.045), z1),
              (math.cos(a) * (r - 0.045), math.sin(a) * (r - 0.045), z1 + 0.030), 0.018, 6)


def tilt_ram(b, pivot_z, table_top, r=0.070):
    """The hydraulic ram that pitches the head, from the mount up to the yoke.

    It lives in the MOUNT, not the head: it is the one part that spans the
    joint, and the joint is exactly what the head's own frame must not own —
    build it in the head frame and it tilts with the head it is supposed to move.
    """
    dark, steel = "GUN_DARK", "GUN_STEEL"
    a = Vector((0.300, 0.120, table_top - 0.030))
    c = Vector((0.430, 0.055, pivot_z - 0.030))
    mid = a.lerp(c, 0.58)
    b.cyl(dark, a, mid, r, 10)  # the barrel
    b.cyl(steel, mid, c, r * 0.55, 8)  # the rod, sliding out of it
    for end in (a, c):  # the clevis pins at both ends
        b.box(dark, end, (r * 2.1, r * 1.5, r * 1.5), bevel=0.015)


# ---------------------------------------------------------------------------
# the head — shared by all three mounts
# ---------------------------------------------------------------------------


def drum(fr):
    """The yellow faceted shell, the dark motor cap and its cooling grille."""
    yellow, dark, black, steel = "GUN_YELLOW", "GUN_DARK", "GUN_BLACK", "GUN_STEEL"
    fr.cyl(yellow, (0, DRUM_Y[0], 0), (0, DRUM_Y[1], 0), HEAD_R, HEAD_SEGS)
    # the collar where the shell steps down to meet the throat. Without it the
    # dark face ring reads as stuck onto a plain tube; with it the nose has the
    # two-step break the sheet draws.
    ring(fr, yellow, (0, DRUM_Y[0] - 0.030), HEAD_R + 0.022, THROAT_R + 0.030, 0.060, HEAD_SEGS)
    fr.cyl(dark, (0, TAIL_Y[0], 0), (0, TAIL_Y[1], 0), HEAD_R, HEAD_SEGS)

    # the grille on the back: concentric rings and radial spokes read as a mesh
    # at game distance, and cost a handful of faces instead of a wire cage
    fr.cyl(black, (0, TAIL_Y[1] - 0.06, 0), (0, TAIL_Y[1] + 0.005, 0), HEAD_R * 0.88, HEAD_SEGS)
    for r in (0.150, 0.270, 0.390):
        ring(fr, dark, (0, TAIL_Y[1] + 0.020), r + 0.022, r, 0.045, HEAD_SEGS)
    for k in range(12):  # twelve, not eight: eight leaves visible gaps at the rim
        a = k / 12 * math.tau
        fr.box(dark, (math.sin(a) * 0.240, TAIL_Y[1] + 0.020, math.cos(a) * 0.240),
               (0.036, 0.045, 0.340), Matrix.Rotation(a, 4, "Y"))
    fr.cyl(steel, (0, TAIL_Y[1] + 0.005, 0), (0, TAIL_Y[1] + 0.045, 0), 0.070, 8)
    # the water inlet, low on the cap, so the machine has somewhere to be fed
    fr.cyl(steel, (0.230, TAIL_Y[1] - 0.020, -0.190), (0.230, TAIL_Y[1] + 0.090, -0.190), 0.052, 8)
    fr.cyl(dark, (0.230, TAIL_Y[1] + 0.090, -0.190), (0.230, TAIL_Y[1] + 0.130, -0.190), 0.062, 8)


def fan(fr):
    """The face ring, its ring of water nozzles, and the fan inside."""
    dark, black, steel, brass = "GUN_DARK", "GUN_BLACK", "GUN_STEEL", "GUN_BRASS"
    ring(fr, dark, (0, sum(SHROUD_Y) / 2), SHROUD_R, THROAT_R, SHROUD_Y[1] - SHROUD_Y[0], HEAD_SEGS)
    # the chamber is a back wall plus a bore, NOT a solid: fill the throat and
    # the fan disappears inside it, which is the one thing the face is for
    fr.cyl(black, (0, CHAMBER_Y, 0), (0, CHAMBER_Y + 0.055, 0), THROAT_R, HEAD_SEGS)
    ring(fr, black, (0, (CHAMBER_Y + SHROUD_Y[1]) / 2), THROAT_R, THROAT_R - 0.045,
         SHROUD_Y[1] - CHAMBER_Y - 0.055, HEAD_SEGS)

    # the water ring: a brass band the nozzles sit on, then each nozzle as a hex
    # collar with a dark tip. Bare studs read as rivets; a band plus a body
    # reads as the manifold it is.
    ring(fr, brass, (0, SHROUD_Y[0] + 0.010), NOZZLE_R + 0.052, NOZZLE_R - 0.052, 0.018, 24)
    for k in range(NOZZLE_N):
        a = k / NOZZLE_N * math.tau
        x, z = math.sin(a) * NOZZLE_R, math.cos(a) * NOZZLE_R
        fr.cyl(brass, (x, SHROUD_Y[0], z), (x, SHROUD_Y[0] - 0.024, z), 0.034, 6)
        fr.cyl(dark, (x, SHROUD_Y[0] - 0.024, z), (x, SHROUD_Y[0] - NOZZLE_LEN, z), 0.021, 6)

    # the hub with its nose cap, then the paddles in two chords — wide at the
    # root where they carry the load, narrow at the tip — which is what makes a
    # blade read as a blade instead of as a stick. Each one's frame is radial x
    # axial, pitched about its own normal.
    fr.cyl(steel, (0, FAN_Y - 0.10, 0), (0, FAN_Y + 0.06, 0), HUB_R, 10)
    fr.cyl(steel, (0, FAN_Y + 0.06, 0), (0, FAN_Y + 0.135, 0), HUB_R * 0.55, 8)
    fr.cyl(dark, (0, FAN_Y + 0.135, 0), (0, FAN_Y + 0.165, 0), HUB_R * 0.34, 8)
    r_mid = (HUB_R + THROAT_R) / 2
    for k in range(BLADE_N):
        a = k / BLADE_N * math.tau
        u = Vector((math.sin(a), 0.0, math.cos(a)))  # radial
        w = Vector((0.0, 1.0, 0.0))  # along the drum
        v = u.cross(w)  # the blade's own normal
        rot = Matrix((u, w, v)).transposed().to_4x4() @ Matrix.Rotation(BLADE_PITCH, 4, "Z")
        fr.box(black, u * ((HUB_R + r_mid) / 2) + Vector((0, FAN_Y, 0)),
               (r_mid - HUB_R, 0.200, 0.046), rot, bevel=0.012)
        fr.box(black, u * ((r_mid + THROAT_R) / 2) + Vector((0, FAN_Y, 0)),
               (THROAT_R - r_mid, 0.148, 0.040), rot, bevel=0.012)


def snow_blanket(fr):
    """The cap of settled snow lying along the drum, thicker toward the tail.

    The crest is deliberately NOT a revolve: it wanders off centre, the
    thickness swells and ebbs station to station, and the arc carries three
    shallow lobes. Irregularity has to live in the shell itself — lumps stacked
    on a smooth blanket read as separate blobs, not as drift.
    """
    def build(bm, made):
        rings = []
        for j, (y, r, a_deg, t) in enumerate(SNOW):
            a = math.radians(a_deg)
            half = 8
            lean = 0.032 * math.sin(j * 2.1 + 0.7)  # the crest wanders
            swell = 1.0 + 0.11 * math.sin(j * 1.7 - 0.4)  # the depth ebbs and flows
            pts = []
            for k in range(half + 1):  # the outer edge, left shoulder over the top
                th = -a + 2 * a * k / half
                rr = (r + t * swell) * (1.0 + 0.05 * math.sin(th * 3.0 + j))
                pts.append((math.sin(th) * rr + lean, y, math.cos(th) * rr))
            for k in range(half, -1, -1):  # and back along the inner edge
                th = -a + 2 * a * k / half
                pts.append((math.sin(th) * r, y, math.cos(th) * r))
            rings.append([bm.verts.new(p) for p in pts])
            made.extend(rings[-1])
        for i in range(len(rings) - 1):
            a, c = rings[i], rings[i + 1]
            for k in range(len(a)):
                k2 = (k + 1) % len(a)
                bm.faces.new((a[k], a[k2], c[k2], c[k]))
        bm.faces.new(rings[0])
        bm.faces.new(rings[-1][::-1])

    fr.loft("GUN_SNOW", build)
    # the drift that has slumped off the tail, so the blanket does not stop at
    # a crisp cut where the motor cap begins
    fr.b.lump("GUN_SNOW", fr.point((0, 0.860, 0.210)), (0.780, 0.340, 0.420), subdivisions=2)


def yoke(fr):
    """The cradle the drum rocks in: a saddle, two arms and two clamp bands."""
    dark, steel = "GUN_DARK", "GUN_STEEL"
    z = YOKE_TRUNNION_Z
    fr.box(dark, (0, YOKE_Y, z + 0.100), (0.900, 0.780, 0.200), bevel=0.055)
    fr.box(dark, (0, YOKE_Y, z + 0.300), (0.980, 0.600, 0.150), bevel=0.045)
    for sx in (-1, 1):  # the arms, splayed a touch so it reads as a cradle
        fr.box(dark, (sx * 0.445, YOKE_Y, z + 0.340), (0.150, 0.520, 0.560),
               Matrix.Rotation(sx * math.radians(7.0), 4, "Z"), bevel=0.05)
        # a gusset fillet where each arm meets the saddle — the joint the eye
        # expects to find on anything carrying this much weight
        fr.box(dark, (sx * 0.360, YOKE_Y, z + 0.185), (0.170, 0.480, 0.240), bevel=0.04)
    for y in YOKE_BAND_Y:  # the straps that actually hold the drum
        ring(fr, dark, (0, y), HEAD_R + 0.030, HEAD_R - 0.010, 0.110, HEAD_SEGS)
        for k in range(6):  # the clamp bolts, so the band reads as a clamp
            a = k / 6 * math.tau + 0.26
            fr.cyl(steel, (math.sin(a) * (HEAD_R + 0.032), y, math.cos(a) * (HEAD_R + 0.032)),
                   (math.sin(a) * (HEAD_R + 0.050), y, math.cos(a) * (HEAD_R + 0.050)), 0.024, 6)
    fr.cyl(steel, (-0.250, YOKE_Y, z), (0.250, YOKE_Y, z), 0.125, 10)  # the trunnion
    fr.b.lump("GUN_SNOW", fr.point((0, YOKE_Y, z + 0.212)), (0.840, 0.600, 0.100))


def beacon(fr):
    """The amber strobe on top at the tail — the one thing that says 'working'.

    It stands clear of the blanket rather than off the bare drum, or the snow
    that is supposed to be lying over the tail swallows it.
    """
    dark, orange = "GUN_DARK", "GUN_ORANGE"
    z = HEAD_R + 0.120
    fr.box(dark, (0, BEACON_Y, HEAD_R - 0.030), (0.190, 0.190, 0.055), bevel=0.02)  # the base plate
    fr.cyl(dark, (0, BEACON_Y, HEAD_R - 0.060), (0, BEACON_Y, z), 0.038, 8)
    fr.cyl(orange, (0, BEACON_Y, z), (0, BEACON_Y, z + 0.100), BEACON_R, 8)
    fr.cyl(dark, (0, BEACON_Y, z + 0.100), (0, BEACON_Y, z + 0.130), BEACON_R * 0.7, 8)


def head(b, pivot_z, y=0.0, x=0.0):
    """The whole gun head, in one bmesh: drum, fan, snow, yoke and strobe."""
    fr = Frame(b, head_matrix(pivot_z, y=y, x=x))
    drum(fr)
    fan(fr)
    yoke(fr)
    beacon(fr)
    snow_blanket(fr)
    return fr


# ---------------------------------------------------------------------------
# the tripod mount
# ---------------------------------------------------------------------------


def tripod(b):
    """A pump cabinet on a column, carried by three splayed legs on foot pads.

    The legs are the silhouette: a tripod gun reads as three long struts off a
    small hub, so they are built as beams (not tubes) and split in two
    materials where the snow line would sit.
    """
    dark, pale, yellow, steel, snow, black = (
        "GUN_DARK", "GUN_PALE", "GUN_YELLOW", "GUN_STEEL", "GUN_SNOW", "GUN_BLACK")

    # the pedestal: post, turntable, and the leg hub under it
    b.cyl(dark, (0, 0, TRIPOD_POST_Z[0]), (0, 0, TRIPOD_POST_Z[1]), TRIPOD_POST_R, 10)
    turntable(b, *TRIPOD_TABLE_Z, TRIPOD_TABLE_R)
    tilt_ram(b, TRIPOD_PIVOT_Z, TRIPOD_TABLE_Z[1])
    b.box(dark, (0, 0, (TRIPOD_HUB_Z[0] + TRIPOD_HUB_Z[1]) / 2),
          (TRIPOD_HUB * 2, TRIPOD_HUB * 2, TRIPOD_HUB_Z[1] - TRIPOD_HUB_Z[0]), bevel=0.05)

    # the pump cabinet, behind the column, with its louvre panel and a knob
    cx, cy, cz = PUMP_CENTER
    b.box(yellow, PUMP_CENTER, PUMP_SIZE, bevel=0.055)
    b.box("GUN_YELLOW_D", (cx, cy - PUMP_SIZE[1] / 2 - 0.012, cz - 0.05),
          (PUMP_SIZE[0] * 0.72, 0.03, PUMP_SIZE[2] * 0.58))
    for k in range(4):  # louvres cut into that panel
        b.box(black, (cx, cy - PUMP_SIZE[1] / 2 - 0.035, cz - 0.20 + k * 0.10),
              (PUMP_SIZE[0] * 0.60, 0.02, 0.038))
    b.cyl(black, (cx + 0.36, cy - PUMP_SIZE[1] / 2, cz + 0.10),
          (cx + 0.36, cy - PUMP_SIZE[1] / 2 - 0.10, cz + 0.10), 0.070, 8)  # the drain knob
    b.box(dark, (cx, cy, PUMP_TOP + 0.030), (PUMP_SIZE[0] * 1.02, PUMP_SIZE[1] * 1.04, 0.060),
          bevel=0.02)  # the lid, overhanging so water sheds off it
    b.box(dark, (cx, cy, PUMP_TOP + 0.075), (0.300, 0.090, 0.090), bevel=0.025)  # the carry handle
    b.cyl(steel, (cx - PUMP_SIZE[0] / 2 - 0.020, cy, cz + 0.14),
          (cx - PUMP_SIZE[0] / 2 - 0.020, cy, cz + 0.14 + 0.075), 0.075, 10)  # the vent fan
    # the riser: cabinet up into the turntable, so the two are visibly one plant
    b.cyl(steel, (cx, cy, PUMP_TOP + 0.020), (0, cy - 0.02, TRIPOD_TABLE_Z[0] + 0.02), 0.075, 10)
    b.lump(snow, (cx, cy - 0.10, PUMP_TOP + 0.075), (0.760, 0.540, 0.110), subdivisions=2)

    # three legs: a dark upper strut, a pale lower one, an ankle and a pad
    for deg in LEG_ANGLES:
        a = math.radians(deg)
        dx, dy = math.sin(a), -math.cos(a)  # front leg points at −Y
        root = Vector((dx * LEG_ROOT_R, dy * LEG_ROOT_R, LEG_ROOT_Z))
        foot = Vector((dx * LEG_FOOT_R, dy * LEG_FOOT_R, LEG_FOOT_Z))
        mid = root.lerp(foot, STRUT_SPLIT)
        beam(b, dark, root, mid, STRUT_W, STRUT_W)
        beam(b, pale, mid, foot, STRUT_W * 0.94, STRUT_W * 0.94)
        b.box(dark, mid, (STRUT_W * 1.45, STRUT_W * 1.45, STRUT_W * 1.25),
              Matrix.Rotation(a, 4, "Z"), bevel=0.025)  # the elbow joint
        # a gusset plate back to the hub, so the strut visibly lands on something
        beam(b, dark, (dx * LEG_ROOT_R * 0.4, dy * LEG_ROOT_R * 0.4, LEG_ROOT_Z + 0.09),
             (dx * (LEG_ROOT_R + 0.42), dy * (LEG_ROOT_R + 0.42), LEG_ROOT_Z - 0.05),
             STRUT_W * 1.5, 0.035)
        b.box(dark, foot, (0.160, 0.135, 0.115), bevel=0.03)  # the ankle block
        rot = Matrix.Rotation(a, 4, "Z")
        b.box(dark, (foot.x, foot.y, PAD[2] / 2), PAD, rot, bevel=0.02)
        b.box(steel, (foot.x, foot.y, PAD[2] + 0.014), (PAD[0] * 0.42, PAD[1] * 0.46, 0.028), rot)
        b.lump(snow, (foot.x, foot.y, PAD[2] + 0.035), (PAD[0] * 0.86, PAD[1] * 0.74, 0.070))

    # the water hose, drooping off the drum down to the cabinet. It hangs to
    # one SIDE of the column: run down the centreline it is buried in the post
    # and the loop the sheet draws disappears.
    b.tube(black, [
        (0.300, -0.300, 1.450), (0.345, -0.450, 1.100), (0.360, -0.300, 0.800),
        (0.305, -0.100, 0.820), (0.260, 0.160, 1.050),
    ], 0.042, 6)


# ---------------------------------------------------------------------------
# the tower mount
# ---------------------------------------------------------------------------


def tower(b):
    """A concrete footing, a tapered mast, a railed deck with two pump
    cabinets, and the gun on a pedestal above it."""
    dark, steel, grate, yellow, snow, concrete, orange = (
        "GUN_DARK", "GUN_STEEL", "GUN_GRATE", "GUN_YELLOW", "GUN_SNOW", "GUN_CONCRETE",
        "GUN_ORANGE")
    z0, z1 = MAST_Z

    # the footing, a tapered block, snow settled on its shoulders
    b.extrude_profile(concrete, [
        (PLINTH_BOT, PLINTH_Z[0]), (PLINTH_BOT, PLINTH_Z[1] - 0.10),
        (PLINTH_TOP, PLINTH_Z[1]), (-PLINTH_TOP, PLINTH_Z[1]),
        (-PLINTH_BOT, PLINTH_Z[1] - 0.10), (-PLINTH_BOT, PLINTH_Z[0]),
    ], 0.0, PLINTH_BOT, bevel=0.05)
    b.lump(snow, (0, 0, PLINTH_Z[1] + 0.02), (2 * PLINTH_BOT * 0.92, 2 * PLINTH_BOT * 0.92, 0.22),
           subdivisions=2)

    # the mast: one lofted square section from the footing to the deck, so it
    # tapers and is genuinely continuous rather than a stack of boxes
    def build(bm):
        steps = 6
        rings = []
        for k in range(steps + 1):
            t = k / steps
            z = z0 + (z1 - z0) * t
            s = MAST_BOT + (MAST_TOP - MAST_BOT) * t
            corners = [(sx * s, sy * s) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
            rings.append([bm.verts.new((cx, cy, z)) for cx, cy in corners])
        for k in range(steps):
            a, c = rings[k], rings[k + 1]
            for i in range(4):
                j = (i + 1) % 4
                bm.faces.new((a[i], a[j], c[j], c[i]))
        bm.faces.new(rings[0][::-1])
        bm.faces.new(rings[-1])

    b.loft(steel, build)
    for z in (1.650, 2.900):  # the bolted flange collars
        b.box(dark, (0, 0, z), (2 * MAST_BOT + 0.10, 2 * MAST_BOT + 0.10, 0.090), bevel=0.02)
        b.lump(snow, (0, 0, z + 0.075), (2 * MAST_BOT + 0.16, 2 * MAST_BOT + 0.16, 0.075))

    # the deck: a plate with grating ribs, on a perimeter frame
    b.box(grate, (0, 0, TOWER_DECK_Z + 0.040), (DECK[0], DECK[1], 0.080))
    for k in range(11):  # the ribs, so it reads as grating and not a slab
        y = -DECK[1] / 2 + 0.14 + k * (DECK[1] - 0.28) / 10
        b.box(dark, (0, y, TOWER_DECK_Z + 0.086), (DECK[0] - 0.10, 0.055, 0.030))
    for sx in (-1, 1):
        b.box(dark, (sx * (DECK[0] / 2 - 0.06), 0, TOWER_DECK_Z + 0.020), (0.140, DECK[1], 0.120))
    for sy in (-1, 1):
        b.box(dark, (0, sy * (DECK[1] / 2 - 0.06), TOWER_DECK_Z + 0.020), (DECK[0], 0.140, 0.120))
    for sy in (-1, 1):  # snow drifted against the windward and lee deck edges
        b.lump(snow, (0, sy * (DECK[1] / 2 - 0.10), TOWER_DECK_Z + 0.105),
               (DECK[0] * 0.86, 0.220, 0.085))

    # the front spreader beam the sheet hangs off the deck edge — it carries the
    # hook when the gun is lifted, and it breaks up what is otherwise a rectangle
    hx, hy = DECK[0] / 2, DECK[1] / 2
    b.box(dark, (0, -hy + 0.13, DECK_TOP + 0.380), (DECK[0] - 0.34, 0.130, 0.150), bevel=0.03)
    for sx in (-1, 1):  # its two hangers, up from the deck
        b.cyl(dark, (sx * (DECK[0] / 2 - 0.34), -hy + 0.13, DECK_TOP),
              (sx * (DECK[0] / 2 - 0.34), -hy + 0.13, DECK_TOP + 0.360), 0.045, 6)
    b.lump(snow, (0, -hy + 0.13, DECK_TOP + 0.470), (DECK[0] * 0.78, 0.150, 0.070))

    # railings on all four sides, and the four struts down to the mast
    for sy in (-1, 1):
        railing(b, steel, (-hx, sy * hy, DECK_TOP), (hx, sy * hy, DECK_TOP))
    for sx in (-1, 1):
        railing(b, steel, (sx * hx, -hy, DECK_TOP), (sx * hx, hy, DECK_TOP))
    for bx, by in BRACES:
        beam(b, dark, (0, 0, BRACE_Z), (bx * (DECK[0] / 2 - 0.30), by * (DECK[1] / 2 - 0.30), DECK_TOP - 0.06),
              0.130, 0.130)

    # the two pump cabinets, and the ladder up the rear of the mast
    for cx, cy in CABINETS:
        b.box(yellow, (cx, cy, DECK_TOP + CABINET_SIZE[2] / 2), CABINET_SIZE, bevel=0.045)
        b.box(dark, (cx, cy - CABINET_SIZE[1] / 2 - 0.012, DECK_TOP + 0.420),
              (CABINET_SIZE[0] * 0.70, 0.030, 0.300))
        b.box(steel, (cx, cy - CABINET_SIZE[1] / 2 - 0.030, DECK_TOP + 0.470), (0.090, 0.020, 0.060))
        # the control face: a dark panel with a lamp, next to the door handle
        b.box("GUN_YELLOW_D", (cx, cy - CABINET_SIZE[1] / 2 - 0.012, DECK_TOP + 0.150),
              (CABINET_SIZE[0] * 0.52, 0.030, 0.170))
        b.cyl(orange, (cx - CABINET_SIZE[0] * 0.16, cy - CABINET_SIZE[1] / 2 - 0.035,
                       DECK_TOP + 0.150), (cx - CABINET_SIZE[0] * 0.16, cy - CABINET_SIZE[1] / 2 - 0.055,
                                           DECK_TOP + 0.150), 0.030, 8)
        b.box(dark, (cx, cy, CABINET_TOP + 0.035), (CABINET_SIZE[0] * 0.92, CABINET_SIZE[1] * 0.88, 0.070))
        # conduit off the back and down the mast, so the power visibly arrives.
        # It has to hug the mast's rear face (y just outside MAST_BOT): pushed
        # out to the cabinet's own x it hangs in the air beside the column.
        b.tube(steel, [
            (cx, cy + CABINET_SIZE[1] / 2 + 0.02, DECK_TOP + 0.30),
            (cx * 0.30, 0.360, DECK_TOP - 0.16),
            (0.060, 0.360, TOWER_DECK_Z - 0.55),
            (0.060, 0.360, 1.150), (0.100, 0.320, 0.780),
        ], 0.032, 6)
        b.lump(snow, (cx, cy, CABINET_TOP + 0.075),
               (CABINET_SIZE[0] * 0.94, CABINET_SIZE[1] * 0.90, 0.130), subdivisions=2)
    b.cyl(steel, (LADDER_X - LADDER_W / 2, LADDER_Y, LADDER_Z[0]),
          (LADDER_X - LADDER_W / 2, LADDER_Y, LADDER_Z[1]), 0.030, 6)
    b.cyl(steel, (LADDER_X + LADDER_W / 2, LADDER_Y, LADDER_Z[0]),
          (LADDER_X + LADDER_W / 2, LADDER_Y, LADDER_Z[1]), 0.030, 6)
    for k in range(LADDER_RUNGS):
        z = LADDER_Z[0] + (LADDER_Z[1] - LADDER_Z[0]) * (k + 0.5) / LADDER_RUNGS
        b.cyl(steel, (LADDER_X - LADDER_W / 2, LADDER_Y, z), (LADDER_X + LADDER_W / 2, LADDER_Y, z),
              0.022, 6)

    # the pedestal the head stands on
    b.box(dark, (0, 0, (TOWER_POST_Z[0] + TOWER_POST_Z[1]) / 2),
          (TOWER_POST * 2, TOWER_POST * 2, TOWER_POST_Z[1] - TOWER_POST_Z[0]), bevel=0.05)
    turntable(b, *TOWER_TABLE_Z, TOWER_TABLE_R)
    tilt_ram(b, TOWER_PIVOT_Z, TOWER_TABLE_Z[1])
    # a handrail gate where the ladder arrives, so the deck reads as entered
    railing(b, steel, (LADDER_X - LADDER_W, LADDER_Y - 0.02, DECK_TOP),
            (LADDER_X + LADDER_W, LADDER_Y - 0.02, DECK_TOP), RAIL_H * 0.72)


# ---------------------------------------------------------------------------
# the mobile mount
# ---------------------------------------------------------------------------


def mobile(b):
    """A road trailer: chassis on two wheels, four outriggers, a drawbar."""
    dark, steel, yellow, snow, black, orange, red = (
        "GUN_DARK", "GUN_STEEL", "GUN_YELLOW", "GUN_SNOW", "GUN_BLACK", "GUN_ORANGE", "GUN_RED")
    cx, cy, cz = HOPPER_CENTER

    # the chassis: a centre spine, two side rails, and the bumper end beams
    b.box(dark, (0, (FRAME_Y[0] + FRAME_Y[1]) / 2, sum(FRAME_Z) / 2),
          (SPINE_X * 2, FRAME_Y[1] - FRAME_Y[0], FRAME_Z[1] - FRAME_Z[0]), bevel=0.04)
    for sx in (-1, 1):  # the rails the wheels hang on
        b.box(dark, (sx * RAIL_X, 0.060, sum(FRAME_Z) / 2),
              (0.170, FRAME_Y[1] - 0.620, FRAME_Z[1] - FRAME_Z[0]), bevel=0.03)
        b.box(dark, (sx * RAIL_X, WHEEL_Y, AXLE_Z), (0.230, WHEEL_W + 0.160, 0.190), bevel=0.03)
    b.box(dark, (0, FRAME_Y[0] + 0.070, sum(FRAME_Z) / 2), (BUMPER_W, 0.220, FRAME_Z[1] - FRAME_Z[0]),
          bevel=0.05)

    # the yellow hopper, with the dark trapezoid recess the sheet cuts into its
    # nose — extruded, not a stuck-on panel, so the recess has real depth
    b.box(yellow, HOPPER_CENTER, HOPPER_SIZE, bevel=0.060)
    b.extrude_profile("GUN_YELLOW_D", [
        (-HOPPER_SIZE[0] * 0.30, cz - HOPPER_SIZE[2] / 2 + 0.04),
        (HOPPER_SIZE[0] * 0.30, cz - HOPPER_SIZE[2] / 2 + 0.04),
        (HOPPER_SIZE[0] * 0.18, cz + 0.02),
        (-HOPPER_SIZE[0] * 0.18, cz + 0.02),
    ], cy - HOPPER_SIZE[1] / 2 - 0.005, 0.020, axis="Y")
    for sx in (-1, 1):  # louvres on both flanks, where the pump sits
        b.box("GUN_YELLOW_D", (sx * (HOPPER_SIZE[0] / 2 + 0.012), cy + 0.240, cz),
              (0.030, 0.360, HOPPER_SIZE[2] * 0.60))
        for k in range(4):
            b.box(black, (sx * (HOPPER_SIZE[0] / 2 + 0.030), cy + 0.240, cz - 0.115 + k * 0.078),
                  (0.020, 0.320, 0.030))
    b.cyl(steel, (cx + HOPPER_SIZE[0] * 0.28, cy - 0.18, HOPPER_TOP),
          (cx + HOPPER_SIZE[0] * 0.28, cy - 0.18, HOPPER_TOP + 0.045), 0.062, 10)  # the filler cap
    b.cyl(dark, (cx + HOPPER_SIZE[0] * 0.28, cy - 0.18, HOPPER_TOP + 0.045),
          (cx + HOPPER_SIZE[0] * 0.28, cy - 0.18, HOPPER_TOP + 0.065), 0.034, 8)
    b.lump(snow, (cx, cy - 0.05, HOPPER_TOP + 0.030), (0.900, 1.180, 0.170), subdivisions=2)

    # wheels: a tyre, a dished hub, and a fender over the top
    for sx in (-1, 1):
        x = sx * WHEEL_X
        b.cyl(black, (x - WHEEL_W / 2, WHEEL_Y, AXLE_Z), (x + WHEEL_W / 2, WHEEL_Y, AXLE_Z),
              WHEEL_R, 14)
        for face in (-1, 1):  # the hub, proud of both faces, with its bolts
            fx = x + face * (WHEEL_W / 2 + 0.010)
            b.cyl(steel, (fx, WHEEL_Y, AXLE_Z), (fx + face * 0.040, WHEEL_Y, AXLE_Z), 0.185, 10)
            b.cyl(dark, (fx + face * 0.030, WHEEL_Y, AXLE_Z), (fx + face * 0.050, WHEEL_Y, AXLE_Z),
                  0.070, 8)
            for k in range(6):
                a = k / 6 * math.tau
                b.cyl(dark, (fx + face * 0.040, WHEEL_Y + math.sin(a) * 0.135,
                             AXLE_Z + math.cos(a) * 0.135),
                      (fx + face * 0.052, WHEEL_Y + math.sin(a) * 0.135,
                       AXLE_Z + math.cos(a) * 0.135), 0.016, 6)
        # the fender is an arc, and the snow ON it is an arc too — a lump would
        # sit on a curve like a plate on a barrel. The cap is cut back in angle
        # and sits just proud of the fender's own outer face, so it reads as
        # settled rather than as a second, larger fender. Within one band the
        # two crescents must not share a radius: `band` caches verts by point,
        # and a coincident pair welds into one vertex, which the faces reject.
        b.band(dark, crescent(0.490, 0.425, 0.42, 2.72, WHEEL_Y, AXLE_Z, 8),
               crescent(0.415, 0.350, 0.42, 2.72, WHEEL_Y, AXLE_Z, 8), x, (WHEEL_W + 0.160) / 2)
        b.band(snow, crescent(0.505, 0.478, 1.00, 2.14, WHEEL_Y, AXLE_Z, 8),
               crescent(0.474, 0.447, 1.00, 2.14, WHEEL_Y, AXLE_Z, 8), x, (WHEEL_W + 0.180) / 2)

    # snow drifted along the chassis, and a coil of water hose hung on the spine
    b.lump(snow, (0, FRAME_Y[0] + 0.070, FRAME_Z[1] + 0.045), (BUMPER_W * 0.84, 0.240, 0.090))
    b.tube(black, [
        (SPINE_X + 0.06, -0.42, FRAME_Z[1] + 0.06), (SPINE_X + 0.13, -0.30, FRAME_Z[1] + 0.16),
        (SPINE_X + 0.13, -0.06, FRAME_Z[1] + 0.19), (SPINE_X + 0.13, 0.18, FRAME_Z[1] + 0.16),
        (SPINE_X + 0.06, 0.30, FRAME_Z[1] + 0.06),
    ], 0.055, 8)

    # outriggers, and the centre jack that carries it while parked
    for jx, jy in JACK:
        b.box(dark, (jx, jy, JACK_TOP - 0.060), (0.230, 0.180, 0.120), bevel=0.03)
        b.cyl(dark, (jx, jy, JACK_TOP - 0.110), (jx, jy, JACK_PAD_Z + 0.060), JACK_POST, 8)
        b.box(dark, (jx, jy, JACK_PAD_Z), JACK_PAD, bevel=0.02)
        b.lump(snow, (jx, jy, JACK_PAD_Z + 0.040), (JACK_PAD[0] * 0.92, JACK_PAD[1] * 0.88, 0.080))
    b.cyl(dark, (0, FRAME_Y[0] + 0.070, FRAME_Z[0]), (0, FRAME_Y[0] + 0.070, JACK_PAD_Z + 0.060), 0.085, 8)
    b.cyl(dark, (0, FRAME_Y[0] + 0.070, JACK_PAD_Z + 0.060), (0, FRAME_Y[0] + 0.070, JACK_PAD_Z), 0.165, 12)

    # the drawbar, out behind, with its hitch eye
    b.box(dark, (0, (FRAME_Y[1] + TOW_Y - 0.22) / 2, TOW_Z), (TOW[0], TOW_Y - 0.22 - FRAME_Y[1], TOW[1]),
          bevel=0.03)
    for sx in (-1, 1):  # the A-frame braces back to the frame ends
        b.cyl(dark, (sx * 0.980, FRAME_Y[1] - 0.10, TOW_Z), (0, TOW_Y - 0.40, TOW_Z), 0.055, 6)
    b.cyl(dark, (0, TOW_Y - 0.22, TOW_Z), (0, TOW_Y, TOW_Z), 0.090, 8)
    b.cyl(steel, (0, TOW_Y - 0.02, TOW_Z), (0, TOW_Y + 0.16, TOW_Z), 0.140, 12)

    # marker and lamp details: the rear light bar and the corner reflectors
    b.box(red, (0, cy + HOPPER_SIZE[1] / 2 + 0.020, cz + 0.130), (0.620, 0.045, 0.130))
    for k in range(3):
        b.box(orange, (-0.200 + k * 0.200, cy + HOPPER_SIZE[1] / 2 + 0.040, cz + 0.130),
              (0.120, 0.020, 0.090))
    for sx in (-1, 1):
        b.box(orange, (sx * (BUMPER_W / 2 - 0.05), FRAME_Y[0] + 0.070, sum(FRAME_Z) / 2),
              (0.060, 0.130, 0.070))

    # the pedestal the head stands on
    b.box(dark, (0, 0, (MOBILE_POST_Z[0] + MOBILE_POST_Z[1]) / 2),
          (MOBILE_POST * 2, MOBILE_POST * 2, MOBILE_POST_Z[1] - MOBILE_POST_Z[0]), bevel=0.05)
    turntable(b, *MOBILE_TABLE_Z, MOBILE_TABLE_R)
    tilt_ram(b, MOBILE_PIVOT_Z, MOBILE_TABLE_Z[1])


# ---------------------------------------------------------------------------
# assembly
# ---------------------------------------------------------------------------

MOUNTS = {
    "TRIPOD_GUN": (tripod, TRIPOD_PIVOT_Z),
    "TOWER_GUN": (tower, TOWER_PIVOT_Z),
    "MOBILE_GUN": (mobile, MOBILE_PIVOT_Z),
}


def build_one(name, mats=None, location=(0.0, 0.0, 0.0)):
    """One gun: a head mesh and a base mesh under an empty at `location`.

    Two meshes, not one, because the head is the part that moves — a runtime
    that re-aims a gun only has to spin the head, and the two never need to
    agree on a seam.
    """
    mount, pivot_z = MOUNTS[name]
    mats = mats or materials()

    hb = Builder(mats)
    head(hb, pivot_z)
    head_ob = hb.build(f"{name}_head")

    bb = Builder(mats)
    mount(bb)
    base_ob = bb.build(f"{name}_base")

    return parent_to([base_ob, head_ob], name, location)


def build_all(mats=None, location=(0.0, 0.0, 0.0)):
    """All three guns, in the order the design sheet lists them."""
    mats = mats or materials()
    return [build_one(name, mats=mats, location=location) for name in MOUNTS]


def envelope(gun):
    """(x, y, z) size of a gun, in world axes, across both of its meshes.

    Read off the children, not off the root: the root is an empty and an empty
    has no dimensions, so `gun.dimensions` is [0, 0, 0] for every gun ever
    built — which is exactly the sort of thing a report then prints as fact.
    """
    lo = Vector((1e9, 1e9, 1e9))
    hi = Vector((-1e9, -1e9, -1e9))
    for child in gun.children:
        if child.type != "MESH":
            continue
        for corner in child.bound_box:
            w = child.matrix_world @ Vector(corner)
            lo = Vector((min(lo[i], w[i]) for i in range(3)))
            hi = Vector((max(hi[i], w[i]) for i in range(3)))
    return hi - lo


def export_glb(paths=None):
    """Write one GLB per gun, using the same settings as the library exporter.

    These go beside the library as standalone files rather than into
    pinepeak-library.glb: the shipping library is a build artefact with a
    runtime contract, and adding to it is a deliberate step, not a side effect
    of modelling something. Paths default to public/assets/pine/.
    """
    root = os.environ.get("SNOWDOWN_ROOT") or os.path.abspath(
        os.path.join(os.path.dirname(__file__), "..", ".."))
    out = {}
    for name in MOUNTS:
        for ob in list(bpy.data.objects):
            bpy.data.objects.remove(ob, do_unlink=True)
        gun = build_one(name)
        path = (paths or {}).get(name) or os.path.join(
            root, "public", "assets", "pinepeak", f"{name.lower()}.glb")
        os.makedirs(os.path.dirname(path), exist_ok=True)
        bpy.ops.object.select_all(action="DESELECT")
        gun.select_set(True)
        for child in gun.children:
            child.select_set(True)
        bpy.ops.export_scene.gltf(
            filepath=path, export_format="GLB", use_selection=True, export_apply=True,
            export_animations=False, export_normals=True, export_texcoords=False,
            export_yup=True,
        )
        out[name] = (path, envelope(gun))
    return out


if __name__ == "__main__":
    guns = build_all()
    for gun in guns:
        meshes = [c for c in gun.children if c.type == "MESH"]
        print(f"{gun.name}: size={[round(v, 2) for v in envelope(gun)]} "
              f"polys={sum(len(c.data.polygons) for c in meshes)}")
        for c in meshes:
            print(f"    {c.name}: polys={len(c.data.polygons)} "
                  f"slots={[m.name for m in c.data.materials]}")
