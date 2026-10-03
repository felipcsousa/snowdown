"""Rebuild only the village art in the library GLB (the fallback buildings).
Run from repo root: Blender -b -P tools/blender/refine_village_buildings.py
"""
import os
import sys
import bpy
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
sys.path.insert(0, os.path.dirname(__file__))
import village_buildings as village
bpy.ops.wm.read_factory_settings(use_empty=True)
path = os.path.join(ROOT, 'public/assets/pinepeak/pinepeak-library.glb')
bpy.ops.import_scene.gltf(filepath=path)
for ob in list(bpy.data.objects):
    if ob.name.startswith('BLD_'):
        bpy.data.objects.remove(ob, do_unlink=True)
village.build_all()
bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_apply=True,
    export_animations=False, export_vertex_color='ACTIVE', export_normals=True,
    export_texcoords=True, export_extras=True)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, 'assets/pinepeak/village_refined.blend'))
