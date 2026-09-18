"""Seat LIFT_*/PISTE_* curves and gameplay empties onto the authored DREAM terrain.

Usage:
  blender --background assets/mountains/dream/source/dream.blend \
    --python tools/blender/seat_dream.py [-- --min-clearance 6.0 --save]

Same contract as seat_el_colorado.py: lift cables clamped to terrain + 
clearance (2.5 m fine sampling, envelope kept on ~14 m decimation), piste
control points re-seated to terrain + 0.6 m, gameplay empties to terrain + 1.2 m.
Run after every terrain pass so curves/empties track the sculpted surface.
"""

from __future__ import annotations

import math
import sys

import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree

RESAMPLE_M = 14.0
CLAMP_STEP_M = 2.5
DEFAULT_CLEARANCE = 6.0
ENDPOINT_CLEARANCE = 4.5

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
MIN_CLEARANCE = float(argv[argv.index("--min-clearance") + 1]) if "--min-clearance" in argv else DEFAULT_CLEARANCE
SAVE_AFTER = "--save" in argv


def curve_pts(obj):
    out = []
    mw = obj.matrix_world
    for sp in obj.data.splines:
        for p in (sp.bezier_points if sp.type == "BEZIER" else sp.points):
            co = mw @ p.co
            out.append((co.x, co.y, co.z))
    return out


def resample(pts, step):
    if len(pts) < 2:
        return list(pts)
    ls = [0.0]
    for a, b in zip(pts, pts[1:]):
        ls.append(ls[-1] + math.dist(a, b))
    total = ls[-1]
    if total <= step:
        return list(pts)
    out, tgt, i = [], 0.0, 0
    while tgt < total:
        while i < len(ls) - 2 and ls[i + 1] < tgt:
            i += 1
        seg = ls[i + 1] - ls[i]
        t = 0.0 if seg <= 1e-9 else (tgt - ls[i]) / seg
        a, b = pts[i], pts[i + 1]
        out.append(tuple(a[k] + (b[k] - a[k]) * t for k in range(3)))
        tgt += step
    out.append(tuple(pts[-1]))
    return out


def write_curve(obj, pts):
    mw = obj.matrix_world
    local = mw.inverted()
    spline = obj.data.splines[0]
    if spline.type == "POLY":
        if len(spline.points) != len(pts):
            spline.points.add(len(pts) - len(spline.points))
        for p, co in zip(spline.points, pts):
            w = local @ Vector((co[0], co[1], co[2]))
            p.co = (w.x, w.y, w.z, 1.0)
    obj.data.update_tag()


def main() -> None:
    terrain = bpy.data.objects.get("TERRAIN_GAME")
    if terrain is None:
        raise SystemExit("[seat] TERRAIN_GAME ausente")
    mesh = terrain.data
    bvh = BVHTree.FromPolygons(
        [tuple(v.co) for v in mesh.vertices],
        [list(p.vertices) for p in mesh.polygons],
    )
    matrix = terrain.matrix_world

    def ground_z(x, y):
        origin = matrix @ Vector((x, y, 1e5))
        hit = bvh.ray_cast(origin, (0.0, 0.0, -1.0), 2e5)
        return (matrix @ hit[0]).z if hit[0] is not None else float("nan")

    # --- lift cables: clamp fine resample to terrain + clearance ------------
    for obj in bpy.data.objects:
        if not obj.name.startswith("LIFT_") or obj.type != "CURVE":
            continue
        pts = curve_pts(obj)
        fine = resample(pts, CLAMP_STEP_M)
        clamped = [fine[0]]
        for p in fine[1:-1]:
            g = ground_z(p[0], p[1])
            target = max(p[2], g + MIN_CLEARANCE)
            clamped.append((p[0], p[1], target))
        clamped.append(fine[-1])
        # keep endpoints at station height (validator skips them; runtime
        # stations come from the empties).
        clamped[0] = (pts[0][0], pts[0][1], max(pts[0][2], ground_z(pts[0][0], pts[0][1]) + ENDPOINT_CLEARANCE))
        clamped[-1] = (pts[-1][0], pts[-1][1], max(pts[-1][2], ground_z(pts[-1][0], pts[-1][1]) + ENDPOINT_CLEARANCE))
        decimated = resample(clamped, RESAMPLE_M)
        # envelope: never below the clamped fine profile
        envelope = []
        for p in decimated:
            g = ground_z(p[0], p[1])
            envelope.append((p[0], p[1], max(p[2], g + MIN_CLEARANCE)))
        envelope[0] = clamped[0]
        envelope[-1] = clamped[-1]
        write_curve(obj, envelope)
        gain = envelope[-1][2] - envelope[0][2]
        print(f"[seat] {obj.name}: {len(envelope)} pts, ganho {gain:.0f} m")

    # --- piste control points ------------------------------------------------
    for obj in bpy.data.objects:
        if not obj.name.startswith("PISTE_") or obj.type != "CURVE":
            continue
        pts = curve_pts(obj)
        seated = [(x, y, ground_z(x, y) + 0.6) for (x, y, _z) in pts]
        write_curve(obj, seated)

    # --- gameplay empties -----------------------------------------------------
    for obj in bpy.data.objects:
        if obj.type != "EMPTY":
            continue
        if obj.name.startswith(("RUN_START_", "RUN_FINISH_", "LIFT_BOARD_", "LIFT_EXIT_",
                                "SPAWN_", "SIGN_", "LIFT_BOTTOM_", "LIFT_TOP_")):
            pos = obj.matrix_world.translation
            obj.location.z = ground_z(pos.x, pos.y) + 1.2

    if SAVE_AFTER:
        bpy.ops.wm.save_mainfile()
        print("[seat] cena salva")
    print("[seat] DREAM_SEAT_OK")


main()
