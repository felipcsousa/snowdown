"""Rebuild only village art and its structural collision templates.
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
village.write_collision_templates(ROOT)
for name, mesh in village.COLLISIONS.items():
    print(name, len(mesh['indices'])//3, 'collision triangles')
