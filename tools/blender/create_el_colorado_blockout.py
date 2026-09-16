"""Create the El Colorado blockout .blend deterministically (P9).

BOOTSTRAP ONLY — frozen since P9.5. Since P9.5 the hand-edited .blend is the
authoritative source (assets/mountains/el-colorado/source/README.md). This
script REBUILDS the scene from el_colorado_layout.py and would DESTROY any
manual authoring, so it refuses to run when the .blend already exists unless
`--force-rebuild` is passed after `--`:

  blender --background --python tools/blender/create_el_colorado_blockout.py -- --force-rebuild

Regenerated output is the P9 bootstrap state — it does NOT reproduce later
sculpt work (that is the point of the guard).
"""

from __future__ import annotations

import math
import os
import sys

import bpy
import numpy as np
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import el_colorado_layout as L  # noqa: E402

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
BLEND_PATH = os.path.join(
    REPO_ROOT, "assets", "mountains", "el-colorado", "source", "el_colorado.blend"
)
REFERENCE_DIR = os.path.join(
    REPO_ROOT, "assets", "mountains", "el-colorado", "reference"
)

if os.path.exists(BLEND_PATH) and "--force-rebuild" not in sys.argv:
    print(
        "[el-colorado] RECUSADO: el_colorado.blend já existe e é a fonte autoritativa "
        "desde o P9.5. Para reconstruir o blockout bootstrap (destrói autoria manual): "
        "-- --force-rebuild"
    )
    print("[el-colorado] ELC_CREATE_REFUSED")
    sys.exit(1)

# Visual-only materials (artist comfort; the runtime recolors terrain).
MAT_SNOW = ("BlockoutSnow", (0.92, 0.94, 0.97, 1))
MAT_ROCK = ("BlockoutRock", (0.35, 0.33, 0.32, 1))
MAT_SKIRT = ("BlockoutSkirt", (0.45, 0.48, 0.55, 1))
MAT_PISTE = ("BlockoutPiste", (0.2, 0.5, 0.9, 1))
MAT_LIFT = ("BlockoutLift", (0.95, 0.4, 0.1, 1))
MAT_BUILDING = ("BlockoutBuilding", (0.55, 0.45, 0.38, 1))

PISTE_DIFFICULTY_COLORS = {
    "green": (0.15, 0.75, 0.35, 1),
    "blue": (0.2, 0.45, 0.9, 1),
    "red": (0.9, 0.25, 0.2, 1),
    "black": (0.12, 0.12, 0.13, 1),
}

report: list[str] = []


def log(message: str) -> None:
    report.append(message)
    print(f"[el-colorado] {message}")


# ---------------------------------------------------------------------------
# Grid / sampling helpers (post-groom terrain is the single surface truth)
# ---------------------------------------------------------------------------

def grid_axes() -> tuple[np.ndarray, np.ndarray]:
    xs = L.MIN_X + np.arange(round((L.MAX_X - L.MIN_X) / L.CELL) + 1) * L.CELL
    ys = L.MIN_Y + np.arange(round((L.MAX_Y - L.MIN_Y) / L.CELL) + 1) * L.CELL
    return xs, ys


def bilinear(heights: np.ndarray, xs: np.ndarray, ys: np.ndarray, x: float, y: float) -> float:
    fx = (x - xs[0]) / L.CELL
    fy = (y - ys[0]) / L.CELL
    cx = min(len(xs) - 2, max(0, int(math.floor(fx))))
    cy = min(len(ys) - 2, max(0, int(math.floor(fy))))
    tx = min(1.0, max(0.0, fx - cx))
    ty = min(1.0, max(0.0, fy - cy))
    h00 = heights[cy, cx]
    h10 = heights[cy, cx + 1]
    h01 = heights[cy + 1, cx]
    h11 = heights[cy + 1, cx + 1]
    return float((h00 * (1 - tx) + h10 * tx) * (1 - ty) + (h01 * (1 - tx) + h11 * tx) * ty)


