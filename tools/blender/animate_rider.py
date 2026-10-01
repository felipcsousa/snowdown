"""Snowboarder animation library for the Tripo explorer rig.

Authors the rider's riding clips on assets/characters/explorer_rigged.blend and
exports public/assets/characters/explorer-rigged.glb.

Poses are described with a small control rig (built here, never exported):
foot IK targets keep both boots planted on the board while the hips, spine and
arms move; hand IK targets are used where a hand must reach a point (grab,
catching a fall). Every clip is then baked to plain FK keys on the deform
bones, the control rig is removed, and each clip becomes one NLA track — one
glTF animation — named after the clip.

Blender axes (armature space, rest): Z up, the rider faces −Y (toe edge),
+X is the rider's LEFT = the board nose (regular stance, left foot forward).
glTF export maps −Y → +Z, so the runtime sees the rider facing +Z.

Run from the MCP bridge (exec) or headless:
    blender -b assets/characters/explorer_rigged.blend -P tools/blender/animate_rider.py
"""

import math
import os

import bpy
from mathutils import Matrix, Quaternion, Vector

ROOT = os.environ.get("SNOWDOWN_ROOT") or os.path.abspath(
    os.path.join(os.path.dirname(bpy.data.filepath), "..", "..")
)
GLB_OUT = os.path.join(ROOT, "public", "assets", "characters", "explorer-rigged.glb")
FPS = 30

ARM_NAME = "Armature"
MESH_PREFIX = "tripo_node_"

# --------------------------------------------------------------------------
# Stance (armature space, metres of the ~1.0-tall source model)
# --------------------------------------------------------------------------
# Ankle targets: stance widened to ~0.5 m at runtime scale (x1.78), boots
# across the board. Front (left) foot toward +X / nose.
FOOT_L = Vector((0.150, -0.010, 0.034))
FOOT_R = Vector((-0.138, -0.010, 0.040))
HIP_REST = None  # filled from the rig
# Knee poles pulled toward the board centre: knees track over the toes and
# slightly inward (snowboard stance), never bow-legged.
KNEE_IN = 0.2


def arm():
    return bpy.data.objects[ARM_NAME]


def rest_rot(bone_name):
    return arm().data.bones[bone_name].matrix_local.to_quaternion()


def world_axis_quat(bone_name, rx=0.0, ry=0.0, rz=0.0):
    """Basis quaternion rotating the bone about ARMATURE axes (XYZ order)
    relative to its rest orientation."""
    q = Quaternion((0, 0, 1), rz) @ Quaternion((0, 1, 0), ry) @ Quaternion((1, 0, 0), rx)
    r = rest_rot(bone_name)
    return r.inverted() @ q @ r


def world_to_local_vec(bone_name, v):
    return rest_rot(bone_name).inverted() @ Vector(v)


# --------------------------------------------------------------------------
# Control rig
# --------------------------------------------------------------------------
CTRL = {}


def _empty(name, loc):
    ob = bpy.data.objects.get(name)
    if ob is None:
        ob = bpy.data.objects.new(name, None)
        bpy.context.scene.collection.objects.link(ob)
    ob.empty_display_size = 0.04
    ob.location = loc
    ob.rotation_mode = "XYZ"
    ob.rotation_euler = (0, 0, 0)
    CTRL[name] = ob
    return ob


def build_control_rig():
    a = arm()
    bones = a.data.bones
    _empty("CTL_Foot_L", FOOT_L)
    _empty("CTL_Foot_R", FOOT_R)
    _empty("CTL_Knee_L", Vector((FOOT_L.x * KNEE_IN, -0.60, 0.30)))
    _empty("CTL_Knee_R", Vector((FOOT_R.x * KNEE_IN, -0.60, 0.30)))
    _empty("CTL_Hand_L", bones["L_Hand"].head_local.copy())
    _empty("CTL_Hand_R", bones["R_Hand"].head_local.copy())
    _empty("CTL_Elbow_L", Vector(ELBOW_POLE["L"]))
    _empty("CTL_Elbow_R", Vector(ELBOW_POLE["R"]))
    # Foot orientation: empties carry the rest world rotation of the foot so
    # Copy Rotation keeps the boot flat on the deck whatever the knee does.
    for side in "LR":
        ob = CTRL[f"CTL_Foot_{side}"]
        ob.rotation_mode = "QUATERNION"
        ob.rotation_quaternion = rest_rot(f"{side}_Foot")

    pose = a.pose.bones
    for side in "LR":
        calf = pose[f"{side}_Calf"]
        for c in list(calf.constraints):
            calf.constraints.remove(c)
        ik = calf.constraints.new("IK")
        ik.name = "CTL_IK"
        ik.target = CTRL[f"CTL_Foot_{side}"]
        ik.pole_target = CTRL[f"CTL_Knee_{side}"]
        ik.pole_angle = POLE_ANGLE
        ik.chain_count = 2
        foot = pose[f"{side}_Foot"]
        for c in list(foot.constraints):
            foot.constraints.remove(c)
        cr = foot.constraints.new("COPY_ROTATION")
        cr.name = "CTL_ROT"
        cr.target = CTRL[f"CTL_Foot_{side}"]

        fore = pose[f"{side}_Forearm"]
        for c in list(fore.constraints):
            fore.constraints.remove(c)
        hik = fore.constraints.new("IK")
        hik.name = "CTL_IK"
        hik.target = CTRL[f"CTL_Hand_{side}"]
        hik.pole_target = CTRL[f"CTL_Elbow_{side}"]
        hik.pole_angle = ARM_POLE_ANGLE[side]
        hik.chain_count = 2
        hik.influence = 0.0


POLE_ANGLE = math.pi / 2
# Elbow pole targets (armature space): up and behind, so a reaching arm keeps
# its elbow out. A pose may move one with `poleL` / `poleR`.
ELBOW_POLE = {"L": (0.35, 0.40, 0.70), "R": (-0.35, 0.40, 0.70)}
ARM_POLE_ANGLE = {"L": 0.0, "R": math.pi}


def remove_control_rig():
    a = arm()
    for pb in a.pose.bones:
        for c in list(pb.constraints):
            if c.name.startswith("CTL_"):
                pb.constraints.remove(c)
    for name in list(CTRL):
        ob = CTRL.pop(name)
        bpy.data.objects.remove(ob, do_unlink=True)


