"""El Colorado blockout layout — pure authoring data + deterministic math.

NO bpy here: this module is data + math so it can be reasoned about (and
re-run) anywhere. Blender scripts import it for scene construction.

Frame (Blender, Z-up, 1 unit = 1 m):
  +X = east (map right) · +Y = south / downhill (map bottom) · +Z = up.
Runtime conversion (loader, Y-up): (x, y, z)_blender -> (x, z, -y)_runtime.

Sources: docs/EL_COLORADO_BLOCKOUT.md (topology from the three trail maps).
Scale is a DESIGN BOUND, not a survey of the real resort.
"""

from __future__ import annotations

import math

# ---------------------------------------------------------------------------
# World bounds (playable core + containment shoulder)
# ---------------------------------------------------------------------------

MIN_X, MAX_X = -2000.0, 2000.0
MIN_Y, MAX_Y = -1400.0, 1800.0
CELL = 16.0  # grid cell (m) -> 251 x 201 vertices, ~100k triangles

# Design elevations (m).
SUMMIT_Z = 975.0
VALLEY_Z = 128.0

# Micro relief amplitude (organic touch, never the shaping strategy).
UNDULATION_M = 1.6


# ---------------------------------------------------------------------------
# Scalar helpers (smooth, deterministic)
# ---------------------------------------------------------------------------