def resample_polyline(points_xy, step: float):
    """Resample a 2D polyline at ~fixed arc steps; returns list[(x, y, s)]."""
    samples = []
    s = 0.0
    for (ax, ay), (bx, by) in zip(points_xy, points_xy[1:]):
        length = math.hypot(bx - ax, by - ay)
        n = max(1, round(length / step))
        for k in range(n):
            t = k / n
            samples.append((ax + (bx - ax) * t, ay + (by - ay) * t, s + length * t))
        s += length
    samples.append((points_xy[-1][0], points_xy[-1][1], s))
    return samples


def moving_average(values, window: int, passes: int):
    current = list(values)
    for _ in range(passes):
        nxt = []
        for i in range(len(current)):
            lo = max(0, i - window)
            hi = min(len(current) - 1, i + window)
            nxt.append(sum(current[lo : hi + 1]) / (hi - lo + 1))
        current = nxt
    return current


def moving_bounds(values, window: int):
    """Per-index min/max over a one-sided-tolerant window (cliff guard)."""
    lo = []
    hi = []
    for i in range(len(values)):
        a = max(0, i - window)
        b = min(len(values) - 1, i + window)
        lo.append(min(values[a : b + 1]))
        hi.append(max(values[a : b + 1]))
    return lo, hi


def enforce_descent(samples, heights, min_grade_deg: float, max_grade_deg: float):
    """Clamp groomed profile to a believable descending grade, top -> bottom."""
    min_tan = math.tan(math.radians(min_grade_deg))
    max_tan = math.tan(math.radians(max_grade_deg))
    out = [heights[0]]
    for i in range(1, len(samples)):
        ds = samples[i][2] - samples[i - 1][2]
        target = out[i - 1] - heights[i]  # positive = descent
        target = min(max(target, ds * min_tan), ds * max_tan)
        out.append(out[i - 1] - target)
    return out


# ---------------------------------------------------------------------------
# Scene construction
# ---------------------------------------------------------------------------

def collection_path(names: list[str]):
    parent = bpy.context.scene.collection
    for name in names:
        existing = bpy.data.collections.get(name)
        if existing is None:
            existing = bpy.data.collections.new(name)
        if existing.name not in [c.name for c in parent.children]:
            parent.children.link(existing)
        parent = existing
    return parent


def make_material(name: str, rgba) -> bpy.types.Material:
    mat = bpy.data.materials.get(name)
    if mat is None:
        mat = bpy.data.materials.new(name)
        mat.use_nodes = True
        bsdf = mat.node_tree.nodes.get("Principled BSDF")
        if bsdf:
            bsdf.inputs["Base Color"].default_value = rgba
            bsdf.inputs["Roughness"].default_value = 0.95
    return mat


def build_terrain() -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    xs, ys = grid_axes()
    gx, gy = np.meshgrid(xs, ys)
    heights = L.base_height(gx, gy)
    heights = relax_grid(heights, passes=2)
    return xs, ys, heights


def relax_grid(heights: np.ndarray, passes: int) -> np.ndarray:
    """Mild 3x3 binomial low-pass: removes single-cell aliasing cliffs
    (measured 60-90 m neighbor steps) while preserving broad forms."""
    kernel = np.array([1.0, 2.0, 1.0])
    for _ in range(passes):
        smooth = (
            np.outer(kernel, kernel)
            / 16.0
        )
        padded = np.pad(heights, 1, mode="edge")
        acc = np.zeros_like(heights)
        for dr in range(3):
            for dc in range(3):
                acc += smooth[dr, dc] * padded[dr : dr + heights.shape[0], dc : dc + heights.shape[1]]
        heights = acc
    return heights


