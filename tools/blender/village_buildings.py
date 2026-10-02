"""PinePeak village building types (imported by build_pinepeak_library.py).

Six architectural types, each a root object named BLD_<TYPE> with its origin
at the ground centre and its FRONT facing −Y (glTF: +Z — the runtime turns
it to face the plaza). Parts use named materials so the runtime can repaint
each building from a palette:

  V_WOOD  V_PLASTER  V_STONE  V_SNOW  V_FASCIA  V_TRIM
  V_SHUTTER  V_AWNING  V_AWNING2  V_SIGN  V_GLASS (lit windows)

Nominal footprints/heights live in NOMINAL (mirrored in
src/render/mountain/pinepeak/pinepeakVillageTypes.ts — keep in sync).
"""

import math
import json
import os

import bmesh
import bpy
from mathutils import Matrix, Vector

COLLISIONS = {}

# The authored contact mesh is a BUDGET, not a copy of the art: walls, roofs,
# decks, canopies, stoops and chimneys keep their physical silhouettes; rails,
# sills, shutters and other joinery the wall behind them already blocks do not.
CONTACT_TRIANGLE_BUDGET = 480

# Visual materials that are pure decoration for contact purposes: joinery
# the wall behind already blocks, and fabric (awnings) a rider ploughs
# through — a grounded capsule never reaches them, and an inclined sheet at
# head height only deflects fast riders INTO the wall below it.
JOINERY_MATS = ("V_GLASS", "V_TRIM", "V_SHUTTER", "V_SIGN", "V_FASCIA", "V_AWNING", "V_AWNING2")
# Faces smaller than this belong to joinery, not to a wall or a roof plane.
REFERENCE_FACE_AREA = 1.5

NOMINAL = {
    "CHALET": (10.0, 8.0),
    "LCHALET": (12.0, 9.0),
    "HOTEL": (16.0, 11.0),
    "SHOP": (10.0, 8.0),
    "AFRAME": (9.0, 10.0),
    "STONEHOUSE": (9.0, 9.0),
}

PALETTE = {
    "V_WOOD": 0x7B4A2B,
    "V_PLASTER": 0xEDE6DA,
    "V_STONE": 0x8D8F96,
    "V_SNOW": 0xF3F7FC,
    "V_FASCIA": 0x3C2A1F,
    "V_DOOR": 0x4A3020,
    "V_TRIM": 0xE9DCC6,
    "V_SHUTTER": 0x2F6B3F,
    "V_AWNING": 0xD8382B,
    "V_AWNING2": 0xF4EFE6,
    "V_SIGN": 0x2A2E35,
    "V_GLASS": 0xFFD79A,
}


def _srgb(hex_):
    out = []
    for i in (16, 8, 0):
        c = ((hex_ >> i) & 0xFF) / 255.0
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return (*out, 1.0)


def materials():
    mats = {}
    for name, hex_ in PALETTE.items():
        m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
        m.use_nodes = True
        bsdf = m.node_tree.nodes["Principled BSDF"]
        bsdf.inputs["Base Color"].default_value = _srgb(hex_)
        bsdf.inputs["Roughness"].default_value = 0.4 if name == "V_GLASS" else 0.85
        if name == "V_GLASS":
            bsdf.inputs["Emission Color"].default_value = _srgb(0xFFA640)
            bsdf.inputs["Emission Strength"].default_value = 0.9
        mats[name] = m
    return mats


def _contact_box(mat, sx, sy, sz):
    """A box earns a contact copy when it blocks a rider-scale volume:
    walls, plinths, decks, canopies, stoops, chimneys, dormers — sorted
    (thinnest, middle, longest) each clear their bar. Rails and sills are
    thin AND narrow; door leaves are thin; corbels and louvers are small.
    Snow boxes (sills, caps) are decoration; roof snow reaches the contact
    mesh through its hull, not its boxes.
    """
    if mat not in ("V_WOOD", "V_STONE", "V_PLASTER", "V_DOOR", "V_FASCIA"):
        return False
    a, b, c = sorted((sx, sy, sz))
    return a >= 0.12 and b >= 0.30 and c >= 0.90


