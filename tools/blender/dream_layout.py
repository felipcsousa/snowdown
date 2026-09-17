"""DREAM mountain layout — pure data & math (P12.2 Fase A/C).

Single home of the DREAM surface definition for the Blender pipeline:

  * ``dream_height_legacy``  — EXACT port of the TS ``dreamHeight`` (frozen
    bootstrap, validated cross-language by tests/dreamBootstrap.test.ts
    against dream_sample_grid.json). Never edit by hand: it pins the
    extraction contract.
  * ``dream_height_authored`` — the P12.2 target geography (§2.2 of
    docs/P12_2_WORLD_TOPOLOGY.md): legacy base + closed-world modifiers
    (west/east spines, north crown, south moraine, exterior wall falls).
    The 8 m grid authored from THIS function is the starting mesh of
    dream.blend; hand edits on the saved .blend are authoritative after
    creation (ADR-021 pattern).
  * piste/lift/gameplay anchor data — the same ids and positions the
    runtime ships today (ids never change).

Coordinates here are RUNTIME space (Y-up, downhill -Z). The create script
mirrors to Blender Z-up (y_bl = -z_rt, z_bl = y_rt) at build time.

Pure module: no bpy. Blender scripts import it; sample emission runs on
plain python3.
"""

from __future__ import annotations

import json
import math
import os

# --- DREAM world constants (mirror of dreamMountain.ts DREAM/BASE_PAD) ------
DREAM = {
    "length": 4400.0,
    "width": 44.0,
    "feather": 18.0,
    "summit_y": 1420.0,
    "min_z": -4800.0,
    "max_z": 200.0,
    "half_extent": 1100.0,
    "row_step": 8.0,
}

BASE_PAD = {
    "y": 150.0,
    "z_start": 4000.0,
    "z_full": 4300.0,
    "x_center": -60.0,
    "x_half": 430.0,
    "x_feather": 210.0,
}

# P12.2: the flat pad feather ends BEFORE the south moraine rises (village
# stays flat; the bowl wall takes over south of the last hamlet row).
PAD_SOUTH_FADE_Z0 = 4600.0  # -z where the pad starts releasing flatness
PAD_SOUTH_FADE_Z1 = 4700.0  # -z where the pad has no influence anymore


def smooth(a: float, b: float, x: float) -> float:
    t = max(0.0, min(1.0, (x - a) / (b - a)))
    return t * t * (3.0 - 2.0 * t)


def dream_center_x(z: float) -> float:
    distance = max(0.0, min(DREAM["length"], -z))
    return 240.0 * math.sin(distance / DREAM["length"] * math.pi * 2.0) * smooth(0.0, 350.0, distance)


def profile(z: float) -> float:
    if z > 0:
        return DREAM["summit_y"] + 0.3 * z - 0.001 * z * z
    if z >= -4000.0:
        return DREAM["summit_y"] + 0.3 * z
    d = min(600.0, -z - 4000.0)
    return 220.0 - 0.3 * d + 0.00025 * d * d


def base_pad_mask(x: float, z: float) -> float:
    return smooth(BASE_PAD["z_start"], BASE_PAD["z_full"], -z) * (
        1.0 - smooth(BASE_PAD["x_half"], BASE_PAD["x_half"] + BASE_PAD["x_feather"],
                     abs(x - BASE_PAD["x_center"]))
    )


# --- lane polylines (identical waypoints to dreamMountain.ts) ---------------
PINGUINO_POINTS = [
    (-348.8, -400.0), (-276.8, -1100.0), (-364.8, -1900.0),
    (-284.8, -2700.0), (-364.8, -3450.0), (-284.8, -4000.0),
]
ZORROS_POINTS = [
    (-560.0, -500.0), (-480.0, -1200.0), (-576.0, -2000.0),
    (-488.0, -2800.0), (-568.0, -3500.0), (-480.0, -4300.0),
]
MIRADOR_POINTS = [
    (580.0, -500.0), (652.0, -1200.0), (548.0, -2000.0),
    (636.0, -2650.0), (572.0, -3300.0), (660.0, -4000.0),
]


