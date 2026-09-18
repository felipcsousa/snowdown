"""P12.3 material look dev — Blender-first material library on the real DREAM.

Run on the approved P12.4 look-dev scene (sun/world/exposure are reused):

    $BL --background assets/mountains/dream/source/dream_lookdev.blend \
        --python tools/blender/dream_materials_lookdev.py

Builds, on TERRAIN_GAME (untouched geometry):
  - UV 'piste_lat'  u = signed lateral metres from the nearest authored
    centerline (the continuous corduroy phase field), v = groom field;
  - color attribute 'matmask' (r=groom, b=rock-blend) for shading;
  - 5-material library: SNOW_GROOMED / SNOW_NATURAL / SNOW_COMPACT /
    ROCK / TRANSITION, assigned per face by groom+slope+lane masks;
  - 5 deterministic look-dev cameras (A/C/D/E/F) and EEvee renders into
    .dream-loop/materials-<tag>/;
  - saves the editable scene as assets/mountains/dream/source/dream_materials.blend
    and dumps the tuned parameters as JSON next to the renders.

Coordinate contract (export_yup=True round trip): three (x, y_up, z) ==
GLB; blender == (x, -z_three, y_three). A probe verifies it before baking.
"""
import json
import math
import os
import sys

import bpy
import mathutils

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import dream_layout as L  # noqa: E402

TAG = sys.argv[sys.argv.index("--") + 1] if "--" in sys.argv else "r0"
REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT_DIR = os.path.join(REPO, ".dream-loop", f"materials-{TAG}")
PISTES_JSON = os.path.join(REPO, "public", "assets", "mountains", "dream", "pistes.json")
SAVE_AS = os.path.join(REPO, "assets", "mountains", "dream", "source", "dream_materials.blend")

SPACING_M = 0.6          # corduroy ridge spacing
ROCK_NZ = 0.62           # slope threshold for exposed rock (matches shader wN.y)
ROCK_BAND = 0.08         # nz width of the snow↔rock blend band
LANE_TRAFFIC_M = 7.0     # half-width of the compacted traffic core


def smooth(a, b, x):
    t = max(0.0, min(1.0, (x - a) / (b - a)))
    return t * t * (3.0 - 2.0 * t)


# --------------------------------------------------------------- geometry ----
obj = bpy.data.objects["TERRAIN_GAME"]
mesh = obj.data
mw = obj.matrix_world

verts = [mw @ v.co for v in mesh.vertices]

probe = {}
for label, (px, py) in {"lane": (0.0, 0.0), "cone": (230.0, 190.0)}.items():
    best = min(verts, key=lambda v: (v.x - px) ** 2 + (v.y - py) ** 2)
    probe[label] = (round(best.x, 1), round(best.y, 1), round(best.z, 1))
assert abs(probe["lane"][0]) < 30 and abs(probe["cone"][0] - 230) < 30, probe
print("PROBE", probe, "(lane_z≈1408, cone_z≈2000 expected)")

# ---------------------------------------------------- piste_lat bake ---------
pistes = json.load(open(PISTES_JSON))["pistes"]
segments = []  # (ax, ay, bx, by, px, py, length)  blender horizontal
for piste in pistes:
    pts = [(p[0], p[1]) for p in piste["points"]]
    for a, b in zip(pts, pts[1:]):
        dx, dy = b[0] - a[0], b[1] - a[1]
        length = math.hypot(dx, dy)
        if length < 1e-6:
            continue
        segments.append((a[0], a[1], b[0], b[1], -dy / length, dx / length, length))