def _validate_contacts(name, visual, order, collision):
    """Rays a snowboarder could ride or land along must meet the contact
    mesh within tolerance of the visual surface: horizontal approaches at
    body and deck heights from every side, and landings straight down across
    the footprint. Joinery (frames, rails, sills) and small faces are not
    part of the reference — the wall behind them already is."""
    from mathutils.bvhtree import BVHTree

    visual.faces.ensure_lookup_table()
    collision.faces.ensure_lookup_table()
    visual_faces = set(
        f.index for f in visual.faces
        if order[f.material_index] not in JOINERY_MATS
        and f.calc_area() >= REFERENCE_FACE_AREA)
    vis = BVHTree.FromBMesh(visual)
    con = BVHTree.FromBMesh(collision)

    def cast(tree, origin, direction, distance):
        """(face index, distance along the ray) or None."""
        res = tree.ray_cast(origin, direction, distance)
        if res is None or res[0] is None or res[2] is None:
            return None
        return (res[2], res[3] if len(res) > 3 else (origin - res[0]).length)

    def compare(kind, origin, direction, distance, failures):
        hit = cast(vis, origin, direction, distance)
        if hit is None or hit[0] not in visual_faces:
            return 0
        contact = cast(con, origin, direction, distance)
        ok = contact is not None and hit[1] - 0.45 <= contact[1] <= hit[1] + 0.60
        if not ok:
            failures.append(
                f"{kind} from ({origin.x:.1f}, {origin.y:.1f}, {origin.z:.1f}) "
                f"dir ({direction.x:.1f}, {direction.y:.1f}, {direction.z:.1f}): "
                f"art at {hit[1]:.2f} m, contact "
                f"{'MISSING' if contact is None else f'at {contact[1]:.2f} m'}")
        return 1

    lo = Vector((min(v.co.x for v in visual.verts),
                 min(v.co.y for v in visual.verts),
                 min(v.co.z for v in visual.verts)))
    hi = Vector((max(v.co.x for v in visual.verts),
                 max(v.co.y for v in visual.verts),
                 max(v.co.z for v in visual.verts)))
    centre = (lo + hi) / 2
    failures = []
    checked = 0
    reach = max(hi.x - lo.x, hi.y - lo.y) * 0.75 + 6.0
    for i in range(16):
        a = i * math.pi / 8
        d = Vector((math.cos(a), math.sin(a), 0.0))
        for h in (0.5, 1.2, 1.9, 3.0, 4.5):
            if h > hi.z:
                continue
            origin = Vector((centre.x - d.x * reach, centre.y - d.y * reach, h))
            checked += compare("approach", origin, d, reach * 1.3, failures)
    down = Vector((0.0, 0.0, -1.0))
    top = hi.z + 6.0
    x = lo.x + 0.45
    while x < hi.x:
        y = lo.y + 0.45
        while y < hi.y:
            checked += compare("landing", Vector((x, y, top)), down, top - lo.z + 8.0, failures)
            y += 0.9
        x += 0.9
    if failures:
        raise ValueError(
            f"{name}: contact mesh misses reachable art ({len(failures)} of "
            f"{checked} rays) —\n  " + "\n  ".join(failures[:10]))
    print(f"{name}: {checked} approach/landing rays blocked within tolerance")


