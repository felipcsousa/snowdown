"""Validate shipped vertex-colour assets and gameplay footprint contracts."""
import os
import unittest
import bpy
from mathutils import Vector
ROOT=os.path.abspath(os.path.join(os.path.dirname(__file__),'../..'))
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=os.path.join(ROOT,'public/assets/pinepeak/ambient-props.glb'))
class Props(unittest.TestCase):
    def test_library_names_preserved(self):
        for suffix in ('CAFE','SKIBENCH','FIREPIT','FOX','IBEX','IGLOO','SNOWMAN','TOBOGGAN'):
            self.assertIsNotNone(bpy.data.objects.get('AMB_'+suffix))
    def test_authored_geometry_and_palette(self):
        for name,budget in [('AMB_CAFE',6000),('AMB_SKIBENCH',4000)]:
            ob=bpy.data.objects[name]
            self.assertLess(sum(len(p.vertices)-2 for p in ob.data.polygons),budget)
            self.assertEqual(len(ob.data.materials),1)
            self.assertGreater(len(ob.data.color_attributes),0)
            pts=[ob.matrix_world @ v.co for v in ob.data.vertices]
            self.assertGreaterEqual(min(p.z for p in pts),-.001)
            if name == 'AMB_SKIBENCH':
                self.assertLess(max(p.z for p in pts),.9)
            self.assertLessEqual(max(abs(p.x) for p in pts),.96 if name=='AMB_CAFE' else .8)
            self.assertLessEqual(max(abs(p.y) for p in pts),.96 if name=='AMB_CAFE' else .5)
if __name__=='__main__':
    result=unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(Props))
    if not result.wasSuccessful(): raise RuntimeError('Village asset contracts failed')
