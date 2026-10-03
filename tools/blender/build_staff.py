"""The characters with a face of their own: the PinePeak staff (the three
instructors and the heliski guide) and the player's rider.

Each is a character of their own — generated like the rider (concept art from
a render of the rider's T-pose, then image-to-3D; sources in
assets/characters/staff/*.glb, ~23k triangles and a painted texture each, more
than twice the rider) — and this script puts them on the rider's skeleton so
every clip of tools/blender/animate_rider.py plays on them unchanged:

  * the generated mesh is turned to face the way the rider does, scaled to
    the rider's arm span and stood on the rider's floor with its arms at the
    height of the rider's arms;
  * the rider's skin weights are carried over to it surface to surface;
    whatever sits on the head (face, hat, hair above the collar) is bound to
    the head bone alone, so a face never shears;
  * the texture is brought down to TEX px.

Exports public/assets/characters/staff.glb: the armature and one skinned mesh
per person (`staff_<look>`), no animations (they come from the rider's GLB).

The player's rider is made the same way (assets/characters/rider_hero.glb,
generated from four views so the pack on its back is modelled, not guessed)
and exported alone as public/assets/characters/rider-hero.glb: the player
wears it, while explorer-rigged.glb stays the crowd's body and the source of
every clip.

The crowd's own looks are made the same way (assets/characters/crowd/*.glb,
generated at the rider's triangle count, since dozens of them are on screen)
and exported together as public/assets/characters/crowd.glb, one skinned mesh
per look (`crowd_<look>`): the mountain is not peopled by one rider in eight
jackets.

    blender -b assets/characters/explorer_rigged.blend -P tools/blender/build_staff.py
"""

import os
import sys

import bpy
from mathutils import Matrix

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # sibling prop_build

from prop_build import (  # noqa: E402
    export_glb,
    extents,
    import_gltf_source,
    sample_texel,
    shrink_texture_jpeg,
    srgb_to_linear,
    texture_pixels,
)

ROOT = os.environ.get("SNOWDOWN_ROOT") or os.path.abspath(
    os.path.join(os.path.dirname(bpy.data.filepath), "..", "..")
)
SRC = os.path.join(ROOT, "assets", "characters", "staff")
GLB_OUT = os.path.join(ROOT, "public", "assets", "characters", "staff.glb")
HERO_SRC = os.path.join(ROOT, "assets", "characters", "rider_hero.glb")
HERO_OUT = os.path.join(ROOT, "public", "assets", "characters", "rider-hero.glb")
CROWD_SRC = os.path.join(ROOT, "assets", "characters", "crowd")
CROWD_OUT = os.path.join(ROOT, "public", "assets", "characters", "crowd.glb")
# look -> does a jacket hem hang over the thighs? (A one-piece suit has none:
# its legs must keep their leg weights.)
CROWD_LOOKS = {
    "beanie": True,
    "parka": True,
    "retro": False,
    "hoodie": True,
    "puffer": True,
    "trapper": False,
    "braids": True,
    "windbreaker": True,
}
# Dozens on screen, never close for long: half the staff's texture.
CROWD_TEX = 1024
MESH_PREFIX = "tripo_node_"
ARM_NAME = "Armature"
LOOKS = ("lia", "teo", "bento", "guide")
TEX = 2048
JPEG_QUALITY = 84

# Above this (rest pose, armature space) everything rides the head bone: the
# rider's collar ends here and the neck is hidden inside it.
HEAD_FROM_Z = 0.868
HEAD_BLEND = 0.030
# An arm, for measuring: this far out from the body's centre line.
ARM_FROM_X = 0.26
# The skinned export: the armature and its meshes, no bones pruned, nothing
# applied — the rider's clips drive it exactly as authored.
STAFF_EXPORT = dict(
    export_def_bones=False,
    export_morph=False,
    export_skins=True,
    export_apply=False,
    export_image_format="JPEG",
    export_jpeg_quality=JPEG_QUALITY,
)


def rider():
    return next(o for o in bpy.data.objects if o.name.startswith(MESH_PREFIX))


def world_verts(ob):
    m = ob.matrix_world
    return [m @ v.co for v in ob.data.vertices]


def arm_level(points, cx):
    arm = [p for p in points if abs(p.x - cx) > ARM_FROM_X]
    n = max(1, len(arm))
    return sum(p.z for p in arm) / n, sum(p.y for p in arm) / n


def import_look(look, path=None):
    return import_gltf_source(
        path or os.path.join(SRC, f"{look}.glb"),
        name=look if path else f"staff_{look}",
    )


