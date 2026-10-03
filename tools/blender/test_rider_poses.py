"""Run with Blender: blender -b assets/characters/explorer_rigged.blend -P tools/blender/test_rider_poses.py."""
import os
import runpy
import unittest

poses = runpy.run_path(os.path.join(os.path.dirname(__file__), "animate_rider.py"))


class RiderPoseTests(unittest.TestCase):
    def test_method_opens_the_chest_instead_of_folding_like_an_indy(self):
        self.assertLess(poses["GRAB_METHOD"]["spine"][0], 0)

    def test_planted_boot_matches_runtime_walking_speed(self):
        # One authored cycle takes one second; the runtime model is ~1.8x.
        a = poses["clip_walk_carry"](0.1)["footL"]
        b = poses["clip_walk_carry"](0.2)["footL"]
        self.assertAlmostEqual((b[1] - a[1]) / 0.1 * 1.8, 1.2, places=4)

    def test_boot_rolls_from_heel_strike_to_toe_off(self):
        heel = poses["clip_walk_carry"](0.0)
        toe = poses["clip_walk_carry"](0.58)
        self.assertLess(heel.get("footLR", (0, 0, 0))[0], 0)
        self.assertGreater(toe.get("footLR", (0, 0, 0))[0], 0)
        self.assertGreater(toe["footL"][2], 0)

    def test_both_falls_reach_impact_before_settling(self):
        for clip, down in (("clip_fall", "FALL_DOWN"), ("clip_fall_toe", "FALL_TOE_DOWN")):
            impact = poses[clip](0.6)
            self.assertAlmostEqual(impact["hip"][2], poses[down]["hip"][2], places=5)

    def test_seated_idle_has_a_continuous_loop(self):
        start, end = poses["clip_seated"](0), poses["clip_seated"](1)
        for key in ("head", "spine", "footL", "footR"):
            for actual, expected in zip(start[key], end[key]):
                self.assertAlmostEqual(actual, expected, places=8)

    def test_gestures_start_and_end_on_the_standing_pose(self):
        # The runtime layers them additively over frame 0.
        for clip in ("clip_wave", "clip_cheer", "clip_clap"):
            start, end = poses[clip](0.0), poses[clip](1.0)
            for key in ("hip", "spine", "head", "shoulderL", "shoulderR"):
                for actual, expected in zip(start[key], poses["STAND"].get(key, poses["NEUTRAL"][key])):
                    self.assertAlmostEqual(actual, expected, places=8)
                for actual, expected in zip(end[key], start[key]):
                    self.assertAlmostEqual(actual, expected, places=8)
            for side in "LR":
                self.assertAlmostEqual(start.get(f"hand{side}W", 0.0), 0.0, places=8)
                self.assertAlmostEqual(end.get(f"hand{side}W", 0.0), 0.0, places=8)

    def test_idles_loop_without_a_seam(self):
        for clip in ("clip_stand", "clip_chat_a", "clip_chat_b", "clip_warm", "clip_spot",
                     "clip_queue_idle", "clip_teach_beckon", "clip_teach_demo", "clip_teach_point"):
            start, end = poses[clip](0.0), poses[clip](1.0)
            self.assertEqual(set(start), set(end))
            for key, value in start.items():
                a = value if isinstance(value, tuple) else (value,)
                b = end[key] if isinstance(end[key], tuple) else (end[key],)
                for actual, expected in zip(a, b):
                    self.assertAlmostEqual(actual, expected, places=6, msg=f"{clip} {key}")


result = unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(RiderPoseTests))
if not result.wasSuccessful():
    raise SystemExit(1)