def connector_points() -> list[tuple[float, float]]:
    pts = []
    z = -1600.0
    while z >= -2350.0:
        pts.append((dream_center_x(z) + 70.0, z))
        z -= 125.0
    return pts


def polyline_distance(x: float, z: float, segs) -> float:
    best = math.inf
    for ax, az, bx, bz in segs:
        dx, dz = bx - ax, bz - az
        len2 = dx * dx + dz * dz
        t = max(0.0, min(1.0, ((x - ax) * dx + (z - az) * dz) / len2))
        best = min(best, math.hypot(x - (ax + dx * t), z - (az + dz * t)))
    return best


def make_segments(points):
    return [(points[i][0], points[i][1], points[i + 1][0], points[i + 1][1])
            for i in range(len(points) - 1)]


CONNECTOR_SEGS = make_segments(connector_points())
PINGUINO_SEGS = make_segments(PINGUINO_POINTS)
ZORROS_SEGS = make_segments(ZORROS_POINTS)
MIRADOR_SEGS = make_segments(MIRADOR_POINTS)


def lane_distance(x: float, z: float) -> float:
    return min(
        polyline_distance(x, z, PINGUINO_SEGS),
        polyline_distance(x, z, ZORROS_SEGS),
        polyline_distance(x, z, MIRADOR_SEGS),
    )


def dream_groom_weight(x: float, z: float) -> float:
    """Port of dreamGroomWeight — authored UV `groom` (u) source."""
    if z > 25.0 or z < -DREAM["length"] - 45.0:
        return 0.0
    main = 1.0 - smooth(DREAM["width"] / 2, DREAM["width"] / 2 + DREAM["feather"],
                        abs(x - dream_center_x(z)))
    connector = 1.0 - smooth(13.0, 31.0, polyline_distance(x, z, CONNECTOR_SEGS))
    pinguino = 1.0 - smooth(14.0, 32.0, polyline_distance(x, z, PINGUINO_SEGS))
    zorros = 1.0 - smooth(13.0, 31.0, polyline_distance(x, z, ZORROS_SEGS))
    mirador = 1.0 - smooth(15.0, 33.0, polyline_distance(x, z, MIRADOR_SEGS))
    return max(main, connector, pinguino, zorros, mirador)


# --- legacy surface (EXACT TS port — frozen bootstrap) ----------------------

def _ridge(x: float, z: float) -> float:
    return (
        145.0 * math.exp(-((x + 520.0) ** 2 / 90000.0 + (z + 1250.0) ** 2 / 220000.0))
        + 180.0 * math.exp(-((x - 580.0) ** 2 / 110000.0 + (z + 2500.0) ** 2 / 270000.0))
        + 110.0 * math.exp(-((x + 580.0) ** 2 / 95000.0 + (z + 3350.0) ** 2 / 180000.0))
    )


def dream_height_raw(x: float, z: float) -> float:
    """dreamHeight WITHOUT the pad blend (shared by legacy and authored)."""
    offset = x - dream_center_x(z)
    away = smooth(55.0, 300.0, abs(offset))
    facets = 13.0 * math.sin(x / 90.0 + z / 190.0) * math.sin(z / 145.0)
    shelf = math.exp(-(((offset - 55.0) ** 2) / (2 * 65.0 ** 2)
                       + ((z + 1800.0) ** 2) / (2 * 240.0 ** 2)))
    dp = lane_distance(x, z)
    p_away = smooth(46.0, 160.0, dp)
    p_channel = -0.00035 * dp * dp * (1.0 - p_away)
    shoulder = (-0.00015 * offset * offset + _ridge(x, z) + facets) \
        * (1.0 - 0.92 * shelf) * (0.05 + 0.95 * p_away) + p_channel
    return profile(z) + away * shoulder


def dream_height_legacy(x: float, z: float) -> float:
    """Bit-faithful port of TS dreamHeight (pad blend included)."""
    h = dream_height_raw(x, z)
    bm = base_pad_mask(x, z)
    return h + (BASE_PAD["y"] - h) * bm


