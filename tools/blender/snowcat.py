"""PinePeak snowcat: a tracked piste groomer (SNOWCAT), modelled from the
design sheet (front / back / left / right / top / three-quarter).

Shipped by build_pinepeak_library.py; the runtime reads it in
pinepeakLibrary.ts (extractPinePeakLibrary -> `snowcat`) and parks it in
pinepeakSnowcats.ts. The root is a group (parent_to), the same shape as
BOARD_RACK.

Three meshes under one empty, split along the seams that would move if this
ever animates:

  SNOWCAT             empty at the footprint centre, on the ground
  SNOWCAT_body        chassis frame, cab, hood, glass, lamps, exhaust, snow
  SNOWCAT_tracks      both track units: belt, grousers, road wheels, idlers
  SNOWCAT_implements  front blade and rear tiller with their push arms

Frame of reference (Blender Z-up, metres, the frame props are authored in):
  * 1 unit = 1 m, calibrated against a 1.75 m rider and the 2.30 m LIFT_CHAIR
  * origin on the ground at the footprint centre, FRONT facing −Y — the prop
    convention (board_rack.py, village_buildings.py). The lift parts are the
    exception and face +Y.
  * Y+ is the rear, so the blade sits at negative Y and the tiller at positive

Nominal envelope: 9.9 m long with both implements deployed (the track unit is
~6.1 m overall), 4.0 m across the blade, 3.0 m to the beacon. The
blade is the widest thing on the machine and the tracks are 2.85 m on a
2.10 m gauge, which is what makes a groomer read as a groomer rather than an
excavator.

Run:  exec(open("tools/blender/snowcat.py").read()); build_all()
"""

import math
import os
import sys

from mathutils import Matrix, Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # sibling prop_build

from prop_build import Builder, outward_normals, palette_materials, parent_to  # noqa: E402

# ---------------------------------------------------------------------------
# dimensions (metres)
# ---------------------------------------------------------------------------

# track units
TRACK_X = 1.05  # centreline offset, so the pair is 2.85 m on a 2.10 m gauge
TRACK_W = 0.75
TRACK_R = 0.475  # belt outer radius
BELT_T = 0.09
GROUSER_H = 0.055  # stands off the belt's running surface
GROUSER_OUT = 0.028  # how far its centre sits outside the belt
# the grouser tips, not the belt, carry the machine: lift the whole unit so
# they land exactly on z = 0 and a placed snowcat does not sink into grade
TRACK_LIFT = GROUSER_OUT + GROUSER_H / 2 + 0.001
IDLER_Y = 2.60  # front and rear wheel centres, ±: ~6.1 m overall track unit
IDLER_R = 0.32
SPROCKET_R = 0.40  # the rear idler is the drive sprocket and reads bigger
ROAD_R = 0.30
ROAD_Z = 0.40 + TRACK_LIFT
ROAD_Y = (-1.80, -0.90, 0.0, 0.90, 1.80)  # five road wheels, per the sheet
BELT_ARC_SEGS = 12
WHEEL_Z = TRACK_R + TRACK_LIFT  # idler and sprocket centres, on the belt arc

# chassis and body — the body covers most, not all, of the track length
FRAME_Y = 2.90  # the dark frame the body sits on, ±
FRAME_Z = (0.68, 0.96)
FRAME_W = 1.32  # fits between the tracks' inner faces at ±0.675

DECK_Y = (-2.85, -1.45)  # the low nose ahead of the cab
DECK_Z = (0.96, 1.40)
DECK_W = 1.60

CAB_Y = (-1.45, 0.45)  # the greenhouse: the tallest mass on the machine
CAB_Z = (1.00, 2.72)
CAB_W = 1.82

ROOF_Z = (2.72, 2.82)  # a thin cap, not a slab
ROOF_W = 1.92

HOOD_Y = (0.45, 2.75)  # the engine housing behind the cab
HOOD_Z = (1.00, 2.12)
HOOD_W = 1.72

GLASS_Z = (1.76, 2.56)
SIDE_GLASS_Z = (1.82, 2.52)
SIDE_GLASS_Y = (-1.25, 0.25)

