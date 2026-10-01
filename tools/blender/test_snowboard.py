"""Run: blender -b --factory-startup -P tools/blender/test_snowboard.py."""
import os
import runpy
import unittest

library = runpy.run_path(os.path.join(os.path.dirname(__file__), "build_snowboard.py"))
board, binding = library["build"]()


class BindingTests(unittest.TestCase):
    def test_highback_has_a_curved_silhouette(self):
        ys = {round(v.co.y, 5) for v in binding.data.vertices if v.co.z > 0.18}
        self.assertGreater(len(ys), 8)

    def test_binding_preserves_the_boot_envelope_and_origin(self):
        vertices = [v.co for v in binding.data.vertices]
        self.assertLess(max(v.z for v in vertices), 0.25)
        self.assertGreater(min(v.z for v in vertices), -0.001)
        self.assertLess(max(abs(v.y) for v in vertices), 0.12)
        self.assertEqual(tuple(binding.location), (0, 0, 0))
        self.assertEqual(binding.name, "BINDING")
        self.assertEqual(board.name, "BOARD")

    def test_binding_stays_within_a_small_geometry_budget(self):
        self.assertLess(len(binding.data.polygons), 4000)
        self.assertLessEqual(len(binding.data.materials), 3)


result = unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(BindingTests))
if not result.wasSuccessful():
    raise SystemExit(1)