CELL = 48
grid = {}
for si, s in enumerate(segments):
    for ex in (s[0], s[2]):
        for ey in (s[1], s[3]):
            grid.setdefault((int(ex // CELL), int(ey // CELL)), set()).add(si)


def nearest_segment(x, y):
    cx, cy = int(x // CELL), int(y // CELL)
    best = None
    for gx in (cx - 1, cx, cx + 1):
        for gy in (cy - 1, cy, cy + 1):
            for si in grid.get((gx, gy), ()):
                ax, ay, bx, by, px, py, length = segments[si]
                t = ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / (length * length)
                t = max(0.0, min(1.0, t))
                qx, qy = ax + (bx - ax) * t, ay + (by - ay) * t
                d2 = (x - qx) ** 2 + (y - qy) ** 2
                if best is None or d2 < best[0]:
                    best = (d2, math.sqrt(d2), (x - qx) * px + (y - qy) * py, si)
    return best  # (d2, lane_dist, signed_lateral, segment_index) | None


def segments_tangent_dir(near):
    """Unit travel direction of the nearest segment, blender horizontal."""
    _d2, _dist, _lat, si = near
    _ax, _ay, _bx, _by, px, py, _length = segments[si]
    return (py, -px)


# per-vertex normals: accumulate face normals, normalize, keep z
nacc = [[0.0, 0.0, 0.0] for _ in mesh.vertices]
for poly in mesh.polygons:
    nx, ny, nzf = poly.normal.x, poly.normal.y, poly.normal.z
    for vi in poly.vertices:
        acc = nacc[vi]
        acc[0] += nx
        acc[1] += ny
        acc[2] += nzf
nvz = [0.0] * len(mesh.vertices)
for i, acc in enumerate(nacc):
    length = math.sqrt(sum(c * c for c in acc)) or 1.0
    nvz[i] = acc[2] / length

uv = mesh.uv_layers.new(name="piste_dir")
matmask = mesh.color_attributes.new(name="matmask", type="FLOAT_COLOR", domain="POINT")
lateral_abs = [0.0] * len(mesh.vertices)
for i, v in enumerate(verts):
    near = nearest_segment(v.x, v.y)
    groom = L.dream_groom_authored(v.x, -v.y)  # layout fns speak three-space z
    if near is None or groom <= 0.02:
        dxu, dyu, groom_u, lat = 1.0, 0.0, 0.0, 0.0
    else:
        # segment tangent (px, py) is the unit perpendicular of the travel
        # direction: travel dir == (py, -px)
        dxu, dyu = segments_tangent_dir(near)
        groom_u = groom
        lat = near[2]
    lateral_abs[i] = abs(lat)
    uv.data[i].uv = (dxu, dyu)
    matmask.data[i].color = (groom, 0.0, 0.0, 1.0)

# ------------------------------------------------------- material library ----
def new_mat(name):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    return mat, nt.nodes["Principled BSDF"], nt


def math_node(nt, op, clamp=False):
    m = nt.nodes.new("ShaderNodeMath")
    m.operation = op
    m.use_clamp = clamp
    return m


def link(nt, out, inp):
    nt.links.new(out, inp)


def set_normal(nt, bsdf, bump_node):
    link(nt, bump_node.outputs["Normal"], bsdf.inputs["Normal"])


# --- SNOW_GROOMED: corduroy stripes from the piste_lat phase field -----------
# Look-dev amplitudes are lifted above the game port so the stripe geometry
# (spacing, crest shape, fade) is judgeable under the flat look-dev light.
snow_groomed, bsdf_g, nt_g = new_mat("SNOW_GROOMED")
# phase = dot(worldPos.xy, perp(dir)) — the interpolated per-vertex travel
# direction makes this a continuous field that pivots with the trace.
uvm_g = nt_g.nodes.new("ShaderNodeUVMap")
uvm_g.uv_map = "piste_dir"
sep_g = nt_g.nodes.new("ShaderNodeSeparateXYZ")
link(nt_g, uvm_g.outputs["UV"], sep_g.inputs[0])  # X=dir.x, Y=dir.y
geo_g = nt_g.nodes.new("ShaderNodeNewGeometry")
sep_p = nt_g.nodes.new("ShaderNodeSeparateXYZ")
link(nt_g, geo_g.outputs["Position"], sep_p.inputs[0])  # X=pos.x, Y=pos.y
neg_dy = math_node(nt_g, "MULTIPLY")
link(nt_g, sep_g.outputs["Y"], neg_dy.inputs[0])
neg_dy.inputs[1].default_value = -1.0  # perp.x = -dir.y
t1 = math_node(nt_g, "MULTIPLY")
link(nt_g, sep_p.outputs["X"], t1.inputs[0])
link(nt_g, neg_dy.outputs[0], t1.inputs[1])
t2 = math_node(nt_g, "MULTIPLY")
link(nt_g, sep_p.outputs["Y"], t2.inputs[0])
link(nt_g, sep_g.outputs["X"], t2.inputs[1])  # perp.y = dir.x
raw = math_node(nt_g, "ADD")
link(nt_g, t1.outputs[0], raw.inputs[0])
link(nt_g, t2.outputs[0], raw.inputs[1])

phase = math_node(nt_g, "MULTIPLY")
link(nt_g, raw.outputs[0], phase.inputs[0])
phase.inputs[1].default_value = 2.0 * math.pi / SPACING_M
sine = math_node(nt_g, "SINE")
link(nt_g, phase.outputs[0], sine.inputs[0])
phase2 = math_node(nt_g, "MULTIPLY")
link(nt_g, phase.outputs[0], phase2.inputs[0])
phase2.inputs[1].default_value = 2.0
cos2 = math_node(nt_g, "COSINE")
link(nt_g, phase2.outputs[0], cos2.inputs[0])
cos2w = math_node(nt_g, "MULTIPLY")
link(nt_g, cos2.outputs[0], cos2w.inputs[0])
cos2w.inputs[1].default_value = 0.25
rib = math_node(nt_g, "ADD")
link(nt_g, sine.outputs[0], rib.inputs[0])
link(nt_g, cos2w.outputs[0], rib.inputs[1])

rgb_g = nt_g.nodes.new("ShaderNodeRGB")
rgb_g.outputs[0].default_value = (0.962, 0.972, 1.0, 1.0)
rib_scaled = math_node(nt_g, "MULTIPLY")
link(nt_g, rib.outputs[0], rib_scaled.inputs[0])
rib_scaled.inputs[1].default_value = 0.08
rgb_mul = nt_g.nodes.new("ShaderNodeMixRGB")
rgb_mul.blend_type = "MULTIPLY"
rgb_mul.inputs["Fac"].default_value = 1.0
link(nt_g, rgb_g.outputs[0], rgb_mul.inputs["Color1"])
add1 = math_node(nt_g, "ADD")
add1.inputs[0].default_value = 1.0
link(nt_g, rib_scaled.outputs[0], add1.inputs[1])
link(nt_g, add1.outputs[0], rgb_mul.inputs["Color2"])
link(nt_g, rgb_mul.outputs[0], bsdf_g.inputs["Base Color"])

rib01 = math_node(nt_g, "MULTIPLY_ADD")
link(nt_g, rib.outputs[0], rib01.inputs[0])
rib01.inputs[1].default_value = 0.5
rib01.inputs[2].default_value = 0.5
rough_g = math_node(nt_g, "MULTIPLY_ADD")
link(nt_g, rib01.outputs[0], rough_g.inputs[0])
rough_g.inputs[1].default_value = -0.10
rough_g.inputs[2].default_value = 0.60
link(nt_g, rough_g.outputs[0], bsdf_g.inputs["Roughness"])

bump_g = nt_g.nodes.new("ShaderNodeBump")
bump_g.inputs["Strength"].default_value = 0.4
bump_g.inputs["Distance"].default_value = 0.05
link(nt_g, rib.outputs[0], bump_g.inputs["Height"])
set_normal(nt_g, bsdf_g, bump_g)
bsdf_g.inputs["Specular IOR Level"].default_value = 0.4

# --- SNOW_NATURAL: wind sastrugi, elongated along the valley (blender Y) -----
snow_nat, bsdf_n, nt_n = new_mat("SNOW_NATURAL")
texc_n = nt_n.nodes.new("ShaderNodeTexCoord")
mapping = nt_n.nodes.new("ShaderNodeMapping")
mapping.inputs["Scale"].default_value = (0.02, 0.004, 0.012)
link(nt_n, texc_n.outputs["Object"], mapping.inputs["Vector"])
noise_n = nt_n.nodes.new("ShaderNodeTexNoise")
noise_n.inputs["Scale"].default_value = 4.0
noise_n.inputs["Detail"].default_value = 6.0
link(nt_n, mapping.outputs["Vector"], noise_n.inputs["Vector"])
rgb_n = nt_n.nodes.new("ShaderNodeRGB")
rgb_n.outputs[0].default_value = (0.951, 0.965, 0.995, 1.0)
mix_n = nt_n.nodes.new("ShaderNodeMixRGB")
mix_n.blend_type = "MULTIPLY"
mix_n.inputs["Fac"].default_value = 1.0
link(nt_n, rgb_n.outputs[0], mix_n.inputs["Color1"])
nadd = math_node(nt_n, "MULTIPLY_ADD")
link(nt_n, noise_n.outputs["Fac"], nadd.inputs[0])
nadd.inputs[1].default_value = 0.04
nadd.inputs[2].default_value = 0.96
link(nt_n, nadd.outputs[0], mix_n.inputs["Color2"])
link(nt_n, mix_n.outputs[0], bsdf_n.inputs["Base Color"])
rough_n = math_node(nt_n, "MULTIPLY_ADD")
link(nt_n, noise_n.outputs["Fac"], rough_n.inputs[0])
rough_n.inputs[1].default_value = 0.12
rough_n.inputs[2].default_value = 0.82
link(nt_n, rough_n.outputs[0], bsdf_n.inputs["Roughness"])
bump_n = nt_n.nodes.new("ShaderNodeBump")
bump_n.inputs["Strength"].default_value = 0.18
bump_n.inputs["Distance"].default_value = 0.06
link(nt_n, noise_n.outputs["Fac"], bump_n.inputs["Height"])
set_normal(nt_n, bsdf_n, bump_n)

# --- SNOW_COMPACT: traffic core — smoother, a touch grayer -------------------
snow_comp, bsdf_c, _nt_c = new_mat("SNOW_COMPACT")
rgb_c = _nt_c.nodes.new("ShaderNodeRGB")
rgb_c.outputs[0].default_value = (0.928, 0.941, 0.972, 1.0)
link(_nt_c, rgb_c.outputs[0], bsdf_c.inputs["Base Color"])
bsdf_c.inputs["Roughness"].default_value = 0.52
bsdf_c.inputs["Specular IOR Level"].default_value = 0.5

# --- ROCK: cool neutral, low-poly faces carry the shading --------------------
rock_m, bsdf_r, nt_r = new_mat("ROCK")
texc_r = nt_r.nodes.new("ShaderNodeTexCoord")
noise_r = nt_r.nodes.new("ShaderNodeTexNoise")
noise_r.inputs["Scale"].default_value = 0.12
noise_r.inputs["Detail"].default_value = 8.0
link(nt_r, texc_r.outputs["Object"], noise_r.inputs["Vector"])
rgb_r = nt_r.nodes.new("ShaderNodeRGB")
rgb_r.outputs[0].default_value = (0.352, 0.364, 0.407, 1.0)
ramp_r = nt_r.nodes.new("ShaderNodeMapRange")
ramp_r.inputs["To Min"].default_value = -0.12
ramp_r.inputs["To Max"].default_value = 0.10
link(nt_r, noise_r.outputs["Fac"], ramp_r.inputs["Value"])
mul_r = nt_r.nodes.new("ShaderNodeMixRGB")
mul_r.blend_type = "MULTIPLY"
mul_r.inputs["Fac"].default_value = 1.0
link(nt_r, rgb_r.outputs[0], mul_r.inputs["Color1"])
radd = math_node(nt_r, "ADD")
radd.inputs[0].default_value = 1.0
link(nt_r, ramp_r.outputs["Result"], radd.inputs[1])
link(nt_r, radd.outputs[0], mul_r.inputs["Color2"])
link(nt_r, mul_r.outputs[0], bsdf_r.inputs["Base Color"])
bsdf_r.inputs["Roughness"].default_value = 0.88
bump_r = nt_r.nodes.new("ShaderNodeBump")
bump_r.inputs["Strength"].default_value = 0.25
bump_r.inputs["Distance"].default_value = 0.12
link(nt_r, noise_r.outputs["Fac"], bump_r.inputs["Height"])
set_normal(nt_r, bsdf_r, bump_r)

# --- TRANSITION: snow↔rock blend driven by the matmask blue channel ----------
trans_m, bsdf_t, nt_t = new_mat("TRANSITION")
attr_t = nt_t.nodes.new("ShaderNodeVertexColor")
attr_t.layer_name = "matmask"
sep_t = nt_t.nodes.new("ShaderNodeSeparateColor")
link(nt_t, attr_t.outputs["Color"], sep_t.inputs[0])
texc_t = nt_t.nodes.new("ShaderNodeTexCoord")
noise_t = nt_t.nodes.new("ShaderNodeTexNoise")
noise_t.inputs["Scale"].default_value = 0.25
noise_t.inputs["Detail"].default_value = 4.0
link(nt_t, texc_t.outputs["Object"], noise_t.inputs["Vector"])
fac2 = math_node(nt_t, "MULTIPLY_ADD")
link(nt_t, sep_t.outputs["Blue"], fac2.inputs[0])
fac2.inputs[1].default_value = 0.7
fac2.inputs[2].default_value = 0.15
mf = math_node(nt_t, "MULTIPLY")
link(nt_t, fac2.outputs[0], mf.inputs[0])
mf.inputs[1].default_value = 0.6
mixfac = math_node(nt_t, "ADD")
link(nt_t, noise_t.outputs["Fac"], mixfac.inputs[0])
link(nt_t, mf.outputs[0], mixfac.inputs[1])
mixclamp = math_node(nt_t, "MINIMUM", clamp=True)
link(nt_t, mixfac.outputs[0], mixclamp.inputs[0])
mixclamp.inputs[1].default_value = 1.0
final_t = nt_t.nodes.new("ShaderNodeMixRGB")
final_t.inputs["Color1"].default_value = (0.955, 0.968, 0.998, 1.0)
final_t.inputs["Color2"].default_value = (0.36, 0.372, 0.415, 1.0)
link(nt_t, mixclamp.outputs[0], final_t.inputs["Fac"])
link(nt_t, final_t.outputs[0], bsdf_t.inputs["Base Color"])
rough_t = math_node(nt_t, "MULTIPLY_ADD")
link(nt_t, mixclamp.outputs[0], rough_t.inputs[0])
rough_t.inputs[1].default_value = 0.18
rough_t.inputs[2].default_value = 0.70
link(nt_t, rough_t.outputs[0], bsdf_t.inputs["Roughness"])

materials = [snow_groomed, snow_comp, trans_m, rock_m, snow_nat]
GROOMED_IDX, COMPACT_IDX, TRANS_IDX, ROCK_IDX, NAT_IDX = range(5)
mesh.materials.clear()
for m in materials:
    mesh.materials.append(m)

# ------------------------------------------------------- face assignment -----
# Priority: ROCK > TRANSITION (rock band) > COMPACT (|lat|<7 in groom core)
#   > GROOMED (groom>=0.55) > TRANSITION (groom feather) > NATURAL.
for poly in mesh.polygons:
    vis = poly.vertices
    g = sum(L.dream_groom_authored(verts[i].x, -verts[i].y) for i in vis) / len(vis)
    zn = sum(abs(nvz[i]) for i in vis) / len(vis)
    lat = sum(lateral_abs[i] for i in vis) / len(vis)
    if zn < ROCK_NZ:
        mi, blend = ROCK_IDX, 1.0
    elif zn < ROCK_NZ + ROCK_BAND:
        mi, blend = TRANS_IDX, smooth(ROCK_NZ, ROCK_NZ + ROCK_BAND, zn)
    elif g >= 0.85 and lat < LANE_TRAFFIC_M:
        mi, blend = COMPACT_IDX, 0.0
    elif g >= 0.55:
        mi, blend = GROOMED_IDX, 0.0
    elif g >= 0.25:
        mi, blend = TRANS_IDX, 0.15
    else:
        mi, blend = NAT_IDX, 0.0
    poly.material_index = mi
    for vi in vis:
        c = matmask.data[vi].color
        matmask.data[vi].color = (c[0], c[1], blend, 1.0)

# ------------------------------------------------------------- cameras -------
def ground_at(x, y):
    best = min(verts, key=lambda v: (v.x - x) ** 2 + (v.y - y) ** 2)
    return best.z


def add_cam(name, loc, target, fov_deg, clip_end=30000):
    cam_data = bpy.data.cameras.new(name)
    cam_data.lens = 18.0 / math.tan(math.radians(fov_deg) / 2.0)
    cam_data.clip_end = clip_end
    cam = bpy.data.objects.new(name, cam_data)
    bpy.context.scene.collection.objects.link(cam)
    cam.location = loc
    direction = mathutils.Vector((
        target[0] - loc[0], target[1] - loc[1], target[2] - loc[2]))
    cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    return cam


AX, AY = 228.0, 1320.0          # main piste t0.3 (blender horizontal)
DIRX, DIRY = -0.25, -0.97       # travel direction toward t0.5
scene = bpy.context.scene
scene.render.resolution_x = 1920
scene.render.resolution_y = 1080

# Look-dev-only light contrast boost (game lighting stays P12.4's — the
# approved rig lives in LightingSetup.ts). Flat AgX+0.85 world hides the
# material deltas this scene exists to judge.
world = scene.world
if world and world.use_nodes:
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (0.74, 0.84, 0.97, 1.0)
        bg.inputs[1].default_value = 0.55
sun_obj = bpy.data.objects.get("Sun")
if sun_obj:
    sun_obj.data.energy = 6.0
scene.view_settings.exposure = 0.1

cams = {
    # A: stand 12 m off center, look down-lane — stripes on both flanks,
    # compact traffic core mid-frame.
    "A_close": add_cam("A_close",
        (AX + 14, AY + 6, ground_at(AX + 14, AY + 6) + 1.8),
        (AX + DIRX * 34, AY + DIRY * 34, ground_at(AX + DIRX * 34, AY + DIRY * 34) + 1.2),
        58),
    "C_edge": add_cam("C_edge",
        (AX - 30, AY + 10, ground_at(AX - 30, AY + 10) + 2.6),
        (AX + 2, AY + 40, ground_at(AX + 2, AY + 40) + 1.0),
        62),
    "D_natural": add_cam("D_natural",
        (AX - 70, AY + 60, ground_at(AX - 70, AY + 60) + 2.2),
        (AX - 40, AY - 20, ground_at(AX - 40, AY - 20) + 1.5),
        62),
    "E_rock": add_cam("E_rock",
        (110.0, 320.0, ground_at(110.0, 320.0) + 30.0),
        (230.0, 190.0, ground_at(230.0, 190.0) + 30.0),
        52),
    "F_mid": add_cam("F_mid",
        (AX + 90, AY + 260, ground_at(AX + 90, AY + 260) + 40),
        (AX, AY - 200, ground_at(AX, AY - 200) + 10),
        55),
}

os.makedirs(OUT_DIR, exist_ok=True)

hist = {}
for poly in mesh.polygons:
    hist[poly.material_index] = hist.get(poly.material_index, 0) + 1
names = ["GROOMED", "COMPACT", "TRANS", "ROCK", "NATURAL"]
print("FACE_HIST", {names[i]: n for i, n in sorted(hist.items())})
groom_pos = sum(1 for v in verts if L.dream_groom_authored(v.x, -v.y) > 0.85)
print("GROOM_CORE_VERTS", groom_pos, "/", len(verts))

for name, cam in cams.items():
    scene.camera = cam
    scene.render.filepath = os.path.join(OUT_DIR, f"{name}.png")
    bpy.ops.render.render(write_still=True)
    print("RENDER_OK", name)

# ---------------------------------------------------------------- save -------
params = {
    "corduroy": {"spacing_m": SPACING_M, "albedo_amp": 0.08,
                 "roughness_base": 0.60, "roughness_rib_amp": -0.10,
                 "bump": {"strength": 0.4, "distance_m": 0.05},
                 "second_harmonic": 0.25,
                 "phase_field": "dot(P.xz, perp(pisteDir)) — per-vertex dir"},
    "natural": {"albedo": [0.951, 0.965, 0.995], "noise_map": [0.02, 0.004, 0.012],
                "noise_scale": 4.0, "roughness_base": 0.82, "roughness_amp": 0.12,
                "bump": {"strength": 0.18, "distance_m": 0.06}},
    "compact": {"albedo": [0.928, 0.941, 0.972], "roughness": 0.52,
                "lane_half_m": LANE_TRAFFIC_M},
    "rock": {"albedo": [0.352, 0.364, 0.407], "noise_scale": 0.12, "roughness": 0.88,
             "nz_threshold": ROCK_NZ, "band_nz": ROCK_BAND},
    "masks": {"groom_compact": 0.85, "groom_groomed": 0.55, "groom_feather": 0.25},
}
with open(os.path.join(OUT_DIR, "params.json"), "w") as fh:
    json.dump(params, fh, indent=2)
bpy.ops.wm.save_as_mainfile(filepath=SAVE_AS)
print("SAVED", SAVE_AS)
print("MATERIALS_DONE", TAG)
