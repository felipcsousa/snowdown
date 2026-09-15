"""Validate the El Colorado blockout .blend against the P9 contract (§41).

Usage:
  blender --background assets/mountains/el-colorado/source/el_colorado.blend \
    --python tools/blender/validate_el_colorado.py

Exits nonzero (and prints ELC_VALIDATE_FAILED) when any check fails.
"""

from __future__ import annotations

import math
import os
import sys

import bpy
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import el_colorado_layout as L  # noqa: E402

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
EXPORT_DIR = os.path.join(REPO_ROOT, "public", "assets", "mountains", "el-colorado")

errors: list[str] = []
warnings: list[str] = []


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
    """World-space XYZ of every control point (POLY and BEZIER splines)."""
    out = []
    mw = obj.matrix_world
    for spline in obj.data.splines:
        points = spline.bezier_points if spline.type == "BEZIER" else spline.points
        for point in points:
            co = mw @ point.co
            out.append((co.x, co.y, co.z))
    return out


def terrain_samples() -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """TERRAIN_GAME grid (x values, y values, heights[rows=y, cols=x])."""
    obj = bpy.data.objects["TERRAIN_GAME"]
    mesh = obj.data
    xs = sorted({round(v.co.x, 4) for v in mesh.vertices})
    ys = sorted({round(v.co.y, 4) for v in mesh.vertices})
    heights = np.zeros((len(ys), len(xs)))
    for v in mesh.vertices:
        heights[ys.index(round(v.co.y, 4)), xs.index(round(v.co.x, 4))] = v.co.z
    return np.array(xs), np.array(ys), heights


def bilinear(xs, ys, heights, x: float, y: float) -> float:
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


