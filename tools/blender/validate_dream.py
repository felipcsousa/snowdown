"""Validate the authored DREAM .blend against the P12.2 contract.

Usage:
  blender --background assets/mountains/dream/source/dream.blend \
    --python tools/blender/validate_dream.py

Mirrors validate_el_colorado.py (names, props, lift gain, cable clearance,
z-vs-terrain via BVH, duplicates, degenerate triangles, REFERENCES leak) and
adds the P12.2 checks: TERRAIN_GAME carries the `groom` UV layer, every
RUN_START_* declares finish_region_ids, and the closed-world horizon layers
exist. Exits nonzero (DREAM_VALIDATE_FAILED) on any error.
"""

from __future__ import annotations

import math
import sys

import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree

errors: list[str] = []
warnings: list[str] = []

PISTE_TERRAIN_TOL_M = 3.0
EMPTY_TERRAIN_TOL_M = 3.5
LIFT_CABLE_CLEARANCE_M = 4.0
LIFT_RESAMPLE_M = 14.0
PISTE_MIN_DROP_M = -20.0
DEGENERATE_AREA_M2 = 0.01
NEAR_VERTICAL_NZ = 0.12


def error(message: str) -> None:
    errors.append(message)
    print(f"[validate][ERROR] {message}")


def require(condition: bool, message: str) -> bool:
    if not condition:
        error(message)
    return condition


def world_position(obj):
    return obj.matrix_world.translation.copy()


def curve_points(obj):
    out = []
    mw = obj.matrix_world
    for spline in obj.data.splines:
        points = spline.bezier_points if spline.type == "BEZIER" else spline.points
        for point in points:
            co = mw @ point.co
            out.append((co.x, co.y, co.z))
    return out


def resample_polyline(pts, step):
    if len(pts) < 2:
        return list(pts)
    lengths = [0.0]
    for a, b in zip(pts, pts[1:]):
        lengths.append(lengths[-1] + math.dist(a, b))
    total = lengths[-1]
    if total <= step:
        return list(pts)
    out, target, idx = [], 0.0, 0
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
    def __init__(self, obj):
        mesh = obj.data
        self.bvh = BVHTree.FromPolygons(
            [tuple(v.co) for v in mesh.vertices],
            [list(p.vertices) for p in mesh.polygons],
        )
        self.matrix = obj.matrix_world

    def ground_z(self, x, y):
        origin = self.matrix @ Vector((x, y, 1e5))
        hit = self.bvh.ray_cast(origin, (0.0, 0.0, -1.0), 2e5)
        if hit[0] is None:
            return float("nan")
        return (self.matrix @ hit[0]).z