# implements — both are cylindrical sections: a radius in plan, curving away
BLADE_W = 4.00
BLADE_H = 1.25
BLADE_R = 6.00  # plan radius; a big one so the ends only sweep back 0.34 m
BLADE_FACE_Y = -4.35  # the cutting face at the centreline
BLADE_TILT = math.radians(-10.0)  # the top leans back, away from the snow

TILLER_W = 3.40
TILLER_H = 0.95
TILLER_R = 5.00
TILLER_FACE_Y = 4.80
TILLER_TILT = math.radians(-8.0)

PLATE_T = 0.09  # the blade's sheet thickness

# the comb of teeth under each implement is what meets the snow, so the plate
# height is derived from the teeth hanging at grade — not the other way round
TEETH_H = 0.15
TEETH_D = 0.16  # how far they stand proud of the plate
TEETH_DROP = 0.075  # the teeth's centre below the plate's bottom edge
TEETH_CLEAR = 0.005  # the tips just kiss grade
BLADE_Z = TEETH_CLEAR + TEETH_H / 2 + TEETH_DROP + BLADE_H / 2
TILLER_Z = TEETH_CLEAR + TEETH_H / 2 + TEETH_DROP + TILLER_H / 2

# ---------------------------------------------------------------------------
# materials — orange body, dark iron, galvanised hardware, blue-grey glass
# ---------------------------------------------------------------------------

PALETTE = {
    "CAT_ORANGE": (0xF06A1F, 0.60, 0.0),  # LIFT_ORANGE
    "CAT_DARK": (0x2A2E35, 0.55, 0.40),  # LIFT_DARK: tracks, blades, frame
    "CAT_STEEL": (0x8B9199, 0.45, 0.35),  # LIFT_HOUSING: rams, cutting edges, hubs
    "CAT_GLASS": (0x35506B, 0.20, 0.30),
    # the upper glass facet. Faceted art fakes a sky reflection with a second
    # tone on one facet; it is the cheapest way to stop a window reading as a
    # flat sticker, and it costs one more material slot and no geometry.
    "CAT_GLASS_LIT": (0x5A7EA3, 0.20, 0.30),
    "CAT_BLACK": (0x1A1D22, 0.55, 0.10),  # grille, mirrors, lamps, stack
    "CAT_SNOW": (0xF2F6FB, 0.85, 0.0),  # LIFT_SNOW
}


def materials():
    return palette_materials(PALETTE)


# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------


def stadium(half_len, radius, center_z, segs):
    """Closed outline of a track belt in the YZ plane: a semicircle round each
    idler, joined by the two straight runs. Front is −Y, so the first arc is
    the front idler and the outline starts at its top."""
    pts = []
    for i in range(segs + 1):  # front arc, top → bottom
        a = math.pi / 2 + math.pi * i / segs
        pts.append((-half_len + radius * math.cos(a), center_z + radius * math.sin(a)))
    for i in range(segs + 1):  # rear arc, bottom → top
        a = -math.pi / 2 + math.pi * i / segs
        pts.append((half_len + radius * math.cos(a), center_z + radius * math.sin(a)))
    return pts


def plate_top(u, face_y, radius, height, z_center, tilt):
    """Where a curved plate's top edge sits at arc angle `u` off the centreline.

    The edge sweeps back as it goes round the arc, so anything parked on it —
    snow, say — has to be placed from here rather than from a constant Y, or
    it hangs off the ends.
    """
    lean = height / 2 * math.sin(tilt)
    return (
        (radius + lean) * math.sin(u),
        (face_y + radius) - (radius - lean) * math.cos(u),
        z_center + height / 2 * math.cos(tilt),
    )


def plan_frame(normal, tilt):
    """Basis for a cross-section standing on a plan arc: the tangent, the
    outward normal and the up axis, with the up axis leaned back by `tilt`.

    Returns the columns of a rotation matrix taking local (X, Y, Z) to world,
    so a box placed through it lies flat on the surface however far round the
    arc it is.
    """
    nx, ny = normal
    t = math.sin(tilt)
    c = math.cos(tilt)
    x_axis = Vector((ny, -nx, 0.0))
    y_axis = Vector((nx * c, ny * c, -t))
    z_axis = Vector((nx * t, ny * t, c))
    return Matrix((
        (x_axis.x, y_axis.x, z_axis.x, 0.0),
        (x_axis.y, y_axis.y, z_axis.y, 0.0),
        (x_axis.z, y_axis.z, z_axis.z, 0.0),
        (0.0, 0.0, 0.0, 1.0),
    ))


