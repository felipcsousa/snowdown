"""Regenerate the village collision templates (and their build-time
validation) without re-exporting the library GLB — the art is unchanged.
Run from repo root: blender -b -P tools/blender/regen_village_collisions.py
"""
import os
import sys

import bpy

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
sys.path.insert(0, os.path.dirname(__file__))
import village_buildings as village  # noqa: E402

bpy.ops.wm.read_factory_settings(use_empty=True)
village.build_all()
village.write_collision_templates(ROOT)
total = sum(len(m['indices']) for m in village.COLLISIONS.values()) // 3
print(f'TOTAL {total} contact triangles across {len(village.COLLISIONS)} types')
