"""R7 authoring math gates, without bpy or generated assets.

Run: python3 -B -m unittest discover -s tests -p 'test_dream_layout.py' -v
These are not a substitute for rebuilt-GLB Rapier/visual acceptance tests.
"""
from functools import lru_cache
import ast
import json
import math
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools" / "blender"))
import dream_layout as L


@lru_cache(maxsize=None)
def height(x, z):
    return L.dream_height_authored(x, z)


def samples(points, step=16.0):
    for ax, az, bx, bz in L.make_segments(points):
        count = math.ceil(math.hypot(bx - ax, bz - az) / step)
        for i in range(count):
            t = i / count
            yield ax + (bx - ax) * t, az + (bz - az) * t
    yield points[-1]


def traverse_accepts(a, b):
    """Mirror connectivity.ts's 60 m sliding uphill window (20 m samples)."""
    length = math.dist(a, b)
    steps = max(2, int(length / 20.0 + 0.5))
    ys = [height(a[0] + (b[0] - a[0]) * i / steps,
                 a[1] + (b[1] - a[1]) * i / steps) for i in range(steps + 1)]
    window = math.ceil(60.0 / (length / steps)) if length else steps + 1
    max_grade = 0.0
    for i in range(len(ys) - window):
        rise = max(0.0, max(ys[i + 1:i + window + 1]) - ys[i])
        max_grade = max(max_grade, math.degrees(math.atan2(rise, window * length / steps)))
    return max_grade <= (15.0 if ys[-1] < ys[0] - 0.5 else 4.0)