def face_like_the_rider(ob):
    """Turns the mesh so its arms lie along X and it faces −Y."""
    pts = [v.co.copy() for v in ob.data.vertices]
    lo, hi = extents(pts)
    turn = Matrix.Identity(4)
    if hi.y - lo.y > hi.x - lo.x:
        turn = Matrix.Rotation(-1.5707963267948966, 4, "Z")
        ob.data.transform(turn)
        pts = [v.co.copy() for v in ob.data.vertices]
        lo, hi = extents(pts)
    # The boots give the front away: toes reach further from the ankles.
    height = hi.z - lo.z
    soles = [p.y for p in pts if p.z < lo.z + 0.04 * height]
    shins = [p.y for p in pts if lo.z + 0.12 * height < p.z < lo.z + 0.22 * height]
    if sum(soles) / len(soles) > sum(shins) / len(shins):
        ob.data.transform(Matrix.Rotation(3.141592653589793, 4, "Z"))


def fit_to_rider(ob, ref):
    """Same arm span, arms at the same height and depth, feet on the same floor."""
    ref_pts = world_verts(ref)
    r_lo, r_hi = extents(ref_pts)
    r_cx = (r_lo.x + r_hi.x) / 2
    r_arm_z, r_arm_y = arm_level(ref_pts, r_cx)

    lo, hi = extents([v.co for v in ob.data.vertices])
    s = (r_hi.x - r_lo.x) / (hi.x - lo.x)
    ob.data.transform(Matrix.Scale(s, 4))
    pts = [v.co.copy() for v in ob.data.vertices]
    lo, hi = extents(pts)
    cx = (lo.x + hi.x) / 2
    arm_z, arm_y = arm_level(pts, cx)
    ob.data.transform(Matrix.Translation((r_cx - cx, r_arm_y - arm_y, r_lo.z - lo.z)))
    # Arms and floor both: what is left over is taken up between the two,
    # stretching the figure a few percent rather than floating it or sinking it.
    arm_z += r_lo.z - lo.z
    stretch = (r_arm_z - r_lo.z) / (arm_z - r_lo.z)
    lift = Matrix.Translation((0, 0, r_lo.z)) @ Matrix.Diagonal((1, 1, stretch, 1)) @ Matrix.Translation((0, 0, -r_lo.z))
    ob.data.transform(lift)
    ob.data.update()
    return s, stretch


def jacket_vertices(ob):
    """Vertices painted as jacket (the saturated red of every uniform here),
    and the mean red of those texels in linear light."""
    me = ob.data
    px = texture_pixels(ob)
    uv = me.uv_layers.active.data
    found = set()
    reds = []
    for loop in me.loops:
        u, v = uv[loop.index].uv
        r, g, b, _ = sample_texel(px, u, v)
        if r > 1.7 * g and r > 1.7 * b and r > 0.16:
            found.add(loop.vertex_index)
            reds.append(float(srgb_to_linear(r)))
    return found, (sum(reds) / len(reds) if reds else 0.0)


# Where a garment's own colour is read (rest pose, armature space: the
# rider stands 1.0 tall): the belly, clear of chest stripes and pockets'
# shadows; and the band below the hips its hem can reach down into.
BELLY_Z = (0.57, 0.66)
BELLY_X = 0.12
HEM_Z = (0.36, 0.60)
GARMENT_TOLERANCE = 0.14