# --- P12.2 target geography (docs/P12_2_WORLD_TOPOLOGY.md §2.2) -------------
# Crests are monotonic polylines (x as a function of z for the lateral
# spines); amplitude interpolates linearly between control rows. Kernel is
# exp(-(d/sigma)^1.3) — flatter crest, sharper flanks than a gaussian.

WEST_CREST = {
    "rows": [  # (z, x, amplitude)
        (-200.0, -750.0, 60.0),
        (-900.0, -820.0, 95.0),
        (-2000.0, -860.0, 175.0),
        (-3100.0, -780.0, 255.0),
        (-4400.0, -690.0, 175.0),
        (-4860.0, -640.0, 30.0),
    ],
    "sigma": 300.0,
    "wall": 140.0,   # horizontal offset where the exterior fall starts
    "fall": 0.85,    # exterior fall slope (≈40°) into the visual valley
}
EAST_CREST = {
    "rows": [
        (-300.0, 820.0, 70.0),
        (-800.0, 900.0, 95.0),
        (-1900.0, 940.0, 150.0),
        (-2900.0, 860.0, 215.0),
        (-4100.0, 760.0, 150.0),
        (-4860.0, 660.0, 30.0),
    ],
    "sigma": 280.0,
    "wall": 140.0,
    "fall": 0.85,
}
NORTH_LOMBA = {
    "z": 120.0,      # crest line (transversal)
    "amp_center": 80.0,
    "amp_edge": 45.0,  # corners stay closed at the mesh border
    "edge_fade0": 600.0,
    "edge_fade1": 1050.0,
    "sigma_front": 200.0,  # south side (resort)
    "sigma_back": 60.0,    # north side (falls off the mesh edge)
}
SOUTH_MORENA = {
    "z": -4870.0,
    "amp_center": 95.0,
    "amp_edge": 25.0,
    "edge_fade0": 250.0,
    "edge_fade1": 650.0,
    "sigma_front": 110.0,  # village side
    "sigma_back": 70.0,
    "mask0": 4700.0,  # -z where the moraine starts contributing
    "mask1": 4780.0,  # -z where it is full
}
FLOOR_Y = -80.0  # safety floor for the exterior falls


def _interp_rows(rows, z):
    """(x, amp) linearly interpolated at z; rows run north -> south (z descends)."""
    if z >= rows[0][0]:
        return rows[0][1], rows[0][2]
    if z <= rows[-1][0]:
        return rows[-1][1], rows[-1][2]
    for i in range(len(rows) - 1):
        z0, x0, a0 = rows[i]
        z1, x1, a1 = rows[i + 1]
        if z >= z1:
            t = (z0 - z) / (z0 - z1)
            return x0 + (x1 - x0) * t, a0 + (a1 - a0) * t
    return rows[-1][1], rows[-1][2]


def _bump(d: float, sigma: float) -> float:
    return math.exp(-((abs(d) / sigma) ** 1.3))


def geo_bumps(x: float, z: float) -> float:
    """Additive crest field of the closed world (west/east spines + crown)."""
    g = 0.0
    for crest in (WEST_CREST, EAST_CREST):
        cx, amp = _interp_rows(crest["rows"], z)
        g += amp * _bump(x - cx, crest["sigma"])
    lomba = NORTH_LOMBA
    t = lomba["z"] - z  # >0 south of the crown (resort side)
    amp = lomba["amp_edge"] + (lomba["amp_center"] - lomba["amp_edge"]) * (
        1.0 - smooth(lomba["edge_fade0"], lomba["edge_fade1"], abs(x)))
    sigma = lomba["sigma_back"] if t < 0 else lomba["sigma_front"]
    g += amp * math.exp(-(abs(t) / sigma) ** 1.3)
    return g


def _all_lane_segs():
    """Union of every groomed corridor (S + connector + 3 transplanted greens)."""
    segs = list(CONNECTOR_SEGS) + list(PINGUINO_SEGS) + list(ZORROS_SEGS) + list(MIRADOR_SEGS)
    main_pts = [(dream_center_x(-i * 40.0), -i * 40.0) for i in range(0, 111)]
    segs += make_segments(main_pts)
    return segs