class Builder:
    """Accumulates parts per material into one bmesh (one slot per material).

    Two meshes come out: the detailed art (`bm`) and, alongside it, a small
    contact mesh (`collision`) with the solids a snowboarder can actually
    reach — walls, roofs, decks, canopies, stoops, chimneys. The contact
    silhouette is authored here once, with the art, so the two can never
    drift apart.
    """

    def __init__(self, mats):
        self.bm = bmesh.new()
        self.mats = mats
        self.order = []
        self.collision = bmesh.new()
        self.name = None

    def _tag(self, before, mat):
        if mat not in self.order:
            self.order.append(mat)
        idx = self.order.index(mat)
        for f in self.bm.faces:
            if f not in before:
                f.material_index = idx

    def contact_matrix(self, m):
        """An explicit contact solid (a whole awning slope, a deck…)."""
        bmesh.ops.create_cube(self.collision, size=1.0, matrix=m)

    def box(self, mat, cx, cy, cz, sx, sy, sz, rz=0.0):
        before = set(self.bm.faces)
        m = Matrix.Translation((cx, cy, cz)) @ Matrix.Rotation(rz, 4, "Z") @ Matrix.Diagonal((sx, sy, sz, 1.0))
        new = bmesh.ops.create_cube(self.bm, size=1.0, matrix=m)["verts"]
        # Structural solids, with the same origin and dimensions as the art:
        # a box earns a contact copy when it is a rider-scale solid — thin
        # or small joinery (rails, sills, corbels, leaves) is carried by the
        # wall behind it.
        if _contact_box(mat, sx, sy, sz):
            self.contact_matrix(m)
        # Small joinery catches highlights; primary wall masses stay inexpensive.
        if min(sx, sy, sz) >= 0.09 and max(sx, sy, sz) < 6:
            edges = list({e for v in new for e in v.link_edges})
            bmesh.ops.bevel(self.bm, geom=edges, offset=min(.025, min(sx,sy,sz)*.12),
                            segments=1, affect="EDGES")
        self._tag(before, mat)

    def hull(self, mat, points, contact=None):
        part = bmesh.new()
        verts = [part.verts.new(p) for p in points]
        res = bmesh.ops.convex_hull(part, input=verts)
        bmesh.ops.delete(part, geom=list(res["geom_interior"]), context="VERTS")
        part.normal_update()
        if contact is None:
            contact = mat in ("V_SNOW", "V_WOOD", "V_PLASTER", "V_STONE")
        if contact:
            # The contact copy is the RAW silhouette — a couple of triangles
            # per face, not the sculpted snow — biased up so the sculpted
            # surface settles around it instead of the rider sinking through
            # its crests.
            lift = {v: v.co + Vector((0, 0, 0.12)) if v.normal.z > 0.15 else v.co
                    for v in part.verts}
            copy = {v: self.collision.verts.new(lift[v]) for v in part.verts}
            for face in part.faces:
                self.collision.faces.new([copy[v] for v in face.verts])
        if mat == "V_SNOW":
            # Rounded, uneven settled snow, instead of two white roof plates.
            bmesh.ops.bevel(part, geom=list(part.edges), offset=.10,
                            segments=3, affect="EDGES")
            long_edges = [e for e in part.edges if e.calc_length() > 1.4]
            bmesh.ops.subdivide_edges(part, edges=long_edges, cuts=5, use_grid_fill=True)
            part.normal_update()
            for v in part.verts:
                if v.normal.z > .15:
                    x,y,z = v.co
                    v.co.z += .16*math.sin(x*.53+y*.38) + .08*math.cos(y*.61)
            part.normal_update()
        before = set(self.bm.faces)
        copy = {v: self.bm.verts.new(v.co) for v in part.verts}
        for face in part.faces:
            self.bm.faces.new([copy[v] for v in face.verts])
        part.free()
        self._tag(before, mat)

    def ring(self, mat, cx, cy, cz, w, h, t, depth, rz=0.0):
        """A picture frame standing `depth` proud of the wall: one 16-vertex
        solid with a hole in the middle, `rz` radians about Z.

        The window frames are the most repeated part of these types, so they
        are a single solid rather than four rails that overlap at the corners.

        The rotation is about the ring's OWN centre, never about the origin:
        a frame turned to serve a side wall has to stay on that wall, and
        rotating its absolute position would fling it across the building.
        """
        before = set(self.bm.faces)
        R = Matrix.Rotation(rz, 3, "Z")
        centre = Vector((cx, cy, cz))
        hw, hh = w / 2 + t, h / 2 + t
        iw, ih = w / 2, h / 2
        d0, d1 = -depth / 2, depth / 2
        outer = [(-hw, -hh), (hw, -hh), (hw, hh), (-hw, hh)]
        inner = [(-iw, -ih), (iw, -ih), (iw, ih), (-iw, ih)]
        rings = [[self.bm.verts.new(centre + R @ Vector((u, d, v))) for u, v in loop]
                 for loop, d in ((outer, d0), (outer, d1), (inner, d0), (inner, d1))]
        # a frame that drifts off its wall plane is the one bug here is silent
        # about, so it fails the build instead of shipping. The whole solid's
        # centroid must land on the centre it was asked for; its own front and
        # back faces sit `depth` apart, which is the point of a frame.
        all_verts = [v.co for ring in rings for v in ring]
        mid = sum(all_verts, Vector()) / len(all_verts)
        if (mid - centre).length > 1e-3:  # 1 mm: float noise, far under the ~0.5 m this bug threw
            raise ValueError(
                f"ring at ({cx:.2f}, {cy:.2f}, {cz:.2f}) rz={rz:.3f} landed at "
                f"({mid.x:.2f}, {mid.y:.2f}, {mid.z:.2f}) — it left the wall")
        of, ob, if_, ib = rings
        for i in range(4):
            j = (i + 1) % 4
            self.bm.faces.new((of[i], of[j], if_[j], if_[i]))  # back face
            self.bm.faces.new((ob[j], ob[i], ib[i], ib[j]))  # front face
            self.bm.faces.new((of[j], of[i], ob[i], ob[j]))  # outer rim
            self.bm.faces.new((if_[i], if_[j], ib[j], ib[i]))  # inner reveal
        self._tag(before, mat)

    def build(self, name):
        self.name = name
        me = bpy.data.meshes.new(name)
        self.bm.normal_update()
        bmesh.ops.recalc_face_normals(self.bm, faces=self.bm.faces[:])
        self.collision.normal_update()
        bmesh.ops.recalc_face_normals(self.collision, faces=list(self.collision.faces))
        # The contact mesh is validated against the art it must stand in for
        # BEFORE it ships: every rider-reachable visual surface needs a contact
        # face within tolerance of it.
        _validate_contacts(name, self.bm, self.order, self.collision)
        triangles = len(self.collision.faces)
        if triangles > CONTACT_TRIANGLE_BUDGET:
            raise ValueError(
                f"{name}: contact mesh is {triangles} triangles, over the "
                f"{CONTACT_TRIANGLE_BUDGET}-triangle budget — the detail belongs "
                f"to the art, not to the physics")
        self.bm.to_mesh(me)
        self.bm.free()
        ob = bpy.data.objects.new(name, me)
        bpy.context.scene.collection.objects.link(ob)
        for mat in self.order:
            me.materials.append(self.mats[mat])
        for p in me.polygons:
            p.use_smooth = self.order[p.material_index] == "V_SNOW"
        bmesh.ops.triangulate(self.collision, faces=list(self.collision.faces))
        self.collision.verts.ensure_lookup_table()
        self.collision.verts.index_update()
        # Blender Z-up -> glTF Y-up: (x,z,-y).
        COLLISIONS[name.removeprefix('BLD_')] = {
            'positions': [round(float(q), 4) for v in self.collision.verts for q in (v.co.x, v.co.z, -v.co.y)],
            'indices': [v.index for f in self.collision.faces for v in f.verts],
        }
        self.collision.free()
        print(f"{name}: {triangles} contact triangles")
        return ob


# ---------------------------------------------------------------------------
# reusable pieces (front = −Y)
# ---------------------------------------------------------------------------