# --------------------------------------------------------------------------
# Pose description
# --------------------------------------------------------------------------
# A pose is a dict; missing keys mean "rest / neutral stance".
#   hip:   (dx, dy, dz) armature-space offset of the Hip bone
#   hipR:  (rx, ry, rz) hip rotation about armature axes
#   spine: (rx, ry, rz) total upper-body rotation, spread over Waist/Spine01/02
#   head:  (rx, ry, rz)
#   footL/footR: (dx, dy, dz) offset of the ankle target from the stance
#   footLR/footRR: (rx, ry, rz) extra boot rotation (armature axes)
#   kneeL/kneeR: (dx, dy, dz) pole offset
#   armL/armR: (drop, fwd, twist) upper-arm rotation; drop lowers the arm to
#              the side, fwd swings it toward the chest direction (−Y)
#   elbowL/elbowR: forearm bend (rad)
#   handL/handR + handLW/handRW: IK hand target (armature space) + influence
#   poleL/poleR: elbow pole target of that IK (default ELBOW_POLE)

SPINE_SPLIT = (("Waist", 0.3), ("Spine01", 0.35), ("Spine02", 0.35))


def apply_pose(p):
    a = arm()
    pb = a.pose.bones
    for b in pb:
        b.rotation_mode = "QUATERNION"
        b.rotation_quaternion = (1, 0, 0, 0)
        b.location = (0, 0, 0)

    hip = Vector(p.get("hip", (0, 0, 0)))
    pb["Hip"].location = world_to_local_vec("Hip", hip)
    hr = p.get("hipR", (0, 0, 0))
    pb["Hip"].rotation_quaternion = world_axis_quat("Hip", *hr)
    # Pelvis/Waist inherit hip rotation; the spine value is on top of it.
    sx, sy, sz = p.get("spine", (0, 0, 0))
    for name, w in SPINE_SPLIT:
        pb[name].rotation_quaternion = world_axis_quat(name, sx * w, sy * w, sz * w)
    hx, hy, hz = p.get("head", (0, 0, 0))
    pb["NeckTwist01"].rotation_quaternion = world_axis_quat("NeckTwist01", hx * 0.4, hy * 0.4, hz * 0.4)
    pb["Head"].rotation_quaternion = world_axis_quat("Head", hx * 0.6, hy * 0.6, hz * 0.6)

    for side, sign in (("L", 1.0), ("R", -1.0)):
        drop, fwd, twist = p.get(f"arm{side}", (1.15, 0.25, 0.0))
        # drop: rotate about +Y for the left arm, −Y for the right (both down)
        # fwd:  rotate about −Z for the left arm, +Z for the right (toward −Y)
        pb[f"{side}_Upperarm"].rotation_quaternion = world_axis_quat(
            f"{side}_Upperarm", twist, drop * sign, -fwd * sign
        )
        bend = p.get(f"elbow{side}", 0.45)
        pb[f"{side}_Forearm"].rotation_quaternion = world_axis_quat(
            f"{side}_Forearm", 0.0, 0.0, -bend * sign
        )
        foot = CTRL[f"CTL_Foot_{side}"]
        base = FOOT_L if side == "L" else FOOT_R
        foot.location = base + Vector(p.get(f"foot{side}", (0, 0, 0)))
        frx, fry, frz = p.get(f"foot{side}R", (0, 0, 0))
        foot.rotation_quaternion = (
            Quaternion((0, 0, 1), frz) @ Quaternion((0, 1, 0), fry) @ Quaternion((1, 0, 0), frx)
        ) @ rest_rot(f"{side}_Foot")
        knee = CTRL[f"CTL_Knee_{side}"]
        knee.location = Vector((base.x * KNEE_IN, -0.60, 0.30)) + Vector(p.get(f"knee{side}", (0, 0, 0)))
        hand = CTRL[f"CTL_Hand_{side}"]
        if f"hand{side}" in p:
            hand.location = Vector(p[f"hand{side}"])
        CTRL[f"CTL_Elbow_{side}"].location = Vector(p.get(f"pole{side}", ELBOW_POLE[side]))
        pb[f"{side}_Forearm"].constraints["CTL_IK"].influence = p.get(f"hand{side}W", 0.0)


def lerp_pose(a, b, t):
    keys = set(a) | set(b)
    out = {}
    for k in keys:
        va = a.get(k, NEUTRAL.get(k))
        vb = b.get(k, NEUTRAL.get(k))
        if va is None:
            va = vb
        if vb is None:
            vb = va
        if isinstance(va, (int, float)):
            out[k] = va + (vb - va) * t
        else:
            out[k] = tuple(x + (y - x) * t for x, y in zip(va, vb))
    return out


def merge(*poses):
    out = {}
    for p in poses:
        out.update(p)
    return out


def add(p, **deltas):
    """Returns p with tuple/scalar deltas added."""
    out = dict(p)
    for k, d in deltas.items():
        base = out.get(k, NEUTRAL.get(k, (0, 0, 0) if isinstance(d, tuple) else 0.0))
        if isinstance(d, tuple):
            out[k] = tuple(x + y for x, y in zip(base, d))
        else:
            out[k] = base + d
    return out


NEUTRAL = {
    "hip": (0, 0, 0),
    "hipR": (0, 0, 0),
    "spine": (0, 0, 0),
    "head": (0, 0, 0),
    "footL": (0, 0, 0),
    "footR": (0, 0, 0),
    "footLR": (0, 0, 0),
    "footRR": (0, 0, 0),
    "kneeL": (0, 0, 0),
    "kneeR": (0, 0, 0),
    "armL": (1.15, 0.25, 0.0),
    "armR": (1.15, 0.25, 0.0),
    "elbowL": 0.45,
    "elbowR": 0.45,
    "handLW": 0.0,
    "handRW": 0.0,
}

# --------------------------------------------------------------------------
# Riding poses
# --------------------------------------------------------------------------
# Athletic stance: knees soft, hips over the board centre, shoulders opened
# toward the nose (+X), head looking down the board.
STANCE = merge(NEUTRAL, {
    "hip": (0.006, 0.012, -0.060),
    "hipR": (0.0, 0.0, 0.22),
    "spine": (0.22, 0.0, 0.30),
    "head": (-0.12, 0.0, 0.62),
    "armL": (0.95, 0.35, 0.0),
    "armR": (1.05, 0.10, 0.0),
    "elbowL": 0.55,
    "elbowR": 0.40,
})

