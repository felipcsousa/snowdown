"""PinePeak detachable quad chair (LIFT_CHAIR), modelled from the resort's
four-seat design sheet (front / back / left / right / top / three-quarter).

Shipped by build_pinepeak_library.py (build_all(materials()) replaced its old
inline chair, and LIFT_SEAT_RED went with it). It also builds standalone.

One object, LIFT_CHAIR (the name the runtime looks up in
src/render/mountain/pinepeak/pinepeakLibrary.ts), six material slots:
LIFT_DARK, LIFT_STEEL, LIFT_HOUSING, LIFT_SNOW (the library's existing ones)
plus LIFT_SEAT_NAVY and LIFT_SEAT_NAVY_LIT, the cushion body and crown that
replace the shipped LIFT_SEAT_RED. The runtime never looks materials up by
name for the chair (pinepeakLibrary.meshTemplate clones whatever the GLB
carries), so the new names needed no runtime change.

Frame of reference (Blender Z-up, metres, the frame the rest of the library
is authored in):
  * origin = the seat, roughly on the cushion surface; the chair faces +Y
  * +Y = the front of the chair (lap bar, foot rail, foot plates)
  * −Y = the back (backrest, hanger mount)
  * the grip is at (0, GRIP_Y, GRIP_Z) = (0, -0.35, 2.30): GRIP_LOCAL in
    pinepeakLifts.ts (three.js (0, 2.3, 0.35), i.e. the pivot the runtime
    swings the chair about). The haul rope itself sits at CABLE_Z = 2.25
    (chair origin = rope - 2.25: SEAT_DROP_M in pinepeakMountain.ts), and the
    grip is built around that rope, not around GRIP_Z.
  * the runtime puts the rider 0.45 m above the chair origin
    (CHAIR_SEAT_OFFSET_Y) on the centreline x = 0, so the rider straddles the
    0.05 m gap between the two middle pans, exactly as on the old chair.
    Seat 1.5 (x = +/-0.265) would need a runtime x offset.
  * overall width W = 2.30 (the old inline chair measured 2.43 with its side
    tubes). The tower-head sheave spacing is CABLE_GAP = 5.2 between the two
    ropes and does not depend on the chair width.

Envelope: 2.30 m wide (the rear beam), 1.33 m deep, 0.43 m below the seat
origin to the foot plates and 2.52 m up to the top of the grip sheaves.
Four seats on a 0.53 m pitch (0.48 m pans, 0.05 m gaps).

A second build, `build_split()` (`-- split`), ships as
public/assets/pinepeak/lift-chair.glb: the same chair with its front open and
the restraint bar as an object of its own, LIFT_CHAIR_BAR, which the runtime
lifts through the stations (see the section above build_split).

Run:  exec(open("tools/blender/lift_chair.py").read()) from the MCP bridge,
      then lift_chair.build_all(). Running the file directly (blender -b -P)
      builds it into the default scene and prints the envelope as a smoke test.
"""

import math
import os
import sys

import bmesh
from mathutils import Matrix

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # sibling prop_build

from prop_build import Builder, fillet, palette_materials  # noqa: E402

# ---------------------------------------------------------------------------
# dimensions (metres)
# ---------------------------------------------------------------------------

# the frame the game already assumes — do not change these
W = 2.30  # outer width of the frame loop
GRIP_Y = -0.35  # behind the seat centre; where the runtime expects the rope
GRIP_Z = 2.30  # GRIP_LOCAL pivot height above the seat origin
CABLE_Z = 2.25  # the rope: origin = rope - seatDropM(1.8) + CHAIR_SEAT_OFFSET_Y(-0.45)
SEAT_COUNT = 4
SEAT_PITCH = 0.53
SEAT_W = 0.48
SEAT_D = 0.58
SEAT_TILT = math.radians(-6.0)  # pan tips down at the front
BACK_TILT = math.radians(13.0)  # backrest leans away at the top

# plan of the frame loop: a rounded trapezoid, wide at the back, narrower
# at the front (the sheet's top view is not a rectangle). The half-widths are
# the loop's centreline; W is the outside face, so the tube radius comes off.
BACK_Y = -0.52
FRONT_Y = 0.58
LOOP_R = 0.048  # the loop is a single swept tube
BACK_HW = W / 2 - LOOP_R
FRONT_HW = 0.95
CORNER_R = 0.26