def gable_roof(b, w, d, eave_z, rise, overhang=1.0, ridge_along_y=True, snow=0.55):
    """Two snow-loaded slabs + fascia; ridge along Y (gable faces front) or X.

    A fascia board runs the length of each eave below the snow, so the roof
    has a visible thickness at the edge instead of stopping in a paper edge.
    """
    if ridge_along_y:
        hw, hd = w / 2 + overhang, d / 2 + overhang
        # wall gable triangles (front/back) in the wall material handled by caller
        for side in (-1, 1):
            p0 = (0, -hd, eave_z + rise)
            p1 = (0, hd, eave_z + rise)
            p2 = (side * hw, hd, eave_z - overhang * rise / (w / 2))
            p3 = (side * hw, -hd, eave_z - overhang * rise / (w / 2))
            lift = Vector((0, 0, snow))
            b.hull("V_SNOW", [Vector(p) for p in (p0, p1, p2, p3)] + [Vector(p) + lift for p in (p0, p1, p2, p3)])
            drop = Vector((0, 0, -0.22))
            b.hull("V_FASCIA", [Vector(p) for p in (p0, p1, p2, p3)] + [Vector(p) + drop for p in (p0, p1, p2, p3)])
            b.box("V_FASCIA", side * hw, 0, eave_z - overhang * rise / (w / 2) - 0.12, 0.2, hd * 2, 0.38)
    else:
        hw, hd = w / 2 + overhang, d / 2 + overhang
        for side in (-1, 1):
            p0 = (-hw, 0, eave_z + rise)
            p1 = (hw, 0, eave_z + rise)
            p2 = (hw, side * hd, eave_z - overhang * rise / (d / 2))
            p3 = (-hw, side * hd, eave_z - overhang * rise / (d / 2))
            lift = Vector((0, 0, snow))
            b.hull("V_SNOW", [Vector(p) for p in (p0, p1, p2, p3)] + [Vector(p) + lift for p in (p0, p1, p2, p3)])
            drop = Vector((0, 0, -0.22))
            b.hull("V_FASCIA", [Vector(p) for p in (p0, p1, p2, p3)] + [Vector(p) + drop for p in (p0, p1, p2, p3)])
            b.box("V_FASCIA", 0, side * hd, eave_z - overhang * rise / (d / 2) - 0.12, hw * 2, 0.2, 0.38)


def gable_wall(b, mat, w, d, eave_z, rise, ridge_along_y=True):
    if ridge_along_y:
        pts = []
        for y in (-d / 2, d / 2):
            pts += [Vector((-w / 2, y, eave_z)), Vector((w / 2, y, eave_z)), Vector((0, y, eave_z + rise))]
    else:
        pts = []
        for x in (-w / 2, w / 2):
            pts += [Vector((x, -d / 2, eave_z)), Vector((x, d / 2, eave_z)), Vector((x, 0, eave_z + rise))]
    b.hull(mat, pts)


def window(b, x, y_face, z, w=1.1, h=1.3, shutters=True, front=True):
    """A window on a wall facing −Y (front=True) or +Y.

    The glass alone is just a rectangle; what makes a window read as a window
    at forty metres is the dark reveal around it. So the glass sits back inside
    the wall and a 7 cm frame stands 14 cm proud of it, split by a cross
    mullion. Shutters flank it on the types that want them.
    """
    s = -1 if front else 1
    yf = y_face + s * 0.07  # the frame plane, standing proud of the render
    b.box("V_GLASS", x, y_face + s * 0.02, z, w, 0.1, h)
    b.ring("V_FASCIA", x, yf, z, w, h, 0.07, 0.14)
    b.box("V_TRIM", x, yf + s * 0.015, z, 0.06, 0.12, h)  # mullions
    b.box("V_TRIM", x, yf + s * 0.015, z, w, 0.12, 0.06)
    # Projecting sill and a thin snow lip separate the window from the wall.
    b.box("V_TRIM", x, y_face + s * .16, z-h/2-.11, w+.32, .34, .12)
    b.box("V_SNOW", x, y_face + s * .18, z-h/2-.035, w+.26, .30, .035)
    if shutters:
        for side in (-1, 1):
            sx = x + side * (w / 2 + 0.36)
            b.box("V_SHUTTER", sx, y_face + s * .05, z, .58, .09, h+.14)
            for k in range(6):
                b.box("V_FASCIA", sx, y_face+s*.102, z-h*.38+k*h*.15, .44,.018,.022)
            for dz in (-h*.38,h*.38):
                b.box("V_TRIM", sx,y_face+s*.115,z+dz,.48,.025,.045)


def side_window(b, x_face, y, z, w=1.1, h=1.3):
    """The same reveal and mullions on a wall facing ±X."""
    s = 1 if x_face > 0 else -1
    b.box("V_GLASS", x_face + s * 0.02, y, z, 0.1, w, h)
    b.ring("V_FASCIA", x_face + s * 0.07, y, z, w, h, 0.07, 0.14, rz=s * math.pi / 2)
    b.box("V_TRIM", x_face + s * 0.085, y, z, 0.12, 0.06, h)
    b.box("V_TRIM", x_face + s * 0.085, y, z, 0.12, w, 0.06)


def door(b, x, y_face, z0, w=1.2, h=2.1, canopy=True, step=0.3):
    """A front door: dark-timber leaf, a low stone stoop and a small canopy.

    V_DOOR rather than V_FASCIA: a door in the shade of its own canopy crushes
    V_FASCIA to a black hole, and a black hole is not a door. The leaf carries
    a pair of V_TRIM panels and a handle so it reads as joinery.

    The stoop stays inside the building's own footprint (a collider edge), so
    it reads as a step up out of the snow rather than a wall you can walk
    through; the canopy is above head height and may overhang.
    """
    b.box("V_DOOR", x, y_face - 0.05, z0 + h / 2, w, 0.1, h)  # leaf
    for f in (0.28, 0.68):  # two raised panels
        b.box("V_WOOD", x, y_face - 0.09, z0 + h * f, w * 0.66, 0.06, h * 0.28)
    b.box("V_TRIM", x + w * 0.34, y_face - 0.11, z0 + h * 0.46, 0.09, 0.07, 0.09)  # handle
    b.box("V_TRIM", x, y_face - 0.09, z0 + h * 0.88, w * 0.86, 0.06, 0.09)  # lintel band
    b.box("V_STONE", x, y_face - step / 2, z0 + 0.08, w + 0.5, step, 0.16)  # stoop
    if canopy:
        b.box("V_DOOR", x, y_face - 0.45, z0 + h + 0.2, w + 0.9, 0.9, 0.13)
        b.box("V_SNOW", x, y_face - 0.45, z0 + h + 0.31, w + 0.9, 0.9, 0.09)
        for side in (-1, 1):  # stays back to the wall
            b.box("V_WOOD", x + side * (w / 2 + 0.32), y_face - 0.82, z0 + h + 0.02, 0.09, 0.09, 0.44)