def smoothstep(a: float, b: float, x):
    """0→1 ramp; works with floats and numpy arrays (terrain math is vectorized).
    Bounds a/b may be scalars or arrays; callers never pass a == b."""
    import numpy as np

    t = np.clip((x - a) / (b - a), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def mix(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


def _np():
    """numpy, lazily (Blender bundles it; keeps this module importable elsewhere)."""
    import numpy

    return numpy


# ---------------------------------------------------------------------------
# Terrain features (macro form — intentional, not noise)
# ---------------------------------------------------------------------------

# The mountain MASS is an authored coarse heightfield (11 x 9 control points,
# cosine-interpolated) — direct control over the macro form, no gaussian
# stacking surprises. Rows run north (y=-1400) -> south (y=+1800); columns
# west (x=-2000) -> east (x=+2000). Values are meters.
CONTROL_XS = [-2000.0, -1600.0, -1200.0, -800.0, -400.0, 0.0, 400.0, 800.0,
              1200.0, 1600.0, 2000.0]
CONTROL_YS = [-1400.0, -1000.0, -600.0, -200.0, 200.0, 600.0, 1000.0, 1400.0,
              1800.0]

# Authored control heights ([row][col] = [y][x], meters).
CONTROL_H = [
    # y=-1400: north rim behind the summit dome (falls off-play).
    [520.0, 560.0, 620.0, 700.0, 850.0, 880.0, 860.0, 800.0, 760.0, 680.0, 600.0],
    # y=-1000: upper north face / dome shoulders.
    [430.0, 480.0, 560.0, 660.0, 860.0, 920.0, 880.0, 800.0, 750.0, 660.0, 560.0],
    # y= -600: summit dome band.
    [350.0, 430.0, 520.0, 620.0, 880.0, 940.0, 860.0, 790.0, 750.0, 720.0, 540.0],
    # y= -200: upper face (leques ~880-905 near x -400..400).
    [270.0, 350.0, 460.0, 560.0, 800.0, 750.0, 700.0, 720.0, 730.0, 640.0, 460.0],
    # y=  200: mid face / benches / olimpo saddle.
    [220.0, 290.0, 400.0, 480.0, 600.0, 560.0, 540.0, 580.0, 640.0, 540.0, 400.0],
    # y=  600: lower benches (mirador/pinguino/cururo) + la copa top.
    [190.0, 250.0, 340.0, 420.0, 460.0, 430.0, 420.0, 460.0, 540.0, 460.0, 360.0],
    # y= 1000: valley approach (base plain, east valley ~300-400).
    [170.0, 210.0, 260.0, 320.0, 350.0, 320.0, 320.0, 360.0, 400.0, 370.0, 300.0],
    # y= 1400: base plain (vila main / west / las zorras ~150).
    [160.0, 180.0, 200.0, 230.0, 210.0, 160.0, 155.0, 190.0, 230.0, 240.0, 230.0],
    # y= 1800: south rim (containment shoulder).
    [190.0, 210.0, 240.0, 260.0, 240.0, 210.0, 200.0, 240.0, 280.0, 300.0, 280.0],
]


def _cos(t):
    """Cosine falloff 0→1; works with floats and numpy arrays."""
    import numpy as np

    return (1.0 - np.cos(np.asarray(t, dtype=float) * math.pi)) * 0.5


def control_height(x, y):
    """Cosine-interpolated authored control field (vectorized)."""
    import numpy as np

    fx = np.clip((x - CONTROL_XS[0]) / (CONTROL_XS[1] - CONTROL_XS[0]), 0.0,
                 len(CONTROL_XS) - 1.001)
    fy = np.clip((y - CONTROL_YS[0]) / (CONTROL_YS[1] - CONTROL_YS[0]), 0.0,
                 len(CONTROL_YS) - 1.001)
    cx = np.floor(fx).astype(int)
    cy = np.floor(fy).astype(int)
    tx = _cos(fx - cx)
    ty = _cos(fy - cy)

    grid = np.array(CONTROL_H)
    h00 = grid[cy, cx]
    h10 = grid[cy, cx + 1]
    h01 = grid[cy + 1, cx]
    h11 = grid[cy + 1, cx + 1]
    return (h00 * (1 - tx) + h10 * tx) * (1 - ty) + (h01 * (1 - tx) + h11 * tx) * ty


def _gauss(x, y, cx, cy, sx, sy):
    import numpy as np

    return np.exp(-0.5 * (((x - cx) / sx) ** 2 + ((y - cy) / sy) ** 2))


def _ridge_distance(x, y, points):
    """Distance to a polyline (vectorized over x, y arrays)."""
    import numpy as np

    dist = None
    for (ax, ay), (bx, by) in zip(points, points[1:]):
        ex, ey = bx - ax, by - ay
        length2 = ex * ex + ey * ey
        t = ((x - ax) * ex + (y - ay) * ey) / length2
        t = np.clip(t, 0.0, 1.0)
        dx = x - (ax + ex * t)
        dy = y - (ay + ey * t)
        d = np.sqrt(dx * dx + dy * dy)
        dist = d if dist is None else np.minimum(dist, d)
    return dist

# Local gaussian details ON TOP of the control field.
# (cx, cy, sx, sy, peak) — the summit dome crown rounds the plateau.
DETAILS = [
    (-150.0, -650.0, 240.0, 200.0, 45.0),
    # Cono Este cone (distinctive east-sector cone).
    (1190.0, -120.0, 190.0, 170.0, 55.0),
    # Pioneros bowl headwall.
    (1600.0, -420.0, 240.0, 200.0, 60.0),
]

# (points, halfwidth, height) — crests added on top of the control field.
RIDGES = [
    # Cornisa ridge: summit shoulder -> east portal.
    (
        [(-80.0, -700.0), (300.0, -640.0), (700.0, -520.0), (1060.0, -330.0)],
        190.0,
        60.0,
    ),
    # Yaretas crest: west shoulder -> Yaretas top.
    (
        [(-420.0, -520.0), (-750.0, -330.0), (-1020.0, -110.0), (-1130.0, 170.0)],
        170.0,
        55.0,
    ),
]

# (cx, cy, sx, sy, depth) — bowls and dells (negative features).
BOWLS = [
    # Freeride dell between the central and east face fans.
    (60.0, -260.0, 190.0, 170.0, 26.0),
    # Bowl under the cornisa west (piste 25 line).
    (260.0, -580.0, 230.0, 150.0, 22.0),
    # Pioneros bowl (drains south from the high point).
    (1520.0, 40.0, 320.0, 300.0, 55.0),
    # Saddle dip at Olimpo (the flat hub between cone and copa).
    (1140.0, 200.0, 240.0, 220.0, 20.0),
]

# (cx, cy, radius, target_z, inner) — plateaus blended toward a fixed height.
# ORDER MATTERS: later benches win where two overlap.
BENCHES = [
    # Base village plains first (biggest footprints).
    (100.0, 1250.0, 520.0, 128.0, 380.0),   # main base
    (-1000.0, 1120.0, 560.0, 150.0, 480.0), # west base (chico/yaretas)
    (1280.0, 1420.0, 330.0, 148.0, 260.0),  # las zorras base
    (1290.0, 1000.0, 300.0, 305.0, 240.0),  # east valley floor (la copa base)
    # Summit plaza (disembark hub).
    (-150.0, -620.0, 95.0, SUMMIT_Z - 4.0, 55.0),
    # Upper face fans (the leques — where the summit pistes start).
    (-330.0, -505.0, 120.0, 890.0, 70.0),   # west fan (3·4)
    (-35.0, -545.0, 120.0, 900.0, 70.0),    # central fan (5·6·7)
    (175.0, -465.0, 110.0, 870.0, 65.0),    # east fan (8-15)
    # El Mirador restaurant bench (mid-mountain hub).
    (-20.0, 560.0, 80.0, 378.0, 45.0),
    # Mid benches where lower lifts top out.
    (-150.0, 470.0, 85.0, 452.0, 48.0),   # Pingüino top
    (380.0, 520.0, 85.0, 438.0, 48.0),    # Cururo top
    (-620.0, 210.0, 85.0, 462.0, 48.0),   # Colorado Chico top
    (-1020.0, -110.0, 85.0, 566.0, 50.0), # Yaretas top
    # East sector hubs.
    (1190.0, -130.0, 80.0, 782.0, 46.0),  # Cono Este top
    (1540.0, -300.0, 90.0, 780.0, 50.0),  # Pioneros top
    (1060.0, -340.0, 80.0, 770.0, 46.0),  # Cornisa east portal
    (1170.0, 390.0, 80.0, 610.0, 44.0),   # La Copa top
    # Las Zorras beginner morrote (small hill above the base plain).
    (1180.0, 860.0, 75.0, 330.0, 40.0),
]

# Containment shoulders: the world edges rise so the playable bowl reads as a
# basin (no invisible walls — just obvious steep terrain).
CONTAIN_X = 1800.0  # starts rising inside this |x|
CONTAIN_Y_SOUTH = 1620.0
CONTAIN_Y_NORTH = -1250.0
CONTAIN_H = 110.0

# Bench falloff must span at least ~4.5 grid cells, or the 16 m grid aliases
# the smoothstep into a vertical wall (measured: 63 m step between neighbors).
BENCH_MIN_TRANSITION_M = 72.0


def base_height(x, y):
    """Raw (pre-groom) terrain height. Vectorized over numpy arrays."""
    import numpy as np

    h = control_height(x, y)

    for cx, cy, sx, sy, peak in DETAILS:
        h += peak * _gauss(x, y, cx, cy, sx, sy)

    for points, halfwidth, height in RIDGES:
        d = _ridge_distance(x, y, points)
        w = 1.0 - smoothstep(0.35, 1.0, d / halfwidth)
        h += height * w

    for cx, cy, sx, sy, depth in BOWLS:
        h -= depth * _gauss(x, y, cx, cy, sx, sy)

    for cx, cy, radius, target, inner in BENCHES:
        d = np.sqrt((x - cx) ** 2 + (y - cy) ** 2)
        # Adaptive transition: the fade ring widens with the local height
        # delta so a deep base bench gets a ~34° valley wall instead of a
        # cliff (fixed rings alias into 60-90 m steps on the 16 m grid).
        transition = np.maximum(BENCH_MIN_TRANSITION_M, np.abs(h - target) * 1.5)
        start = np.maximum(1.0, radius - transition)
        w = 1.0 - smoothstep(start, radius, d)
        h = h * (1.0 - w) + target * w

    # Containment shoulders (x east/west, y south/north).
    hx = np.maximum(
        smoothstep(CONTAIN_X, MAX_X - 20.0, x),
        smoothstep(-CONTAIN_X, MIN_X + 20.0, x),
    )
    hy = np.maximum(
        smoothstep(CONTAIN_Y_SOUTH, MAX_Y - 20.0, y),
        smoothstep(CONTAIN_Y_NORTH, MIN_Y + 20.0, y),
    )
    h += CONTAIN_H * np.maximum(hx, hy)

    # Organic micro relief (sub-2 m; grooming flattens corridors).
    und = (
        np.sin(x * 0.011 + y * 0.007) * np.cos(y * 0.009 - x * 0.005)
    ) * UNDULATION_M
    # Keep summit plaza and the base valley calm.
    calm = np.full_like(x, 1.0)
    for cx, cy, radius, _t, inner in (
        (-150.0, -620.0, 160.0, 0.0, 110.0),
        (100.0, 1250.0, 560.0, 0.0, 420.0),
    ):
        d = np.sqrt((x - cx) ** 2 + (y - cy) ** 2)
        calm = calm * (smoothstep(inner, radius, d))
    h += und * calm
    return h


def terrain_height_at(x: float, y: float) -> float:
    """Scalar convenience over base_height (raw, pre-groom)."""
    import numpy as np

    return float(base_height(np.array([x], dtype=float), np.array([y], dtype=float))[0])


# ---------------------------------------------------------------------------
# Lifts
# ---------------------------------------------------------------------------

# (id, display_name, [(x, y), ...] bottom -> top, speed_mps, seat_drop_m)
# z is derived from terrain + clearance in the create script.
LIFTS = [
    ("condor", "Cóndor",
     [(300.0, 1080.0), (300.0, 780.0), (250.0, 460.0), (170.0, 130.0),
      (120.0, -180.0), (100.0, -480.0)],
     3.0, 4.0),
    ("el_leon", "El León",
     [(-60.0, 480.0), (-90.0, 230.0), (-130.0, -30.0), (-160.0, -200.0),
      (-180.0, -350.0)],
     3.0, 4.0),
    ("la_liebre", "La Liebre",
     [(-340.0, -140.0), (-345.0, -330.0), (-330.0, -540.0)],
     3.0, 4.0),
    ("cornisa", "Cornisa",
     [(1060.0, -330.0), (890.0, -450.0), (700.0, -530.0), (500.0, -600.0),
      (300.0, -670.0), (120.0, -710.0), (-80.0, -660.0)],
     3.0, 4.0),
    ("yaretas", "Yaretas",
     [(-1150.0, 780.0), (-1140.0, 520.0), (-1100.0, 240.0), (-1050.0, -10.0),
      (-1020.0, -120.0)],
     3.0, 4.0),
    ("colorado_chico", "Colorado Chico",
     [(-580.0, 1000.0), (-595.0, 700.0), (-610.0, 450.0), (-620.0, 200.0)],
     3.0, 4.0),
    ("pinguino", "Pingüino",
     [(-80.0, 1100.0), (-110.0, 860.0), (-130.0, 660.0), (-150.0, 480.0)],
     3.0, 4.0),
    ("cururo", "Cururo",
     [(430.0, 1080.0), (415.0, 850.0), (395.0, 660.0), (380.0, 520.0)],
     3.0, 4.0),
    ("cono_este", "Cono Este",
     [(1080.0, 420.0), (1110.0, 220.0), (1150.0, 30.0), (1190.0, -120.0)],
     3.0, 4.0),
    ("los_pioneros", "Los Pioneros",
     [(1480.0, 520.0), (1495.0, 260.0), (1510.0, -10.0), (1540.0, -280.0)],
     3.0, 4.0),
    ("la_copa", "La Copa",
     [(1230.0, 1000.0), (1215.0, 790.0), (1195.0, 580.0), (1170.0, 390.0)],
     3.0, 4.0),
    ("las_zorras", "Las Zorras",
     [(1230.0, 1400.0), (1215.0, 1210.0), (1195.0, 1030.0), (1180.0, 860.0)],
     3.0, 4.0),
]

LIFT_CLEARANCE_END_M = 8.0   # cable height above terrain at stations
LIFT_CLEARANCE_MID_M = 11.0  # cable height above terrain mid-span


# ---------------------------------------------------------------------------
# Pistes
# ---------------------------------------------------------------------------
# (id, difficulty, width, [(x, y), ...] top -> bottom, start_region)
# z follows the groomed profile (create script).
PISTES = [
    # --- leque frontal oeste ---
    ("03", "red", 16.0,
     [(-380.0, -560.0), (-430.0, -380.0), (-420.0, -180.0), (-370.0, 20.0),
      (-345.0, 210.0), (-330.0, 340.0)],
     "RUN_START_summit_west"),
    ("04", "red", 14.0,
     [(-300.0, -580.0), (-290.0, -350.0), (-270.0, -120.0), (-245.0, 110.0),
      (-230.0, 320.0)],
     "RUN_START_summit_west"),
    # --- leque frontal central ---
    ("05", "red", 14.0,
     [(-180.0, -560.0), (-160.0, -340.0), (-140.0, -120.0), (-105.0, 120.0),
      (-90.0, 330.0)],
     "RUN_START_summit_central"),
    ("06", "blue", 26.0,
     [(-60.0, -590.0), (-90.0, -380.0), (-30.0, -160.0), (-75.0, 60.0),
      (-25.0, 280.0), (-60.0, 470.0), (-15.0, 560.0)],
     "RUN_START_summit_central"),
    ("07", "red", 14.0,
     [(10.0, -560.0), (40.0, -330.0), (70.0, -110.0), (100.0, 140.0),
      (115.0, 360.0)],
     "RUN_START_summit_central"),
    # --- leque frontal leste ---
    ("08", "red", 14.0,
     [(90.0, -540.0), (130.0, -320.0), (160.0, -90.0), (190.0, 150.0),
      (205.0, 380.0)],
     "RUN_START_summit_east"),
    ("09", "red", 14.0,
     [(170.0, -500.0), (230.0, -280.0), (260.0, -50.0), (290.0, 190.0),
      (310.0, 420.0)],
     "RUN_START_summit_east"),
    ("10", "blue", 24.0,
     [(60.0, -460.0), (40.0, -210.0), (30.0, 40.0), (20.0, 290.0),
      (5.0, 540.0), (0.0, 590.0)],
     "RUN_START_summit_east"),
    ("11", "red", 16.0,
     [(120.0, -440.0), (150.0, -210.0), (170.0, 20.0), (190.0, 260.0)],
     "RUN_START_summit_east"),
    ("13", "blue", 22.0,
     [(140.0, -480.0), (250.0, -380.0), (290.0, -180.0), (320.0, 60.0),
      (345.0, 300.0)],
     "RUN_START_summit_east"),
    ("15", "blue", 20.0,
     [(180.0, -500.0), (300.0, -390.0), (450.0, -60.0), (480.0, 180.0),
      (505.0, 410.0)],
     "RUN_START_summit_east"),
    # --- face leste baixa (verdes 16/18) ---
    ("16", "green", 26.0,
     [(460.0, -180.0), (530.0, 40.0), (570.0, 260.0), (590.0, 470.0)],
     "RUN_START_face_east"),
    ("18", "green", 26.0,
     [(630.0, -120.0), (700.0, 60.0), (655.0, 240.0), (730.0, 430.0),
      (685.0, 620.0), (760.0, 800.0), (720.0, 980.0), (805.0, 1130.0)],
     "RUN_START_face_east"),
    # --- cornisa (itinerários de crista) ---
    ("25", "black", 10.0,
     [(0.0, -690.0), (140.0, -620.0), (280.0, -575.0), (400.0, -535.0),
      (500.0, -505.0)],
     "RUN_START_cornisa_west"),
    ("26", "black", 10.0,
     [(500.0, -505.0), (660.0, -465.0), (830.0, -405.0), (980.0, -350.0)],
     "RUN_START_cornisa_mid"),
    # --- setor leste ---
    ("31", "red", 14.0,
     [(1060.0, -300.0), (1090.0, -140.0), (1110.0, 20.0), (1130.0, 180.0)],
     "RUN_START_cornisa_top"),
    ("38", "red", 14.0,
     [(1150.0, 240.0), (1120.0, 430.0), (1090.0, 620.0), (1065.0, 790.0)],
     "RUN_START_olimpo"),
    ("44", "blue", 22.0,
     [(1210.0, 120.0), (1255.0, 300.0), (1225.0, 470.0), (1285.0, 650.0),
      (1310.0, 840.0)],
     "RUN_START_olimpo"),
    ("50", "blue", 24.0,
     [(1540.0, -260.0), (1490.0, 0.0), (1440.0, 260.0), (1390.0, 520.0),
      (1340.0, 780.0), (1295.0, 1020.0), (1265.0, 1170.0)],
     "RUN_START_pioneros"),
    ("56", "red", 14.0,
     [(1560.0, -150.0), (1520.0, 80.0), (1470.0, 330.0), (1430.0, 580.0),
      (1390.0, 830.0), (1355.0, 1080.0), (1330.0, 1220.0)],
     "RUN_START_pioneros"),
    ("58", "green", 26.0,
     [(1530.0, -230.0), (1475.0, 20.0), (1462.0, 240.0), (1435.0, 420.0),
      (1395.0, 600.0)],
     "RUN_START_pioneros"),
    ("67", "blue", 20.0,
     [(1560.0, -240.0), (1580.0, 40.0), (1560.0, 280.0), (1530.0, 480.0)],
     "RUN_START_pioneros"),
    ("70", "black", 10.0,
     [(1580.0, -180.0), (1620.0, 80.0), (1610.0, 320.0), (1580.0, 500.0)],
     "RUN_START_pioneros"),
    # --- setor oeste (Yaretas) ---
    ("73", "red", 14.0,
     [(-900.0, -120.0), (-950.0, 160.0), (-1000.0, 440.0), (-1080.0, 800.0)],
     "RUN_START_yaretas"),
    ("74", "blue", 20.0,
     [(-980.0, -60.0), (-1010.0, 240.0), (-1050.0, 540.0), (-1100.0, 830.0),
      (-1130.0, 1030.0)],
     "RUN_START_yaretas"),
    ("75", "blue", 20.0,
     [(-990.0, -90.0), (-920.0, 320.0), (-960.0, 620.0), (-1010.0, 910.0),
      (-1040.0, 1100.0)],
     "RUN_START_yaretas"),
    # --- banco oeste (Colorado Chico) ---
    ("76", "blue", 22.0,
     [(-620.0, 220.0), (-590.0, 500.0), (-565.0, 800.0), (-555.0, 1090.0)],
     "RUN_START_chico"),
    ("78", "blue", 22.0,
     [(-560.0, 240.0), (-400.0, 540.0), (-390.0, 820.0), (-430.0, 1080.0),
      (-490.0, 1180.0)],
     "RUN_START_chico"),
    # --- banco central (Pingüino / Mirador) ---
    ("79", "green", 26.0,
     [(-35.0, 585.0), (-65.0, 760.0), (-50.0, 950.0), (-30.0, 1140.0)],
     "RUN_START_mirador"),
    ("80", "green", 30.0,
     [(-10.0, 620.0), (35.0, 760.0), (-30.0, 900.0), (25.0, 1030.0),
      (-15.0, 1160.0), (40.0, 1300.0)],
     "RUN_START_mirador"),
    ("81", "blue", 22.0,
     [(-220.0, 340.0), (-200.0, 620.0), (-180.0, 890.0), (-160.0, 1140.0)],
     "RUN_START_pinguino"),
    ("82", "green", 26.0,
     [(-80.0, 360.0), (-30.0, 500.0), (-90.0, 660.0), (-35.0, 820.0),
      (-85.0, 980.0), (-30.0, 1140.0)],
     "RUN_START_pinguino"),
    ("83", "green", 28.0,
     [(-150.0, 480.0), (-105.0, 620.0), (-160.0, 780.0), (-110.0, 940.0),
      (-160.0, 1090.0), (-110.0, 1200.0)],
     "RUN_START_pinguino"),
    # --- banco leste (Cururo) ---
    ("85", "blue", 22.0,
     [(120.0, 400.0), (130.0, 670.0), (120.0, 930.0), (110.0, 1180.0)],
     "RUN_START_mid_east"),
    ("86", "blue", 22.0,
     [(210.0, 420.0), (220.0, 690.0), (210.0, 950.0), (200.0, 1200.0)],
     "RUN_START_mid_east"),
    ("87", "blue", 22.0,
     [(320.0, 450.0), (330.0, 710.0), (330.0, 970.0), (400.0, 1200.0)],
     "RUN_START_mid_east"),
    # --- vale leste / Las Zorras ---
    ("89", "blue", 22.0,
     [(510.0, 420.0), (640.0, 620.0), (780.0, 820.0), (920.0, 990.0),
      (1050.0, 1130.0), (1150.0, 1230.0)],
     "RUN_START_cururo"),
    ("97", "blue", 24.0,
     [(430.0, 1080.0), (580.0, 1180.0), (730.0, 1270.0), (880.0, 1340.0),
      (1030.0, 1400.0)],
     "RUN_START_valley_east"),
    ("99", "green", 30.0,
     [(1180.0, 880.0), (1215.0, 970.0), (1175.0, 1060.0), (1215.0, 1150.0),
      (1185.0, 1250.0), (1220.0, 1340.0), (1215.0, 1400.0)],
     "RUN_START_copa_base"),
    ("100", "green", 30.0,
     [(1130.0, 900.0), (1165.0, 990.0), (1125.0, 1080.0), (1160.0, 1170.0),
      (1130.0, 1270.0), (1165.0, 1360.0), (1180.0, 1420.0)],
     "RUN_START_copa_base"),
]

# Grooming constants (create script applies them to the grid).
GROOM_RESAMPLE_STEP_M = 8.0
GROOM_SMOOTH_WINDOW = 3
GROOM_SMOOTH_PASSES = 1
GROOM_REACH_EXTRA_M = 32.0   # blend reach beyond width/2 (wide = no terracing)
MIN_GRADE_DEG = 2.5          # memory: terrain cannot hold <2° stretches
MAX_GRADE_DEG = 45.0         # clamp only guards cliffs; the face may be steep


# ---------------------------------------------------------------------------
# Gameplay empties
# ---------------------------------------------------------------------------

# (id, x, y, radius) — kind comes from the RUN_START_/RUN_FINISH_ prefix.
RUN_REGIONS = [
    ("RUN_START_summit_west", -340.0, -565.0, 34.0),
    ("RUN_START_summit_central", -35.0, -545.0, 34.0),
    ("RUN_START_summit_east", 175.0, -465.0, 34.0),
    ("RUN_START_condor_top", 95.0, -490.0, 32.0),
    ("RUN_START_face_east", 545.0, -150.0, 30.0),
    ("RUN_START_cornisa_west", -25.0, -700.0, 32.0),
    ("RUN_START_cornisa_mid", 505.0, -500.0, 28.0),
    ("RUN_START_cornisa_top", 1055.0, -325.0, 30.0),
    ("RUN_START_yaretas", -1020.0, -115.0, 30.0),
    ("RUN_START_chico", -618.0, 205.0, 30.0),
    ("RUN_START_pinguino", -148.0, 475.0, 28.0),
    ("RUN_START_mirador", -18.0, 565.0, 32.0),
    ("RUN_START_mid_east", 215.0, 415.0, 30.0),
    ("RUN_START_cururo", 382.0, 515.0, 28.0),
    ("RUN_START_valley_east", 432.0, 1085.0, 30.0),
    ("RUN_START_olimpo", 1140.0, 185.0, 30.0),
    ("RUN_START_pioneros", 1538.0, -285.0, 30.0),
    ("RUN_START_copa_base", 1232.0, 1005.0, 32.0),
    ("RUN_FINISH_base_main", 100.0, 1265.0, 42.0),
    ("RUN_FINISH_base_west", -420.0, 1160.0, 36.0),
    ("RUN_FINISH_base_east", 452.0, 1150.0, 36.0),
    ("RUN_FINISH_las_zorras", 1205.0, 1415.0, 42.0),
]

# (id, x, y, radius) — boarding zone of each lift (near LIFT_BOTTOM_<id>).
BOARD_REGIONS = [
    ("LIFT_BOARD_condor", 300.0, 1080.0, 24.0),
    ("LIFT_BOARD_el_leon", -60.0, 480.0, 22.0),
    ("LIFT_BOARD_la_liebre", -340.0, -140.0, 22.0),
    ("LIFT_BOARD_cornisa", 1060.0, -330.0, 24.0),
    ("LIFT_BOARD_yaretas", -1150.0, 780.0, 22.0),
    ("LIFT_BOARD_colorado_chico", -580.0, 1000.0, 22.0),
    ("LIFT_BOARD_pinguino", -80.0, 1100.0, 22.0),
    ("LIFT_BOARD_cururo", 430.0, 1080.0, 22.0),
    ("LIFT_BOARD_cono_este", 1080.0, 420.0, 22.0),
    ("LIFT_BOARD_los_pioneros", 1480.0, 520.0, 22.0),
    ("LIFT_BOARD_la_copa", 1230.0, 1000.0, 22.0),
    ("LIFT_BOARD_las_zorras", 1230.0, 1400.0, 22.0),
]

# (id, x, y, yaw_deg) — disembark spawn of each lift (faces downhill route).
# yaw 0 = facing south/downhill (+Y blender); positive rotates toward east.
LIFT_EXITS = [
    ("LIFT_EXIT_condor", 88.0, -462.0, 4.0),
    ("LIFT_EXIT_el_leon", -192.0, -332.0, -8.0),
    ("LIFT_EXIT_la_liebre", -318.0, -522.0, -4.0),
    ("LIFT_EXIT_cornisa", -68.0, -646.0, -5.0),
    ("LIFT_EXIT_yaretas", -1008.0, -102.0, 12.0),
    ("LIFT_EXIT_colorado_chico", -606.0, 216.0, -6.0),
    ("LIFT_EXIT_pinguino", -162.0, 462.0, 4.0),
    ("LIFT_EXIT_cururo", 368.0, 505.0, 6.0),
    ("LIFT_EXIT_cono_este", 1202.0, -108.0, 22.0),
    ("LIFT_EXIT_los_pioneros", 1552.0, -268.0, -18.0),
    ("LIFT_EXIT_la_copa", 1160.0, 376.0, -10.0),
    ("LIFT_EXIT_las_zorras", 1168.0, 848.0, 2.0),
]

# (id, x, y, yaw_deg) — generic spawns (player start + dev positions).
SPAWNS = [
    ("SPAWN_summit_plaza", -150.0, -600.0, 0.0),
    ("SPAWN_base_main", 60.0, 1240.0, 180.0),
]

# (id, x, y, yaw_deg, label, difficulty)
SIGNS = [
    ("SIGN_summit_west", -196.0, -585.0, 0.0, "← 3·4", "red"),
    ("SIGN_summit_central", -150.0, -585.0, 0.0, "↓ 5·6·7", "blue"),
    ("SIGN_summit_east", -104.0, -585.0, 0.0, "→ 8-15", "blue"),
    ("SIGN_summit_cornisa", -60.0, -585.0, 0.0, "↗ CORNISA 25·26", "black"),
    ("SIGN_cornisa_top_east", 1020.0, -290.0, 40.0, "→ 31 OLIMPO", "red"),
    ("SIGN_cornisa_top_west", 1000.0, -350.0, 220.0, "↑ CORNISA", "black"),
    ("SIGN_olimpo", 1150.0, 220.0, 0.0, "↓ 38 · 44", "blue"),
    ("SIGN_pioneros", 1510.0, -250.0, 0.0, "↓ 50 · 56 · 67", "blue"),
    ("SIGN_yaretas", -990.0, -80.0, 8.0, "↓ 73 · 74 · 75", "blue"),
    ("SIGN_chico", -590.0, 250.0, -6.0, "↓ 76 · 78", "blue"),
    ("SIGN_mirador", -45.0, 545.0, 0.0, "↓ 79 · 80 · 82", "green"),
    ("SIGN_cururo", 402.0, 545.0, 6.0, "↓ 85 · 86 · 89", "blue"),
]

# Station empties are derived from LIFTS ends (LIFT_BOTTOM_<id>/LIFT_TOP_<id>).


# ---------------------------------------------------------------------------
# Blockout buildings (visual-only primitives)
# ---------------------------------------------------------------------------

# (id, x, y, footprint_x, footprint_y, height, yaw_deg)
BUILDINGS = [
    # Vila principal (base central) — lodge/hotel masses.
    ("BLD_lodge_norte", -30.0, 1160.0, 46.0, 18.0, 14.0, 0.0),
    ("BLD_hotel_central", 60.0, 1195.0, 60.0, 22.0, 20.0, 0.0),
    ("BLD_hotel_sul", 40.0, 1250.0, 48.0, 18.0, 16.0, 0.0),
    ("BLD_refugio_leste", 170.0, 1210.0, 30.0, 16.0, 10.0, 12.0),
    ("BLD_escuela", -120.0, 1210.0, 26.0, 14.0, 8.0, -8.0),
    ("BLD_ticketeria", 10.0, 1130.0, 24.0, 12.0, 6.0, 0.0),
    # Base oeste (Colorado Chico).
    ("BLD_chico_refugio", -500.0, 985.0, 26.0, 14.0, 8.0, 0.0),
    # Yaretas base.
    ("BLD_yaretas_refugio", -1130.0, 815.0, 24.0, 14.0, 7.0, 6.0),
    # El Mirador (restaurante de montanha).
    ("BLD_mirador", -20.0, 585.0, 30.0, 16.0, 7.0, 0.0),
    # El Olimpo (restaurante do setor leste).
    ("BLD_olimpo", 1128.0, 148.0, 28.0, 15.0, 7.0, -20.0),
    # Base Cóndor / Las Zorras.
    ("BLD_zorras_refugio", 1262.0, 1385.0, 26.0, 14.0, 8.0, -14.0),
    ("BLD_zorras_ticketeria", 1230.0, 1352.0, 18.0, 10.0, 5.0, -14.0),
]


# ---------------------------------------------------------------------------
# Reference cameras (approximate the trail-map viewpoints)
# ---------------------------------------------------------------------------

# (id, location(x, y, z), look_at(x, y, z), lens_mm)
# Positions stay INSIDE the horizon skirt ring (radius < ~2450 from (0, 200))
# or above its peaks, aiming down at the terrain.
REFERENCE_CAMERAS = [
    ("CAM_map_overview", (60.0, 2050.0, 1500.0), (-120.0, -400.0, 420.0), 28.0),
    ("CAM_map_central", (-150.0, 2050.0, 1150.0), (-60.0, -400.0, 520.0), 35.0),
    ("CAM_map_east", (2050.0, 1450.0, 1150.0), (1300.0, 150.0, 520.0), 35.0),
]

# Trail map images (reference empties; hide_render = True).
REFERENCE_IMAGES = [
    ("REF_map_overview", "trail_map_overview.png", (1450.0, 2100.0, 500.0)),
    ("REF_map_central", "trail_map_central.png", (900.0, 1300.0, 500.0)),
    ("REF_map_east", "trail_map_east.png", (2350.0, 1500.0, 500.0)),
]


# ---------------------------------------------------------------------------
# Derived helpers
# ---------------------------------------------------------------------------

def lift_by_id(lift_id: str):
    for lift in LIFTS:
        if lift[0] == lift_id:
            return lift
    raise KeyError(f"lift not found: {lift_id}")


def piste_ids() -> list[str]:
    return [p[0] for p in PISTES]


def check_ids_unique() -> None:
    ids = (
        [f"LIFT_{lift[0]}" for lift in LIFTS]
        + [f"PISTE_{pid}" for pid in piste_ids()]
        + [r[0] for r in RUN_REGIONS]
        + [b[0] for b in BOARD_REGIONS]
        + [e[0] for e in LIFT_EXITS]
        + [s[0] for s in SPAWNS]
        + [s[0] for s in SIGNS]
    )
    dupes = {i for i in ids if ids.count(i) > 1}
    if dupes:
        raise ValueError(f"duplicate authored ids: {sorted(dupes)}")
    # every piste start region must exist
    regions = {r[0] for r in RUN_REGIONS}
    for pid, _diff, _w, _pts, start in PISTES:
        if start not in regions:
            raise ValueError(f"piste {pid}: unknown start region {start}")


check_ids_unique()
