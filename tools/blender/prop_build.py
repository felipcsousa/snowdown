"""Shared bmesh builder for Snowdown's authored prop modules.

Home of the primitives every prop in tools/blender/ needs: sRGB conversion,
a named-palette material helper, 2D corner rounding, and Builder — which
accumulates parts per material into one bmesh, so a prop is one object with
one material slot per named material. Imported by lift_chair.py,
lift_station.py and snowcat.py.

The plumbing every source-GLB build shares lives here too: importing a
generated GLB as one clean mesh (import_gltf_source), reading its texture
back as pixels (texture_pixels, sample_texel), shrinking it through a
tempdir JPEG round trip (jpeg_roundtrip, shrink_texture_jpeg) and the
select-and-export tail (export_glb). That half is imported by build_staff.py,
build_buildings.py, build_pines.py and build_helicopter.py.

Deliberately free of any prop's dimensions: those stay in the prop module,
so this file is the only place to read for "how are props built" and the prop
module is the place to read for "how big is this thing".

  blender -b -P <prop module>   or   exec(open(<prop module>).read())
"""

import math
import os

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector


def srgb_to_linear(c):
    """sRGB → linear light, scalar or array of any shape (what glTF shaders
    and vertex colours want)."""
    c = np.asarray(c, dtype=np.float64)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def srgb(hex_):
    """Hex sRGB → linear RGBA."""
    return (*srgb_to_linear([((hex_ >> i) & 0xFF) / 255.0 for i in (16, 8, 0)]), 1.0)


def palette_materials(palette, existing=None):
    """Build/reuse one material per `name: (hex, roughness, metallic)`.

    `existing` reuses datablocks by name instead of creating new ones, so a
    prop can share the library's materials rather than shipping duplicates of
    the same colour.
    """
    mats = {}
    for name, (hex_, rough, metal) in palette.items():
        m = (existing or {}).get(name) or bpy.data.materials.get(name) or bpy.data.materials.new(name)
        m.use_nodes = True
        bsdf = m.node_tree.nodes["Principled BSDF"]
        bsdf.inputs["Base Color"].default_value = srgb(hex_)
        bsdf.inputs["Roughness"].default_value = rough
        bsdf.inputs["Metallic"].default_value = metal
        # the shader is what the GLB ships, but solid/workbench preview reads
        # the viewport colour, so set it too or the prop previews all grey
        m.diffuse_color = srgb(hex_)
        m.roughness = rough
        m.metallic = metal
        mats[name] = m
    return mats


def fillet(corners, radius, segs=7):
    """Round the corners of a closed 2D polygon and resample it.

    Each corner becomes the arc tangent to both of its edges. The tangent
    distance along an edge is radius/tan(angle/2), clamped to half of each
    edge so a tight corner cannot eat its neighbours.
    """
    n = len(corners)
    out = []
    for i in range(n):
        p = Vector(corners[i])
        to_prev = Vector(corners[(i - 1) % n]) - p
        to_next = Vector(corners[(i + 1) % n]) - p
        l1, l2 = to_prev.length, to_next.length
        e1, e2 = to_prev / l1, to_next / l2
        ang = math.acos(max(-1.0, min(1.0, e1.dot(e2))))  # interior angle
        if ang < 1e-4 or abs(ang - math.pi) < 1e-4:  # straight: nothing to round
            out.append((p.x, p.y))
            continue
        t = min(radius / math.tan(ang / 2), l1 * 0.49, l2 * 0.49)
        r = t * math.tan(ang / 2)  # the clamp above can shrink the radius
        centre = p + (e1 + e2).normalized() * (r / math.sin(ang / 2))
        a, b = p + e1 * t, p + e2 * t
        a0 = math.atan2(a.y - centre.y, a.x - centre.x)
        a1 = math.atan2(b.y - centre.y, b.x - centre.x)
        sweep_ = (a1 - a0 + math.pi) % math.tau - math.pi
        for k in range(segs + 1):
            th = a0 + sweep_ * k / segs
            out.append((centre.x + r * math.cos(th), centre.y + r * math.sin(th)))
    return out


def outward_normals(pts):
    """Per-point outward normal of a closed 2D polygon, as (a, b) in its plane.

    Used to stand grousers and teeth off a belt or blade surface: pick the
    perpendicular that points away from the polygon's centroid, which is right
    for both windings.
    """
    n = len(pts)
    cx = sum(p[0] for p in pts) / n
    cy = sum(p[1] for p in pts) / n
    out = []
    for i in range(n):
        a, b = pts[(i - 1) % n], pts[(i + 1) % n]
        ta, tb = b[0] - a[0], b[1] - a[1]
        length = math.hypot(ta, tb) or 1.0
        na, nb = tb / length, -ta / length
        if (pts[i][0] - cx) * na + (pts[i][1] - cy) * nb < 0:
            na, nb = -na, -nb
        out.append((na, nb))
    return out