def main() -> None:
    terrain = [obj for obj in bpy.data.objects if obj.name == "TERRAIN_GAME"]
    if not require(len(terrain) == 1, "TERRAIN_GAME deve existir exatamente uma vez"):
        sys.exit(1)
    obj = terrain[0]
    require(obj.type == "MESH", "TERRAIN_GAME deve ser mesh")
    require(
        all(abs(s - 1.0) < 1e-6 for s in obj.scale)
        and all(abs(a) < 1e-6 for a in obj.rotation_euler),
        f"TERRAIN_GAME deve ter transform identidade (scale={tuple(obj.scale)})",
    )
    require(obj.data.uv_layers.get("groom") is not None,
            "TERRAIN_GAME sem UV layer `groom` (contrato TEXCOORD_0.u)")

    query = TerrainQuery(obj)
    mesh = obj.data
    degenerate = 0
    near_vertical = 0
    tris = 0
    for poly in mesh.polygons:
        tris += max(len(poly.vertices) - 2, 0)
        if len(poly.vertices) < 3:
            continue
        verts = [mesh.vertices[i].co for i in poly.vertices]
        for k in range(1, len(verts) - 1):
            a, b, c = verts[0], verts[k], verts[k + 1]
            n = (b - a).cross(c - a)
            area = n.length / 2.0
            if area < DEGENERATE_AREA_M2:
                degenerate += 1
            elif area > 1e-9 and abs(n.normalized().z) < NEAR_VERTICAL_NZ:
                near_vertical += 1
    zs = [v.co.z for v in mesh.vertices]
    require(all(math.isfinite(z) for z in zs), "alturas do terreno devem ser finitas")
    require(max(zs) > min(zs) + 900, f"releivo vertical pequeno: {max(zs)-min(zs):.0f} m")
    require(degenerate == 0, f"triângulos degenerados: {degenerate}")
    print(
        f"[validate] TERRAIN_GAME: {len(mesh.vertices)} verts, {tris} tris, "
        f"{degenerate} degenerados, {near_vertical} quase-verticais"
    )

    names = {o.name for o in bpy.data.objects}
    for horizon in ("TERRAIN_SKIRT", "DREAM_NEAR", "DREAM_FAR"):
        require(horizon in names, f"camada de horizonte ausente: {horizon}")

    # --- PISTE_* curves -----------------------------------------------------
    pistes = [o for o in bpy.data.objects if o.name.startswith("PISTE_")]
    for o in pistes:
        require(o.type == "CURVE", f"{o.name} deve ser curva")
        for prop in ("difficulty", "width", "start_region"):
            require(prop in o, f"{o.name} sem prop {prop}")
        require(o.get("difficulty") in ("green", "blue", "red", "black"),
                f"{o.name} difficulty inválida: {o.get('difficulty')}")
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
            require(drop >= PISTE_MIN_DROP_M,
                    f"{o.name} sobe demais (drop={drop:.0f} m)")

    # --- LIFT_* curves --------------------------------------------------------
    lifts = [o for o in bpy.data.objects if o.name.startswith("LIFT_") and o.type == "CURVE"]
    require(len(lifts) == 3, f"esperava 3 lifts, achei {len(lifts)}")
    for o in lifts:
        for prop in ("type", "speed_mps", "seat_drop_m", "bottom_station",
                     "top_station", "boarding", "exit_spawn"):
            require(prop in o, f"{o.name} sem prop {prop}")
        pts = curve_points(o)
        gain = pts[-1][2] - pts[0][2]
        require(gain > 20, f"{o.name} ganho positivo exigido (ganho={gain:.0f} m)")
        for prop in ("bottom_station", "top_station"):
            station = o[prop]
            if require(station in names, f"{o.name}: empty {station} não existe"):
                pos = world_position(bpy.data.objects[station])
                ground = query.ground_z(pos.x, pos.y)
                if not (math.isfinite(ground) and abs(pos.z - ground) <= EMPTY_TERRAIN_TOL_M):
                    error(f"{o.name}: {station} fora do terreno ({pos.z:.1f} vs {ground:.1f})")
        for (x, y, z) in resample_polyline(pts, LIFT_RESAMPLE_M)[1:-1]:
            ground = query.ground_z(x, y)
            if not (math.isfinite(ground) and z - ground >= LIFT_CABLE_CLEARANCE_M):
                error(f"{o.name}: cabo a {z - ground:.1f} m do terreno em ({x:.0f},{y:.0f})")
                break

    # --- gameplay empties -------------------------------------------------------
    canonical_ids: list[str] = []
    prefixes = ("RUN_START_", "RUN_FINISH_", "LIFT_BOARD_", "LIFT_EXIT_",
                "SPAWN_", "SIGN_", "LIFT_BOTTOM_", "LIFT_TOP_")
    finish_names = {o.name for o in bpy.data.objects if o.name.startswith("RUN_FINISH_")}
    for o in bpy.data.objects:
        if not o.name.startswith(prefixes):
            continue
        canonical_ids.append(o.name)
        pos = world_position(o)
        ground = query.ground_z(pos.x, pos.y)
        if not (math.isfinite(ground) and abs(pos.z - ground) <= EMPTY_TERRAIN_TOL_M):
            error(f"{o.name}: empty a {pos.z - ground:+.1f} m do terreno")
        if o.name.startswith(("RUN_START_", "RUN_FINISH_", "LIFT_BOARD_")):
            require(isinstance(o.get("radius"), (int, float)) and 4 <= o["radius"] <= 80,
                    f"{o.name} radius ausente/absurdo")
        if o.name.startswith("RUN_START_"):
            # P12.1 B: associação largada→chegadas é parte do contrato.
            ids = o.get("finish_region_ids")
            if require(isinstance(ids, (list, tuple)) and len(ids) > 0,
                       f"{o.name} sem finish_region_ids"):
                for fid in ids:
                    require(fid in finish_names,
                            f"{o.name} referencia chegada inexistente '{fid}'")
        if o.name.startswith(("LIFT_EXIT_", "SPAWN_", "SIGN_")):
            require(isinstance(o.get("yaw_deg"), (int, float)), f"{o.name} sem yaw_deg")
        if o.name.startswith("SIGN_"):
            require("label" in o and "difficulty" in o, f"{o.name} sem label/difficulty")
    dupes = sorted({i for i in canonical_ids if canonical_ids.count(i) > 1})
    require(not dupes, f"ids canônicos duplicados: {dupes}")

    region_names = {o.name for o in bpy.data.objects if o.name.startswith("RUN_START_")}
    for o in pistes:
        require(o.get("start_region") in region_names,
                f"{o.name}: start_region {o.get('start_region')} não existe")

    # --- §42 leak check ----------------------------------------------------------
    def subtree(coll):
        out = [coll]
        for child in coll.children:
            out.extend(subtree(child))
        return out

    root = bpy.data.collections.get("DREAM")
    references = bpy.data.collections.get("REFERENCES")
    if root is not None and references is not None:
        ref_objects = {o.name for coll in subtree(references) for o in coll.objects}
        export_names = set()
        for coll_name in ("TERRAIN", "HORIZON"):
            coll = bpy.data.collections.get(coll_name)
            if coll is not None:
                for c in subtree(coll):
                    export_names |= {o.name for o in c.objects if o.type == "MESH"}
        leak = sorted(ref_objects & export_names)
        require(not leak, f"objetos de referência vazariam no GLB: {leak}")

    print(
        f"[validate] resumo: {len(pistes)} pistes, {len(lifts)} lifts, "
        f"{len(canonical_ids)} gameplay empties, {len(warnings)} warnings"
    )
    if errors:
        print(f"[validate] DREAM_VALIDATE_FAILED ({len(errors)} erros)")
        sys.exit(1)
    print("[validate] DREAM_VALIDATE_OK")


main()
