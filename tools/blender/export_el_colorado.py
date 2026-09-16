"""Export the authored El Colorado .blend to runtime assets (P9.5 §40).

Usage:
  blender --background assets/mountains/el-colorado/source/el_colorado.blend \
    --python tools/blender/export_el_colorado.py

Optional env:
  ELC_EXPORT_DIR=/tmp/eli  — write artifacts elsewhere (tests; public/ by default)

Produces (deterministic; ids sorted, coordinates rounded to 1 mm):
  terrain.glb    TERRAIN_GAME + TERRAIN_SKIRT + BLD_* + DRESS_* (visual only)
  pistes.json    PISTE_* curves, authored top -> bottom
  lifts.json     LIFT_* curves, resampled every LIFT_RESAMPLE_M (bottom -> top)
  gameplay.json  spawns + regions + signs

P9.5 contract: the hand-authored .blend is the ONLY source. This script reads
the saved scene state (bpy.data) — it never imports el_colorado_layout. Export
selection is collection-based (EL_COLORADO/{TERRAIN,BLOCKOUT,RESORT_DRESSING})
so reference-only objects (REFERENCES subtree) can never leak into the GLB.
Coordinates are emitted in BLENDER space (Z-up, +Y = downhill); the runtime
MountainLoader converts to Y-up (docs/MOUNTAIN_BLENDER_CONTRACT.md). The loader
collides TERRAIN_GAME exclusively (ADR-019).
"""

from __future__ import annotations

import json
import math
import os
import sys

import bpy

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
EXPORT_DIR = os.environ.get("ELC_EXPORT_DIR") or os.path.join(
    REPO_ROOT, "public", "assets", "mountains", "el-colorado"
)

MOUNTAIN_ID = "el-colorado"
COORD_SYSTEM = "blender-z-up"
LIFT_RESAMPLE_M = 14.0  # arclength step for lift paths (P9 parity)
MOUNTAIN_ROOT = "EL_COLORADO"


def objects_under(collection_name: str) -> set[bpy.types.Object]:
    """All objects in the named collection under EL_COLORADO, children included."""
    root = bpy.data.collections.get(MOUNTAIN_ROOT)
    if root is None:
        raise RuntimeError(f"collection raiz {MOUNTAIN_ROOT} ausente")
    wanted = bpy.data.collections.get(collection_name)
    if wanted is None:
        return set()

    def subtree(coll: bpy.types.Collection) -> list[bpy.types.Collection]:
        out = [coll]
        for child in coll.children:
            out.extend(subtree(child))
        return out

    found = set()
    for coll in subtree(wanted):
        found.update(coll.objects)
    # guard: the collection must actually live under the mountain root
    root_tree = {c.name for c in subtree(root)}
    for coll in subtree(wanted):
        if coll.name not in root_tree:
            raise RuntimeError(f"collection {collection_name} fora de {MOUNTAIN_ROOT}")
    return found


def curve_points(obj: bpy.types.Object) -> list[list[float]]:
    mw = obj.matrix_world
    pts = []
    for spline in obj.data.splines:
        for point in spline.bezier_points if spline.type == "BEZIER" else spline.points:
            co = mw @ point.co
            pts.append([co.x, co.y, co.z])
    return pts


def resample_polyline(pts: list[list[float]], step: float) -> list[list[float]]:
    """Deterministic arclength resample keeping the endpoints."""
    if len(pts) < 2:
        return [[round(c, 3) for c in p] for p in pts]
    lengths = [0.0]
    for a, b in zip(pts, pts[1:]):
        lengths.append(lengths[-1] + math.dist(a, b))
    total = lengths[-1]
    if total <= step:
        return [[round(c, 3) for c in p] for p in pts]
    out = []
    target = 0.0
    idx = 0
    while target < total:
        while idx < len(lengths) - 2 and lengths[idx + 1] < target:
            idx += 1
        seg = lengths[idx + 1] - lengths[idx]
        t = 0.0 if seg <= 1e-9 else (target - lengths[idx]) / seg
        a, b = pts[idx], pts[idx + 1]
        out.append([round(a[k] + (b[k] - a[k]) * t, 3) for k in range(3)])
        target += step
    out.append([round(c, 3) for c in pts[-1]])
    return out


def empty_position(obj: bpy.types.Object) -> list[float]:
    t = obj.matrix_world.translation
    return [round(t.x, 3), round(t.y, 3), round(t.z, 3)]


