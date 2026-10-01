"""Authored cafe and seating-bench replacements; preserve remaining ambient assets.
Run Blender -b -P tools/blender/refine_village_props.py.
Units metres, ground origin, front -Y. Vertex palette keeps runtime batching.
"""
import math
import os
import sys
import bpy
from mathutils import Matrix, Vector
sys.path.insert(0, os.path.dirname(__file__))
from prop_build import Builder, palette_materials, srgb
from import_ai_props import export
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '../..'))
PALETTE = {'cedar': (0xA7744B,.85,0), 'honey': (0xBD9063,.8,0),
           'darkwood': (0x614737,.9,0), 'steel': (0x36434A,.65,0),
           'brass': (0xBAA17B,.6,0), 'cream': (0xE4DFCF,.9,0),
           'red': (0xA94438,.8,0), 'blue': (0x477C8F,.8,0),
           'gold': (0xD6AB5E,.8,0), 'snow': (0xEDF3F6,.9,0)}

def finish(builder, name):
    ob = builder.build(name)
    attr = ob.data.color_attributes.new('Col','FLOAT_COLOR','CORNER')
    ob.data.color_attributes.active_color = attr
    for face in ob.data.polygons:
        color = srgb(PALETTE[builder.order[face.material_index]][0])
        for li in face.loop_indices:
            attr.data[li].color = color
        face.material_index = 0
    ob.data.materials.clear()
    mat = bpy.data.materials.get('VILLAGE_VERTEX')
    if mat is None:
        mat = bpy.data.materials.new('VILLAGE_VERTEX'); mat.use_nodes = True
        nt = mat.node_tree; vc = nt.nodes.new('ShaderNodeVertexColor'); vc.layer_name='Col'
        nt.links.new(vc.outputs['Color'],nt.nodes['Principled BSDF'].inputs['Base Color'])
    ob.data.materials.append(mat)
    return ob

def cafe(mats):
    b=Builder(mats)
    # Clipped cedar slats produce a circular top with real gaps and intact edges.
    radius=.43
    for k in range(-4,5):
        y=k*.09; half=math.sqrt(radius**2-(abs(y)+.039)**2)
        b.box('honey' if k%3 else 'cedar',(0,y,.75),(half*2,.078,.035),bevel=.007)
    b.cyl('steel',(0,0,.05),(0,0,.73),.055,12)
    for angle in range(4):
        a=angle*math.pi/2
        b.tube('steel',[(0,0,.20),(.25*math.cos(a),.25*math.sin(a),.045),(.32*math.cos(a),.32*math.sin(a),.045)],.024,8)
    # Four structurally complete chairs, gently splayed legs and slatted backs.
    for angle in range(4):
        a=angle*math.pi/2; rot=Matrix.Rotation(a+math.pi,4,'Z'); center=Vector((.69*math.sin(a),-.69*math.cos(a),0))
        def point(x,y,z): return center + rot @ Vector((x,y,z))
        def box(mat,x,y,z,size): b.box(mat,point(x,y,z),size,rot,bevel=.006)
        for k in range(4): box('honey' if k%2 else 'cedar',0,(k-1.5)*.088,.44,(.39,.078,.027))
        for x in (-.155,.155):
            for y in (-.13,.13):
                b.tube('darkwood',[point(x*1.15,y*1.16,.025),point(x,y,.43),point(x,.17,.88)] if y>0 else [point(x*1.15,y*1.16,.025),point(x,y,.44)],.023,6)
            b.tube('cedar',[point(x,-.13,.21),point(x,.13,.21)],.015,6)
        for z in (.59,.70,.81): box('cedar',0,.16,z,(.37,.028,.073))
    # Canvas parasol, restrained warm panels and rounded finial.
    b.cyl('steel',(0,0,.75),(0,0,2.27),.016,10)
    def canopy(bm):
        n=16; top=bm.verts.new((0,0,2.35)); rings=[]
        for r,z in ((.40,2.24),(.92,2.06)):
            rings.append([bm.verts.new((r*math.cos(k*math.tau/n),r*math.sin(k*math.tau/n),z)) for k in range(n)])
        for k in range(n):
            j=(k+1)%n
            bm.faces.new((top,rings[0][k],rings[0][j]))
            bm.faces.new((rings[0][k],rings[1][k],rings[1][j],rings[0][j]))
            lower=[bm.verts.new((rings[1][v].co.x,rings[1][v].co.y,2.00)) for v in (k,j)]
            bm.faces.new((rings[1][k],lower[0],lower[1],rings[1][j]))
    b.loft('cream',canopy)
    b.lump('brass',(0,0,2.36),(.06,.06,.06),2)
    # A small tray and two ceramic mugs make the terrace inhabited.
    b.cyl('darkwood',(.12,.07,.77),(.12,.07,.783),.105,16)
    for x in (.075,.165):
        b.cyl('cream',(x,.07,.786),(x,.07,.852),.025,12)
        b.tube('cream',[(x+.02,.07,.84),(x+.041,.07,.837),(x+.041,.07,.805),(x+.02,.07,.80)],.006,6)
    return finish(b,'AMB_CAFE')

def skibench(mats):
    b=Builder(mats)
    for k in range(4):
        b.box('honey' if k%2 else 'cedar',(0,(k-1.5)*.09,.44),(1.45,.079,.045),bevel=.007)
    for x in (-.55,.55):
        for y in (-.13,.13):
            b.tube('steel',[(x,y,.035),(x,y,.42)],.024,8)
        b.tube('steel',[(x,-.17,.38),(x,.16,.38),(x,.23,.87)],.022,8)
    for z in (.64,.79): b.box('cedar',(0,.21,z),(1.45,.045,.11),bevel=.008)
    return finish(b,'AMB_SKIBENCH')

def main():
    path=os.path.join(ROOT,'public/assets/pinepeak/ambient-props.glb')
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=path)
    for name in ('AMB_CAFE','AMB_SKIBENCH'):
        ob=bpy.data.objects.get(name)
        if ob: bpy.data.objects.remove(ob,do_unlink=True)
    mats=palette_materials(PALETTE)
    made=[cafe(mats),skibench(mats)]
    for ob in made:
        print(ob.name, 'triangles',sum(len(p.vertices)-2 for p in ob.data.polygons))
    export([ob for ob in bpy.data.objects if ob.type=='MESH'],path)
    bpy.context.preferences.filepaths.save_version=0
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT,'assets/characters/village_props.blend'))
if __name__=='__main__': main()