# Toe-side carve: knees driven over the toe edge (−Y), hips forward and low,
# chest upright-ish over the edge, front hand leads the turn.
CARVE_TOE = merge(STANCE, {
    "hip": (0.004, -0.050, -0.120),
    "hipR": (0.18, 0.0, 0.30),
    "spine": (0.10, -0.05, 0.42),
    "head": (-0.18, 0.0, 0.55),
    "kneeL": (0.0, 0.0, -0.1),
    "kneeR": (0.0, 0.0, -0.1),
    "armL": (0.80, 0.75, 0.0),
    "armR": (0.95, 0.55, 0.0),
    "elbowL": 0.70,
    "elbowR": 0.80,
})

# Heel-side carve: sitting into a chair behind the heel edge (+Y), chest
# folded forward to balance, both arms reaching toward the toe side.
CARVE_HEEL = merge(STANCE, {
    "hip": (0.004, 0.085, -0.150),
    "hipR": (-0.10, 0.0, 0.18),
    "spine": (0.55, 0.0, 0.25),
    "head": (-0.40, 0.0, 0.55),
    "armL": (0.70, 1.05, 0.0),
    "armR": (0.85, 0.90, 0.0),
    "elbowL": 0.35,
    "elbowR": 0.45,
})

# Hard heel-side skid stop: low, hips back, board kicked across, rear arm up.
BRAKE = merge(STANCE, {
    "hip": (-0.010, 0.100, -0.175),
    "hipR": (-0.15, 0.0, 0.05),
    "spine": (0.45, 0.10, 0.05),
    "head": (-0.30, 0.0, 0.85),
    "armL": (0.55, 1.10, 0.0),
    "armR": (0.35, -0.35, 0.0),
    "elbowL": 0.25,
    "elbowR": 0.95,
})

# Speed tuck: compact and low, hands tucked in front of the knees.
TUCK = merge(STANCE, {
    "hip": (0.004, 0.030, -0.200),
    "hipR": (0.0, 0.0, 0.20),
    "spine": (0.85, 0.0, 0.20),
    "head": (-0.70, 0.0, 0.55),
    "armL": (1.20, 1.20, 0.0),
    "armR": (1.25, 1.10, 0.0),
    "elbowL": 1.40,
    "elbowR": 1.45,
})

# Airborne: legs absorb (hips compressed toward the board), arms wide.
AIR = merge(STANCE, {
    "hip": (0.004, 0.020, -0.150),
    "hipR": (0.0, 0.0, 0.25),
    "spine": (0.40, 0.0, 0.30),
    "head": (-0.25, 0.0, 0.55),
    "armL": (0.35, 0.40, 0.0),
    "armR": (0.40, 0.20, 0.0),
    "elbowL": 0.60,
    "elbowR": 0.50,
})

# Indy-ish grab: deep compression, rear hand reaches the toe edge between the
# bindings (IK), front arm out for style.
GRAB = merge(AIR, {
    "hip": (0.000, 0.030, -0.320),
    "spine": (1.20, 0.0, 0.10),
    "head": (-0.55, 0.0, 0.65),
    "armL": (0.10, 0.20, 0.0),
    "elbowL": 0.35,
    "handR": (0.0, -0.100, 0.100),
    "handRW": 1.0,
    "elbowR": 0.3,
})

# Nose grab: body folded over the nose (+X), front hand on the nose.
GRAB_NOSE = merge(AIR, {
    "hip": (0.080, 0.020, -0.300),
    "hipR": (0.0, 0.35, 0.25),
    "spine": (0.75, 0.75, 0.25),
    "head": (-0.35, 0.0, 0.55),
    "handL": (0.34, -0.030, 0.070),
    "handLW": 1.0,
    "armR": (0.25, -0.30, 0.0),
    "elbowR": 0.4,
})

# Tail grab: rear hand back on the tail (−X), front arm up for balance.
GRAB_TAIL = merge(AIR, {
    "hip": (-0.070, 0.020, -0.300),
    "hipR": (0.0, -0.35, 0.15),
    "spine": (0.75, -0.75, 0.10),
    "head": (-0.30, 0.0, 0.75),
    "handR": (-0.34, -0.030, 0.070),
    "handRW": 1.0,
    "armL": (0.10, 0.35, 0.0),
    "elbowL": 0.4,
})

# Method: front hand grabs the heel edge between the feet, back arched and
# chest opened to the sky, rear arm thrown out.
GRAB_METHOD = merge(AIR, {
    "hip": (0.0, 0.030, -0.340),
    "hipR": (-0.10, 0.0, 0.30),
    "spine": (-0.25, 0.0, 0.60),
    "head": (-0.10, 0.0, 0.65),
    "handL": (0.080, 0.070, 0.150),
    "handLW": 1.0,
    "armR": (-0.15, -0.40, -0.20),
    "elbowR": 0.3,
})

# Skate push: rear (right) boot out of the binding, pushing on the toe side of
# the board; front knee loaded.
SKATE_BASE = merge(STANCE, {
    "hip": (0.030, -0.005, -0.075),
    "hipR": (0.0, 0.0, 0.35),
    "spine": (0.25, 0.0, 0.45),
    "head": (-0.15, 0.0, 0.70),
    "armL": (0.90, 0.45, 0.0),
    "armR": (1.00, 0.20, 0.0),
    # boot turned almost parallel to the board, toes toward the nose
    "footRR": (0.0, 0.0, 1.2),
    "kneeR": (0.0, -0.1, -0.05),
})