def balcony(b, w, y_face, z, depth=1.3):
    b.box("V_DOOR", 0, y_face - depth / 2, z, w, depth, 0.22)
    rail_y = y_face-depth+.05
    b.box("V_FASCIA",0,rail_y,z+.99,w+.12,.16,.12)
    b.box("V_WOOD",0,rail_y,z+.18,w,.10,.10)
    count = max(2,int(w/.38))
    for i in range(count+1):
        x = -w/2+i*w/count
        b.box("V_WOOD",x,rail_y,z+.56,.10,.10,.78)
    for side in (-1,1):
        b.box("V_FASCIA",side*w/2,y_face-depth/2,z+.99,.12,depth,.12)
        for k in range(1,4):
            b.box("V_WOOD",side*w/2,y_face-k*depth/4,z+.56,.10,.10,.78)


def chimney(b, x, y, z0, h):
    b.box("V_STONE", x, y, z0 + h / 2, 0.9, 0.9, h)
    b.box("V_SNOW", x, y, z0 + h + 0.1, 1.05, 1.05, 0.25)


# ---------------------------------------------------------------------------
# building types
# ---------------------------------------------------------------------------


def facade_details(b, w, d, bottom, top, timber=True):
    """Low relief siding, stone courses, corner posts and eave trim."""
    for x in (-w/2, w/2):
        for y in (-d/2, d/2):
            b.box("V_WOOD", x, y, (bottom+top)/2, .22, .22, top-bottom)
    for z in (bottom,top):
        for side in (-1,1):
            b.box("V_WOOD",0,side*(d/2+.045),z,w+.22,.19,.16)
            b.box("V_WOOD",side*(w/2+.045),0,z,.19,d+.22,.16)
    # Raised ends under the eaves cast small, readable joinery shadows.
    for side in (-1,1):
        for i in range(max(2,int(d/.9))):
            y=-d/2+.4+i*.9
            b.box("V_WOOD",side*(w/2+.20),y,top-.18,.55,.14,.20)
    # Mortar reveals stay behind windows and inside the foundation projection.
    for z in (.30,.65,.98):
        if z>=bottom: continue
        b.box("V_FASCIA",0,-d/2-.156,z,w+.22,.018,.022)
    for k in range(int(w/.85)):
        x=-w/2+(k+.5)*.85
        b.box("V_FASCIA",x,-d/2-.156,.47,.018,.018,.30)


def chalet(mats):
    b = Builder(mats)
    w, d = NOMINAL["CHALET"]
    b.box("V_STONE", 0, 0, 0.6, w + 0.3, d + 0.3, 1.2)
    b.box("V_WOOD", 0, 0, 1.2 + 3.0, w, d, 6.0)
    rise = w * 0.42
    gable_wall(b, "V_WOOD", w, d - 0.05, 7.2, rise)
    gable_roof(b, w, d, 7.2, rise, overhang=1.2)
    balcony(b, w * 0.9, -d / 2, 4.3)  # the upper floor's balcony
    for side in (-1, 1):  # corbels under it
        b.box("V_WOOD", side * w * 0.33, -d / 2 - 0.42, 4.05, 0.16, 0.84, 0.3)
    for f in range(2):
        z = 1.2 + 3.0 * f + 1.6
        for x in (-w * 0.3, 0.0, w * 0.3):
            if f == 0 and x == 0.0:
                continue  # the door stands here
            window(b, x, -d / 2, z)
            window(b, x, d / 2, z, shutters=False, front=False)
        for y in (-d * 0.22, d * 0.22):
            side_window(b, w / 2, y, z)
            side_window(b, -w / 2, y, z)
    window(b, 0, -d / 2, 7.2 + rise * 0.35, w=1.0, h=1.0, shutters=False)
    door(b, 0, -d / 2, 1.2, w=1.3, h=2.1)
    chimney(b, w * 0.22, d * 0.2, 7.2 + rise * 0.6, 2.4)
    facade_details(b,w,d,1.2,7.2)
    return b.build("BLD_CHALET")