def curved_plate(b, mat, face_y, width, radius, height, z_center, tilt, thickness, stations):
    """One solid plate bent along a vertical cylinder standing in the plan —
    a blade or a tiller.

    Lofted station to station so the plate is genuinely continuous: a row of
    overlapping boxes on the same arc reads as a fan of slats at any angle
    where the camera can see the joins.

    `face_y` is where the outer face crosses the centreline; the ends sweep
    back as radius/tan over the half-angle. Returns the per-station frames and
    surface points so the caller can hang a cutting edge and teeth off them.
    """
    half = math.asin(min(0.999, (width / 2) / radius))
    cy = face_y + radius
    placed = []
    rings = []

    def build(bm):
        for i in range(stations + 1):
            u = -half + 2 * half * i / stations
            n = (-math.sin(u), -math.cos(u))  # outward from the arc's centre
            base = Vector((radius * math.sin(u), cy - radius * math.cos(u), z_center))
            rot = plan_frame(n, tilt)
            h_out, h_up = thickness / 2, height / 2
            # outward normal and up axis, so the lean carries through the
            # thickness as well as the height
            out = Vector((n[0] * math.cos(tilt), n[1] * math.cos(tilt), -math.sin(tilt)))
            up = Vector((n[0] * math.sin(tilt), n[1] * math.sin(tilt), math.cos(tilt)))
            # the cross-section: thin along `out`, `height` tall along `up`
            rings.append([bm.verts.new(base + out * (s * h_out) + up * (h * h_up))
                          for s, h in ((1, -1), (1, 1), (-1, 1), (-1, -1))])
            placed.append((base, rot, n))
        for i in range(stations):
            a, c = rings[i], rings[i + 1]
            for k in range(4):
                k2 = (k + 1) % 4
                bm.faces.new((a[k], a[k2], c[k2], c[k]))
        bm.faces.new(rings[0])
        bm.faces.new(rings[-1][::-1])

    b.loft(mat, build)
    return placed


def wheel(b, cx, cy, cz, r, width, dark, steel):
    """A road wheel or idler: the rim plus a hub proud of both faces."""
    b.cyl(dark, (cx - width / 2, cy, cz), (cx + width / 2, cy, cz), r, 12)
    b.cyl(steel, (cx - width / 2 - 0.02, cy, cz), (cx + width / 2 + 0.02, cy, cz), r * 0.42, 8)


# ---------------------------------------------------------------------------
# parts
# ---------------------------------------------------------------------------


def tracks(b):
    """Both track units: a closed belt on five road wheels between an idler
    and the drive sprocket, with grousers standing off the running surface."""
    dark, steel = "CAT_DARK", "CAT_STEEL"
    for sx in (-1, 1):
        cx = sx * TRACK_X
        outer = stadium(IDLER_Y, TRACK_R, WHEEL_Z, BELT_ARC_SEGS)
        inner = stadium(IDLER_Y, TRACK_R - BELT_T, WHEEL_Z, BELT_ARC_SEGS)
        b.band(dark, outer, inner, cx, TRACK_W / 2)
        # grousers every other station, stood off the outer face
        normals = outward_normals(outer)
        for i in range(0, len(outer), 2):
            y, z = outer[i]
            na, nb = normals[i]
            rot = Matrix.Rotation(math.atan2(-na, nb), 4, "X")
            b.box(dark, (cx, y + na * GROUSER_OUT, z + nb * GROUSER_OUT),
                  (TRACK_W * 0.92, 0.09, GROUSER_H), rot)
        for y in ROAD_Y:
            wheel(b, cx, y, ROAD_Z, ROAD_R, TRACK_W * 0.66, dark, steel)
        wheel(b, cx, -IDLER_Y, WHEEL_Z, IDLER_R, TRACK_W * 0.62, dark, steel)
        wheel(b, cx, IDLER_Y, WHEEL_Z, SPROCKET_R, TRACK_W * 0.58, dark, steel)