# the loop is a 3D curve, not a flat ring: it dips to footrest height at the
# front and climbs to the backrest shoulder
RAIL_Z_FRONT = 0.10
RAIL_Z_BACK = 0.66

REAR_BEAM_Z = 0.76  # the wide box beam the hanger bolts across
MOUNT_Z = 0.99  # the block the hanger rises out of
HANGER_TOP_Z = 2.12

SHEAVE_R = 0.125  # the sheaves ride on top: centre − r lands on the cable
BAR_Z = 0.28  # lap bar, in front of the knees
FOOT_RAIL_Z = -0.14  # the rail the four foot-plate posts drop through
PLATE_Z = -0.39


def rail_z(y):
    """Height of the frame loop's centreline at depth y."""
    k = (FRONT_Y - y) / (FRONT_Y - BACK_Y)
    return RAIL_Z_FRONT + (RAIL_Z_BACK - RAIL_Z_FRONT) * k


def seat_x(i):
    """X of seat i, counting from the left as seen from the front."""
    return (i - (SEAT_COUNT - 1) / 2) * SEAT_PITCH


# ---------------------------------------------------------------------------
# materials — four are the library's, the navy cushion is new
# ---------------------------------------------------------------------------

PALETTE = {
    "LIFT_DARK": (0x2A2E35, 0.55, 0.4),
    "LIFT_STEEL": (0x4A5058, 0.5, 0.45),
    "LIFT_HOUSING": (0x8B9199, 0.45, 0.35),  # the light galvanized hardware
    "LIFT_SEAT_NAVY": (0x3C4A5C, 0.55, 0.0),
    # the lit crown of each cushion — a second tone on one facet instead of
    # the gradient a texture would give, which the GLB pipeline has no room for
    "LIFT_SEAT_NAVY_LIT": (0x56687F, 0.55, 0.0),
    "LIFT_SNOW": (0xF2F6FB, 0.85, 0.0),
}


def materials():
    return palette_materials(PALETTE)


# ---------------------------------------------------------------------------
# parts
# ---------------------------------------------------------------------------

LOOP_SEGS = 6  # loop tube section (hexagonal reads fine at chair distance)
ROD_SEGS = 6


def cbox(b, mat, center, size, rot=None, bevel=0.0):
    """Box with a single-segment chamfer (44 tris) instead of Builder.box's
    two-segment round-over (~104): the chair is instanced along a whole lift."""
    def build(bm):
        m = Matrix.Translation(center)
        if rot is not None:
            m = m @ rot
        m = m @ Matrix.Diagonal((*size, 1.0))
        verts = bmesh.ops.create_cube(bm, size=1.0, matrix=m)["verts"]
        if bevel > 0.0:
            bmesh.ops.bevel(bm, geom=Builder._new_edges(verts), offset=bevel, segments=1,
                            profile=0.5, affect="EDGES")
    b.loft(mat, build)


def frame_loop(b):
    """The one bent tube the whole chair hangs in: a 3D closed loop, armrest
    height at mid-depth, dipping to the foot rail at the front and rising to
    the backrest shoulder at the back."""
    plan = fillet(
        [(-BACK_HW, BACK_Y), (BACK_HW, BACK_Y), (FRONT_HW, FRONT_Y), (-FRONT_HW, FRONT_Y)],
        CORNER_R, segs=3,
    )
    b.tube("LIFT_DARK", [(x, y, rail_z(y)) for x, y in plan], LOOP_R, segs=LOOP_SEGS, closed=True)


def back_and_hanger(b):
    """Rear beam, hanger mount and the swept-back hanger arm."""
    dark, steel = "LIFT_DARK", "LIFT_STEEL"
    # the wide box beam clamped across the back of the loop; it is the widest
    # thing on the chair, so it is what fixes the overall width at W
    cbox(b, dark, (0, BACK_Y + 0.02, REAR_BEAM_Z), (W, 0.18, 0.15), bevel=0.05)
    # the block the hanger rises out of, with its two bolt heads facing back
    cbox(b, dark, (0, BACK_Y + 0.02, MOUNT_Z), (0.46, 0.32, 0.34), bevel=0.055)
    for sx in (-1, 1):
        b.cyl(steel, (sx * 0.15, BACK_Y - 0.14, MOUNT_Z), (sx * 0.15, BACK_Y - 0.18, MOUNT_Z), 0.036, 6)
    # the arm: leaves the mount leaning back and straightens up into the grip
    b.tube(
        dark,
        [
            (0, BACK_Y + 0.02, MOUNT_Z + 0.13),
            (0, -0.455, 1.45),
            (0, -0.405, 1.85),
            (0, -0.35, CABLE_Z - 0.06),
        ],
        [0.095, 0.086, 0.077, 0.070],
        segs=6,
    )


