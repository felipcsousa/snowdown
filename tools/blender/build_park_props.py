"""Generated race furniture -> public/assets/pinepeak/park-props.glb.

The start gate, the finish arch and the timing cabin are generated models
(concept art in assets/pinepeak/park/concept/*.png, image-to-3D like the
village buildings), brought to the flat-shaded, vertex-coloured look of the
library by the same steps as the ambient props (import_ai_props.py: scale,
bake the texture into per-face colours, decimate, quantise to a palette).

    PARKX_GATE   start gate: two timber towers and the banner between them
    PARKX_ARCH   inflatable finish arch
    PARKX_HUT    timing cabin

The gate and the arch carry a blank banner. The game writes on it: each gets
a FACE quad (`<name>_FACE`, with UVs) laid just in front of its banner, where
this script finds it by colour. The runtime (parkProps.ts) swaps these in for
the park library's START_GATE / FINISH_ARCH frames and for the box-built
timing cabins; without this GLB the old ones stay.

The sources are ~40 MB each and are not in the repo: point --src at the
folder holding gate.glb, arch.glb and hut.glb. (Generated on 2026-10-03 with
Tripo H3.1 image-to-3D from the concept art; the jobs stay in the Higgsfield
account that made them: gate 48224617-54f7-4c0f-adaf-9b7fea66f815, arch
4e5f71d4-ddad-4396-86f6-fb3926923544, hut 39ef65ae-1680-406d-88cc-2f20a05d5576.)

    blender -b --factory-startup -P tools/blender/build_park_props.py -- --src <dir>
"""

import math
import os
import sys

import bmesh
import bpy
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import import_ai_props as props  # noqa: E402

REPO = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
GLB_OUT = os.path.join(REPO, "public", "assets", "pinepeak", "park-props.glb")

# name -> source, size rule, palette size, yaw (deg about Z: the front ends
# up on -Y, the long side of the gate and the arch along X), triangle target.
#   banner: (width share, height share) of the banner the FACE covers.
#   span: (a, d) — the middle |x| < a is the banner alone: it is stretched so
#     that everything outside it (the towers) moves d metres outward. The
#     generated gate stands its towers 8 m apart; the riders coming off the
#     lift cross the gate line further out than that, where the old gate had
#     thin posts. Only the flat banner takes the stretch, never a tower.
PROPS = {
    "PARKX_GATE": dict(src="gate", size=("long", 16.6), colors=12, yaw=0, tris=4500, banner=(0.69, 0.8), span=(4.0, 2.5)),
    "PARKX_ARCH": dict(src="arch", size=("long", 17.2), colors=8, yaw=0, tris=3200, banner=(0.92, 0.7)),
    # The hut is generated front-to-+X (its counter window): a quarter turn back.
    "PARKX_HUT": dict(src="hut", size=("z", 3.3), colors=14, yaw=-90, tris=2600, banner=None),
}
# The FACE stands this far in front of the banner (m): clear of its facets.
FACE_GAP = 0.05


def weld(ob):
    """The image-to-3D meshes come split along every UV seam: a collapse
    then tears them open into shards. Their corners are welded first (the
    colours are already sampled per face by then, so the UVs can go)."""
    lo, hi = props.bounds(ob)
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=float(max(hi - lo)) * 2e-4)
    bm.to_mesh(ob.data)
    bm.free()


_decimate = props.decimate


def welded_decimate(ob, target):
    weld(ob)
    return _decimate(ob, target)


props.decimate = welded_decimate


def widen(ob, a, d):
    """Moves what stands beyond |x| = a outward by d, stretching the middle."""
    k = (a + d) / a
    for v in ob.data.vertices:
        x = v.co.x
        v.co.x = x * k if abs(x) < a else x + math.copysign(d, x)
    ob.data.update()
    bpy.context.view_layer.update()  # the bounds are read again below


def long_side_on_x(path):
    """Yaw (deg) that lays the source's long horizontal side along X."""
    ob = props.import_glb(path)
    lo, hi = props.bounds(ob)
    bpy.data.objects.remove(ob)
    return 90 if (hi[1] - lo[1]) > (hi[0] - lo[0]) else 0


def face_colours(ob):
    """Linear RGB of every face (the flat colour its corners share)."""
    layer = ob.data.color_attributes.active_color
    out = np.zeros((len(ob.data.polygons), 3))
    for poly in ob.data.polygons:
        c = layer.data[poly.loop_start].color
        out[poly.index] = (c[0], c[1], c[2])
    return out