LANE_SEGS = _all_lane_segs()


def lane_protection(x: float, z: float) -> float:
    """Geo bumps fade near groomed lanes (same union the groom uses)."""
    d = polyline_distance(x, z, LANE_SEGS)
    return 0.15 + 0.85 * smooth(60.0, 200.0, d)


def south_moraine(x: float, z: float) -> float:
    """Base-basin closure south of the village (applied AFTER the pad blend)."""
    m = SOUTH_MORENA
    mask = smooth(m["mask0"], m["mask1"], -z)
    if mask <= 0.0:
        return 0.0
    amp = m["amp_edge"] + (m["amp_center"] - m["amp_edge"]) * (
        1.0 - smooth(m["edge_fade0"], m["edge_fade1"], abs(x)))
    t = z - m["z"]  # >0 north (village), <0 behind (mesh edge)
    sigma = m["sigma_back"] if t < 0 else m["sigma_front"]
    return mask * amp * math.exp(-(abs(t) / sigma) ** 1.3)


def wall_falls(x: float, z: float) -> float:
    """Exterior rock falls so the mesh boundary reads as valley walls.

    Only the OUTSIDE of each barrier falls: west crest falls for x < crest,
    east crest for x > crest, north crown for z > crown, south moraine for
    z < moraine."""
    fall = 0.0
    for crest, side in ((WEST_CREST, -1.0), (EAST_CREST, 1.0)):
        cx, _amp = _interp_rows(crest["rows"], z)
        out = side * (x - cx) - crest["wall"]
        if out > 0.0:
            fall += crest["fall"] * out
    t_north = z - NORTH_LOMBA["z"]
    if t_north > 0.0:
        fall += 0.7 * t_north
    t_south = z - SOUTH_MORENA["z"]
    if t_south < 0.0:
        fall += 0.7 * (-t_south)
    return fall


def dream_height_authored(x: float, z: float) -> float:
    """P12.2 closed-world surface (the authored dream.blend starting mesh)."""
    h = dream_height_raw(x, z)
    prot = 0.15 + 0.85 * smooth(60.0, 200.0, polyline_distance(x, z, LANE_SEGS))
    h += geo_bumps(x, z) * prot
    bm = base_pad_mask(x, z) * (1.0 - smooth(PAD_SOUTH_FADE_Z0, PAD_SOUTH_FADE_Z1, -z))
    h += (BASE_PAD["y"] - h) * bm
    h += south_moraine(x, z)
    h -= wall_falls(x, z)
    return max(h, FLOOR_Y)


# --- sample emission (cross-language extraction contract) -------------------

def sample_points():
    """Deterministic coverage: grid + lane/anchor/corner specifics."""
    xs = [-1100 + 100 * i for i in range(23)]
    zs = [200 - 150 * i for i in range(35)]
    pts = [(float(x), float(z)) for z in zs for x in xs]
    for segs in (CONNECTOR_SEGS, PINGUINO_SEGS, ZORROS_SEGS, MIRADOR_SEGS):
        for ax, az, bx, bz in segs:
            for t in (0.0, 0.5, 1.0):
                pts.append((ax + (bx - ax) * t, az + (bz - az) * t))
    pts += [(-1100.0, 200.0), (1100.0, 200.0), (-1100.0, -4900.0), (1100.0, -4900.0),
            (0.0, -20.0), (-60.0, -4450.0), (-820.0, -900.0), (900.0, -800.0),
            (1100.0, -800.0), (-1000.0, -4450.0),
            (0.0, -4870.0), (-195.0, -4460.0)]
    return pts


def emit_samples(path: str) -> None:
    samples = []
    for x, z in sample_points():
        samples.append({
            "x": round(x, 4),
            "z": round(z, 4),
            "legacy": round(dream_height_legacy(x, z), 6),
            "authored": round(dream_height_authored(x, z), 6),
            "groom": round(dream_groom_weight(x, z), 6),
        })
    payload = {
        "generator": "tools/blender/dream_layout.py (frozen bootstrap port)",
        "tolerance": 1e-6,
        "samples": samples,
    }
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as handle:
        json.dump(payload, handle, ensure_ascii=False, indent=1, sort_keys=True)
        handle.write("\n")
    print(f"[dream_layout] {len(samples)} samples -> {path}")