def garment_vertices(ob):
    """Vertices of the hem of whatever the look wears on its body: painted
    the colour of its belly, in the band a jacket hangs down into. The staff
    are told apart by their red; the crowd wears every colour."""
    me = ob.data
    px = texture_pixels(ob)
    uv = me.uv_layers.active.data
    texel = {}
    belly = []
    for loop in me.loops:
        co = me.vertices[loop.vertex_index].co
        if not (HEM_Z[0] < co.z < BELLY_Z[1]):
            continue
        u, v = uv[loop.index].uv
        rgb = sample_texel(px, u, v)[:3]
        texel[loop.vertex_index] = rgb
        if BELLY_Z[0] < co.z and abs(co.x) < BELLY_X:
            belly.append(rgb)
    if not belly:
        return set()
    belly.sort(key=sum)
    ref = belly[len(belly) // 2]
    return {
        i
        for i, rgb in texel.items()
        if me.vertices[i].co.z < HEM_Z[1]
        and sum((a - b) ** 2 for a, b in zip(rgb, ref)) ** 0.5 < GARMENT_TOLERANCE
    }


def keep_hem_off_the_legs(ob, jacket=None):
    """A jacket hangs from the hips. Its hem reaches down over the thighs,
    where the surface-to-surface transfer hands it leg weights — and a deep
    crouch then pulls it out into spikes. Jacket vertices give their leg
    weights to the pelvis instead."""
    if jacket is None:
        jacket, _ = jacket_vertices(ob)
    legs = {
        g.index
        for g in ob.vertex_groups
        if g.name[2:].startswith(("Thigh", "Calf", "Foot", "ToeBase")) and g.name[:2] in ("L_", "R_")
    }
    pelvis = ob.vertex_groups["Pelvis"]
    for v in ob.data.vertices:
        if v.index not in jacket:
            continue
        moved = sum(g.weight for g in v.groups if g.group in legs)
        if moved <= 0:
            continue
        for g in v.groups:
            if g.group in legs:
                g.weight = 0.0
        own = next((g.weight for g in v.groups if g.group == pelvis.index), 0.0)
        pelvis.add([v.index], own + moved, "REPLACE")


def take_weights(ob, ref, arm, hem="red"):
    """`hem`: how the jacket is told from the legs — "red" (the staff's
    uniform), "garment" (by the colour of the look's own belly) or None (no
    hem: a one-piece suit)."""
    for o in bpy.context.view_layer.objects:
        o.select_set(False)
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    for group in ref.vertex_groups:
        ob.vertex_groups.new(name=group.name)
    mod = ob.modifiers.new("weights", "DATA_TRANSFER")
    mod.object = ref
    mod.use_vert_data = True
    mod.data_types_verts = {"VGROUP_WEIGHTS"}
    mod.vert_mapping = "POLYINTERP_NEAREST"
    mod.layers_vgroup_select_src = "ALL"
    mod.layers_vgroup_select_dst = "NAME"
    bpy.ops.object.modifier_apply(modifier=mod.name)

    if hem == "red":
        keep_hem_off_the_legs(ob)
    elif hem == "garment":
        keep_hem_off_the_legs(ob, garment_vertices(ob))

    # The head is one rigid piece.
    head = ob.vertex_groups["Head"]
    for v in ob.data.vertices:
        k = (v.co.z - HEAD_FROM_Z) / HEAD_BLEND
        if k <= 0:
            continue
        k = min(1.0, k)
        for g in v.groups:
            if g.group != head.index:
                g.weight *= 1 - k
        head.add([v.index], k + (1 - k) * next((g.weight for g in v.groups if g.group == head.index), 0.0), "REPLACE")
    bpy.ops.object.vertex_group_limit_total(group_select_mode="ALL", limit=4)
    bpy.ops.object.vertex_group_normalize_all(group_select_mode="ALL", lock_active=False)

    ob.parent = arm
    skin = ob.modifiers.new("Armature", "ARMATURE")
    skin.object = arm
    for poly in ob.data.polygons:
        poly.use_smooth = True


def shrink_texture(ob, size=TEX):
    mat = shrink_texture_jpeg(ob, size, JPEG_QUALITY, ob.name)
    bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Roughness"].default_value = 0.85
    bsdf.inputs["Metallic"].default_value = 0.0


def rest_armature():
    arm = bpy.data.objects[ARM_NAME]
    if arm.animation_data:
        for track in list(arm.animation_data.nla_tracks):
            arm.animation_data.nla_tracks.remove(track)
        arm.animation_data.action = None
    for pb in arm.pose.bones:
        pb.rotation_mode = "QUATERNION"
        pb.rotation_quaternion = (1, 0, 0, 0)
        pb.location = (0, 0, 0)
    bpy.context.view_layer.update()
    return arm


def rig(look, path=None, name=None, hem="red", tex=TEX):
    """One generated character, on the rider's skeleton."""
    arm = rest_armature()
    ref = rider()
    ob = import_look(look, path)
    if name:
        ob.name = ob.data.name = name
    face_like_the_rider(ob)
    s, stretch = fit_to_rider(ob, ref)
    take_weights(ob, ref, arm, hem)
    _, red = jacket_vertices(ob)
    shrink_texture(ob, tex)
    tris = sum(len(p.vertices) - 2 for p in ob.data.polygons)
    print(f"build_staff: {ob.name} scale {s:.3f} stretch {stretch:.3f} tris {tris} jacket red {red:.3f}")
    return ob


def build(export=True, looks=LOOKS):
    arm = rest_armature()
    made = []
    for look in looks:
        if not os.path.exists(os.path.join(SRC, f"{look}.glb")):
            print(f"build_staff: no source for {look}, skipped")
            continue
        made.append(rig(look))
    if export and made:
        bpy.context.view_layer.objects.active = arm
        export_glb([arm, *made], GLB_OUT, **STAFF_EXPORT)
    return made


def build_crowd(export=True, looks=CROWD_LOOKS):
    arm = rest_armature()
    made = []
    for look, hem in looks.items():
        path = os.path.join(CROWD_SRC, f"{look}.glb")
        if not os.path.exists(path):
            print(f"build_staff: no source for crowd look {look}, skipped")
            continue
        made.append(rig(look, path, f"crowd_{look}", "garment" if hem else None, CROWD_TEX))
    if export and made:
        bpy.context.view_layer.objects.active = arm
        export_glb([arm, *made], CROWD_OUT, **STAFF_EXPORT)
    return made


def build_hero(export=True):
    if not os.path.exists(HERO_SRC):
        print("build_staff: no hero rider source, skipped")
        return None
    hero = rig("rider_hero", HERO_SRC)
    if export:
        arm = rest_armature()
        bpy.context.view_layer.objects.active = arm
        export_glb([arm, hero], HERO_OUT, **STAFF_EXPORT)
    return hero


if __name__ == "__main__":
    # `-- crowd` (or staff / hero) builds that one alone; nothing = all three.
    only = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    if not only or "staff" in only:
        build()
    if not only or "hero" in only:
        build_hero()
    if not only or "crowd" in only:
        build_crowd()