def lchalet(mats):
    b = Builder(mats)
    w, d = NOMINAL["LCHALET"]
    # main wing: ridge along X (eaves face the front)
    b.box("V_STONE", 0, d * 0.15, 0.6, w + 0.3, d * 0.7 + 0.3, 1.2)
    b.box("V_PLASTER", 0, d * 0.15, 1.2 + 2.75, w, d * 0.7, 5.5)
    rise = d * 0.7 * 0.45
    yc = d * 0.15
    # side gables of the main wing (ridge along X, centred on the wing)
    pts = []
    for x in (-w / 2, w / 2):
        pts += [Vector((x, yc - d * 0.35, 6.7)), Vector((x, yc + d * 0.35, 6.7)), Vector((x, yc, 6.7 + rise))]
    b.hull("V_WOOD", pts)
    hw, hd = w / 2 + 1.0, d * 0.35 + 1.0
    for side in (-1, 1):
        p = [Vector((-hw, yc, 6.7 + rise)), Vector((hw, yc, 6.7 + rise)),
             Vector((hw, yc + side * hd, 6.7 - 1.0 * rise / (d * 0.35))),
             Vector((-hw, yc + side * hd, 6.7 - 1.0 * rise / (d * 0.35)))]
        b.hull("V_SNOW", p + [q + Vector((0, 0, 0.55)) for q in p])
        b.hull("V_FASCIA", p + [q + Vector((0, 0, -0.22)) for q in p])
    # cross wing to the front-left: gable faces front
    cw, cd = 5.2, d * 0.55
    cx, cy = -w * 0.25, -d * 0.2
    b.box("V_STONE", cx, cy, 0.6, cw + 0.3, cd + 0.3, 1.2)
    b.box("V_WOOD", cx, cy, 1.2 + 2.75, cw, cd, 5.5)
    crise = cw * 0.55
    pts = []
    for y in (cy - cd / 2, cy + cd / 2):
        pts += [Vector((cx - cw / 2, y, 6.7)), Vector((cx + cw / 2, y, 6.7)), Vector((cx, y, 6.7 + crise))]
    b.hull("V_WOOD", pts)
    for side in (-1, 1):
        p = [Vector((cx, cy - cd / 2 - 0.8, 6.7 + crise)), Vector((cx, cy + cd / 2, 6.7 + crise)),
             Vector((cx + side * (cw / 2 + 0.8), cy + cd / 2, 6.7 - 0.8 * crise / (cw / 2))),
             Vector((cx + side * (cw / 2 + 0.8), cy - cd / 2 - 0.8, 6.7 - 0.8 * crise / (cw / 2)))]
        b.hull("V_SNOW", p + [q + Vector((0, 0, 0.5)) for q in p])
    for f in range(2):
        z = 1.2 + 2.75 * f + 1.5
        window(b, cx, cy - cd / 2, z)
        for x in (w * 0.1, w * 0.35):
            window(b, x, d * 0.15 - d * 0.35, z)
    door(b, w * 0.22, d * 0.15 - d * 0.35, 1.2, w=1.2, h=2.1)
    chimney(b, w * 0.3, d * 0.2, 6.7 + rise * 0.5, 2.2)
    for z in (1.3,4.0,6.65):
        b.box("V_TRIM",w*.22,-d*.2-.06,z,w*.5,.14,.12)
        b.box("V_FASCIA",cx,cy-cd/2-.06,z,cw,.14,.12)
    return b.build("BLD_LCHALET")


