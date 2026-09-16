"""Validate the authored El Colorado .blend against the P9.5 contract.

Usage:
  blender --background assets/mountains/el-colorado/source/el_colorado.blend \
    --python tools/blender/validate_el_colorado.py

P9.5: the hand-authored .blend is the source of truth. This validator reads
ONLY the saved scene state — it never imports el_colorado_layout. Terrain
queries are triangle-accurate (BVH raycast) so non-uniform authored meshes
(subdivided corridors, D-pass sculpting) validate correctly.

Exits nonzero (and prints ELC_VALIDATE_FAILED) when any check fails.
"""

from __future__ import annotations

import math
import sys

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

errors: list[str] = []
warnings: list[str] = []

# --- tuned contracts -------------------------------------------------------
PISTE_TERRAIN_TOL_M = 3.0        # |curve z - terrain z| per control point
EMPTY_TERRAIN_TOL_M = 3.5        # gameplay empties / stations
LIFT_CABLE_CLEARANCE_M = 4.0     # interior cable points clear terrain by
LIFT_RESAMPLE_M = 14.0           # match exporter path densification
PISTE_MIN_DROP_M = -20.0         # §20: flats/traverses allowed; no absurd climbs
DEGENERATE_AREA_M2 = 0.01        # §42: flagged triangles
NEAR_VERTICAL_NZ = 0.12          # §42: triangles whose normal is near-horizontal
DRESSING_STYLES = {"safety_net", "snow_fence", "marker_pole", "queue_barrier", "open_edge"}


def error(message: str) -> None:
    errors.append(message)
    print(f"[validate][ERROR] {message}")


def warn(message: str) -> None:
    warnings.append(message)
    print(f"[validate][warn] {message}")


def require(condition: bool, message: str) -> bool:
    if not condition:
        error(message)
    return condition


def world_position(obj: bpy.types.Object):
    return obj.matrix_world.translation.copy()


def curve_points(obj: bpy.types.Object) -> list[tuple[float, float, float]]:
    out = []
    mw = obj.matrix_world
    for spline in obj.data.splines:
        points = spline.bezier_points if spline.type == "BEZIER" else spline.points
        for point in points:
            co = mw @ point.co
            out.append((co.x, co.y, co.z))
    return out


def resample_polyline(pts, step: float):
    if len(pts) < 2:
        return list(pts)
    lengths = [0.0]
    for a, b in zip(pts, pts[1:]):
        lengths.append(lengths[-1] + math.dist(a, b))
    total = lengths[-1]
    if total <= step:
        return list(pts)
    out = []
    target = 0.0
    idx = 0
    while target < total:
        while idx < len(lengths) - 2 and lengths[idx + 1] < target:
            idx += 1
        seg = lengths[idx + 1] - lengths[idx]
        t = 0.0 if seg <= 1e-9 else (target - lengths[idx]) / seg
        a, b = pts[idx], pts[idx + 1]
        out.append(tuple(a[k] + (b[k] - a[k]) * t for k in range(3)))
        target += step
    out.append(tuple(pts[-1]))
    return out


class TerrainQuery:
    """Triangle-accurate ground height via BVH downward raycast."""

    def __init__(self, obj: bpy.types.Object):
        mesh = obj.data
        self.bvh = BVHTree.FromPolygons(
            [tuple(v.co) for v in mesh.vertices],
            [list(p.vertices) for p in mesh.polygons],
        )
        self.matrix = obj.matrix_world

    def ground_z(self, x: float, y: float) -> float:
        origin = self.matrix @ Vector((x, y, 1e5))
        hit = self.bvh.ray_cast(origin, (0.0, 0.0, -1.0), 2e5)
        if hit[0] is None:
            return float("nan")
        return (self.matrix @ hit[0]).z


def check_terrain_mesh(obj) -> dict:
    mesh = obj.data
    xs = [v.co.x for v in mesh.vertices]
    ys = [v.co.y for v in mesh.vertices]
    zs = [v.co.z for v in mesh.vertices]
    report = {"verts": len(mesh.vertices), "tris": 0, "degenerate": 0, "near_vertical": 0}
    for poly in mesh.polygons:
        report["tris"] += max(len(poly.vertices) - 2, 0)
    # degenerate + near-vertical triangle scan
    for poly in mesh.polygons:
        if len(poly.vertices) < 3:
            continue
        verts = [mesh.vertices[i].co for i in poly.vertices]
        # fan triangulation area/normal
        for k in range(1, len(verts) - 1):
            a, b, c = verts[0], verts[k], verts[k + 1]
            n = (b - a).cross(c - a)
            area = n.length / 2.0
            if area < DEGENERATE_AREA_M2:
                report["degenerate"] += 1
            elif area > 1e-9 and abs(n.normalized().z) < NEAR_VERTICAL_NZ:
                report["near_vertical"] += 1
    require(all(math.isfinite(v) for v in xs + ys + zs), "alturas do terreno devem ser finitas")
    require(max(zs) > min(zs) + 400,
            f"releivo vertical muito pequeno: {max(zs) - min(zs):.0f} m")
    return report