# Heel-side fall: sat down in the snow behind the board, hands behind the hips.
FALL_TIP = merge(STANCE, {
    "hip": (0.0, 0.110, -0.130),
    "hipR": (-0.35, 0.0, 0.10),
    "spine": (-0.25, 0.0, 0.10),
    "head": (0.05, 0.0, 0.30),
    "armL": (0.10, -0.40, 0.0),
    "armR": (0.15, -0.45, 0.0),
    "elbowL": 0.20,
    "elbowR": 0.25,
})
FALL_DOWN = merge(STANCE, {
    "hip": (0.0, 0.300, -0.410),
    "hipR": (-0.55, 0.0, 0.05),
    "spine": (0.05, 0.0, 0.00),
    "head": (0.25, 0.0, 0.20),
    "handL": (0.20, 0.42, 0.03),
    "handLW": 1.0,
    "handR": (-0.17, 0.43, 0.03),
    "handRW": 1.0,
    "elbowL": 0.2,
    "elbowR": 0.2,
    "kneeL": (0.0, 0.0, 0.3),
    "kneeR": (0.0, 0.0, 0.3),
})
FALL_REST = add(FALL_DOWN, hip=(0.0, 0.01, -0.01), spine=(-0.08, 0.0, 0.0), head=(0.18, 0.0, 0.15))
# Recovery: roll onto the hands, push over the toes, stand into the stance.
RECOVER_PUSH = merge(STANCE, {
    "hip": (0.0, 0.160, -0.300),
    "hipR": (-0.20, 0.0, 0.10),
    "spine": (0.75, 0.0, 0.10),
    "head": (-0.35, 0.0, 0.30),
    "handL": (0.20, 0.30, 0.04),
    "handLW": 0.7,
    "handR": (-0.17, 0.32, 0.04),
    "handRW": 0.7,
})

# Toe-side fall: pitched forward onto the knees, hands catching the snow in
# front of the board (the boots stay strapped on the deck).
FALL_TOE_TIP = merge(STANCE, {
    "hip": (0.0, -0.090, -0.140),
    "hipR": (0.35, 0.0, 0.15),
    "spine": (0.70, 0.0, 0.10),
    "head": (-0.30, 0.0, 0.20),
    "armL": (0.30, 1.20, 0.0),
    "armR": (0.35, 1.15, 0.0),
    "elbowL": 0.15,
    "elbowR": 0.15,
})
FALL_TOE_DOWN = merge(STANCE, {
    "hip": (0.0, -0.200, -0.300),
    "hipR": (0.55, 0.0, 0.05),
    "spine": (0.55, 0.0, 0.05),
    "head": (-0.45, 0.0, 0.10),
    "kneeL": (0.0, -0.10, -0.25),
    "kneeR": (0.0, -0.10, -0.25),
    "handL": (0.13, -0.430, 0.030),
    "handLW": 1.0,
    "handR": (-0.11, -0.430, 0.030),
    "handRW": 1.0,
})
FALL_TOE_REST = add(FALL_TOE_DOWN, hip=(0.0, 0.01, -0.01), head=(0.10, 0.0, 0.15))
RECOVER_TOE_PUSH = merge(STANCE, {
    "hip": (0.0, -0.130, -0.220),
    "hipR": (0.35, 0.0, 0.10),
    "spine": (0.80, 0.0, 0.10),
    "head": (-0.35, 0.0, 0.30),
    "handL": (0.13, -0.380, 0.040),
    "handLW": 0.6,
    "handR": (-0.11, -0.380, 0.040),
    "handRW": 0.6,
})

# Chairlift: seated, board foot dangling, hands on the lap.
SEATED = merge(NEUTRAL, {
    "hip": (0.0, 0.040, -0.100),
    "hipR": (-0.10, 0.0, 0.0),
    "spine": (0.10, 0.0, 0.0),
    "head": (0.0, 0.0, 0.0),
    "footL": (-0.040, -0.300, 0.140),
    "footR": (0.050, -0.280, 0.130),
    "footLR": (0.10, 0.0, 0.0),
    "footRR": (0.10, 0.0, 0.0),
    "kneeL": (0.0, -0.1, 0.4),
    "kneeR": (0.0, -0.1, 0.4),
    "armL": (1.30, 0.70, 0.0),
    "armR": (1.30, 0.70, 0.0),
    "elbowL": 0.9,
    "elbowR": 0.9,
})


# Standing around the village (crowd): boots back under the hips, legs
# straight, arms relaxed, weight on one leg.
STAND = merge(NEUTRAL, {
    "footL": (-0.041, 0.010, 0.0),
    "footR": (0.045, -0.004, -0.006),
    "hip": (0.012, 0.0, -0.008),
    "hipR": (0.0, 0.04, 0.0),
    "armL": (1.25, 0.10, 0.0),
    "armR": (1.25, 0.10, 0.0),
    "elbowL": 0.25,
    "elbowR": 0.25,
})


def wave(t, cycles=1.0, phase=0.0):
    return math.sin(2 * math.pi * (t * cycles + phase))


def clip_ride(t):
    # Breathing bob + small knee pump; arms float.
    return add(
        STANCE,
        hip=(0.0, 0.004 * wave(t, 1, 0.25), 0.012 * wave(t)),
        spine=(0.04 * wave(t, 1, 0.1), 0.02 * wave(t, 1), 0.04 * wave(t, 1, 0.4)),
        head=(0.03 * wave(t, 2), 0.0, 0.08 * wave(t, 1, 0.3)),
        armL=(0.05 * wave(t, 1, 0.2), 0.06 * wave(t, 1), 0.0),
        armR=(0.05 * wave(t, 1, 0.7), 0.05 * wave(t, 1, 0.5), 0.0),
    )


def clip_carve(base):
    def f(t):
        return add(
            base,
            hip=(0.0, 0.006 * wave(t, 1, 0.3), 0.012 * wave(t)),
            spine=(0.03 * wave(t, 1, 0.2), 0.0, 0.05 * wave(t, 1, 0.5)),
            armL=(0.08 * wave(t, 1, 0.1), 0.08 * wave(t, 1, 0.6), 0.0),
            armR=(0.06 * wave(t, 1, 0.4), 0.06 * wave(t, 1, 0.9), 0.0),
            head=(0.0, 0.0, 0.05 * wave(t, 1, 0.4)),
        )
    return f


def clip_brake(t):
    # Chatter: the board skids, legs pump fast and small.
    return add(
        BRAKE,
        hip=(0.0, 0.004 * wave(t, 3), 0.010 * wave(t, 3, 0.2)),
        spine=(0.03 * wave(t, 3, 0.4), 0.0, 0.0),
        armR=(0.10 * wave(t, 1), 0.10 * wave(t, 1, 0.3), 0.0),
    )


def clip_tuck(t):
    return add(TUCK, hip=(0.0, 0.0, 0.006 * wave(t)), head=(0.03 * wave(t, 1, 0.3), 0.0, 0.0))