def grip(b):
    """Detachable grip: a shallow clamp body under the rope, a pair of sheaves
    on a cross axle above it. The rope runs at CABLE_Z between the two.

    The body hangs only 0.11 m below the rope: the tower-head sheave trains
    sit right under the rope (LIFT_TOWER_HEAD), so a deeper clamp would slice
    through them every time a chair passes a tower."""
    dark, steel = "LIFT_DARK", "LIFT_STEEL"
    axle_z = CABLE_Z + SHEAVE_R + 0.02  # sheave bottom just clears the rope
    cbox(b, dark, (0, GRIP_Y, CABLE_Z - 0.06), (0.34, 0.46, 0.10), bevel=0.03)
    for sx in (-1, 1):  # cheeks carrying the axle over the rope
        cbox(b, dark, (sx * 0.12, GRIP_Y, CABLE_Z + 0.09), (0.09, 0.22, 0.22), bevel=0.02)
    b.cyl(steel, (-0.40, GRIP_Y, axle_z), (0.40, GRIP_Y, axle_z), 0.05, 6)
    for sx in (-1, 1):
        b.cyl(dark, (sx * 0.16, GRIP_Y, axle_z), (sx * 0.26, GRIP_Y, axle_z), SHEAVE_R, 8)
        b.cyl(steel, (sx * 0.32, GRIP_Y, axle_z), (sx * 0.40, GRIP_Y, axle_z), 0.08, 6)


def seats(b):
    """Four pans and four back pads on a shared shell.

    Each cushion is two facets, the upper one a lighter tone: a faceted model
    fakes the light catching the top of a pad with a second material, which
    costs one slot and no extra geometry.
    """
    navy, lit, dark = "LIFT_SEAT_NAVY", "LIFT_SEAT_NAVY_LIT", "LIFT_DARK"
    shell_tilt = Matrix.Rotation(BACK_TILT, 4, "X")
    pan_tilt = Matrix.Rotation(SEAT_TILT, 4, "X")
    # one shell behind all four pads, tucked under the back of the loop
    cbox(b, dark, (0, -0.40, 0.37), (2 * BACK_HW - 0.12, 0.11, 0.50), shell_tilt)
    for i in range(SEAT_COUNT):
        x = seat_x(i)
        cbox(b, navy, (x, -0.05, 0.115), (SEAT_W, SEAT_D, 0.09), pan_tilt, bevel=0.035)
        cbox(b, lit, (x, -0.06, 0.168), (SEAT_W - 0.07, SEAT_D - 0.09, 0.035), pan_tilt)
        cbox(b, navy, (x, -0.298, 0.375), (SEAT_W, 0.12, 0.34), shell_tilt, bevel=0.035)
        cbox(b, lit, (x, -0.283, 0.565), (SEAT_W - 0.07, 0.10, 0.09), shell_tilt)


def foot_rig(b):
    """Lap bar across the knees, and the rail + four posts + four plates that
    carry the riders' feet below and in front of the pans. The sheet draws this
    rig in bare galvanised tube against the dark frame, so it gets the light
    housing material rather than the frame's."""
    dark, galv = "LIFT_DARK", "LIFT_HOUSING"
    # lap bar, carried on two short stays off the loop's sides
    b.cyl(galv, (-0.96, 0.50, BAR_Z), (0.96, 0.50, BAR_Z), 0.036, ROD_SEGS)
    for sx in (-1, 1):
        b.cyl(galv, (sx * 0.96, 0.50, BAR_Z), (sx * 0.985, 0.30, rail_z(0.30)), 0.028, 5)
    # foot rail, tied back up to the loop at each end
    b.cyl(galv, (-0.94, 0.30, FOOT_RAIL_Z), (0.94, 0.30, FOOT_RAIL_Z), 0.028, ROD_SEGS)
    for sx in (-1, 1):
        b.cyl(galv, (sx * 0.94, 0.30, FOOT_RAIL_Z), (sx * 1.00, 0.33, rail_z(0.33)), 0.026, 5)
    # one post and one plate per seat, on the seat pitch
    for i in range(SEAT_COUNT):
        x = seat_x(i)
        b.cyl(galv, (x, 0.30, 0.04), (x, 0.30, -0.34), 0.030, 5)
        cbox(b, dark, (x, 0.32, PLATE_Z), (0.30, 0.21, 0.05),
             Matrix.Rotation(math.radians(-14.0), 4, "X"), bevel=0.02)