def main() -> None:
    # --- TERRAIN_GAME exists exactly once, is a mesh, sane transform -------
    terrain = [obj for obj in bpy.data.objects if obj.name == "TERRAIN_GAME"]
    if not require(len(terrain) == 1, "TERRAIN_GAME deve existir exatamente uma vez"):
        return
    obj = terrain[0]
    require(obj.type == "MESH", "TERRAIN_GAME deve ser mesh")
    require(
        all(abs(s - 1.0) < 1e-6 for s in obj.scale)
        and obj.rotation_mode == "XYZ"
        and all(abs(a) < 1e-6 for a in obj.rotation_euler),
        f"TERRAIN_GAME deve ter transform aplicado/identidade (scale={tuple(obj.scale)})",
    )
    query = TerrainQuery(obj)
    report = check_terrain_mesh(obj)
    require(report["degenerate"] == 0,
            f"triângulos degenerados no terreno: {report['degenerate']}")
    require(report["near_vertical"] == 0,
            f"triângulos quase-verticais no terreno (parede de sculpt?): {report['near_vertical']}")
    print(
        f"[validate] TERRAIN_GAME: {report['verts']} verts, {report['tris']} tris, "
        f"{report['degenerate']} degenerados, {report['near_vertical']} quase-verticais"
    )

    names = {o.name for o in bpy.data.objects}

    # --- PISTE_* curves ----------------------------------------------------
    pistes = [o for o in bpy.data.objects if o.name.startswith("PISTE_")]
    for o in pistes:
        require(o.type == "CURVE", f"{o.name} deve ser curva")
        require("difficulty" in o, f"{o.name} sem prop difficulty")
        require(o.get("difficulty") in ("green", "blue", "red", "black"),
                f"{o.name} difficulty invalida: {o.get('difficulty')}")
        require("width" in o and 4.0 <= float(o["width"]) <= 60.0,
                f"{o.name} width ausente/absurda: {o.get('width')}")
        require("start_region" in o, f"{o.name} sem start_region")
        pts = curve_points(o)
        require(len(pts) >= 2, f"{o.name} precisa de >= 2 pontos")
        for (x, y, z) in pts:
            ground = query.ground_z(x, y)
            if not (math.isfinite(z) and math.isfinite(ground)
                    and -PISTE_TERRAIN_TOL_M <= z - ground <= PISTE_TERRAIN_TOL_M):
                error(f"{o.name}: ponto ({x:.0f},{y:.0f}) z={z:.1f} vs terreno {ground:.1f}")
                break
        if len(pts) >= 2:
            drop = pts[0][2] - pts[-1][2]
            length = sum(math.hypot(b[0] - a[0], b[1] - a[1]) for a, b in zip(pts, pts[1:]))
            grade = math.degrees(math.atan2(drop, length)) if length > 1 else 0.0
            require(drop >= PISTE_MIN_DROP_M,
                    f"{o.name} sobe demais (drop={drop:.0f} m; §20 permite flats, não subidas)")
            if grade < 2.0:
                print(f"[validate][info] {o.name} média {grade:.1f}° (flat/travessia permitida — §20)")

    # --- LIFT_* curves ------------------------------------------------------
    lifts = [o for o in bpy.data.objects
             if o.name.startswith("LIFT_") and o.type == "CURVE"]
    for o in lifts:
        require(o.type == "CURVE", f"{o.name} deve ser curva")
        for prop in ("type", "speed_mps", "seat_drop_m", "bottom_station",
                     "top_station", "boarding", "exit_spawn"):
            require(prop in o, f"{o.name} sem prop {prop}")
        pts = curve_points(o)
        require(len(pts) >= 2, f"{o.name} precisa de >= 2 pontos")
        gain = pts[-1][2] - pts[0][2]  # bottom -> top
        require(gain > 20, f"{o.name} ganho positivo exigido (ganho={gain:.0f} m)")
        for prop in ("bottom_station", "top_station"):
            station = o[prop]
            if require(station in names, f"{o.name}: empty {station} nao existe"):
                pos = world_position(bpy.data.objects[station])
                ground = query.ground_z(pos.x, pos.y)
                if not (math.isfinite(ground) and abs(pos.z - ground) <= EMPTY_TERRAIN_TOL_M):
                    error(f"{o.name}: {station} fora do terreno ({pos.z:.1f} vs {ground:.1f})")
        # cable clearance on the SAME resampling the exporter emits
        for (x, y, z) in resample_polyline(pts, LIFT_RESAMPLE_M)[1:-1]:
            ground = query.ground_z(x, y)
            if not (math.isfinite(ground) and z - ground >= LIFT_CABLE_CLEARANCE_M):
                error(f"{o.name}: cabo a {z - ground:.1f} m do terreno em ({x:.0f},{y:.0f})")
                break
        for prop in ("boarding", "exit_spawn"):
            require(o[prop] in names, f"{o.name}: {prop}={o[prop]} nao existe")

    # --- gameplay empties ----------------------------------------------------
    canonical_ids: list[str] = []
    prefixes = ("RUN_START_", "RUN_FINISH_", "LIFT_BOARD_", "LIFT_EXIT_",
                "SPAWN_", "SIGN_", "LIFT_BOTTOM_", "LIFT_TOP_")
    for o in bpy.data.objects:
        if not o.name.startswith(prefixes):
            continue
        canonical_ids.append(o.name)
        pos = world_position(o)
        require(all(math.isfinite(c) for c in pos), f"{o.name}: transform nao finita")
        ground = query.ground_z(pos.x, pos.y)
        if not (math.isfinite(ground) and abs(pos.z - ground) <= EMPTY_TERRAIN_TOL_M):
            error(f"{o.name}: empty a {pos.z - ground:+.1f} m do terreno")
        if o.name.startswith(("RUN_START_", "RUN_FINISH_", "LIFT_BOARD_")):
            require(isinstance(o.get("radius"), (int, float)) and 4 <= o["radius"] <= 80,
                    f"{o.name} radius ausente/absurdo")
        if o.name.startswith(("LIFT_EXIT_", "SPAWN_", "SIGN_")):
            require(isinstance(o.get("yaw_deg"), (int, float)),
                    f"{o.name} sem yaw_deg")
        if o.name.startswith("SIGN_"):
            require("label" in o and "difficulty" in o,
                    f"{o.name} sem label/difficulty")
    dupes = sorted({i for i in canonical_ids if canonical_ids.count(i) > 1})
    require(not dupes, f"ids canonicos duplicados: {dupes}")

    # --- piste start regions resolve ---------------------------------------
    region_names = {o.name for o in bpy.data.objects if o.name.startswith("RUN_START_")}
    for o in pistes:
        require(o.get("start_region") in region_names,
                f"{o.name}: start_region {o.get('start_region')} nao existe")

    # --- resort dressing curves (optional collection) -----------------------
    dressing = [o for o in bpy.data.objects
                if o.name.startswith(("SAFETY_", "SNOWFENCE_", "MARKERS_", "QUEUE_", "OPENEDGE_"))]
    for o in dressing:
        require(o.type == "CURVE", f"{o.name} deve ser curva")
        require(o.get("style") in DRESSING_STYLES,
                f"{o.name} style invalido: {o.get('style')}")
        require(isinstance(o.get("spacing"), (int, float)) and float(o["spacing"]) > 0,
                f"{o.name} spacing ausente/absurdo")
        if o.get("style") in ("safety_net", "snow_fence", "marker_pole"):
            require(isinstance(o.get("height"), (int, float)) and 0.3 <= float(o["height"]) <= 4.0,
                    f"{o.name} height ausente/absurda")
        if o.get("style") == "marker_pole":
            require(o.get("difficulty") in ("green", "blue", "red", "black"),
                    f"{o.name} marker sem difficulty valida: {o.get('difficulty')}")
        for (x, y, z) in curve_points(o):
            ground = query.ground_z(x, y)
            if not (math.isfinite(ground) and -PISTE_TERRAIN_TOL_M <= z - ground <= PISTE_TERRAIN_TOL_M):
                error(f"{o.name}: ponto ({x:.0f},{y:.0f}) fora do terreno ({z:.1f} vs {ground:.1f})")
                break

    # --- §42 export leak check: nothing from REFERENCES in the export set ---
    def subtree(coll):
        out = [coll]
        for child in coll.children:
            out.extend(subtree(child))
        return out

    root = bpy.data.collections.get("EL_COLORADO")
    references = bpy.data.collections.get("REFERENCES")
    if root is not None and references is not None:
        ref_objects = {o.name for coll in subtree(references) for o in coll.objects}
        # what the exporter would pick: meshes under TERRAIN/BLOCKOUT/RESORT_DRESSING
        export_names = set()
        for coll_name in ("TERRAIN", "BLOCKOUT", "RESORT_DRESSING"):
            coll = bpy.data.collections.get(coll_name)
            if coll is not None:
                for c in subtree(coll):
                    export_names |= {o.name for o in c.objects if o.type == "MESH"}
        leak = sorted(ref_objects & export_names)
        require(not leak, f"objetos de referência vazariam no GLB: {leak}")

    print(
        f"[validate] resumo: {len(pistes)} pistes, {len(lifts)} lifts, "
        f"{len(canonical_ids)} gameplay empties, {len(dressing)} dressing curves, "
        f"{len(warnings)} warnings"
    )

    if errors:
        print(f"[validate] ELC_VALIDATE_FAILED ({len(errors)} erros)")
        sys.exit(1)
    print("[validate] ELC_VALIDATE_OK")


main()
