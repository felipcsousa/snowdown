"""Offline terrain quality report for the authored El Colorado .blend (§43).

Usage:
  blender --background assets/mountains/el-colorado/source/el_colorado.blend \
    --python tools/blender/report_el_colorado_terrain.py

Prints metrics only — never edits the scene:
  triangle count, max local edge length, height range,
  suspicious near-vertical triangles, piste/station terrain offsets.

Exit code is always 0 unless the scene is unloadable; review the flagged
output manually (flag, do not fix).
"""

from __future__ import annotations

import math

import bpy
from mathutils.bvhtree import BVHTree

NEAR_VERTICAL_NZ = 0.12
LONG_EDGE_M = 60.0
OFFSET_WARN_M = 3.0


def curve_points(obj):
    out = []
    mw = obj.matrix_world
    for spline in obj.data.splines:
        points = spline.bezier_points if spline.type == "BEZIER" else spline.points
        for point in points:
            co = mw @ point.co
            out.append((co.x, co.y, co.z))
    return out


def main() -> None:
    obj = bpy.data.objects.get("TERRAIN_GAME")
    if obj is None:
        print("[report] TERRAIN_GAME ausente")
        return
    mesh = obj.data

    tri_count = 0
    degenerate = 0
    near_vertical = 0
    long_edges = 0
    max_edge = 0.0
    zmin, zmax = float("inf"), float("-inf")

    bvh = BVHTree.FromPolygons(
        [tuple(v.co) for v in mesh.vertices],
        [list(p.vertices) for p in mesh.polygons],
    )

    for edge in mesh.edges:
        length = (mesh.vertices[edge.vertices[0]].co - mesh.vertices[edge.vertices[1]].co).length
        max_edge = max(max_edge, length)
        if length > LONG_EDGE_M:
            long_edges += 1
    for v in mesh.vertices:
        zmin = min(zmin, v.co.z)
        zmax = max(zmax, v.co.z)
    for poly in mesh.polygons:
        tri_count += max(len(poly.vertices) - 2, 0)
        verts = [mesh.vertices[i].co for i in poly.vertices]
        for k in range(1, len(verts) - 1):
            a, b, c = verts[0], verts[k], verts[k + 1]
            n = (b - a).cross(c - a)
            area = n.length / 2.0
            if area < 0.01:
                degenerate += 1
            elif area > 1e-9 and abs(n.normalized().z) < NEAR_VERTICAL_NZ:
                near_vertical += 1

    print(f"[report] tris={tri_count} verts={len(mesh.vertices)} z=[{zmin:.0f}..{zmax:.0f}] "
          f"(releivo {zmax - zmin:.0f} m)")
    print(f"[report] maior aresta={max_edge:.1f} m; arestas>{LONG_EDGE_M:.0f} m: {long_edges}")
    print(f"[report] degenerados={degenerate} quase-verticais (|nz|<{NEAR_VERTICAL_NZ})={near_vertical}")

    def ground_z(x, y):
        hit = bvh.ray_cast((x, y, 1e5), (0.0, 0.0, -1.0), 2e5)
        return (obj.matrix_world @ hit[0]).z if hit[0] is not None else float("nan")

    worst = []
    for o in bpy.data.objects:
        if o.name.startswith("PISTE_") and o.type == "CURVE":
            for (x, y, z) in curve_points(o):
                g = ground_z(x, y)
                off = z - g
                if math.isfinite(off) and abs(off) > OFFSET_WARN_M:
                    worst.append((abs(off), f"{o.name} ponto ({x:.0f},{y:.0f}) offset {off:+.1f} m"))
        elif o.name.startswith(("LIFT_TOP_", "LIFT_BOTTOM_")):
            p = o.matrix_world.translation
            g = ground_z(p.x, p.y)
            off = p.z - g
            if math.isfinite(off) and abs(off) > OFFSET_WARN_M:
                worst.append((abs(off), f"{o.name} offset {off:+.1f} m"))
    worst.sort(reverse=True)
    if worst:
        print(f"[report] offsets suspeitos (>{OFFSET_WARN_M} m): {len(worst)}")
        for _, msg in worst[:15]:
            print(f"[report]   {msg}")
    else:
        print(f"[report] offsets suspeitos: nenhum (tol {OFFSET_WARN_M} m)")
    print("[report] ELC_REPORT_OK")


main()