def snow(b):
    """What the sheet has settled on: a cap along the rear beam, a cap on the
    mount, blobs on the back corners of the loop and the lap bar ends, and a
    crust on the back of the grip."""
    snow_ = "LIFT_SNOW"
    b.lump(snow_, (0, BACK_Y + 0.02, REAR_BEAM_Z + 0.11), (2.00, 0.24, 0.14))
    b.lump(snow_, (0, BACK_Y + 0.02, MOUNT_Z + 0.21), (0.50, 0.32, 0.13))
    for sx in (-1, 1):
        b.lump(snow_, (sx * 0.90, BACK_Y + 0.08, RAIL_Z_BACK + 0.13), (0.26, 0.24, 0.16))
    b.lump(snow_, (0, GRIP_Y - 0.18, CABLE_Z - 0.10), (0.30, 0.16, 0.08))


# ---------------------------------------------------------------------------
# the chair with a restraint bar that lifts (lift-chair.glb)
# ---------------------------------------------------------------------------
# The sheet's chair is one closed loop with the foot rig hung inside it: fine
# to look at, impossible to get out of — a rider leaving it walks through the
# front tube. This variant opens the front (the loop becomes a U: back and two
# armrests) and hangs the lap bar, foot rail, posts and plates off two arms
# that pivot above the backrest. The runtime turns LIFT_CHAIR_BAR about the X
# axis through BAR_PIVOT (pinepeakLifts.ts): down on the line, up through the
# stations.

BAR_PIVOT_Y = -0.42
BAR_PIVOT_Z = 1.30
BAR_ARM_X = 1.06  # outside the outer riders' shoulders
ARMREST_END_Y = 0.36


def open_frame(b):
    """The loop without its front: back, both corners, two armrests that stop
    short of the knees, and a post at each back corner up to the bar's pivot."""
    dark, steel = "LIFT_DARK", "LIFT_STEEL"
    plan = fillet(
        [(-BACK_HW, BACK_Y), (BACK_HW, BACK_Y), (FRONT_HW, FRONT_Y), (-FRONT_HW, FRONT_Y)],
        CORNER_R, segs=3,
    )
    # the closed plan runs back-left → back-right → front-right → front-left:
    # keep what lies behind ARMREST_END_Y, starting from the left armrest's tip
    hw = lambda y: BACK_HW + (FRONT_HW - BACK_HW) * (y - BACK_Y) / (FRONT_Y - BACK_Y)
    kept = [(x, y) for x, y in plan if y <= ARMREST_END_Y - 0.02]
    left = [p for p in kept if p[0] < 0]
    right = [p for p in kept if p[0] >= 0]
    left.sort(key=lambda p: -p[1])  # tip → back
    right.sort(key=lambda p: p[1])  # back → tip
    path = [(-hw(ARMREST_END_Y), ARMREST_END_Y), *left, *right, (hw(ARMREST_END_Y), ARMREST_END_Y)]
    b.tube(dark, [(x, y, rail_z(y)) for x, y in path], LOOP_R, segs=LOOP_SEGS, closed=False)
    for sx in (-1, 1):
        # rounded tip on each armrest
        tip = (sx * hw(ARMREST_END_Y), ARMREST_END_Y, rail_z(ARMREST_END_Y))
        cbox(b, dark, tip, (0.12, 0.10, 0.12), bevel=0.03)
        # pivot post and its pin
        foot = (sx * BAR_ARM_X, BAR_PIVOT_Y - 0.04, RAIL_Z_BACK - 0.02)
        b.tube(dark, [foot, (sx * BAR_ARM_X, BAR_PIVOT_Y, BAR_PIVOT_Z)], [0.05, 0.04], segs=6)
        b.cyl(steel, (sx * (BAR_ARM_X - 0.07), BAR_PIVOT_Y, BAR_PIVOT_Z),
              (sx * (BAR_ARM_X + 0.07), BAR_PIVOT_Y, BAR_PIVOT_Z), 0.05, 6)


