"""Bake RESORT_DRESSING curves into simple DRESS_* meshes (P9.5 §34).

Usage:
  blender --background assets/mountains/el-colorado/source/el_colorado.blend \
    --python tools/blender/bake_resort_dressing.py -- --save

For every dressing curve (SAFETY_*/SNOWFENCE_*/MARKERS_*/QUEUE_*) a lightweight
blockout mesh is generated along the resampled polyline:

  safety_net     orange ribbon (height prop, ~1.25 m) on thin posts every ~3 m
  queue_barrier  like safety_net, shorter (1.0 m), denser
  snow_fence     wood ribbon (2 boards) on posts every ~2 m (height ~1.8 m)
  marker_pole    single poles every `spacing` m with a difficulty-colored flag
  open_edge      semantic only — no geometry (documented absence, §33)

All DRESS_* meshes are visual-only blockout (P10 replaces the components);
they land in RESORT_DRESSING and the exporter embeds them in the GLB, where
nothing collides (ADR-019 — only TERRAIN_GAME collides).

Re-running deletes previous DRESS_* meshes (deterministic rebuild).
"""

from __future__ import annotations

import math
import os
import sys

import bpy
import bmesh
from mathutils import Vector
from mathutils.bvhtree import BVHTree

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
SAVE_AFTER = "--save" in argv

NET_COLOR = (0.90, 0.30, 0.08, 1)
WOOD_COLOR = (0.45, 0.32, 0.20, 1)
POLE_COLOR = (0.75, 0.75, 0.78, 1)
FLAG_COLORS = {
    "green": (0.15, 0.75, 0.35, 1),
    "blue": (0.20, 0.45, 0.90, 1),
    "red": (0.90, 0.25, 0.20, 1),
    "black": (0.12, 0.12, 0.13, 1),
}

CLAMP_STEP_M = 2.5
POST_STEP_M = 3.0


def curve_samples(obj, step=CLAMP_STEP_M):
    """Resample the curve polyline in world space (identity transform)."""
    pts = []
    mw = obj.matrix_world
    for sp in obj.data.splines:
        cpts = [(mw @ p.co.to_3d()) for p in (sp.bezier_points if sp.type == "BEZIER" else sp.points)]
        for a, b in zip(cpts, cpts[1:]):
            n = max(1, int((b - a).length / step))
            for k in range(n):
                pts.append(a.lerp(b, k / n))
        if cpts:
            pts.append(cpts[-1])
    return pts


def flat_polyline(pts):
    """Project to terrain: x,y kept, z = terrain height per point."""
    out = [Vector((p.x, p.y, ground_z(p.x, p.y))) for p in pts]
    return out


def make_material(name, color):
    mat = bpy.data.materials.get(name)
    if mat is None:
        mat = bpy.data.materials.new(name)
        mat.use_nodes = True
        bsdf = mat.node_tree.nodes.get("Principled BSDF")
        bsdf.inputs["Base Color"].default_value = color
        bsdf.inputs["Roughness"].default_value = 0.9
    return mat


def ribbon_bm(bm, pts, z0, z1, width):
    """Vertical ribbon following pts (world), from z0 to z1 relative, `width` thick."""
    half = width / 2.0
    prev_side = None
    verts_prev = None
    for i, p in enumerate(pts):
        if i == len(pts) - 1:
            d = (pts[i] - pts[i - 1])
        else:
            d = (pts[i + 1] - pts[i])
        lateral = Vector((d.y, -d.x, 0.0))
        if lateral.length > 1e-9:
            lateral.normalize()
        a = Vector((p.x + lateral.x * half, p.y + lateral.y * half, p.z + z0))
        b = Vector((p.x - lateral.x * half, p.y - lateral.y * half, p.z + z0))
        c = Vector((p.x - lateral.x * half, p.y - lateral.y * half, p.z + z1))
        dd = Vector((p.x + lateral.x * half, p.y + lateral.y * half, p.z + z1))
        quad = [bm.verts.new(v) for v in (a, b, c, dd)]
        if verts_prev is not None:
            # emenda entre segmentos
            bm.faces.new((verts_prev[1], verts_prev[2], quad[2], quad[1]))
            bm.faces.new((verts_prev[3], verts_prev[0], quad[0], quad[3]))
        bm.faces.new((quad[0], quad[1], quad[2], quad[3]))
        verts_prev = quad


def post_bm(bm, p, height, half=0.05):
    """Poste = prisma fino com faces (wire edges não exportam para glTF)."""
    x, y, z = p.x, p.y, p.z
    base = [bm.verts.new((x + dx, y + dy, z))
            for dx, dy in ((-half, -half), (half, -half), (half, half), (-half, half))]
    top = [bm.verts.new((x + dx, y + dy, z + height))
           for dx, dy in ((-half, -half), (half, -half), (half, half), (-half, half))]
    for k in range(4):
        bm.faces.new((base[k], base[(k + 1) % 4], top[(k + 1) % 4], top[k]))