class DreamLayoutR7(unittest.TestCase):
    def test_frozen_bootstrap_matches_committed_fixture(self):
        grid = json.loads((ROOT / "tools/blender/dream_sample_grid.json").read_text())
        for row in grid["samples"]:
            x, z = row["x"], row["z"]
            self.assertAlmostEqual(L.dream_height_legacy(x, z), row["legacy"], delta=1e-5)
            self.assertAlmostEqual(L.dream_groom_weight(x, z), row["groom"], delta=1e-5)

    def test_meanders_are_dense_bounded_and_preserve_endpoints(self):
        self.assertTrue(2.0 <= 1000.0 / L.MEANDER["wavelength"] <= 3.0)
        for piste, authored in zip(L.PISTES, L.AUTHORED_LANE_POINTS):
            original = L.piste_points(piste["id"])
            self.assertEqual(authored[0], original[0])
            self.assertEqual(authored[-1], original[-1])
            offsets = []
            for x, z in authored:
                for ax, az, bx, bz in L.make_segments(original):
                    if bz <= z <= az:
                        baseline = ax + (bx - ax) * (z - az) / (bz - az)
                        offsets.append(x - baseline)
                        break
            self.assertLessEqual(max(map(abs, offsets)), 36.00001)
            self.assertGreater(max(offsets), 30.0)
            self.assertLess(min(offsets), -30.0)
            for (_, z), (_, zz) in zip(authored, authored[1:]):
                self.assertGreater(z, zz)
                self.assertLessEqual(z - zz, L.MEANDER["step"] + 1e-8)

    def test_groom_and_carve_share_authored_corridors(self):
        for points in L.AUTHORED_LANE_POINTS:
            for x, z in points[::4]:
                self.assertAlmostEqual(L.authored_lane_distance(x, z), 0.0, delta=1e-8)
                self.assertAlmostEqual(L.dream_groom_authored(x, z), 1.0)
                self.assertAlmostEqual(L.lane_carve(x, z), -12.0, delta=1e-5)
        for x in range(-1000, 1001, 113):
            for z in range(-4500, 201, 317):
                self.assertAlmostEqual(L.authored_lane_distance(x, z),
                                       L.polyline_distance(x, z, L.AUTHORED_LANE_SEGS), delta=1e-8)
                self.assertTrue(0.0 <= L.dream_groom_authored(x, z) <= 1.0)
        self.assertEqual(L.dream_groom_authored(0, 26), 0.0)
        self.assertEqual(L.dream_groom_authored(0, -4446), 0.0)

    def test_grade_on_authored_and_unchanged_runtime_routes(self):
        # ±6 percentage points versus profile before the designed pad runout.
        # At/after runout use the 4 degree skate gate instead of the .3 slope.
        for points in L.AUTHORED_LANE_POINTS + [L.piste_points(p["id"]) for p in L.PISTES]:
            previous = None
            for x, z in samples(points, 8.0):
                h = height(x, z)
                if previous:
                    px, pz, ph = previous
                    length = math.hypot(x - px, z - pz)
                    self.assertLessEqual((h - ph) / length, math.tan(math.radians(4.0)))
                    if z >= -3950:
                        self.assertLessEqual(abs(((h - ph) - (L.profile(z) - L.profile(pz))) / (pz - z)), 0.06)
                previous = x, z, h

    def test_pad_seats_and_terrace(self):
        for x, z in [(-320, -4400), (90, -4350), (-130, -4430), (-285, -4475),
                     (150, -4328), (-410, -4400), (0, -4450)]:
            self.assertLess(abs(height(x, z) - 150.0), 0.6)
        for x in range(-230, 111, 8):
            for z in range(-4580, -4319, 8):
                self.assertLess(abs(height(x, z) - 150.0), 0.6)
        self.assertEqual(L.terrace_mask(-60 - 125, -4450 - 90), 1.0)
        self.assertEqual(L.terrace_mask(-60 - 125 - 32, -4450), 0.0)
        self.assertAlmostEqual(height(-60, -4450), 150.0)
        self.assertGreater(height(0, -4870), 200.0)

    def test_rim_lobes_and_lane_gaps(self):
        values = [L.bowl_rim_crest(x) for x in range(-600, 601, 4)]
        self.assertGreater(max(a for _, a in values), 109.0)
        self.assertLess(min(a for _, a in values), 71.0)
        self.assertGreaterEqual(min(z for z, _ in values), -4230.0)
        for points in L.AUTHORED_LANE_POINTS:
            for x, z in points:
                if -4400 <= z <= -3950:
                    self.assertEqual(L.bowl_rim(x, z), 0.0)
        self.assertEqual(L.EAST_CREST["rows"][3][2], 165.0)
        self.assertEqual(L.EAST_CREST["rows"][4][2], 85.0)

    def test_cone_and_skirt_taper_without_vertical_pedestal(self):
        self.assertEqual(L.summit_cone(230, 190), 380.0)
        for i in range(73):
            angle = math.tau * i / 72
            self.assertAlmostEqual(L.summit_radial_scale(angle, 0.0), 1.0)
            self.assertAlmostEqual(L.summit_radial_scale(angle, 1.0), 1.0)
            for j in range(41):
                self.assertTrue(0.93 <= L.summit_radial_scale(angle, j / 40) <= 1.07)
        for x, z in [(0, 200), (1100, 200), (-1100, -2500), (100, -4900)]:
            top = height(x, z)
            col = L.skirt_column(x, z, top, -300)
            self.assertEqual(col[0], (x, top, z))
            self.assertAlmostEqual(col[-1][1], -300)
            for a, b in zip(col, col[1:]):
                self.assertLess(b[1], a[1])
                self.assertGreater(math.hypot(b[0] - a[0], b[2] - a[2]), 0.1)
                # The sculpted apron uses <=16 adaptive rings; its broad
                # toe runout intentionally exceeds the old linear-wall step.
                self.assertLess(math.dist(a, b), 700.0)
                self.assertLessEqual(abs(b[1] - a[1]), top - (-300) + 1e-8)

    def test_skirt_real_perimeter_seams_budget_and_error(self):
        path = ROOT / "tools/blender/create_dream_terrain.py"
        tree = ast.parse(path.read_text())
        boundary_fn = next(n for n in tree.body if isinstance(n, ast.FunctionDef)
                           and n.name == "boundary_loop")
        namespace = dict(HALF_X=1100.0, CELL=8.0, Y_MIN=-200.0, Y_MAX=4900.0)
        exec(compile(ast.Module(body=[boundary_fn], type_ignores=[]), str(path), "exec"), namespace)
        loop = namespace["boundary_loop"]()
        boundary = [(x, -(4904.0 if y == 4900.0 else y),
                     height(x, -(4904.0 if y == 4900.0 else y))) for x, y in loop]
        fractions = L.skirt_level_fractions(boundary, -300.0)
        self.assertEqual(len(boundary), 1826)
        self.assertLessEqual(len(fractions), 17)
        self.assertGreater(len(set(b - a for a, b in zip(fractions, fractions[1:]))), 1)
        self.assertLessEqual(len(boundary) * len(fractions), 31042)
        columns = []
        for x, z, top in boundary:
            column = L.skirt_column(x, z, top, -300.0, fractions=fractions)
            columns.append(column)
            self.assertEqual(column[0], (x, top, z))
            self.assertEqual(column[-1][1], -300.0)
            lobe = L._skirt_apron(x, z)[2]
            for (a, b), p, q in zip(zip(fractions, fractions[1:]), column, column[1:]):
                bound = L._skirt_error_bound(top + 300.0, lobe, a, b)
                self.assertLessEqual(bound, 6.0)
                self.assertLess(q[1], p[1])
                self.assertTrue(abs(q[0]) >= 1100.0 or q[2] >= 200.0 or q[2] <= -4904.0)
                for ratio in (0.25, 0.5, 0.75):
                    t = a + (b - a) * ratio
                    exact = -300.0 + (top + 300.0) * L._skirt_profile(t, lobe)
                    self.assertLessEqual(abs(exact - (p[1] + (q[1] - p[1]) * ratio)), bound + 1e-9)
        # Both triangles of each quad project with consistent outward/up winding.
        for column, adjacent in zip(columns, columns[1:] + columns[:1]):
            for level in range(len(fractions) - 1):
                a, b = column[level], adjacent[level]
                c, d = adjacent[level + 1], column[level + 1]
                for p, q, r in ((a, d, c), (a, c, b)):
                    up = (q[2] - p[2]) * (r[0] - p[0]) - (q[0] - p[0]) * (r[2] - p[2])
                    self.assertGreater(up, 0.0)

    def test_skirt_spurs_persist_and_toe_flattens(self):
        # Equal-height columns isolate planform articulation from terrain noise.
        for spur, channel in ((-590.0, -250.0), (180.0, -250.0), (740.0, 1000.0)):
            cols = [L.skirt_column(x, 200.0, 1800.0, -300.0,
                                  fractions=(0.0, 0.25, 0.5, 0.75, 1.0)) for x in (spur, channel)]
            for i in (1, 2, 3, 4):
                runouts = [math.hypot(c[i][0] - c[0][0], c[i][2] - c[0][2]) for c in cols]
                self.assertGreater(runouts[0], runouts[1] * 1.5)
            for column in cols:
                falls = [a[1] - b[1] for a, b in zip(column, column[1:])]
                self.assertLess(falls[-1], falls[0] * 0.5)
        for lobe in (0.0, 0.5, 1.0):
            self.assertLess(L._skirt_profile(1.0 - 1e-5, lobe) / 1e-5, 3e-5)
        for levels in (0, 17):
            with self.assertRaises(ValueError):
                L.skirt_column(0, 200, 1800, -300, levels)
        with self.assertRaises(ValueError):
            L.skirt_column(0, 200, 1800, -300, fractions=(0, 0.5, 0.4, 1))

    def test_source_generation_wires_authored_math(self):
        # Inspect source only: importing this module would invoke Blender.
        tree = ast.parse((ROOT / "tools/blender/create_dream_terrain.py").read_text())
        calls = {ast.unparse(n.func) for n in ast.walk(tree) if isinstance(n, ast.Call)}
        self.assertIn("L.dream_groom_authored", calls)
        self.assertNotIn("L.dream_groom_weight", calls)
        self.assertIn("L.skirt_column", calls)

    def test_route_anchors_remain_the_legacy_contract(self):
        self.assertEqual(L.piste_points("PISTE_dream_pinguino"), L.PINGUINO_POINTS)
        self.assertEqual(L.piste_points("PISTE_dream_zorros"), L.ZORROS_POINTS)
        self.assertEqual(L.piste_points("PISTE_dream_mirador"), L.MIRADOR_POINTS)
        self.assertEqual(L.piste_points("PISTE_dream_village"), L.connector_points())
        self.assertEqual(len(L.piste_points("PISTE_dream_main")), 111)
        self.assertEqual([z for _, z in L.piste_points("PISTE_dream_main")],
                         [-i * 40.0 for i in range(111)])

    def test_every_runtime_finish_drains_and_gate_is_reachable(self):
        starts = [r for r in L.REGIONS if r["kind"] == "run-start"]
        finishes = [r for r in L.REGIONS if r["kind"] == "run-finish"]
        boards = [L.region_position(r) for r in L.REGIONS if r["kind"] == "lift-boarding"]
        for finish in finishes:
            self.assertTrue(any(traverse_accepts(L.region_position(finish), b) for b in boards), finish["id"])
        reached = {s["id"] for s in starts if any(
            traverse_accepts((p["x"], p["z"]), L.region_position(s)) for p in L.SPAWNS)}
        for _ in starts:
            for a in starts:
                if a["id"] in reached:
                    for b in starts:
                        if b["id"] not in reached and traverse_accepts(L.region_position(a), L.region_position(b)):
                            reached.add(b["id"])
        self.assertEqual(reached, {s["id"] for s in starts})
        self.assertTrue(traverse_accepts((660.0, -4020.0), (-420.0, -4380.0)))
        # The return from the drain lift is part of the Mirador circuit too.
        self.assertTrue(traverse_accepts((-430.0, -410.0), (584.0, -540.0)))





if __name__ == "__main__":
    unittest.main()
