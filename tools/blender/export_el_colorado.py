"""Export the El Colorado blockout to runtime assets (P9 §23-25).

Usage:
  blender --background assets/mountains/el-colorado/source/el_colorado.blend \
    --python tools/blender/export_el_colorado.py

Produces (deterministic; ids sorted, coordinates rounded to 1 mm):
  public/assets/mountains/el-colorado/terrain.glb
  public/assets/mountains/el-colorado/pistes.json
  public/assets/mountains/el-colorado/lifts.json
  public/assets/mountains/el-colorado/gameplay.json

Coordinates are emitted in BLENDER space (Z-up, +Y = downhill). The runtime
MountainLoader converts to Y-up (docs/MOUNTAIN_BLENDER_CONTRACT.md). The GLB
contains TERRAIN_GAME + TERRAIN_SKIRT + BLOCKOUT buildings (visual only); the
loader collides TERRAIN_GAME exclusively.
"""

from __future__ import annotations

import json
import math
import os
import sys

import bpy

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import el_colorado_layout as L  # noqa: E402

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
EXPORT_DIR = os.path.join(REPO_ROOT, "public", "assets", "mountains", "el-colorado")

MOUNTAIN_ID = "el-colorado"
COORD_SYSTEM = "blender-z-up"


def curve_points(obj: bpy.types.Object) -> list[list[float]]:
    mw = obj.matrix_world
    pts = []
    for spline in obj.data.splines:
        for point in spline.bezier_points if spline.type == "BEZIER" else spline.points:
            co = mw @ point.co
            pts.append([round(co.x, 3), round(co.y, 3), round(co.z, 3)])
    return pts


def empty_position(obj: bpy.types.Object) -> list[float]:
    t = obj.matrix_world.translation
    return [round(t.x, 3), round(t.y, 3), round(t.z, 3)]


def export_terrain_glb() -> str:
    # Visual terrain + horizon skirt + blockout buildings; nothing else.
    export_names = {"TERRAIN_GAME", "TERRAIN_SKIRT"}
    export_names |= {o.name for o in bpy.data.objects if o.name.startswith("BLD_")}
    bpy.ops.object.select_all(action="DESELECT")
    missing = [n for n in export_names if n not in bpy.data.objects]
    if missing:
        raise RuntimeError(f"objetos de export ausentes: {missing}")
    for name in sorted(export_names):
        bpy.data.objects[name].select_set(True)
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
    for obj in sorted(
        (o for o in bpy.data.objects if o.name.startswith("PISTE_")),
        key=lambda o: o.name,
    ):
        entries.append({
            "id": obj.name,
            "difficulty": obj["difficulty"],
            "width": round(float(obj["width"]), 2),
            "start_region": obj["start_region"],
            "display_label": str(obj.get("display_label", obj.name)),
            "points": curve_points(obj),  # top -> bottom
        })
    return {
        "mountain": MOUNTAIN_ID,
        "coordinate_system": COORD_SYSTEM,
        "pistes": entries,
    }


def export_lifts() -> dict:
    entries = []
    for obj in sorted(
        (o for o in bpy.data.objects
         if o.name.startswith("LIFT_") and o.type == "CURVE"),
        key=lambda o: o.name,
    ):
        bottom = bpy.data.objects[obj["bottom_station"]]
        top = bpy.data.objects[obj["top_station"]]
        entries.append({
            "id": obj.name,
            "type": obj["type"],
            "display_name": obj["display_name"],
            "speed_mps": round(float(obj["speed_mps"]), 2),
            "seat_drop_m": round(float(obj["seat_drop_m"]), 2),
            "path": curve_points(obj),  # bottom -> top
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
    for obj in sorted(bpy.data.objects, key=lambda o: o.name):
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
    print(
        f"[export] terrain.glb {glb_size:.0f} KB · {len(pistes['pistes'])} pistes · "
        f"{len(lifts['lifts'])} lifts · {len(gameplay['regions'])} regiões · "
        f"{len(gameplay['spawns'])} spawns · {len(gameplay['signs'])} signs"
    )
    print("[export] ELC_EXPORT_OK")


main()
