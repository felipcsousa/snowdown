"""Seat LIFT_*/PISTE_* curves and gameplay empties onto authored terrain.

Usage:
  blender --background assets/mountains/el-colorado/source/el_colorado.blend \
    --python tools/blender/seat_el_colorado.py [-- --min-clearance 6.0 --save]

For every LIFT_* POLY curve:
  1. resamples the polyline finely (2.5 m) and raises interior points to
     terrain + clearance where the straight chord would dip;
  2. decimates back to ~14 m keeping the envelope (z = local max);
  3. writes points back INTO the curve (endpoints untouched so stations match).

For every PISTE_* curve: control points re-seated to terrain + 0.6 m.
For gameplay empties (RUN_*/SPAWN_*/SIGN_*/LIFT_*): z = terrain + 1.2 m.

This edits the authoritative .blend (save with --save). Re-runnable; run after
every major terrain pass so curves/empties track the sculpted surface.
"""

from __future__ import annotations

import math
import os
import sys

import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree

RESAMPLE_M = 14.0
CLAMP_STEP_M = 2.5   # fine sampling for the clearance clamp (validator/exporter sample at 14 m)
DEFAULT_CLEARANCE = 6.0  # validator floor is 4.0 m; headroom covers inter-sample terrain rise
ENDPOINT_CLEARANCE = 4.5  # cable end above the station platform (validator skips endpoints)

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


def main() -> None:
    terrain = bpy.data.objects["TERRAIN_GAME"]
    bvh = BVHTree.FromPolygons(
        [tuple(v.co) for v in terrain.data.vertices],
        [list(p.vertices) for p in terrain.data.polygons],
    )

    def ground_z(x, y):
        hit = bvh.ray_cast((x, y, 1e5), (0.0, 0.0, -1.0), 2e5)
        return (terrain.matrix_world @ hit[0]).z if hit[0] is not None else float("nan")

    raised_total = 0
    for obj in sorted((o for o in bpy.data.objects
                       if o.name.startswith("LIFT_") and o.type == "CURVE"),
                      key=lambda o: o.name):
        pts = curve_pts(obj)
        if len(pts) < 2:
            continue
        # fine pass: clamp a cada CLAMP_STEP_M contra o terreno; a polilinha
        # fina inteira VIRA a curva (nenhuma decimação: cordas de 2,5 m não
        # chegam a cortar o terreno entre pontos elevados). Endpoints também
        # são clampados (terreno pode ter subido sob a estação).
        dense = resample(pts, CLAMP_STEP_M)
        raised = 0
        for i in range(len(dense)):
            x, y, z = dense[i]
            g = ground_z(x, y)
            floor = g + (ENDPOINT_CLEARANCE if i in (0, len(dense) - 1) else MIN_CLEARANCE)
            if z < floor:
                dense[i] = (x, y, floor)
                raised += 1

        # write back: replace splines with one POLY spline (identity object transform)
        curve = obj.data
        curve.splines.clear()
        spline = curve.splines.new("POLY")
        spline.points.add(len(dense) - 1)
        for i, (x, y, z) in enumerate(dense):
            spline.points[i].co = (x, y, z, 1.0)
        obj.matrix_world.identity()  # points were authored world-space
        raised_total += raised
        print(f"[seat] {obj.name}: {len(pts)} -> {len(dense)} pts, {raised} elevações")

    # --- pistas: re-assentar pontos de controle no terreno ---
    for obj in sorted((o for o in bpy.data.objects
                       if o.name.startswith("PISTE_") and o.type == "CURVE"),
                      key=lambda o: o.name):
        curve = obj.data
        seated = 0
        # curvas autoradas vivem em transform identidade (pontos = mundo)
        obj.matrix_world.identity()
        for sp in curve.splines:
            for p in (sp.bezier_points if sp.type == "BEZIER" else sp.points):
                co = p.co.to_3d()
                g = ground_z(co.x, co.y)
                if not math.isfinite(g):
                    continue
                w = 1.0 if len(p.co) == 4 else 0.0
                p.co = (co.x, co.y, g + 0.6, w)
                seated += 1
        print(f"[seat] {obj.name}: {seated} pontos re-assentados")

    # --- gameplay empties: z = terreno + 1.2 ---
    prefixes = ("RUN_START_", "RUN_FINISH_", "LIFT_BOARD_", "LIFT_EXIT_",
                "SPAWN_", "SIGN_", "LIFT_TOP_", "LIFT_BOTTOM_")
    for obj in bpy.data.objects:
        if obj.name.startswith(prefixes):
            t = obj.matrix_world.translation
            g = ground_z(t.x, t.y)
            if math.isfinite(g):
                obj.location.z = g + 1.2
    # --- resort dressing: re-assentar no terreno (z = ground + 0.3) ---
    for obj in sorted((o for o in bpy.data.objects
                       if o.name.startswith(("SAFETY_", "SNOWFENCE_", "MARKERS_", "QUEUE_", "OPENEDGE_"))
                       and o.type == "CURVE"),
                      key=lambda o: o.name):
        obj.matrix_world.identity()
        seated = 0
        for sp in obj.data.splines:
            for p in (sp.bezier_points if sp.type == "BEZIER" else sp.points):
                co = p.co.to_3d()
                g = ground_z(co.x, co.y)
                if not math.isfinite(g):
                    continue
                w = 1.0 if len(p.co) == 4 else 0.0
                p.co = (co.x, co.y, g + 0.3, w)
                seated += 1
        print(f"[seat] {obj.name}: {seated} pontos re-assentados")

    print("[seat] empties de gameplay re-assentados (+1.2 m)")

    print(f"[seat] ELC_SEAT_OK (total elevado: {raised_total})")
    if SAVE_AFTER:
        bpy.ops.wm.save_mainfile()
        print(f"[seat] salvo: {bpy.data.filepath}")


main()