def clip_air(t):
    return add(
        AIR,
        armL=(0.12 * wave(t), 0.10 * wave(t, 1, 0.25), 0.0),
        armR=(0.12 * wave(t, 1, 0.5), 0.10 * wave(t, 1, 0.75), 0.0),
        spine=(0.03 * wave(t, 1, 0.1), 0.0, 0.04 * wave(t)),
    )


def clip_grab(t):
    return add(GRAB, armL=(0.08 * wave(t), 0.08 * wave(t, 1, 0.3), 0.0))


def clip_grab_kind(base):
    def f(t):
        return add(base, spine=(0.03 * wave(t), 0.0, 0.04 * wave(t, 1, 0.3)))
    return f


def clip_skate(t):
    # One push per cycle: plant near the front binding (toe side), drive the
    # boot back past the tail while the hips surge forward, lift and return.
    # t: 0..0.55 push (on snow), 0.55..1 recovery (in the air).
    # Off the deck on the toe side: the Blender board is ~0.085 model units
    # half-wide, the boot another ~0.06 — plant well clear, sole on the snow.
    toe_side = -0.20
    snow = -0.015
    if t < 0.55:
        u = t / 0.55
        e = u * u * (3 - 2 * u)
        foot = (0.08 - 0.30 * e, toe_side, snow)
        surge = 0.02 * math.sin(math.pi * u)
        load = 0.02 * math.sin(math.pi * u)
    else:
        u = (t - 0.55) / 0.45
        e = u * u * (3 - 2 * u)
        foot = (-0.22 + 0.30 * e, toe_side + 0.03 * math.sin(math.pi * u), snow + 0.07 * math.sin(math.pi * u))
        surge = 0.0
        load = 0.0
    return add(
        SKATE_BASE,
        footR=(foot[0] + (FOOT_L.x - FOOT_R.x) * 0.0, foot[1], foot[2]),
        hip=(surge, 0.0, -load),
        spine=(0.05 * load / 0.02 if load else 0.0, 0.0, 0.0),
        armR=(0.0, 0.35 * wave(t, 1, 0.25), 0.0),
        armL=(0.0, -0.20 * wave(t, 1, 0.25), 0.0),
    )


def keyed(poses, impact=False):
    """poses: [(t, pose)] sorted; returns f(t) with smoothstep interpolation."""
    def f(t):
        for i, ((t0, p0), (t1, p1)) in enumerate(zip(poses, poses[1:])):
            if t <= t1:
                u = 0.0 if t1 == t0 else (t - t0) / (t1 - t0)
                # A falling body accelerates into contact; the rebound and
                # recovery use smooth stops. No pause just above the snow.
                u = u * u if impact and i == 1 else u * u * (3 - 2 * u)
                return lerp_pose(p0, p1, u)
        return poses[-1][1]
    return f


clip_fall = keyed([
    (0.00, STANCE),
    (0.18, FALL_TIP),
    (0.60, FALL_DOWN),
    (0.76, add(FALL_DOWN, hip=(0.0, 0.01, 0.012), spine=(-0.10, 0.0, 0.0))),
    (1.00, FALL_REST),
], impact=True)

clip_recover = keyed([
    (0.00, FALL_REST),
    (0.35, RECOVER_PUSH),
    (0.70, add(STANCE, hip=(0.0, 0.03, -0.10), spine=(0.35, 0.0, 0.2))),
    (1.00, STANCE),
])


def clip_stand(t):
    # Slow weight shift hip to hip, breathing, a look around the square.
    return add(
        STAND,
        hip=(0.014 * wave(t, 1), 0.0, 0.004 * wave(t, 2)),
        hipR=(0.0, 0.05 * wave(t, 1), 0.0),
        spine=(0.02 * wave(t, 2, 0.2), -0.03 * wave(t, 1), 0.08 * wave(t, 1, 0.3)),
        head=(0.05 * wave(t, 2, 0.1), 0.0, 0.55 * wave(t, 1, 0.15)),
        armL=(0.04 * wave(t, 1), 0.08 * wave(t, 1, 0.5), 0.0),
        armR=(0.04 * wave(t, 1, 0.5), 0.08 * wave(t, 1), 0.0),
    )


clip_fall_toe = keyed([
    (0.00, STANCE),
    (0.18, FALL_TOE_TIP),
    (0.60, FALL_TOE_DOWN),
    (0.76, add(FALL_TOE_DOWN, hip=(0.0, -0.01, 0.012), spine=(0.08, 0.0, 0.0))),
    (1.00, FALL_TOE_REST),
], impact=True)

clip_recover_toe = keyed([
    (0.00, FALL_TOE_REST),
    (0.40, RECOVER_TOE_PUSH),
    (0.72, add(STANCE, hip=(0.0, -0.02, -0.09), spine=(0.35, 0.0, 0.2))),
    (1.00, STANCE),
])


# Shaking the snow off after getting up: standing tall on the board, brush
# the chest and a thigh, then a full-body shimmy and a head shake.
SHAKE_BASE = merge(STANCE, {
    "hip": (0.004, 0.006, -0.025),
    "spine": (0.08, 0.0, 0.15),
    "head": (0.0, 0.0, 0.25),
})


def clip_shake(t):
    p = dict(SHAKE_BASE)
    # 1) front hand sweeps down the chest (0 → 0.35)
    if t < 0.4:
        u = min(1.0, t / 0.35)
        w = math.sin(math.pi * min(1.0, t / 0.4))
        p.update({
            "handL": (-0.02 + 0.03 * u, -0.14, 0.70 - 0.16 * u),
            "handLW": w,
            "spine": (0.10, 0.0, 0.25),
            "head": (0.20, 0.0, 0.10),
        })
    # 2) rear hand brushes the front thigh (0.35 → 0.6)
    if 0.3 < t < 0.65:
        u = (t - 0.3) / 0.35
        w = math.sin(math.pi * u)
        p.update({
            "handR": (0.10 + 0.02 * u, -0.13, 0.46 - 0.16 * u),
            "handRW": w,
            "spine": (0.35 * w, 0.0, 0.35),
            "hip": (0.004, 0.02, -0.025 - 0.06 * w),
        })
    # 3) shimmy + head shake (0.6 → 1)
    if t >= 0.6:
        u = (t - 0.6) / 0.4
        fade = math.sin(math.pi * u)
        p = add(
            p,
            spine=(0.0, 0.06 * fade * math.sin(2 * math.pi * 4 * u), 0.18 * fade * math.sin(2 * math.pi * 4 * u)),
            head=(0.0, 0.0, 0.35 * fade * math.sin(2 * math.pi * 3 * u + 0.5)),
            armL=(0.15 * fade * math.sin(2 * math.pi * 4 * u + 1.0), 0.0, 0.0),
            armR=(0.15 * fade * math.sin(2 * math.pi * 4 * u + 2.0), 0.0, 0.0),
            hip=(0.0, 0.0, 0.01 * fade * math.sin(2 * math.pi * 8 * u)),
        )
    # End on the exact riding pose so control returning does not pop the hips.
    if t > 0.85:
        u = min(1.0, (t - 0.85) / 0.15)
        p = lerp_pose(p, STANCE, u * u * (3 - 2 * u))
    return p