def hotel(mats):
    b = Builder(mats)
    w, d = NOMINAL["HOTEL"]
    b.box("V_STONE", 0, 0, 1.6, w + 0.3, d + 0.3, 3.2)
    floors = 4
    fh = 3.0
    top = 3.2 + floors * fh
    b.box("V_PLASTER", 0, 0, 3.2 + floors * fh / 2, w, d, floors * fh)
    b.box("V_WOOD", 0, 0, 3.2 + (floors - 0.5) * fh, w + 0.05, d + 0.05, fh)  # timber top floor
    # hip roof
    ov = 1.2
    ridge = w * 0.22
    hr = 4.6
    base = [Vector((-w / 2 - ov, -d / 2 - ov, top - 0.4)), Vector((w / 2 + ov, -d / 2 - ov, top - 0.4)),
            Vector((w / 2 + ov, d / 2 + ov, top - 0.4)), Vector((-w / 2 - ov, d / 2 + ov, top - 0.4))]
    peak = [Vector((-ridge, 0, top + hr)), Vector((ridge, 0, top + hr))]
    b.hull("V_FASCIA", base + peak)
    b.hull("V_SNOW", [p + Vector((0, 0, 0.45)) for p in base] + [p + Vector((0, 0, 0.5)) for p in peak])
    # dormers on the front slope
    for x in (-w * 0.28, 0.0, w * 0.28):
        b.box("V_WOOD", x, -d * 0.28, top + 1.1, 1.8, 1.6, 1.8)
        b.box("V_GLASS", x, -d * 0.28 - 0.82, top + 1.0, 1.0, 0.1, 1.0)
        p = [Vector((x - 1.2, -d * 0.28 - 1.0, top + 2.0)), Vector((x + 1.2, -d * 0.28 - 1.0, top + 2.0)),
             Vector((x, -d * 0.28 - 1.0, top + 2.9)), Vector((x - 1.2, -d * 0.28 + 0.9, top + 2.0)),
             Vector((x + 1.2, -d * 0.28 + 0.9, top + 2.0)), Vector((x, -d * 0.28 + 0.9, top + 2.9))]
        b.hull("V_SNOW", p)
    # ground floor entrance + canopy, lit lobby windows either side
    plinth = 0.16  # the stone base stands proud of the walls
    b.box("V_GLASS", 0, -d / 2 - plinth - 0.04, 1.6, 4.0, 0.12, 2.4)
    for x in (-w * 0.35, -w * 0.2, w * 0.2, w * 0.35):
        window(b, x, -d / 2 - plinth, 1.7, w=1.5, h=1.8, shutters=False)
    for y in (-d * 0.25, d * 0.25):
        side_window(b, w / 2 + plinth, y, 1.7, w=1.5, h=1.8)
        side_window(b, -w / 2 - plinth, y, 1.7, w=1.5, h=1.8)
    # the reception reads as an entrance, not a blank light panel: a pair of
    # V_DOOR leaves in a V_TRIM frame, standing proud of the lobby glass
    fy = -d / 2 - plinth - 0.16
    b.box("V_TRIM", 0, fy, 1.6, 2.5, 0.1, 2.6)
    for s in (-1, 1):
        b.box("V_DOOR", s * 0.6, fy - 0.05, 1.5, 1.15, 0.1, 2.4)
        b.box("V_TRIM", s * 0.6, fy - 0.09, 1.9, 0.85, 0.06, 0.7)
        b.box("V_TRIM", s * 0.12, fy - 0.11, 1.45, 0.08, 0.07, 0.5)  # pull handles
    b.box("V_DOOR", 0, -d / 2 - 1.2, 3.4, 6.0, 2.4, 0.25)  # canopy
    b.box("V_SNOW", 0, -d / 2 - 1.2, 3.58, 6.0, 2.4, 0.11)
    b.box("V_SIGN", 0, -d / 2 - 0.1, 4.2, 5.0, 0.15, 0.9)
    # The upper floors: instead of one uniform grid, every third bay is a
    # shallow balcony stack, so the facade has a rhythm instead of a spreadsheet.
    for f in range(floors):
        z = 3.2 + fh * f + 1.5
        for i in range(5):
            x = -w / 2 + w * (i + 0.5) / 5
            bay = i % 3 == 0 and f >= 1  # a balcony bay every third column
            if bay:
                continue
            window(b, x, -d / 2, z, shutters=f < floors - 1)
            window(b, x, d / 2, z, shutters=False, front=False)
        for y in (-d * 0.25, d * 0.25):
            side_window(b, w / 2, y, z)
            side_window(b, -w / 2, y, z)
    for f in range(1, floors):  # the balcony bays, in timber
        z = 3.2 + fh * f + 0.2
        for i in (0, 3):
            x = -w / 2 + w * (i + 0.5) / 5
            bw = w / 5 * 0.86
            b.box("V_FASCIA", x, -d / 2 - 0.55, z, bw, 1.1, 0.2)
            b.box("V_WOOD", x, -d / 2 - 1.05, z + 0.5, bw, 0.09, 0.85)
            for k in range(3):
                b.box("V_FASCIA", x - bw / 2 + bw * (k + 0.5) / 3, -d / 2 - 1.05, z + 0.5, 0.1, 0.12, 0.95)
            window(b, x, -d / 2, z + 1.5, w=1.3, h=1.4, shutters=True)
    # a roof lantern over the ridge, so the top is a volume and not a line
    b.box("V_WOOD", 0, d * 0.1, top + hr * 0.52, 4.4, 3.2, 2.0)
    b.box("V_GLASS", 0, d * 0.1 - 1.62, top + hr * 0.52, 3.6, 0.1, 1.0)
    p = [Vector((-2.5, d * 0.1 - 1.9, top + hr * 0.52 + 1.0)), Vector((2.5, d * 0.1 - 1.9, top + hr * 0.52 + 1.0)),
         Vector((0.0, d * 0.1 - 1.9, top + hr * 0.52 + 2.0)), Vector((-2.5, d * 0.1 + 1.9, top + hr * 0.52 + 1.0)),
         Vector((2.5, d * 0.1 + 1.9, top + hr * 0.52 + 1.0)), Vector((0.0, d * 0.1 + 1.9, top + hr * 0.52 + 2.0))]
    b.hull("V_SNOW", p)
    for x in (-w * 0.3, w * 0.32):
        chimney(b, x, d * 0.18, top + 1.5, 3.0)
    facade_details(b,w,d,3.2,top,False)
    return b.build("BLD_HOTEL")


def shop(mats):
    b = Builder(mats)
    w, d = NOMINAL["SHOP"]
    b.box("V_STONE", 0, 0, 0.3, w + 0.3, d + 0.3, 0.6)
    b.box("V_WOOD", 0, 0, 0.6 + 2.0, w, d, 4.0)
    rise = w * 0.22
    gable_wall(b, "V_WOOD", w, d - 0.05, 4.6, rise, ridge_along_y=False)
    gable_roof(b, w, d, 4.6, rise, overhang=0.9, ridge_along_y=False, snow=0.5)
    # shop front: big glass, door, striped awning, sign board
    for x in (-w * 0.28, w * 0.28):
        b.box("V_GLASS", x, -d / 2 - 0.04, 2.1, w * 0.36, 0.12, 2.3)
        b.box("V_TRIM", x, -d / 2 - 0.08, 0.95, w * 0.38, 0.2, 0.18)
    b.box("V_DOOR", 0, -d / 2 - 0.05, 1.7, 1.3, 0.12, 2.2)  # door leaf
    b.box("V_TRIM", 0, -d / 2 - 0.09, 1.25, 0.9, 0.06, 0.8)  # shopfront panel
    b.box("V_TRIM", 0, -d / 2 - 0.11, 1.55, 0.09, 0.07, 0.3)  # handle
    b.box("V_STONE", 0, -d / 2 - 0.15, 0.68, 1.8, 0.3, 0.16)  # stoop
    b.box("V_TRIM", 0, -d / 2 - 0.1, 2.62, 1.2, 0.06, 0.09)  # lintel band
    stripes = 8
    for i in range(stripes):
        x0 = -w / 2 + w * i / stripes
        mat = "V_AWNING" if i % 2 == 0 else "V_AWNING2"
        p = [Vector((x0, -d / 2, 3.9)), Vector((x0 + w / stripes, -d / 2, 3.9)),
             Vector((x0, -d / 2 - 1.8, 3.2)), Vector((x0 + w / stripes, -d / 2 - 1.8, 3.2)),
             Vector((x0, -d / 2, 3.78)), Vector((x0 + w / stripes, -d / 2, 3.78)),
             Vector((x0, -d / 2 - 1.8, 3.08)), Vector((x0 + w / stripes, -d / 2 - 1.8, 3.08))]
        b.hull(mat, p)
    b.box("V_SIGN", 0, -d / 2 - 0.12, 4.35, w * 0.6, 0.15, 0.7)
    b.box("V_TRIM", 0, -d / 2 - 0.2, 4.35, w * 0.5, 0.05, 0.35)
    for y in (-d * 0.2, d * 0.2):
        side_window(b, w / 2, y, 2.4)
        side_window(b, -w / 2, y, 2.4)
    facade_details(b,w,d,.6,4.6)
    return b.build("BLD_SHOP")