# --- semantic anchors (mirror of buildDreamDefinition, P12.2 positions) -----

PISTES = [
    {
        "id": "PISTE_dream_main", "difficulty": "blue", "width": 44.0,
        "start_region": "RUN_START_main", "display_label": "DREAM S",
    },
    {
        "id": "PISTE_dream_village", "difficulty": "blue", "width": 26.0,
        "start_region": "RUN_START_main", "display_label": "VILLAGE RUN",
    },
    {
        "id": "PISTE_dream_pinguino", "difficulty": "green", "width": 28.0,
        "start_region": "RUN_START_pinguino", "display_label": "PINGUINO-ZORROS",
    },
    {
        "id": "PISTE_dream_zorros", "difficulty": "green", "width": 26.0,
        "start_region": "RUN_START_zorros", "display_label": "ZORROS",
    },
    {
        "id": "PISTE_dream_mirador", "difficulty": "green", "width": 30.0,
        "start_region": "RUN_START_mirador", "display_label": "MIRADOR",
    },
]


def piste_points(piste_id: str) -> list[tuple[float, float]]:
    """Top -> bottom centerline (runtime x, z)."""
    if piste_id == "PISTE_dream_main":
        return [(dream_center_x(-i * 40.0), -i * 40.0) for i in range(0, 111)]
    if piste_id == "PISTE_dream_village":
        return connector_points()
    table = {
        "PISTE_dream_pinguino": PINGUINO_POINTS,
        "PISTE_dream_zorros": ZORROS_POINTS,
        "PISTE_dream_mirador": MIRADOR_POINTS,
    }
    return list(table[piste_id])


LIFTS = [
    {
        "id": "LIFT_dream_chair", "display_name": "SUMMIT EXPRESS",
        "x": -195.0, "z_top": 40.0, "z_bottom": -4460.0, "samples": 39,
        "speed_mps": 5.0, "seat_drop_m": 4.0, "clearance": 12.0,
        "boarding": "LIFT_BOARD_main", "exit_spawn": "LIFT_EXIT_main",
        "bottom_station": "LIFT_BOTTOM_main", "top_station": "LIFT_TOP_main",
    },
    {
        "id": "LIFT_dream_chair_2", "display_name": "VILLAGE PLATEAU",
        "x": 430.0, "z_top": -240.0, "z_bottom": -2620.0, "samples": 21,
        "speed_mps": 5.0, "seat_drop_m": 4.0, "clearance": 12.0,
        "boarding": "LIFT_BOARD_village", "exit_spawn": "LIFT_EXIT_village",
        "bottom_station": "LIFT_BOTTOM_village", "top_station": "LIFT_TOP_village",
    },
    {
        "id": "LIFT_dream_chair_3", "display_name": "PINGUINO EXPRESS",
        "x": -420.0, "z_top": -440.0, "z_bottom": -4380.0, "samples": 30,
        "speed_mps": 5.0, "seat_drop_m": 4.0, "clearance": 12.0,
        "boarding": "LIFT_BOARD_pinguino", "exit_spawn": "LIFT_EXIT_pinguino",
        "bottom_station": "LIFT_BOTTOM_pinguino", "top_station": "LIFT_TOP_pinguino",
    },
]