def bake_mesh(name, bm, mat):
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    if mat:
        mesh.materials.append(mat)
    rd.objects.link(obj)
    return obj


def main():
    global ground_z
    terrain = bpy.data.objects["TERRAIN_GAME"]
    bvh = BVHTree.FromPolygons(
        [tuple(v.co) for v in terrain.data.vertices],
        [list(p.vertices) for p in terrain.data.polygons],
    )

    def ground_z_local(x, y):
        hit = bvh.ray_cast((x, y, 1e5), (0.0, 0.0, -1.0), 2e5)
        return (terrain.matrix_world @ hit[0]).z if hit[0] is not None else 0.0

    ground_z = ground_z_local

    global rd
    rd = bpy.data.collections.get("RESORT_DRESSING")
    if rd is None:
        raise RuntimeError("RESORT_DRESSING ausente")

    # rebuild determinístico: apaga DRESS_* anteriores
    for o in list(bpy.data.objects):
        if o.name.startswith("DRESS_"):
            bpy.data.objects.remove(o, do_unlink=True)

    mat_net = make_material("MAT_DRESS_net", NET_COLOR)
    mat_wood = make_material("MAT_DRESS_wood", WOOD_COLOR)
    mat_pole = make_material("MAT_DRESS_pole", POLE_COLOR)

    curves = [o for o in rd.objects
              if o.type == "CURVE"
              and o.name.startswith(("SAFETY_", "SNOWFENCE_", "MARKERS_", "QUEUE_"))]
    baked = 0
    for obj in sorted(curves, key=lambda o: o.name):
        style = obj.get("style")
        height = float(obj.get("height", 1.2))
        spacing = float(obj.get("spacing", 2.5))
        pts = flat_polyline(curve_samples(obj))
        if len(pts) < 2:
            continue
        bm = bmesh.new()
        if style in ("safety_net", "queue_barrier"):
            ribbon_bm(bm, pts, 0.15, height, 0.04)
            # postes
            acc = 0.0
            post(bm, pts, POST_STEP_M if style == "safety_net" else max(spacing, 1.5), height)
            bake_mesh(f"DRESS_{obj.name}", bm, mat_net)
        elif style == "snow_fence":
            ribbon_bm(bm, pts, height * 0.45, height * 0.75, 0.03)
            ribbon_bm(bm, pts, height * 0.80, height * 0.98, 0.03)
            post(bm, pts, max(spacing, 1.5), height)
            bake_mesh(f"DRESS_{obj.name}", bm, mat_wood)
        elif style == "marker_pole":
            difficulty = obj.get("difficulty", "blue")
            mat_flag = make_material(f"MAT_DRESS_flag_{difficulty}", FLAG_COLORS[difficulty])
            acc = 0.0
            prev = pts[0]
            for p in pts[1:]:
                acc += (p - prev).length
                prev = p
                if acc >= spacing:
                    acc = 0.0
                    pbm = bmesh.new()
                    post_bm(pbm, p, height, 0.06)
                    # flag
                    v0 = pbm.verts.new((p.x, p.y - 0.02, p.z + height))
                    v1 = pbm.verts.new((p.x, p.y - 0.02, p.z + height - 0.35))
                    v2 = pbm.verts.new((p.x + 0.45, p.y - 0.02, p.z + height - 0.42))
                    pbm.faces.new((v0, v1, v2))
                    flag_mesh = bpy.data.meshes.new(f"DRESS_{obj.name}_flag")
                    pbm.to_mesh(flag_mesh)
                    pbm.free()
                    flag_mesh.materials.append(mat_flag)
                    fobj = bpy.data.objects.new(f"DRESS_{obj.name}_flag", flag_mesh)
                    rd.objects.link(fobj)
                    pole_mesh = bpy.data.meshes.new(f"DRESS_{obj.name}_pole")
                    pbm2 = bmesh.new()
                    post_bm(pbm2, p, height, 0.06)
                    pbm2.to_mesh(pole_mesh)
                    pbm2.free()
                    pole_mesh.materials.append(mat_pole)
                    pobj = bpy.data.objects.new(f"DRESS_{obj.name}_pole", pole_mesh)
                    rd.objects.link(pobj)
                    baked += 2
            baked += 1
            continue
        else:
            bm.free()
            continue
        baked += 1
    print(f"[bake] {baked} meshes DRESS_* geradas")
    print("[bake] ELC_BAKE_OK")
    if SAVE_AFTER:
        bpy.ops.wm.save_mainfile()
        print(f"[bake] salvo: {bpy.data.filepath}")


def post(bm, pts, step, height):
    acc = 0.0
    prev = pts[0]
    post_bm(bm, prev, height * 0.9)
    for p in pts[1:]:
        acc += (p - prev).length
        prev = p
        if acc >= step:
            acc = 0.0
            post_bm(bm, p, height * 0.9)


main()