def aframe(mats):
    b = Builder(mats)
    w, d = NOMINAL["AFRAME"]
    h = 9.2
    b.box("V_STONE", 0, 0, 0.3, w + 0.2, d + 0.2, 0.6)
    # the A: wood end walls, snow-loaded roof planes down to the ground
    pts = []
    for y in (-d / 2, d / 2):
        pts += [Vector((-w / 2, y, 0.6)), Vector((w / 2, y, 0.6)), Vector((0, y, h))]
    b.hull("V_WOOD", pts)
    for side in (-1, 1):
        p = [Vector((0, -d / 2 - 0.9, h + 0.1)), Vector((0, d / 2 + 0.9, h + 0.1)),
             Vector((side * (w / 2 + 0.6), d / 2 + 0.9, 0.2)), Vector((side * (w / 2 + 0.6), -d / 2 - 0.9, 0.2))]
        b.hull("V_SNOW", p + [q + Vector((side * 0.35, 0, 0.25)) for q in p])
        b.hull("V_FASCIA", p + [q + Vector((-side * 0.2, 0, -0.15)) for q in p])
    # glazed front triangle + deck
    tri = [Vector((-w * 0.32, -d / 2 - 0.05, 1.4)), Vector((w * 0.32, -d / 2 - 0.05, 1.4)), Vector((0, -d / 2 - 0.05, h * 0.78)),
           Vector((-w * 0.32, -d / 2 - 0.15, 1.4)), Vector((w * 0.32, -d / 2 - 0.15, 1.4)), Vector((0, -d / 2 - 0.15, h * 0.78))]
    b.hull("V_GLASS", tri)
    b.box("V_FASCIA", 0, -d / 2 - 1.2, 0.9, w * 0.8, 2.4, 0.2)
    for x in (-w*.16,0,w*.16):
        height=h*.78-(abs(x)/(w*.32))*(h*.78-1.4)
        b.box("V_TRIM",x,-d/2-.18,(height+1.4)/2,.10,.12,height-1.4)
    for z in (3.0,4.5):
        width=w*.64*(1-(z-1.4)/(h*.78-1.4))
        b.box("V_TRIM",0,-d/2-.18,z,width,.12,.10)
    b.box("V_FASCIA",0,-d/2-2.35,1.9,w*.8,.14,.12)
    for k in range(15):
        b.box("V_WOOD",-w*.4+k*w*.8/14,-d/2-2.35,1.4,.10,.10,.90)
    chimney(b, w * 0.18, d * 0.15, h * 0.55, 3.8)
    return b.build("BLD_AFRAME")


def stonehouse(mats):
    b = Builder(mats)
    w, d = NOMINAL["STONEHOUSE"]
    b.box("V_STONE", 0, 0, 1.6, w + 0.1, d + 0.1, 3.2)
    b.box("V_PLASTER", 0, 0, 3.2 + 1.5, w, d, 3.0)
    rise = w * 0.62
    gable_wall(b, "V_PLASTER", w, d - 0.05, 6.2, rise)
    gable_roof(b, w, d, 6.2, rise, overhang=0.9, snow=0.6)
    for x in (-w * 0.25, w * 0.25):
        window(b, x, -d / 2, 1.8, w=0.9, h=1.1)
        window(b, x, -d / 2, 4.8)
        window(b, x, d / 2, 4.8, shutters=False, front=False)
    window(b, 0, -d / 2, 6.2 + rise * 0.3, w=0.9, h=1.0, shutters=False)
    door(b, 0, -d / 2, 1.2, w=1.2, h=2.1)
    for y in (-d * 0.2, d * 0.2):
        side_window(b, w / 2, y, 4.8)
        side_window(b, -w / 2, y, 4.8)
    chimney(b, -w * 0.2, d * 0.15, 6.2 + rise * 0.55, 2.8)
    facade_details(b,w,d,3.2,6.2,False)
    return b.build("BLD_STONEHOUSE")


def build_all(mats=None):
    mats = mats or materials()
    return [chalet(mats), lchalet(mats), hotel(mats), shop(mats), aframe(mats), stonehouse(mats)]


def write_collision_templates(root):
    """The library buildings' structural solids. The game now collides with
    the generated buildings (tools/blender/build_buildings.py owns
    villageCollisionTemplates.ts), so these are kept as a reference beside
    the sources and no longer written into src/."""
    path = os.path.join(root, 'assets/pinepeak/village_library_collisions.ts')
    with open(path, 'w') as f:
        f.write('// Generated by tools/blender/village_buildings.py. Do not hand edit.\n')
        f.write("import type { BuildingType } from './pinepeakVillageTypes';\n")
        f.write('export const VILLAGE_COLLISION_TEMPLATES: Record<BuildingType, {positions: number[]; indices: number[]}> = ')
        f.write(json.dumps(COLLISIONS, separators=(',', ':')))
        f.write(';\n')