REGIONS = [
    {"id": "RUN_START_main", "kind": "run-start", "x": dream_center_x(-65.0), "z": -65.0, "radius": 29.0,
     "finish_region_ids": ["RUN_FINISH_main"]},
    {"id": "RUN_FINISH_main", "kind": "run-finish", "x": 0.0, "z": -4400.0, "radius": 38.0},
    {"id": "RUN_START_pinguino", "kind": "run-start", "x": -346.0, "z": -440.0, "radius": 30.0,
     "finish_region_ids": ["RUN_FINISH_pinguino"]},
    {"id": "RUN_FINISH_pinguino", "kind": "run-finish", "x": -284.0, "z": -4130.0, "radius": 42.0},
    {"id": "RUN_START_zorros", "kind": "run-start", "x": -556.0, "z": -540.0, "radius": 30.0,
     "finish_region_ids": ["RUN_FINISH_zorros"]},
    {"id": "RUN_FINISH_zorros", "kind": "run-finish", "x": -490.0, "z": -4330.0, "radius": 42.0},
    {"id": "RUN_START_mirador", "kind": "run-start", "x": 584.0, "z": -540.0, "radius": 30.0,
     "finish_region_ids": ["RUN_FINISH_mirador"]},
    {"id": "RUN_FINISH_mirador", "kind": "run-finish", "x": 660.0, "z": -4020.0, "radius": 42.0},
    {"id": "LIFT_BOARD_main", "kind": "lift-boarding", "lift": "LIFT_dream_chair", "radius": 24.0},
    {"id": "LIFT_BOARD_village", "kind": "lift-boarding", "lift": "LIFT_dream_chair_2", "radius": 24.0},
    {"id": "LIFT_BOARD_pinguino", "kind": "lift-boarding", "lift": "LIFT_dream_chair_3", "radius": 24.0},
]

SPAWNS = [
    {"id": "SPAWN_summit_plaza", "x": 0.0, "z": -20.0, "yaw_deg": 0.0, "lift": 0.0},
    {"id": "LIFT_EXIT_main", "x": -295.0, "z": 15.0, "yaw_deg": -90.0, "lift": 0.0},
    {"id": "LIFT_EXIT_village", "x": 400.0, "z": -220.0, "yaw_deg": 90.0, "lift": 0.0},
    {"id": "LIFT_EXIT_pinguino", "x": -430.0, "z": -410.0, "yaw_deg": 0.0, "lift": 0.0},
]

SIGNS = [
    {"id": "SIGN_dream_s", "x": -34.0, "z": -35.0, "yaw_deg": 0.0, "label": "DREAM S", "difficulty": "blue"},
    {"id": "SIGN_village", "x": BASE_PAD["x_center"] + 80.0, "z": -4180.0, "yaw_deg": 0.0,
     "label": "VILLAGE", "difficulty": "blue"},
    {"id": "SIGN_pinguino", "x": -380.0, "z": -425.0, "yaw_deg": 0.0,
     "label": "PINGUINO-ZORROS", "difficulty": "green"},
    {"id": "SIGN_zorros", "x": -590.0, "z": -520.0, "yaw_deg": 0.0, "label": "ZORROS", "difficulty": "green"},
    {"id": "SIGN_mirador", "x": 545.0, "z": -520.0, "yaw_deg": 0.0, "label": "MIRADOR", "difficulty": "green"},
]


def lift_station(lift: dict, end: str) -> tuple[float, float]:
    return lift["x"], lift["z_bottom" if end == "bottom" else "z_top"]


def region_position(region: dict) -> tuple[float, float]:
    if region.get("lift"):
        lift = next(l for l in LIFTS if l["id"] == region["lift"])
        return lift_station(lift, "bottom")
    return region["x"], region["z"]


def surface_y(x: float, z: float, lift: float = 0.0) -> float:
    return dream_height_authored(x, z) + lift


def lift_path_points(lift: dict) -> list[tuple[float, float, float]]:
    """Runtime points bottom -> top with clearance over the authored surface."""
    return [
        (lift["x"], lift["z_bottom"] + (lift["z_top"] - lift["z_bottom"]) * i / (lift["samples"] - 1),
         surface_y(lift["x"],
                   lift["z_bottom"] + (lift["z_top"] - lift["z_bottom"]) * i / (lift["samples"] - 1),
                   lift["clearance"]))
        for i in range(lift["samples"])
    ]


if __name__ == "__main__":
    here = os.path.dirname(os.path.abspath(__file__))
    emit_samples(os.path.join(here, "dream_sample_grid.json"))