def restraint_bar(b):
    """The part that lifts, modelled DOWN: two arms from the pivot round the
    riders' shoulders to the lap bar, and the foot rig hanging from it."""
    dark, galv = "LIFT_DARK", "LIFT_HOUSING"
    lap_y = 0.50
    for sx in (-1, 1):
        x = sx * BAR_ARM_X
        b.tube(
            galv,
            [
                (x, BAR_PIVOT_Y, BAR_PIVOT_Z),
                (x, 0.10, 1.16),
                (x * 0.97, 0.46, 0.80),
                (sx * 0.98, lap_y, BAR_Z),
            ],
            0.032, segs=ROD_SEGS,
        )
    b.cyl(galv, (-0.98, lap_y, BAR_Z), (0.98, lap_y, BAR_Z), 0.036, ROD_SEGS)
    # the foot rail hangs from the lap bar on a stay at each end
    rail_y = 0.34
    b.cyl(galv, (-0.94, rail_y, FOOT_RAIL_Z), (0.94, rail_y, FOOT_RAIL_Z), 0.028, ROD_SEGS)
    for sx in (-1, 1):
        b.cyl(galv, (sx * 0.94, rail_y, FOOT_RAIL_Z), (sx * 0.96, lap_y, BAR_Z), 0.026, 5)
    # between each pair of seats a centre stay, so the rig reads as one frame
    b.cyl(galv, (0, rail_y, FOOT_RAIL_Z), (0, lap_y, BAR_Z), 0.026, 5)
    for i in range(SEAT_COUNT):
        x = seat_x(i)
        b.cyl(galv, (x, rail_y, FOOT_RAIL_Z + 0.02), (x, rail_y - 0.03, -0.34), 0.030, 5)
        cbox(b, dark, (x, 0.32, PLATE_Z), (0.30, 0.21, 0.05),
             Matrix.Rotation(math.radians(-14.0), 4, "X"), bevel=0.02)
    for sx in (-1, 1):
        b.lump("LIFT_SNOW", (sx * 0.80, lap_y, BAR_Z + 0.05), (0.22, 0.12, 0.08))


def build_split(mats=None):
    """Returns (LIFT_CHAIR, LIFT_CHAIR_BAR): the fixed chair with its front
    open, and the restraint bar in the down position (same frame)."""
    mats = mats or materials()
    b = Builder(mats)
    open_frame(b)
    back_and_hanger(b)
    grip(b)
    seats(b)
    snow(b)
    chair = b.build("LIFT_CHAIR")
    bar = Builder(mats)
    restraint_bar(bar)
    return chair, bar.build("LIFT_CHAIR_BAR")


def build_all(mats=None, location=(0.0, 0.0, 0.0)):
    """Returns the LIFT_CHAIR object."""
    b = Builder(mats or materials())
    frame_loop(b)
    back_and_hanger(b)
    grip(b)
    seats(b)
    foot_rig(b)
    snow(b)
    ob = b.build("LIFT_CHAIR")
    ob.location = location
    return ob


if __name__ == "__main__":
    from prop_build import export_glb

    if "--" in sys.argv and "split" in sys.argv[sys.argv.index("--") + 1 :]:
        # blender -b -P tools/blender/lift_chair.py -- split
        chair, bar = build_split()
        root = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
        out = os.path.join(root, "public", "assets", "pinepeak", "lift-chair.glb")
        export_glb([chair, bar], out)
        for ob in (chair, bar):
            tris = sum(len(p.vertices) - 2 for p in ob.data.polygons)
            print(f"{ob.name}: {tris} tris, {len(ob.data.materials)} slots")
        print(f"pivot (0, {BAR_PIVOT_Y}, {BAR_PIVOT_Z}) -> {out}")
    else:
        chair = build_all()
        w, d, h = (round(v, 3) for v in chair.dimensions)
        print(f"LIFT_CHAIR: {w} x {d} x {h} m, {len(chair.data.polygons)} polys, "
              f"{len(chair.data.materials)} slots, grip at (0, {GRIP_Y}, {GRIP_Z})")