class Builder:
    """Accumulates parts per material into one bmesh (one slot per material)."""

    def __init__(self, mats):
        self.bm = bmesh.new()
        self.mats = mats
        self.order = []

    def _tag(self, before, mat):
        if mat not in self.order:
            self.order.append(mat)
        idx = self.order.index(mat)
        for f in self.bm.faces:
            if f not in before:
                f.material_index = idx

    def loft(self, mat, build_fn):
        """Tag everything a callback adds to the bmesh with `mat`.

        For shapes no primitive covers — a plate bent along a plan arc, say,
        where the whole point is that consecutive stations share edges and
        there is no seam to hide behind overlapping boxes.
        """
        before = set(self.bm.faces)
        build_fn(self.bm)
        self._tag(before, mat)

    @staticmethod
    def _new_edges(verts):
        """Edges touching just the verts an op returned.

        Note the source of `verts`: it MUST be the op's return value. Holding
        `set(bm.verts)` from before the op and testing `v not in it` after is
        not safe — a bmesh op that grows the vert array reallocs it, which
        invalidates the wrappers captured earlier, and the membership test
        then reports existing verts as new. The blast radius is bad: lump()
        teleports every earlier vert into its own snowball, and box()'s bevel
        silently chews unrelated edges.
        """
        return list({e for v in verts for e in v.link_edges})

    def box(self, mat, center, size, rot=None, bevel=0.0):
        before = set(self.bm.faces)
        m = Matrix.Translation(Vector(center))
        if rot is not None:
            m = m @ rot
        m = m @ Matrix.Diagonal((*size, 1.0))
        new_verts = bmesh.ops.create_cube(self.bm, size=1.0, matrix=m)["verts"]
        if bevel > 0.0:
            bmesh.ops.bevel(self.bm, geom=self._new_edges(new_verts), offset=bevel, segments=2,
                            profile=0.5, affect="EDGES")
        self._tag(before, mat)

    def cyl(self, mat, a, b, radius, segs=8):
        a, b = Vector(a), Vector(b)
        d = b - a
        if d.length < 1e-9:
            return
        m = Matrix.Translation((a + b) / 2) @ d.to_track_quat("Z", "Y").to_matrix().to_4x4()
        before = set(self.bm.faces)
        bmesh.ops.create_cone(self.bm, cap_ends=True, segments=segs, radius1=radius,
                              radius2=radius, depth=d.length, matrix=m)
        self._tag(before, mat)

    def tube(self, mat, pts, radius, segs=8, closed=False):
        """Swept tube along a polyline, parallel-transported so it never twists.

        `radius` is one value or one per point — a hanger tapers on the way
        up. With segs=8 it reads as a faceted box section.
        """
        pts = [Vector(p) for p in pts]
        n = len(pts)
        if n < 2:
            return
        radii = [radius] * n if isinstance(radius, (int, float)) else list(radius)
        tans = []
        for i in range(n):
            if closed:
                t = pts[(i + 1) % n] - pts[(i - 1) % n]
            elif i == 0:
                t = pts[1] - pts[0]
            elif i == n - 1:
                t = pts[-1] - pts[-2]
            else:
                t = pts[i + 1] - pts[i - 1]
            tans.append(t.normalized() if t.length > 1e-9 else Vector((0, 0, 1)))

        up = Vector((0, 0, 1))
        if abs(tans[0].dot(up)) > 0.95:
            up = Vector((1, 0, 0))
        nrm = (up - tans[0] * up.dot(tans[0])).normalized()
        rings = []
        for i in range(n):
            if i > 0:
                nrm = nrm - tans[i] * nrm.dot(tans[i])
                if nrm.length < 1e-6:  # the path turned straight through "up"
                    nrm = Vector((0, 0, 1)) if abs(tans[i].z) < 0.9 else Vector((1, 0, 0))
                    nrm = nrm - tans[i] * nrm.dot(tans[i])
                nrm.normalize()
            binrm = tans[i].cross(nrm)
            rings.append([self.bm.verts.new(
                pts[i] + nrm * (math.cos(k / segs * math.tau) * radii[i])
                + binrm * (math.sin(k / segs * math.tau) * radii[i])) for k in range(segs)])

        before = set(self.bm.faces)
        for i in range(n if closed else n - 1):
            a, b = rings[i], rings[(i + 1) % n]
            for k in range(segs):
                k2 = (k + 1) % segs
                self.bm.faces.new((a[k], a[k2], b[k2], b[k]))
        if not closed:
            self.bm.faces.new(rings[0][::-1])
            self.bm.faces.new(rings[-1])
        self._tag(before, mat)

    def band(self, mat, outer, inner, x_center, x_half):
        """A closed belt: two equal-length 2D outlines (in the YZ plane)
        carried across X into one solid loop. Track belts, hose loops.

        Four faces per segment — the outer running surface, the inner
        surface, and the two side rims.
        """
        n = len(outer)
        if n != len(inner):
            raise ValueError("band outlines must have the same number of points")
        xm, xp = x_center - x_half, x_center + x_half
        verts = {}

        def v(x, p):
            key = (x, round(p[0], 6), round(p[1], 6))
            if key not in verts:
                verts[key] = self.bm.verts.new((x, p[0], p[1]))
            return verts[key]

        before = set(self.bm.faces)
        for i in range(n):
            j = (i + 1) % n
            oi, oj, ii, ij = outer[i], outer[j], inner[i], inner[j]
            self.bm.faces.new((v(xm, oi), v(xm, oj), v(xp, oj), v(xp, oi)))  # outer
            self.bm.faces.new((v(xm, ii), v(xp, ii), v(xp, ij), v(xm, ij)))  # inner
            self.bm.faces.new((v(xm, oi), v(xm, ii), v(xm, ij), v(xm, oj)))  # rim
            self.bm.faces.new((v(xp, oi), v(xp, oj), v(xp, ij), v(xp, ii)))  # rim
        self._tag(before, mat)

    def extrude_profile(self, mat, profile, center, half, bevel=0.0, bevel_segments=1, axis="X"):
        """A 2D profile swept along one axis into a solid.

        This is how a body reads as low-poly rather than as a box: a cab with
        a raked windscreen is one profile, not a cube with a flat face stuck on
        the front. `bevel` chamfers every edge of the new solid, which is what
        catches the light along the panel breaks the way faceted art does.

        `axis` picks the plane the profile lives in — "X" sweeps a (y, z)
        profile across X, "Y" sweeps an (x, z) profile along Y — and `center`
        / `half` place the sweep. `profile` is a closed simple polygon ordered
        consistently; `recalc_face_normals` sorts out the rest.
        """
        c0, c1 = center - half, center + half
        n = len(profile)
        made = {}

        def v(s, p):
            key = (s, round(p[0], 6), round(p[1], 6))
            if key not in made:
                coord = (c0, p[0], p[1]) if s < 0 else (c1, p[0], p[1])
                if axis == "Y":
                    coord = (p[0], c0, p[1]) if s < 0 else (p[0], c1, p[1])
                made[key] = self.bm.verts.new(coord)
            return made[key]

        def build(bm):
            for i in range(n):
                a, c = profile[i], profile[(i + 1) % n]
                bm.faces.new((v(-1, a), v(-1, c), v(1, c), v(1, a)))
            bm.faces.new([v(-1, p) for p in profile])
            bm.faces.new([v(1, p) for p in profile[::-1]])

        before = set(self.bm.faces)
        build(self.bm)
        if bevel > 0.0:
            # every vert here is new, so every edge touching one is ours
            bmesh.ops.bevel(self.bm, geom=self._new_edges(made.values()),
                            offset=bevel, segments=bevel_segments, profile=0.5, affect="EDGES")
        self._tag(before, mat)

    def lump(self, mat, center, size, subdivisions=1):
        """Snow blob: a low-poly sphere fitted to the `size` box.

        bmesh's icosphere does not put its vertices at `radius`, so the sphere
        is normalised against its own peak offset before being scaled — one
        factor for all three axes, so it stays a sphere. Raise
        `subdivisions` to 2 for drifts big enough to read as a smooth pile
        rather than a faceted chunk.
        """
        before = set(self.bm.faces)
        new_verts = bmesh.ops.create_icosphere(
            self.bm, subdivisions=subdivisions, radius=1.0, matrix=Matrix.Identity(4))["verts"]
        peak = max(max(abs(c) for c in v.co) for v in new_verts) or 1.0
        for v in new_verts:
            v.co = Vector(center) + Vector(
                (v.co.x * size[0] / (2 * peak), v.co.y * size[1] / (2 * peak), v.co.z * size[2] / (2 * peak))
            )
        self._tag(before, mat)

    def build(self, name):
        me = bpy.data.meshes.new(name)
        self.bm.normal_update()
        bmesh.ops.recalc_face_normals(self.bm, faces=self.bm.faces[:])
        self.bm.to_mesh(me)
        self.bm.free()
        ob = bpy.data.objects.new(name, me)
        bpy.context.scene.collection.objects.link(ob)
        for mat in self.order:
            me.materials.append(self.mats[mat])
        for p in me.polygons:
            p.use_smooth = False
        return ob