# On foot, board carried at the right side (runtime parents the board to
# R_Hand): feet back under the hips, right arm down holding the board edge.
CARRY_BASE = merge(STAND, {
    # Abduct the carrying arm: the hand must stay outside the thigh's swept
    # volume rather than passing over the knee during the forward step.
    "armR": (0.95, 0.10, 0.0),
    "elbowR": 0.30,
    "spine": (0.04, 0.0, 0.0),
    "hipR": (0.0, 0.0, 0.0),
})
# At ~1.8x runtime scale, a 0.40-unit stance over 0.60 seconds is 1.2 m/s.
# This must match WALK_CLIP_SPEED_MS in riderAnimation.ts.
WALK_STEP = 0.40


def clip_walk_carry(t):
    p = dict(CARRY_BASE)
    feet = {}
    for side, phase in (("L", 0.0), ("R", 0.5)):
        u = (t + phase) % 1.0
        rest_x = -0.041 if side == "L" else 0.045
        if u < 0.6:  # stance: the planted boot slides back under the body
            v = u / 0.6
            y = -WALK_STEP / 2 + WALK_STEP * v
            heel = max(0.0, 1.0 - v / 0.22) ** 2
            toe = max(0.0, (v - 0.72) / 0.28)
            toe = toe * toe * (3 - 2 * toe)
            roll = -0.16 * heel + 0.26 * toe
            z = 0.008 * heel + 0.022 * toe
        else:  # swing: lift and reach forward (front = −Y)
            v = (u - 0.6) / 0.4
            e = v * v * (3 - 2 * v)
            y = WALK_STEP / 2 - WALK_STEP * e
            z = 0.075 * math.sin(math.pi * v) + 0.022 * (1 - v) + 0.008 * v
            roll = 0.26 * (1 - e) - 0.16 * e
        feet[side] = (rest_x, y + 0.01, z)
        p[f"foot{side}R"] = (roll, 0.0, 0.0)
    p["footL"] = feet["L"]
    p["footR"] = feet["R"]
    # hips: bob twice per cycle, sway over the stance foot, slight yaw
    p["hip"] = (0.018 * math.sin(2 * math.pi * t), -0.008, -0.018 - 0.010 * math.cos(4 * math.pi * t))
    p["hipR"] = (0.0, 0.0, 0.075 * math.sin(2 * math.pi * t))
    p["spine"] = (0.08, 0.0, -0.06 * math.sin(2 * math.pi * t))
    # free (left) arm swings against the left leg; head steady, looking ahead
    p["armL"] = (1.20, 0.35 * math.sin(2 * math.pi * t + math.pi), 0.0)
    p["elbowL"] = 0.35 + 0.15 * max(0.0, math.sin(2 * math.pi * t + math.pi))
    p["head"] = (0.05, 0.0, 0.04 * math.sin(2 * math.pi * t))
    p["kneeL"] = (0.0, -0.1, 0.0)
    p["kneeR"] = (0.0, -0.1, 0.0)
    return p


def clip_stand_carry(t):
    return add(
        CARRY_BASE,
        hip=(0.008 * wave(t, 1), 0.0, 0.004 * wave(t, 2)),
        spine=(0.02 * wave(t, 2, 0.2), 0.0, 0.06 * wave(t, 1, 0.3)),
        head=(0.04 * wave(t, 2, 0.1), 0.0, 0.45 * wave(t, 1, 0.15)),
        armL=(0.04 * wave(t, 1), 0.08 * wave(t, 1, 0.5), 0.0),
    )


def clip_seated(t):
    return add(
        SEATED,
        footL=(0.0, 0.03 * wave(t), 0.01 * wave(t)),
        footR=(0.0, 0.03 * wave(t, 1, 0.5), 0.01 * wave(t, 1, 0.5)),
        head=(0.05 * wave(t, 1, 0.2), 0.0, 0.35 * wave(t, 0.5)),
        spine=(0.0, 0.0, 0.06 * wave(t, 0.5, 0.1)),
    )


# --------------------------------------------------------------------------
# Crowd clips (render/mountain/pinepeak/pinepeakCrowd.ts): the people of the
# village and the lift queues. Idles loop; `wave` and `cheer` start and end
# on STAND, so the runtime can layer them additively over any standing or
# strapped-in base pose.
# --------------------------------------------------------------------------


def window(t, a, b):
    """Smooth 0 → 1 → 0 bump between a and b."""
    if t <= a or t >= b:
        return 0.0
    return math.sin(math.pi * (t - a) / (b - a)) ** 2


def smooth(u):
    u = min(1.0, max(0.0, u))
    return u * u * (3 - 2 * u)


# Strapped in with nowhere to go (lift queue, coasting to a stop): tall on the
# board, arms loose, weight rolling from foot to foot, looking around.
QUEUE = merge(STANCE, {
    "hip": (0.004, 0.004, -0.018),
    "hipR": (0.0, 0.0, 0.12),
    "spine": (0.05, 0.0, 0.18),
    "head": (0.0, 0.0, 0.40),
    "armL": (1.22, 0.12, 0.0),
    "armR": (1.25, 0.08, 0.0),
    "elbowL": 0.28,
    "elbowR": 0.25,
})