def chassis(b):
    """The dark frame the body and both implements bolt to."""
    dark = "CAT_DARK"
    b.box(dark, (0, 0, (FRAME_Z[0] + FRAME_Z[1]) / 2), (FRAME_W, FRAME_Y * 2, FRAME_Z[1] - FRAME_Z[0]), bevel=0.05)
    for sx in (-1, 1):  # outriggers the blade arms hang off
        b.box(dark, (sx * 0.58, -2.30, 0.92), (0.16, 1.40, 0.30), bevel=0.04)
        b.box(dark, (sx * 0.58, 2.40, 0.90), (0.16, 1.10, 0.28), bevel=0.04)


def body(b):
    """Cab, nose deck, roof and engine housing, each an extruded profile rather
    than a box: the cab gets a raked windscreen and the masses get chamfered
    panel breaks, which is what reads as faceted art instead of as a crate.
    """
    orange, dark, glass = "CAT_ORANGE", "CAT_DARK", "CAT_GLASS"
    lit, black, steel, snow = "CAT_GLASS_LIT", "CAT_BLACK", "CAT_STEEL", "CAT_SNOW"

    # the cab profile: flat floor, a windscreen leaning back ~26°, and small
    # chamfers top-rear and bottom-rear so the edges catch light
    cab_profile = [
        (CAB_Y[0], CAB_Z[0]),
        (CAB_Y[0], GLASS_Z[0]),          # belt line, foot of the windscreen
        (CAB_Y[0] + 0.40, CAB_Z[1]),     # raked up to the roof front
        (CAB_Y[1] - 0.15, CAB_Z[1]),
        (CAB_Y[1], CAB_Z[1] - 0.12),
        (CAB_Y[1], CAB_Z[0] + 0.10),
        (CAB_Y[1] - 0.10, CAB_Z[0]),
    ]
    b.extrude_profile(orange, cab_profile, 0.0, CAB_W / 2, bevel=0.055, axis="X")

    # the windscreen, laid on the raked face and split into two tones: the
    # upper facet is the sky catching, which is all the glass detail a
    # faceted model wants. Build the face's own frame rather than eyeballing
    # angles — a raked plane needs its direction AND its normal.
    rise = CAB_Z[1] - GLASS_Z[0]
    run = 0.40
    rake = math.atan2(run, rise)  # from vertical
    face_mid = (CAB_Y[0] + run / 2, (GLASS_Z[0] + CAB_Z[1]) / 2)
    face_len = math.hypot(run, rise)
    dirn = (run / face_len, rise / face_len)  # up the raked face
    norm = (-dirn[1], dirn[0])  # outward: away from the cab, tipped skyward
    rot = Matrix.Rotation(-rake, 4, "X")
    SPAN = 0.84  # the frame border left around the glass

    def pane(sx, tone, t0, t1, thick=0.07):
        """One glass facet, `t0..t1` as a fraction along the raked face."""
        s = ((t0 + t1) / 2 - 0.5) * face_len * SPAN
        b.box(tone, (sx * 0.42, face_mid[0] + dirn[0] * s + norm[0] * thick / 2,
                     face_mid[1] + dirn[1] * s + norm[1] * thick / 2),
              (0.76, thick, (t1 - t0) * face_len * SPAN), rot)

    for sx in (-1, 1):
        pane(sx, glass, 0.07, 0.52)
        pane(sx, lit, 0.52, 0.93)
        # wiper, lying along the glass a little proud of it
        s = (0.30 - 0.5) * face_len * SPAN
        b.box(black, (sx * 0.42, face_mid[0] + dirn[0] * s + norm[0] * 0.11,
                      face_mid[1] + dirn[1] * s + norm[1] * 0.11 - 0.02),
              (0.035, 0.035, 0.52), rot)

    # side glass, two tones again, standing proud of the cab sides
    for sx in (-1, 1):
        side = sx * (CAB_W / 2 + 0.01)
        y0, y1 = SIDE_GLASS_Y
        zm = (SIDE_GLASS_Z[0] + SIDE_GLASS_Z[1]) / 2
        b.box(glass, (side, (y0 + y1) / 2, SIDE_GLASS_Z[0] + 0.22), (0.05, y1 - y0, 0.44))
        b.box(lit, (side, (y0 + y1) / 2, SIDE_GLASS_Z[1] - 0.11), (0.05, y1 - y0, 0.22))

    # nose deck and engine housing: chamfered profiles, roof a chamfered cap
    b.extrude_profile(orange, [
        (DECK_Y[0], DECK_Z[0]), (DECK_Y[1], DECK_Z[0]), (DECK_Y[1], DECK_Z[1]),
        (DECK_Y[0] + 0.12, DECK_Z[1]), (DECK_Y[0], DECK_Z[1] - 0.14),
    ], 0.0, DECK_W / 2, bevel=0.05)
    b.extrude_profile(orange, [
        (HOOD_Y[0], HOOD_Z[0]), (HOOD_Y[1], HOOD_Z[0]), (HOOD_Y[1], HOOD_Z[1] - 0.10),
        (HOOD_Y[1] - 0.10, HOOD_Z[1]), (HOOD_Y[0] + 0.15, HOOD_Z[1]), (HOOD_Y[0], HOOD_Z[1] - 0.12),
    ], 0.0, HOOD_W / 2, bevel=0.05)
    b.extrude_profile(orange, [
        (CAB_Y[0] + 0.40, ROOF_Z[0]), (CAB_Y[1] - 0.15, ROOF_Z[0]),
        (CAB_Y[1] - 0.15, ROOF_Z[1] - 0.04), (CAB_Y[0] + 0.40, ROOF_Z[1]),
    ], 0.0, ROOF_W / 2, bevel=0.045)

    # roof work lights in two pairs, and the beacon
    for sx in (-1, 1):
        for dx in (0.40, 0.70):
            b.box(black, (sx * dx, CAB_Y[0] + 0.42, ROOF_Z[0] - 0.09), (0.18, 0.14, 0.17), bevel=0.03)
            b.box(steel, (sx * dx, CAB_Y[0] + 0.34, ROOF_Z[0] - 0.09), (0.15, 0.04, 0.13))
    b.cyl(orange, (0.58, -0.70, ROOF_Z[1]), (0.58, -0.70, ROOF_Z[1] + 0.09), 0.10, 12)
    b.cyl(black, (0.58, -0.70, ROOF_Z[1] + 0.09), (0.58, -0.70, ROOF_Z[1] + 0.14), 0.055, 10)

    # headlamps on the nose, mirrors on their arms off the cab sides
    for sx in (-1, 1):
        b.box(black, (sx * 0.55, DECK_Y[0] - 0.04, 1.18), (0.30, 0.10, 0.16), bevel=0.03)
        b.cyl(black, (sx * (CAB_W / 2), -0.95, 2.30), (sx * 1.22, -1.00, 2.30), 0.03, 8)
        b.box(black, (sx * 1.27, -1.00, 2.26), (0.07, 0.20, 0.32), bevel=0.025)

    # rear grille: a recessed dark panel with louvres across it
    b.box(black, (0, HOOD_Y[1] - 0.02, 1.61), (1.10, 0.10, 0.62))
    for k in range(4):
        b.box(dark, (0, HOOD_Y[1] + 0.03, 1.38 + k * 0.15), (1.06, 0.05, 0.055))

    # exhaust stack, capped, just behind the cab on the left
    b.cyl(black, (-0.62, 0.48, HOOD_Z[1] - 0.1), (-0.62, 0.48, 2.86), 0.075, 10)
    b.cyl(black, (-0.62, 0.48, 2.86), (-0.62, 0.48, 2.92), 0.095, 10)

    # the snow the sheet has settled on every upward face. subdivisions=1 on
    # purpose: an icosahedron is a chunk of compacted snow, and a rounder one
    # stops reading as low-poly.
    b.lump(snow, (0, -0.30, ROOF_Z[1] + 0.06), (1.76, 1.40, 0.17))
    b.lump(snow, (0, (DECK_Y[0] + DECK_Y[1]) / 2, DECK_Z[1] + 0.06), (1.34, 1.00, 0.15))
    b.lump(snow, (0, (HOOD_Y[0] + HOOD_Y[1]) / 2, HOOD_Z[1] + 0.06), (1.50, 1.90, 0.16))
    b.lump(snow, (-0.62, 0.48, 2.95), (0.22, 0.22, 0.10))
    for sx in (-1, 1):
        b.lump(snow, (sx * 1.27, -1.00, 2.44), (0.15, 0.26, 0.08))