def parent_to(children, name, location=(0.0, 0.0, 0.0)):
    """Group meshes under one empty at `location` (board_rack's pattern)."""
    root = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(root)
    root.location = location
    for child in children:
        child.parent = root
    return root


# ---------------------------------------------------------------------------
# generated-source plumbing: the glTF round trip the build_* scripts share
# ---------------------------------------------------------------------------


def extents(points):
    """Bounding box of an iterable of points with .x/.y/.z, as (lo, hi)."""
    lo = Vector((min(p.x for p in points), min(p.y for p in points), min(p.z for p in points)))
    hi = Vector((max(p.x for p in points), max(p.y for p in points), max(p.z for p in points)))
    return lo, hi


def import_gltf_source(path, name=None, keep_world=False):
    """Import a generated GLB as ONE clean mesh: its meshes joined, unparented
    and location/rotation/scale applied, everything else it brought along
    removed.

    The image-to-3D sources ship a mesh (or a soup of them) under empties, so
    this is the first move of every build_* script. `keep_world` keeps the
    mesh where it stood when its parents are cleared; the default lets it
    jump by its parents' transform. `name` renames object and mesh.
    """
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    new = [o for o in bpy.data.objects if o not in before]
    meshes = [o for o in new if o.type == "MESH"]
    for o in bpy.context.view_layer.objects:
        o.select_set(o in meshes)
    bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1:
        bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    world = ob.matrix_world.copy()
    ob.parent = None
    if keep_world:
        ob.matrix_world = world
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    for o in new:
        # `o.name in bpy.data.objects` skips whatever join() already took.
        if o is not ob and o.name in bpy.data.objects:
            bpy.data.objects.remove(o, do_unlink=True)
    if name:
        ob.name = ob.data.name = name
    return ob