def clip_queue_idle(t):
    return add(
        QUEUE,
        hip=(0.012 * wave(t, 1), 0.0, 0.004 * wave(t, 2)),
        spine=(0.02 * wave(t, 2, 0.2), 0.0, 0.10 * wave(t, 1, 0.3)),
        head=(0.05 * wave(t, 2, 0.1), 0.0, 0.50 * wave(t, 1, 0.15)),
        armL=(0.03 * wave(t, 1), 0.06 * wave(t, 1, 0.5), 0.0),
        armR=(0.03 * wave(t, 1, 0.5), 0.06 * wave(t, 1), 0.0),
    )


# Wrist joints of the STAND pose (armature space, measured on the rig). A hand
# gesture moves its IK target out from here at full influence, so the arm
# never blends between an FK and an IK solution (which swings it sideways).
STAND_HAND = {"L": (0.166, -0.062, 0.527), "R": (-0.091, -0.060, 0.524)}


# Elbows tucked down by the ribs (talking, hands to the fire) instead of out.
TALK_POLE = {"L": (0.30, 0.22, 0.30), "R": (-0.22, 0.22, 0.30)}


def reach(p, side, target, g):
    """Moves a hand toward `target` by g (0 = the relaxed STAND arm)."""
    rest = STAND_HAND[side]
    k = smooth(g)
    p[f"hand{side}"] = tuple(r + (v - r) * k for r, v in zip(rest, target))
    p[f"hand{side}W"] = smooth(g * 4.0)
    return p


def clip_chat_a(t):
    # Telling the story: two phrases with the right hand, beats on each word.
    g = max(window(t, 0.04, 0.46), window(t, 0.54, 0.94))
    beat = wave(t, 7)
    p = add(
        STAND,
        hip=(0.010 * wave(t, 1), 0.0, 0.003 * wave(t, 2)),
        spine=(0.03 * g, 0.0, 0.05 * wave(t, 1, 0.2)),
        head=(0.04 * g * wave(t, 5), 0.0, 0.12 * wave(t, 1, 0.1)),
        armL=(0.03 * wave(t, 1), 0.05 * wave(t, 1, 0.5), 0.0),
    )
    p["poleR"] = TALK_POLE["R"]
    return reach(p, "R", (-0.125 + 0.024 * beat, -0.190, 0.640 + 0.020 * wave(t, 7, 0.25)), g)


def clip_chat_b(t):
    # Listening, then answering: nods, a short left-hand gesture, a laugh
    # (shoulders back, head up) near the end.
    g = window(t, 0.28, 0.64)
    laugh = window(t, 0.74, 0.96)
    nod = window(t, 0.02, 0.26) * wave(t, 9)
    p = add(
        STAND,
        hip=(-0.010 * wave(t, 1), 0.0, 0.003 * wave(t, 2)),
        hipR=(0.0, -0.06, 0.0),
        spine=(0.02 * g - 0.07 * laugh, 0.0, -0.05 * wave(t, 1, 0.1)),
        head=(0.07 * nod - 0.12 * laugh + 0.03 * laugh * wave(t, 12), 0.0, -0.10 * wave(t, 1, 0.3)),
        armR=(0.03 * wave(t, 1), 0.05 * wave(t, 1, 0.5), 0.0),
    )
    p["poleL"] = TALK_POLE["L"]
    return reach(p, "L", (0.215 - 0.024 * wave(t, 6), -0.185, 0.640 + 0.018 * wave(t, 6, 0.25)), g)


def clip_warm(t):
    # At the fire: leaning in, both palms out to the heat, rubbing now and then.
    rub = wave(t, 6) * window(t, 0.55, 0.95)
    p = add(
        STAND,
        hip=(0.006 * wave(t, 1), -0.012, -0.012 + 0.003 * wave(t, 2)),
        spine=(0.14 + 0.02 * wave(t, 1), 0.0, 0.03 * wave(t, 1, 0.3)),
        head=(0.10 + 0.03 * wave(t, 2), 0.0, 0.10 * wave(t, 1, 0.2)),
    )
    apart = 0.070 - 0.040 * window(t, 0.5, 1.0)
    p["handL"] = (0.046 + apart + 0.010 * rub, -0.215, 0.630 + 0.012 * rub)
    p["handR"] = (0.046 - apart + 0.010 * rub, -0.215, 0.630 - 0.012 * rub)
    p["handLW"] = 1.0
    p["handRW"] = 1.0
    p["poleL"] = TALK_POLE["L"]
    p["poleR"] = TALK_POLE["R"]
    return p


def clip_spot(t):
    # Watching the slopes: a hand shading the goggles, following a rider down.
    up = smooth(t / 0.14) * (1 - smooth((t - 0.80) / 0.16))
    p = add(
        STAND,
        hip=(0.008 * wave(t, 1), 0.006 * up, 0.0),
        spine=(-0.07 * up, 0.0, 0.10 * up * wave(t, 1, 0.1)),
        head=(-0.24 * up, 0.0, 0.22 * up * wave(t, 1, 0.1)),
        armR=(0.03 * wave(t, 1), 0.05 * wave(t, 1, 0.5), 0.0),
    )
    return reach(p, "L", (0.128, -0.085 - 0.012 * up, 0.898), up)


def clip_wave(t):
    # One-shot greeting: the right arm goes up and the forearm swings.
    up = smooth(t / 0.22) * (1 - smooth((t - 0.76) / 0.24))
    swing = wave(t, 3.5)
    p = add(STAND, spine=(-0.03 * up, 0.0, -0.06 * up), head=(-0.06 * up, 0.0, 0.0))
    return reach(p, "R", (-0.215 + 0.075 * swing, -0.060, 0.945 + 0.012 * abs(swing)), up)


def clip_cheer(t):
    # One-shot: both arms punch up in a V and pump, a little bounce underneath.
    up = smooth(t / 0.16) * (1 - smooth((t - 0.76) / 0.24))
    pump = wave(t, 4.0)
    drop = 1.25 - up * (2.25 + 0.14 * pump)
    return add(
        merge(STAND, {
            "armL": (drop, 0.10 + 0.12 * up, 0.0),
            "armR": (drop, 0.10 + 0.12 * up, 0.0),
            "elbowL": 0.25 + 0.20 * up * (0.5 - 0.5 * pump),
            "elbowR": 0.25 + 0.20 * up * (0.5 - 0.5 * pump),
        }),
        hip=(0.0, 0.0, up * (-0.010 + 0.014 * max(0.0, pump))),
        spine=(-0.09 * up, 0.0, 0.0),
        head=(-0.16 * up, 0.0, 0.0),
    )