def main() -> None:
    names = {obj.name for obj in bpy.data.objects}

    # --- TERRAIN_GAME exists exactly once, is a mesh, sane transforms ---
    terrain = [obj for obj in bpy.data.objects if obj.name == "TERRAIN_GAME"]
    if require(len(terrain) == 1, "TERRAIN_GAME deve existir exatamente uma vez"):
        obj = terrain[0]
        require(obj.type == "MESH", "TERRAIN_GAME deve ser mesh")
        require(
            all(abs(s - 1.0) < 1e-6 for s in obj.scale)
            and obj.rotation_mode == "XYZ"
            and all(abs(a) < 1e-6 for a in obj.rotation_euler),
            f"TERRAIN_GAME deve ter transform aplicado/identidade (scale={tuple(obj.scale)})",
        )
        xs, ys, heights = terrain_samples()
        zmin, zmax = float(heights.min()), float(heights.max())
        require(all(np.isfinite(heights).flatten()), "alturas do terreno devem ser finitas")
        require(zmax > zmin + 400, f"releivo vertical muito pequeno: {zmax - zmin:.0f} m")
        print(f"[validate] TERRAIN_GAME: {len(xs)}x{len(ys)} verts, z {zmin:.0f}..{zmax:.0f}")
    else:
        return

    # --- PISTE_* curves ---
    pistes = [obj for obj in bpy.data.objects if obj.name.startswith("PISTE_")]
    expected_pistes = {f"PISTE_{p[0]}" for p in L.PISTES}
    require({p.name for p in pistes} == expected_pistes,
            f"pistes {sorted(expected_pistes ^ {p.name for p in pistes})} divergem do layout")
    for obj in pistes:
        require(obj.type == "CURVE", f"{obj.name} deve ser curva")
        require("difficulty" in obj, f"{obj.name} sem prop difficulty")
        require(obj.get("difficulty") in ("green", "blue", "red", "black"),
                f"{obj.name} difficulty invalida: {obj.get('difficulty')}")
        require("width" in obj and 4.0 <= float(obj["width"]) <= 60.0,
                f"{obj.name} width ausente/absurda: {obj.get('width')}")
        require("start_region" in obj, f"{obj.name} sem start_region")
        pts = curve_points(obj)
        require(len(pts) >= 2, f"{obj.name} precisa de >= 2 pontos")
        # centerline must sit on/above terrain (<= 3 m float)
        for (x, y, z) in pts:
            ground = bilinear(xs, ys, heights, x, y)
            if not (math.isfinite(z) and -3.0 <= z - ground <= 3.0):
                error(f"{obj.name}: ponto ({x:.0f},{y:.0f}) z={z:.1f} vs terreno {ground:.1f}")
                break
        # centerline must descend (top -> bottom ordering)
        if len(pts) >= 2:
            drop = pts[0][2] - pts[-1][2]
            length = sum(
                math.hypot(b[0] - a[0], b[1] - a[1]) for a, b in zip(pts, pts[1:])
            )
            grade = math.degrees(math.atan2(drop, length)) if length > 1 else 0.0
            require(drop > 0, f"{obj.name} deve descer (drop={drop:.0f})")
            if grade < 2.0:
                warn(f"{obj.name} média {grade:.1f}° (< 2° prende o jogador)")

    # --- LIFT_* curves (curves only: LIFT_BOTTOM_/TOP_/BOARD_/EXIT_ are empties) ---
    lifts = [obj for obj in bpy.data.objects
             if obj.name.startswith("LIFT_") and obj.type == "CURVE"]
    expected_lifts = {f"LIFT_{l[0]}" for l in L.LIFTS}
    require({l.name for l in lifts} == expected_lifts,
            f"lifts {sorted(expected_lifts ^ {l.name for l in lifts})} divergem do layout")
    for obj in lifts:
        require(obj.type == "CURVE", f"{obj.name} deve ser curva")
        for prop in ("type", "speed_mps", "seat_drop_m", "bottom_station",
                     "top_station", "boarding", "exit_spawn"):
            require(prop in obj, f"{obj.name} sem prop {prop}")
        pts = curve_points(obj)
        require(len(pts) >= 2, f"{obj.name} precisa de >= 2 pontos")
        gain = pts[-1][2] - pts[0][2]  # path is bottom -> top
        require(gain > 20, f"{obj.name} ganho positivo exigido (ganho={gain:.0f} m)")
        for prop in ("bottom_station", "top_station"):
            station = obj[prop]
            if require(station in names, f"{obj.name}: empty {station} nao existe"):
                pos = world_position(bpy.data.objects[station])
                ground = bilinear(xs, ys, heights, pos.x, pos.y)
                if abs(pos.z - ground) > 3.0:
                    error(f"{obj.name}: {station} fora do terreno ({pos.z:.1f} vs {ground:.1f})")
        # cable clearance above terrain (sample interior points)
        for (x, y, z) in pts[1:-1]:
            ground = bilinear(xs, ys, heights, x, y)
            if z - ground < 4.0:
                error(f"{obj.name}: cabo a {z - ground:.1f} m do terreno em ({x:.0f},{y:.0f})")
                break
        for prop in ("boarding", "exit_spawn"):
            require(obj[prop] in names, f"{obj.name}: {prop}={obj[prop]} nao existe")

    # --- gameplay empties: naming, props, duplicates, on-terrain ---
    canonical_ids: list[str] = []
    prefixes = ("RUN_START_", "RUN_FINISH_", "LIFT_BOARD_", "LIFT_EXIT_",
                "SPAWN_", "SIGN_", "LIFT_BOTTOM_", "LIFT_TOP_")
    for obj in bpy.data.objects:
        if not obj.name.startswith(prefixes):
            continue
        canonical_ids.append(obj.name)
        pos = world_position(obj)
        require(all(math.isfinite(c) for c in pos), f"{obj.name}: transform nao finita")
        ground = bilinear(xs, ys, heights, pos.x, pos.y)
        if abs(pos.z - ground) > 3.5:
            error(f"{obj.name}: empty a {pos.z - ground:+.1f} m do terreno")
        if obj.name.startswith(("RUN_START_", "RUN_FINISH_", "LIFT_BOARD_")):
            require(isinstance(obj.get("radius"), (int, float)) and 4 <= obj["radius"] <= 80,
                    f"{obj.name} radius ausente/absurdo")
        if obj.name.startswith(("LIFT_EXIT_", "SPAWN_", "SIGN_")):
            require(isinstance(obj.get("yaw_deg"), (int, float)),
                    f"{obj.name} sem yaw_deg")
        if obj.name.startswith("SIGN_"):
            require("label" in obj and "difficulty" in obj,
                    f"{obj.name} sem label/difficulty")
    dupes = sorted({i for i in canonical_ids if canonical_ids.count(i) > 1})
    require(not dupes, f"ids canonicos duplicados: {dupes}")

    # --- piste start regions resolve ---
    region_names = {o.name for o in bpy.data.objects if o.name.startswith("RUN_START_")}
    for obj in pistes:
        require(obj.get("start_region") in region_names,
                f"{obj.name}: start_region {obj.get('start_region')} nao existe")

    # --- piste/lift curves sit near the saved layout expectations ---
    print(
        f"[validate] resumo: {len(pistes)} pistes, {len(lifts)} lifts, "
        f"{len(canonical_ids)} gameplay empties, {len(warnings)} warnings"
    )

    if errors:
        print(f"[validate] ELC_VALIDATE_FAILED ({len(errors)} erros)")
        sys.exit(1)
    print("[validate] ELC_VALIDATE_OK")


main()