def export_terrain_glb() -> str:
    # Collection-based selection: terrain + blockout + dressing. The REFERENCES
    # subtree is structurally excluded (§42 leak check lives in the validator).
    export_objects = (
        {o for o in objects_under("TERRAIN") | objects_under("BLOCKOUT") if o.type == "MESH"}
        | {o for o in objects_under("RESORT_DRESSING") if o.type == "MESH"}
    )
    bpy.ops.object.select_all(action="DESELECT")
    for obj in sorted(export_objects, key=lambda o: o.name):
        obj.select_set(True)
    glb_path = os.path.join(EXPORT_DIR, "terrain.glb")
    bpy.ops.export_scene.gltf(
        filepath=glb_path,
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_cameras=False,
        export_lights=False,
        export_yup=True,
    )
    return glb_path


def export_pistes() -> dict:
    entries = []
    pistes = sorted(
        (o for o in objects_under("PISTES") if o.name.startswith("PISTE_")),
        key=lambda o: o.name,
    )
    for obj in pistes:
        entries.append({
            "id": obj.name,
            "difficulty": obj["difficulty"],
            "width": round(float(obj["width"]), 2),
            "start_region": obj["start_region"],
            "display_label": str(obj.get("display_label", obj.name)),
            "points": [[round(c, 3) for c in p] for p in curve_points(obj)],  # top -> bottom
        })
    return {
        "mountain": MOUNTAIN_ID,
        "coordinate_system": COORD_SYSTEM,
        "pistes": entries,
    }


def export_lifts() -> dict:
    entries = []
    lifts = sorted(
        (o for o in objects_under("LIFTS")
         if o.name.startswith("LIFT_") and o.type == "CURVE"),
        key=lambda o: o.name,
    )
    for obj in lifts:
        bottom = bpy.data.objects[obj["bottom_station"]]
        top = bpy.data.objects[obj["top_station"]]
        entries.append({
            "id": obj.name,
            "type": obj["type"],
            "display_name": obj["display_name"],
            "speed_mps": round(float(obj["speed_mps"]), 2),
            "seat_drop_m": round(float(obj["seat_drop_m"]), 2),
            "path": resample_polyline(curve_points(obj), LIFT_RESAMPLE_M),  # bottom -> top
            "bottom_station": empty_position(bottom),
            "top_station": empty_position(top),
            "boarding_region": obj["boarding"],
            "exit_spawn": obj["exit_spawn"],
        })
    return {
        "mountain": MOUNTAIN_ID,
        "coordinate_system": COORD_SYSTEM,
        "lifts": entries,
    }


def export_gameplay() -> dict:
    spawns = []
    regions = []
    signs = []
    gameplay_objs = sorted(objects_under("GAMEPLAY"), key=lambda o: o.name)
    for obj in gameplay_objs:
        name = obj.name
        if name.startswith(("RUN_START_", "RUN_FINISH_", "LIFT_BOARD_")):
            kind = (
                "run-start"
                if name.startswith("RUN_START_")
                else "run-finish"
                if name.startswith("RUN_FINISH_")
                else "lift-boarding"
            )
            regions.append({
                "id": name,
                "kind": kind,
                "position": empty_position(obj),
                "radius": round(float(obj["radius"]), 2),
            })
        elif name.startswith(("SPAWN_", "LIFT_EXIT_")):
            spawns.append({
                "id": name,
                "position": empty_position(obj),
                "yaw_deg": round(float(obj["yaw_deg"]), 1),
            })
        elif name.startswith("SIGN_"):
            signs.append({
                "id": name,
                "position": empty_position(obj),
                "yaw_deg": round(float(obj["yaw_deg"]), 1),
                "label": obj["label"],
                "difficulty": obj["difficulty"],
            })
    return {
        "mountain": MOUNTAIN_ID,
        "coordinate_system": COORD_SYSTEM,
        "spawns": spawns,
        "regions": regions,
        "signs": signs,
    }


def write_json(path: str, data: dict) -> None:
    with open(path, "w", encoding="utf-8") as handle:
        json.dump(data, handle, ensure_ascii=False, indent=2, sort_keys=True)
        handle.write("\n")


def main() -> None:
    os.makedirs(EXPORT_DIR, exist_ok=True)

    glb_path = export_terrain_glb()
    pistes = export_pistes()
    lifts = export_lifts()
    gameplay = export_gameplay()

    write_json(os.path.join(EXPORT_DIR, "pistes.json"), pistes)
    write_json(os.path.join(EXPORT_DIR, "lifts.json"), lifts)
    write_json(os.path.join(EXPORT_DIR, "gameplay.json"), gameplay)

    glb_size = os.path.getsize(glb_path) / 1024.0
    verts = sum(len(o.data.vertices) for o in objects_under("TERRAIN") if o.type == "MESH")
    print(
        f"[export] terrain.glb {glb_size:.0f} KB ({verts} verts) · {len(pistes['pistes'])} pistes · "
        f"{len(lifts['lifts'])} lifts · {len(gameplay['regions'])} regiões · "
        f"{len(gameplay['spawns'])} spawns · {len(gameplay['signs'])} signs"
    )
    print("[export] ELC_EXPORT_OK")


main()