# name: (function, frames, loop)
CLIPS = {
    "ride": (clip_ride, 72, True),
    "carve_toe": (clip_carve(CARVE_TOE), 48, True),
    "carve_heel": (clip_carve(CARVE_HEEL), 48, True),
    "brake": (clip_brake, 30, True),
    "tuck": (clip_tuck, 48, True),
    "air": (clip_air, 36, True),
    "grab": (clip_grab, 36, True),
    "grab_nose": (clip_grab_kind(GRAB_NOSE), 36, True),
    "grab_tail": (clip_grab_kind(GRAB_TAIL), 36, True),
    "grab_method": (clip_grab_kind(GRAB_METHOD), 36, True),
    "skate": (clip_skate, 30, True),
    "fall": (clip_fall, 30, False),
    "recover": (clip_recover, 36, False),
    "fall_toe": (clip_fall_toe, 30, False),
    "recover_toe": (clip_recover_toe, 36, False),
    "shake": (clip_shake, 36, False),
    "seated": (clip_seated, 120, True),
    "stand": (clip_stand, 180, True),
    "walk_carry": (clip_walk_carry, 30, True),
    "stand_carry": (clip_stand_carry, 120, True),
    "queue_idle": (clip_queue_idle, 180, True),
    "chat_a": (clip_chat_a, 150, True),
    "chat_b": (clip_chat_b, 180, True),
    "warm": (clip_warm, 150, True),
    "spot": (clip_spot, 210, True),
    "wave": (clip_wave, 60, False),
    "cheer": (clip_cheer, 60, False),
}

# --------------------------------------------------------------------------
# Evaluation, FK bake and export
# --------------------------------------------------------------------------


def deform_bones():
    return [b.name for b in arm().data.bones]


def ordered_bones():
    """Parents before children."""
    out = []
    def walk(b):
        out.append(b.name)
        for c in b.children:
            walk(c)
    for b in arm().data.bones:
        if b.parent is None:
            walk(b)
    return out


def sample_clip(fn, frames, loop):
    """Evaluates the constrained rig; returns per-frame POSE matrices."""
    a = arm()
    samples = []
    n = frames if loop else frames + 1
    dg = bpy.context.evaluated_depsgraph_get()
    for i in range(n):
        t = i / frames
        apply_pose(fn(t))
        bpy.context.view_layer.update()
        dg.update()
        samples.append({pb.name: pb.matrix.copy() for pb in a.pose.bones})
    return samples


def to_basis(samples):
    a = arm()
    bones = a.data.bones
    order = ordered_bones()
    out = []
    for frame in samples:
        basis = {}
        for name in order:
            b = bones[name]
            if b.parent is None:
                basis[name] = b.matrix_local.inverted() @ frame[name]
            else:
                parent_pose = frame[b.parent.name]
                rest_rel = b.parent.matrix_local.inverted() @ b.matrix_local
                basis[name] = (parent_pose @ rest_rel).inverted() @ frame[name]
        out.append(basis)
    return out


def bake_action(name, bases, loop):
    a = arm()
    act = bpy.data.actions.get(name)
    if act:
        bpy.data.actions.remove(act)
    act = bpy.data.actions.new(name)
    act.use_fake_user = True
    if a.animation_data is None:
        a.animation_data_create()
    a.animation_data.action = act
    frames = list(bases)
    if loop:
        frames.append(bases[0])  # seamless loop: last key == first key
    prev = {}
    for i, basis in enumerate(frames):
        f = i
        for bname, m in basis.items():
            pb = a.pose.bones[bname]
            loc, rot, _scale = m.decompose()
            # keep quaternion hemisphere continuous
            q = rot
            if bname in prev and prev[bname].dot(q) < 0:
                q = -q
            prev[bname] = q
            pb.location = loc
            pb.rotation_quaternion = q
            pb.scale = (1, 1, 1)
            pb.keyframe_insert("location", frame=f, group=bname)
            pb.keyframe_insert("rotation_quaternion", frame=f, group=bname)
    a.animation_data.action = None
    return act


def clear_animation():
    """Drops the previous library (the Tripo walk + any earlier bake): the
    NLA would otherwise override the sampled poses on every evaluation."""
    a = arm()
    if a.animation_data:
        for tr in list(a.animation_data.nla_tracks):
            a.animation_data.nla_tracks.remove(tr)
        a.animation_data.action = None
    for act in list(bpy.data.actions):
        if act.name.startswith("preset:") or act.name.startswith("pose_") or act.name in CLIPS:
            bpy.data.actions.remove(act)


def build_all(export=True, only=None):
    global HIP_REST
    a = arm()
    bpy.context.scene.render.fps = FPS
    HIP_REST = a.data.bones["Hip"].head_local.copy()
    clear_animation()
    build_control_rig()
    baked = {}
    for name, (fn, frames, loop) in CLIPS.items():
        if only and name not in only:
            continue
        samples = sample_clip(fn, frames, loop)
        baked[name] = (to_basis(samples), loop)
    remove_control_rig()
    for pb in a.pose.bones:
        pb.rotation_quaternion = (1, 0, 0, 0)
        pb.location = (0, 0, 0)

    for name, (bases, loop) in baked.items():
        act = bake_action(name, bases, loop)
        track = a.animation_data.nla_tracks.new()
        track.name = name
        strip = track.strips.new(name, 0, act)
        strip.name = name
        track.mute = False
    if export:
        export_glb()
    return list(baked)


def export_glb():
    a = arm()
    mesh = next(o for o in bpy.data.objects if o.name.startswith(MESH_PREFIX))
    for o in bpy.context.view_layer.objects:
        o.select_set(False)
    a.select_set(True)
    mesh.select_set(True)
    bpy.context.view_layer.objects.active = a
    bpy.ops.export_scene.gltf(
        filepath=GLB_OUT,
        export_format="GLB",
        use_selection=True,
        export_animations=True,
        export_animation_mode="NLA_TRACKS",
        export_force_sampling=True,
        export_frame_step=1,
        export_optimize_animation_size=True,
        export_anim_single_armature=True,
        export_def_bones=False,
        export_morph=False,
        export_skins=True,
        export_apply=False,
        export_yup=True,
    )
    return GLB_OUT


if __name__ == "__main__":
    build_all(export=True)
    bpy.ops.wm.save_mainfile()