def groom_terrain(xs, ys, heights, pistes_groomed):
    """Blend every groomed corridor profile into the grid (in place)."""
    reach_of = [w / 2 + L.GROOM_REACH_EXTRA_M for (_, _d, w, _p, _s) in L.PISTES]
    for (pid, _diff, width, _pts, _start), samples, profile, reach in zip(
        L.PISTES, [g[1] for g in pistes_groomed], [g[2] for g in pistes_groomed], reach_of
    ):
        sx = np.array([s[0] for s in samples])
        sy = np.array([s[1] for s in samples])
        profile_z = np.array(profile)
        # Corridor bounding box on the grid.
        mask_x = (xs > sx.min() - reach - L.CELL) & (xs < sx.max() + reach + L.CELL)
        mask_y = (ys > sy.min() - reach - L.CELL) & (ys < sy.max() + reach + L.CELL)
        if not mask_x.any() or not mask_y.any():
            continue
        col_idx = np.where(mask_x)[0]
        row_idx = np.where(mask_y)[0]
        sub_x, sub_y = np.meshgrid(xs[mask_x], ys[mask_y])

        # Distance + arc position to the polyline (vectorized per segment).
        dist = None
        arc = None
        cum = np.concatenate([[0.0], np.cumsum(np.hypot(np.diff(sx), np.diff(sy)))])
        for i in range(len(sx) - 1):
            ax, ay = sx[i], sy[i]
            ex, ey = sx[i + 1] - ax, sy[i + 1] - ay
            length2 = ex * ex + ey * ey
            t = np.clip(((sub_x - ax) * ex + (sub_y - ay) * ey) / length2, 0.0, 1.0)
            dx = sub_x - (ax + ex * t)
            dy = sub_y - (ay + ey * t)
            d = np.sqrt(dx * dx + dy * dy)
            s_i = cum[i] + t * math.sqrt(length2)
            if dist is None:
                dist, arc = d, s_i
            else:
                arc = np.where(d < dist, s_i, arc)
                dist = np.minimum(dist, d)

        w = (1.0 - L.smoothstep(width / 2.0, reach, dist)) * 0.92
        # Profile height by continuous arc position (no nearest-sample steps).
        target_z = np.interp(arc, cum, profile_z)
        blended = heights[np.ix_(row_idx, col_idx)] * (1.0 - w) + target_z * w
        heights[np.ix_(row_idx, col_idx)] = blended
        log(
            f"groom piste-{pid}: {len(samples)} samples, "
            f"{int(w.sum())} cells blended, reach {reach:.0f} m"
        )


def terrain_mesh_object(xs, ys, heights, name: str, material):
    rows, cols = len(ys), len(xs)
    verts = []
    for row in range(rows):
        for col in range(cols):
            verts.append((xs[col], ys[row], heights[row, col]))
    faces = []
    for row in range(rows - 1):
        base = row * cols
        nxt = base + cols
        for col in range(cols - 1):
            faces.append((base + col, base + col + 1, nxt + col + 1, nxt + col))

    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.validate()
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    obj.data.materials.append(material)
    return obj


def piste_profiles(xs, ys, heights):
    """Raw -> smoothed -> grade-clamped -> re-smoothed profile per piste."""
    results = []
    for pid, _diff, _width, pts, _start in L.PISTES:
        samples = resample_polyline(pts, L.GROOM_RESAMPLE_STEP_M)
        raw = [bilinear(heights, xs, ys, x, y) for x, y, _s in samples]
        smoothed = moving_average(raw, L.GROOM_SMOOTH_WINDOW, L.GROOM_SMOOTH_PASSES)
        # Cliff guard: the smoothed profile may never float above/below the
        # raw samples near it (a moving average over a bench wall builds an
        # embankment in mid-air when groomed).
        raw_lo, raw_hi = moving_bounds(raw, L.GROOM_SMOOTH_WINDOW)
        smoothed = [
            min(max(s, lo - 2.0), hi + 2.0)
            for s, lo, hi in zip(smoothed, raw_lo, raw_hi)
        ]
        profile = enforce_descent(
            samples, smoothed, L.MIN_GRADE_DEG, L.MAX_GRADE_DEG
        )
        # The clamp only guards extremes; a light re-smooth removes corners
        # without pulling the profile away from the raw face trend.
        profile = moving_average(profile, 5, 1)
        drop = profile[0] - profile[-1]
        length = samples[-1][2]
        grade = math.degrees(math.atan2(drop, length)) if length > 0 else 0.0
        log(f"profile piste-{pid}: len {length:.0f} m, drop {drop:.0f} m, avg grade {grade:.1f}°")
        results.append((pid, samples, profile))
    return results