def implements(b):
    """Front blade and rear tiller, each a row of plates on a plan arc with a
    steel cutting edge, comb teeth along the bottom, and push arms back to the
    chassis."""
    dark, steel, snow = "CAT_DARK", "CAT_STEEL", "CAT_SNOW"

    def implement(face_y, width, height, radius, tilt, z_center, stations):
        # the plate, then the steel edge let into its bottom, then the comb
        stations_out = curved_plate(
            b, dark, face_y, width, radius, height, z_center, tilt, PLATE_T, stations)
        curved_plate(
            b, steel, face_y - PLATE_T * 0.4, width, radius, 0.12,
            z_center - height / 2 + 0.06, tilt, PLATE_T * 1.7, stations)
        for i in range(stations + 1):
            base, rot, n = stations_out[i]
            # ride the plate's bottom edge forward and down, in its own frame
            out = Vector((n[0] * math.cos(tilt), n[1] * math.cos(tilt), -math.sin(tilt)))
            up = Vector((n[0] * math.sin(tilt), n[1] * math.sin(tilt), math.cos(tilt)))
            at = base - up * (height / 2 + TEETH_DROP) + out * (PLATE_T * 0.9 + TEETH_D / 2)
            b.box(dark, at, (width / stations * 0.55, TEETH_D, TEETH_H), rot)
        # snow packed along the top edge, following the sweep. The span is
        # pulled in off the ends so no drift overhangs the plate.
        half = math.asin(min(0.999, (width / 2) / radius)) * 0.74
        for k in range(5):
            x, y, z = plate_top(-half + 2 * half * k / 4, face_y, radius, height, z_center, tilt)
            b.lump(snow, (x, y + 0.05, z + 0.01), (width * 0.16, 0.22, 0.12))

    implement(BLADE_FACE_Y, BLADE_W, BLADE_H, BLADE_R, BLADE_TILT, BLADE_Z, 16)
    implement(TILLER_FACE_Y, TILLER_W, TILLER_H, TILLER_R, TILLER_TILT, TILLER_Z, 14)

    # push arms and their rams, front and rear. Each arm is a beam from the
    # chassis end (high) down to the plate's back (low), so beam and ram fall
    # the same way toward the snow instead of crossing.
    def beam(a, c, w, h):
        a, c = Vector(a), Vector(c)
        d = c - a
        rot = Matrix.Rotation(math.atan2(d.z, d.y), 4, "X")
        b.box(dark, (a + c) / 2, (w, math.hypot(d.y, d.z), h), rot)

    for sx in (-1, 1):
        beam((sx * 0.60, -2.60, 1.02), (sx * 0.60, -4.20, 0.72), 0.32, 0.36)
        b.cyl(steel, (sx * 0.86, -2.60, 1.38), (sx * 0.86, -4.05, 1.00), 0.10, 10)
        beam((sx * 0.52, 2.50, 0.98), (sx * 0.52, 4.55, 0.68), 0.30, 0.34)
        b.cyl(steel, (sx * 0.76, 2.60, 1.10), (sx * 0.76, 4.35, 0.86), 0.09, 10)


def build_all(mats=None, location=(0.0, 0.0, 0.0)):
    """Returns the SNOWCAT empty (body + tracks + implements parented to it)."""
    mats = mats or materials()
    built = []
    for name, fn in (
        ("SNOWCAT_tracks", tracks),
        ("SNOWCAT_body", lambda b: (chassis(b), body(b))),
        ("SNOWCAT_implements", implements),
    ):
        b = Builder(mats)
        fn(b)
        built.append(b.build(name))
    return parent_to(built, "SNOWCAT", location)


if __name__ == "__main__":
    cat = build_all()
    meshes = [c for c in cat.children]
    result = {
        "root": cat.name,
        "meshes": {c.name: {"polys": len(c.data.polygons), "slots": [m.name for m in c.data.materials]}
                   for c in meshes},
        "footprint": {c.name: [round(v, 2) for v in c.dimensions] for c in meshes},
    }
    for k, v in result.items():
        print(f"{k}: {v}")