def texture_pixels(ob, size=None):
    """The object's first material's image texture as an (h, w, 4) float32
    array. `size` resamples the image first (the village atlas reads every
    building at its tile's size)."""
    img = next(n for n in ob.data.materials[0].node_tree.nodes if n.type == "TEX_IMAGE").image
    if size and tuple(img.size) != tuple(size):
        img.scale(*size)
    w, h = img.size
    px = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    return px.reshape(h, w, 4)


def sample_texel(px, u, v):
    """Nearest texel at (u, v) in [0, 1]², clamped to the image edges."""
    h, w = px.shape[:2]
    return px[min(h - 1, max(0, int(v * h))), min(w - 1, max(0, int(u * w)))]


def jpeg_roundtrip(img, name, quality, color_mode=None, view_transform=None):
    """Save a Blender image to a tempdir JPEG and hand back the packed copy.

    The scene's render image settings are borrowed for the save and put back
    after. `color_mode` and `view_transform` override the two settings that
    change what the bytes look like (the village atlas needs plain RGB with
    no tone curve; generated textures take the scene as it is).
    """
    settings = bpy.context.scene.render.image_settings
    view = bpy.context.scene.view_settings
    was = (settings.file_format, settings.quality, settings.color_mode, view.view_transform)
    settings.file_format, settings.quality = "JPEG", quality
    if color_mode:
        settings.color_mode = color_mode
    if view_transform:
        view.view_transform = view_transform
    path = os.path.join(bpy.app.tempdir, name + ".jpg")
    img.save_render(path)
    settings.file_format, settings.quality, settings.color_mode, view.view_transform = was
    out = bpy.data.images.load(path)
    out.name = name
    out.pack()
    return out


def shrink_texture_jpeg(ob, tex_px, quality, name):
    """The object's texture, shrunk to `tex_px` px and re-packed as JPEG.

    Swaps the image texture's image for the packed round trip and renames the
    material to `name` — what the GLB ships. The BSDF's roughness and
    metallic stay the caller's business (every build sets its own).
    """
    mat = ob.data.materials[0]
    tex = next(n for n in mat.node_tree.nodes if n.type == "TEX_IMAGE")
    img = tex.image
    if max(img.size) > tex_px:
        img.scale(tex_px, tex_px)
    tex.image = jpeg_roundtrip(img, name, quality)
    mat.name = name
    return mat


def export_glb(objects, path, **overrides):
    """Select `objects` and export them as one GLB at `path`.

    The builds share format, selection and the no-animations defaults;
    whatever else a build needs (vertex-colour-only pines, skinned staff,
    atlas JPEGs) passes through `overrides` verbatim.
    """
    for o in bpy.context.view_layer.objects:
        o.select_set(o in objects)
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        use_selection=True,
        export_animations=False,
        export_yup=True,
        **overrides,
    )
    return path