def build_piste_curves(pistes_groomed, xs, ys, heights):
    parent = collection_path(["EL_COLORADO", "PISTES"])
    for pid, difficulty, width, pts, start in L.PISTES:
        curve = bpy.data.curves.new(f"PISTE_{pid}", type="CURVE")
        curve.dimensions = "3D"
        spline = curve.splines.new("POLY")
        spline.use_smooth = False
        points = [
            (x, y, bilinear(heights, xs, ys, x, y)) for x, y in pts
        ]
        spline.points.add(len(points) - 1)
        for i, (x, y, z) in enumerate(points):
            spline.points[i].co = (x, y, z, 1.0)
        curve.bevel_depth = 0.6
        obj = bpy.data.objects.new(f"PISTE_{pid}", curve)
        obj["difficulty"] = difficulty
        obj["width"] = width
        obj["start_region"] = start
        obj["display_label"] = pid
        obj.data.materials.append(make_material(
            f"BlockoutPiste_{difficulty}", PISTE_DIFFICULTY_COLORS[difficulty]
        ))
        parent.objects.link(obj)
        _ = pistes_groomed  # profiles already applied to the grid


def lift_polyline(points_xy, xs, ys, heights):
    """Densify a lift line (~140 m) with terrain-following cable heights."""
    dense = resample_polyline(points_xy, 140.0)
    pts3 = []
    for x, y, s in dense:
        total = dense[-1][2]
        end_fade = min(1.0, min(s, total - s) / 260.0)
        clearance = L.LIFT_CLEARANCE_END_M + (
            L.LIFT_CLEARANCE_MID_M - L.LIFT_CLEARANCE_END_M
        ) * end_fade
        pts3.append((x, y, bilinear(heights, xs, ys, x, y) + clearance))
    return pts3


def build_lifts(xs, ys, heights):
    parent = collection_path(["EL_COLORADO", "LIFTS"])
    gameplay = collection_path(["EL_COLORADO", "GAMEPLAY"])
    for lift_id, display, pts_xy, speed, seat_drop in L.LIFTS:
        pts3 = lift_polyline(pts_xy, xs, ys, heights)

        def empty(name, position, **props):
            e = bpy.data.objects.new(name, None)
            e.empty_display_size = 12.0
            e.location = position
            for key, value in props.items():
                e[key] = value
            gameplay.objects.link(e)
            return e

        bottom = pts3[0]
        top = pts3[-1]
        # Station empties sit ON the ground (runtime draws station boxes there);
        # the cable path keeps its clearance above the terrain.
        empty(
            f"LIFT_BOTTOM_{lift_id}",
            (bottom[0], bottom[1], bilinear(heights, xs, ys, bottom[0], bottom[1])),
        )
        empty(
            f"LIFT_TOP_{lift_id}",
            (top[0], top[1], bilinear(heights, xs, ys, top[0], top[1])),
        )

        curve = bpy.data.curves.new(f"LIFT_{lift_id}", type="CURVE")
        curve.dimensions = "3D"
        spline = curve.splines.new("POLY")
        spline.use_smooth = False
        spline.points.add(len(pts3) - 1)
        for i, (x, y, z) in enumerate(pts3):
            spline.points[i].co = (x, y, z, 1.0)
        curve.bevel_depth = 0.5
        obj = bpy.data.objects.new(f"LIFT_{lift_id}", curve)
        obj["type"] = "chairlift"
        obj["speed_mps"] = speed
        obj["seat_drop_m"] = seat_drop
        obj["display_name"] = display
        obj["bottom_station"] = f"LIFT_BOTTOM_{lift_id}"
        obj["top_station"] = f"LIFT_TOP_{lift_id}"
        obj["boarding"] = f"LIFT_BOARD_{lift_id}"
        obj["exit_spawn"] = f"LIFT_EXIT_{lift_id}"
        obj.data.materials.append(make_material(MAT_LIFT[0], MAT_LIFT[1]))
        parent.objects.link(obj)
        drop = bottom[2] - top[2]
        log(
            f"lift {lift_id}: {len(pts3)} pts, drop {drop:.0f} m, "
            f"bottom z {bottom[2]:.0f}, top z {top[2]:.0f}"
        )