def banner_box(ob):
    """Bounds (x0, x1, z0, z1) and front y of the blank banner: the dark blue
    faces looking -Y in the middle of the model, area-weighted so a stray
    facet of the same blue elsewhere does not stretch the box."""
    colours = face_colours(ob)
    lo, hi = props.bounds(ob)
    xs, zs, ys, ws = [], [], [], []
    for poly in ob.data.polygons:
        r, g, b = colours[poly.index]
        blue = b > 1.6 * r and b > 1.15 * g and b < 0.25
        if not blue or poly.normal.y > -0.7:
            continue
        c = poly.center
        # The banner hangs in the upper middle; the arch's legs wear the
        # same blue lower down.
        if abs(c.x) > 0.3 * (hi[0] - lo[0]) or c.z < lo[2] + 0.5 * (hi[2] - lo[2]):
            continue
        xs.append(c.x)
        zs.append(c.z)
        ys.append(c.y)
        ws.append(poly.area)
    if not xs:
        return None
    xs, zs, ys, ws = map(np.array, (xs, zs, ys, ws))
    order = np.argsort(zs)
    cum = np.cumsum(ws[order]) / ws.sum()
    z0, z1 = zs[order][np.searchsorted(cum, 0.03)], zs[order][np.searchsorted(cum, 0.97)]
    order = np.argsort(xs)
    cum = np.cumsum(ws[order]) / ws.sum()
    x0, x1 = xs[order][np.searchsorted(cum, 0.02)], xs[order][np.searchsorted(cum, 0.98)]
    return float(x0), float(x1), float(z0), float(z1), float(np.percentile(ys, 5))


def face_plane(name, box, share):
    """A quad with UVs in front of the banner, covering `share` of it."""
    x0, x1, z0, z1, y = box
    cx, cz = (x0 + x1) / 2, (z0 + z1) / 2
    w, h = (x1 - x0) * share[0], (z1 - z0) * share[1]
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    corners = [(-1, -1, 0, 0), (1, -1, 1, 0), (1, 1, 1, 1), (-1, 1, 0, 1)]
    verts = [bm.verts.new((cx + sx * w / 2, y - FACE_GAP, cz + sz * h / 2)) for sx, sz, _, _ in corners]
    face = bm.faces.new(verts)
    for loop, (_, _, u, v) in zip(face.loops, corners):
        loop[uv].uv = (u, v)
    bm.normal_update()
    if face.normal.y > 0:
        bmesh.ops.reverse_faces(bm, faces=[face])
    bm.to_mesh(me)
    bm.free()
    mat = bpy.data.materials.new("FACE")
    me.materials.append(mat)
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    print(f"[park] {name}: {w:.2f} x {h:.2f} m at x {cx:.2f} z {cz:.2f} y {y - FACE_GAP:.2f}")
    return ob


def build(src_dir):
    props.clear_scene()
    objs = []
    for name, spec in PROPS.items():
        path = os.path.join(src_dir, spec["src"] + ".glb")
        if not os.path.exists(path):
            print(f"[park] {name}: {path} missing, skipped")
            continue
        spec = dict(spec)
        if spec["banner"]:
            spec["yaw"] = long_side_on_x(path)
        ob = props.process(name, spec, src_dir)
        if spec.get("span"):
            widen(ob, *spec["span"])
        objs.append(ob)
        if spec["banner"]:
            box = banner_box(ob)
            if box is None:
                print(f"[park] {name}: no banner found, no FACE")
            else:
                objs.append(face_plane(f"{name}_FACE", box, spec["banner"]))
        lo, hi = props.bounds(ob)
        print(f"[park] {name}: x {lo[0]:.2f}..{hi[0]:.2f} y {lo[1]:.2f}..{hi[1]:.2f} z {lo[2]:.2f}..{hi[2]:.2f}")
    return objs


def export(objs, out):
    os.makedirs(os.path.dirname(out), exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    for ob in objs:
        ob.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=out,
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_animations=False,
        export_vertex_color="ACTIVE",
        export_normals=False,
        export_texcoords=True,
        export_yup=True,
        export_image_format="NONE",
    )
    props.shrink_colours(out)
    print(f"[park] wrote {out} ({os.path.getsize(out) / 1024:.0f} KB)")


if __name__ == "__main__":
    src = props.arg("--src")
    if not src:
        raise SystemExit("usage: blender -b --factory-startup -P build_park_props.py -- --src <dir>")
    made = build(src)
    if made:
        export(made, props.arg("--out", GLB_OUT))
