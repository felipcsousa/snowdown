"""Refine existing shipped GLBs without rebuilding unrelated resort assets.

Run: Blender -b -P tools/blender/refine_pinepeak_scenery.py
Preserves hierarchy, materials and origin contracts. Near pines are rebuilt
from the deterministic authoring function; mid/far LODs stay unchanged.
Wildlife receives a bounded smoothing pass, preserving its original colours.
"""
import os
import sys
import bpy
import bmesh
from mathutils import Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
sys.path.insert(0, os.path.dirname(__file__))
import build_pinepeak_library as library


def export(path):
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_apply=True,
                              export_animations=False, export_vertex_color='ACTIVE',
                              export_normals=True, export_texcoords=True, export_extras=True)


def refine_pines():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    path = os.path.join(ROOT, 'public/assets/pinepeak/pinepeak-library.glb')
    bpy.ops.import_scene.gltf(filepath=path)
    for name in ('PINE_A', 'PINE_B'):
        old = bpy.data.objects.get(name)
        if old:
            bpy.data.objects.remove(old, do_unlink=True)
    library.pine('PINE_A', seed=11, tiers=9, spikes=18, height=9.6, base_radius=3.0, trunk_h=1.3, lean=0.018)
    library.pine('PINE_B', seed=23, tiers=8, spikes=20, height=8.8, base_radius=3.2, trunk_h=1.1, lean=0.028)
    export(path)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, 'assets/pinepeak/refined_library.blend'))


def bounds(ob):
    coords = [v.co for v in ob.data.vertices]
    return Vector(tuple(min(v[i] for v in coords) for i in range(3))), Vector(tuple(max(v[i] for v in coords) for i in range(3)))


def refine_wildlife():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    path = os.path.join(ROOT, 'public/assets/pinepeak/ambient-props.glb')
    bpy.ops.import_scene.gltf(filepath=path)
    for name in ('AMB_FOX', 'AMB_IBEX'):
        ob = bpy.data.objects.get(name)
        if not ob or ob.get('scenery_refinement') == 1:
            continue
        before_lo, before_hi = bounds(ob)
        bm = bmesh.new()
        bm.from_mesh(ob.data)
        bmesh.ops.remove_doubles(bm, verts=list(bm.verts), dist=0.00001)
        bm.to_mesh(ob.data)
        bm.free()
        bpy.context.view_layer.objects.active = ob
        modifier = ob.modifiers.new('Silhouette refinement', 'SUBSURF')
        modifier.levels = 1
        bpy.ops.object.modifier_apply(modifier=modifier.name)
        modifier = ob.modifiers.new('Wildlife near budget', 'DECIMATE')
        modifier.ratio = 0.65
        bpy.ops.object.modifier_apply(modifier=modifier.name)
        after_lo, after_hi = bounds(ob)
        for vertex in ob.data.vertices:
            for axis in range(3):
                span = after_hi[axis] - after_lo[axis]
                if span > 0:
                    vertex.co[axis] = before_lo[axis] + (vertex.co[axis] - after_lo[axis]) / span * (before_hi[axis] - before_lo[axis])
        ob['scenery_refinement'] = 1
        ob.data.update()
        ob.data.calc_loop_triangles()
        print(name, 'triangles', len(ob.data.loop_triangles))
    export(path)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, 'assets/pinepeak/refined_ambient.blend'))


refine_pines()
refine_wildlife()