def build_gameplay(xs, ys, heights):
    parent = collection_path(["EL_COLORADO", "GAMEPLAY"])

    def empty(name, x, y, z, size=10.0, **props):
        e = bpy.data.objects.new(name, None)
        e.empty_display_size = size
        e.location = (x, y, z)
        for key, value in props.items():
            e[key] = value
        parent.objects.link(e)
        return e

    for rid, x, y, radius in L.RUN_REGIONS:
        empty(rid, x, y, bilinear(heights, xs, ys, x, y) + 0.5, radius=radius)
    for rid, x, y, radius in L.BOARD_REGIONS:
        empty(rid, x, y, bilinear(heights, xs, ys, x, y) + 0.5, radius=radius)
    for sid, x, y, yaw in L.LIFT_EXITS:
        empty(sid, x, y, bilinear(heights, xs, ys, x, y) + 1.0, yaw_deg=yaw)
    for sid, x, y, yaw in L.SPAWNS:
        empty(sid, x, y, bilinear(heights, xs, ys, x, y) + 1.0, yaw_deg=yaw)
    for sid, x, y, yaw, label, difficulty in L.SIGNS:
        empty(
            sid, x, y, bilinear(heights, xs, ys, x, y) + 1.6,
            yaw_deg=yaw, label=label, difficulty=difficulty,
        )
        log(f"sign {sid}: '{label}' ({difficulty})")


def build_blockout(xs, ys, heights):
    parent = collection_path(["EL_COLORADO", "BLOCKOUT"])
    material = make_material(MAT_BUILDING[0], MAT_BUILDING[1])
    for bid, x, y, fx, fy, height, yaw in L.BUILDINGS:
        bpy.ops.mesh.primitive_cube_add(size=1)
        obj = bpy.context.active_object
        obj.name = bid
        obj.scale = (fx, fy, height)
        obj.rotation_euler = (0.0, 0.0, math.radians(-yaw))
        ground = bilinear(heights, xs, ys, x, y)
        obj.location = (x, y, ground + height / 2.0 - 0.5)
        obj.data.materials.append(material)
        # primitive_cube_add links to the scene collection; move it.
        for c in list(obj.users_collection):
            c.objects.unlink(obj)
        parent.objects.link(obj)


def build_terrain_skirt(xs, ys, heights):
    """Horizon placeholder: low-poly ridge ring OUTSIDE the playable world."""
    parent = collection_path(["EL_COLORADO", "TERRAIN"])
    segments = 56
    center_x, center_y = 0.0, 200.0
    base_r, mid_r, top_r = 2450.0, 2800.0, 3150.0
    verts = []
    for i in range(segments):
        angle = 2.0 * math.pi * i / segments
        # Deterministic jagged skyline.
        n = math.sin(i * 12.9898) * 43758.5453
        frac = n - math.floor(n)
        peak = 380.0 + 520.0 * frac
        ca, sa = math.cos(angle), math.sin(angle)
        verts.append((center_x + ca * base_r, center_y + sa * base_r, -60.0))
        verts.append((center_x + ca * mid_r, center_y + sa * mid_r, peak * 0.55))
        verts.append((center_x + ca * top_r, center_y + sa * top_r, peak))
    faces = []
    for i in range(segments):
        a = i * 3
        b = ((i + 1) % segments) * 3
        faces.append((a, b, b + 1, a + 1))          # base -> mid
        faces.append((a + 1, b + 1, b + 2, a + 2))  # mid -> top

    mesh = bpy.data.meshes.new("TERRAIN_SKIRT")
    mesh.from_pydata(verts, [], faces)
    mesh.validate()
    mesh.update()
    obj = bpy.data.objects.new("TERRAIN_SKIRT", mesh)
    obj.data.materials.append(make_material(MAT_SKIRT[0], MAT_SKIRT[1]))
    obj.visible_shadow = False
    parent.objects.link(obj)
    log(f"skirt: {segments} segments, rings r {base_r:.0f}/{mid_r:.0f}/{top_r:.0f}")


def build_references():
    parent = collection_path(["EL_COLORADO", "REFERENCES"])
    for cam_id, location, look_at, lens in L.REFERENCE_CAMERAS:
        cam = bpy.data.cameras.new(cam_id)
        cam.lens = lens
        cam.clip_start = 1.0
        cam.clip_end = 12000.0  # default ~100 m clips the whole 4 km world
        obj = bpy.data.objects.new(cam_id, cam)
        obj.location = location
        direction = Vector(look_at) - Vector(location)
        obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        parent.objects.link(obj)
        log(f"reference camera {cam_id}: lens {lens:.0f} mm")

    for ref_id, filename, location in L.REFERENCE_IMAGES:
        path = os.path.join(REFERENCE_DIR, filename)
        if not os.path.exists(path):
            log(f"WARNING: reference image missing, skipped: {path}")
            continue
        image = bpy.data.images.load(path)
        e = bpy.data.objects.new(ref_id, None)
        e.empty_display_type = "IMAGE"
        e.data = image
        e.location = location
        e.rotation_euler = (math.radians(90.0), 0.0, 0.0)
        e.scale = (640.0, 400.0, 1.0)
        e.hide_render = True
        e["reference"] = filename
        parent.objects.link(e)
        log(f"reference image {ref_id}: {filename}")


def sanity_report(xs, ys, heights):
    xs_full, ys_full = xs, ys
    probe = [
        ("summit plaza", -150.0, -620.0),
        ("leque west", -330.0, -505.0),
        ("leque central", -35.0, -545.0),
        ("leque east", 175.0, -465.0),
        ("cornisa portal east", 1060.0, -330.0),
        ("olimpo", 1140.0, 185.0),
        ("pioneros top", 1540.0, -280.0),
        ("yaretas top", -1020.0, -110.0),
        ("mirador", -20.0, 560.0),
        ("base main", 100.0, 1250.0),
        ("las zorras", 1200.0, 1400.0),
        ("east valley", 1290.0, 1000.0),
    ]
    log("--- node elevations ---")
    for name, x, y in probe:
        log(f"{name:22s} ({x:7.0f},{y:7.0f}) z={bilinear(heights, xs_full, ys_full, x, y):7.1f}")
    log(
        f"grid {len(xs)}x{len(ys)} = {len(xs) * len(ys)} verts, "
        f"{(len(xs) - 1) * (len(ys) - 1) * 2} tris, cell {L.CELL:.0f} m"
    )
    zmin = float(heights.min())
    zmax = float(heights.max())
    log(f"terrain z range: {zmin:.1f} .. {zmax:.1f} (vertical {zmax - zmin:.0f} m)")


def main() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.name = "EL_COLORADO"

    # Sun light so the blockout reads when the .blend is opened/rendered.
    sun_data = bpy.data.lights.new("SUN_blockout", type="SUN")
    sun_data.energy = 3.0
    sun_data.angle = 0.2
    sun = bpy.data.objects.new("SUN_blockout", sun_data)
    sun.rotation_euler = (math.radians(50.0), 0.0, math.radians(-35.0))
    collection_path(["EL_COLORADO", "REFERENCES"]).objects.link(sun)

    # Sky background (blockout-blue) so renders/openings read correctly.
    world = bpy.data.worlds.new("EL_COLORADO_SKY")
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (0.55, 0.7, 0.85, 1.0)
        bg.inputs[1].default_value = 1.0
    scene.world = world

    xs, ys, heights = build_terrain()
    log("raw terrain computed")

    pistes_groomed = piste_profiles(xs, ys, heights)
    if os.environ.get("ELC_SKIP_GROOM") == "1":
        log("ELC_SKIP_GROOM=1 -> grooming skipped (debug)")
    else:
        groom_terrain(xs, ys, heights, pistes_groomed)
        log("grooming applied")

    terrain = terrain_mesh_object(xs, ys, heights, "TERRAIN_GAME", make_material(*MAT_SNOW))
    collection_path(["EL_COLORADO", "TERRAIN"]).objects.link(terrain)

    build_terrain_skirt(xs, ys, heights)
    build_lifts(xs, ys, heights)
    build_piste_curves(pistes_groomed, xs, ys, heights)
    build_gameplay(xs, ys, heights)
    build_blockout(xs, ys, heights)
    build_references()

    sanity_report(xs, ys, heights)

    os.makedirs(os.path.dirname(BLEND_PATH), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=BLEND_PATH, compress=True)
    log(f"saved {BLEND_PATH}")
    log(f"objects: {len(bpy.data.objects)}")


if __name__ == "__main__":
    main()
    # Unmistakable success marker: `blender --background --python` exits 0
    # even when the script raises, so callers grep for this line.
    print("[el-colorado] ELC_CREATE_OK")
