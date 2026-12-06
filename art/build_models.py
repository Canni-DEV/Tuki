"""Rebuild the editable metric library and its self-contained glTF 2.0 exports.

Run from the checkout: blender -b -P art/build_models.py
Requires Blender 5.x and the Node version pinned by the game.
"""
from pathlib import Path
import json
import math
import struct
import sys
import subprocess
import tempfile
import zlib

import bpy
import bmesh
import numpy as np
from mathutils import Vector, Matrix

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "public/models"
OUT.mkdir(parents=True, exist_ok=True)
source = "import {modelIds,formasDeAutor,variantes,bendRadius,bendSection} from './src/shapes.ts';console.log(JSON.stringify([modelIds,formasDeAutor,variantes,bendRadius,bendSection]))"
model_ids, catalog, variants, bend_radius, bend_section = json.loads(subprocess.check_output(["node", "--input-type=module", "-e", source], cwd=ROOT))
bpy.ops.wm.read_factory_settings(use_empty=True)
library = bpy.context.scene
library.name = "Tuki • Biblioteca de piezas"
library.unit_settings.system = "METRIC"
TAU = math.tau
TMP = tempfile.TemporaryDirectory()


def png(name, rgb):
    """Pack an sRGB texture in both the blend and each GLB that uses it."""
    path = Path(TMP.name) / (name + ".png")
    height, width, _ = rgb.shape
    def chunk(tag, contents):
        return struct.pack(">I", len(contents)) + tag + contents + struct.pack(">I", zlib.crc32(tag + contents) & 0xffffffff)
    rows = b"".join(b"\x00" + np.clip(row, 0, 255).astype(np.uint8).tobytes() for row in rgb)
    path.write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
                     + chunk(b"IDAT", zlib.compress(rows, 9)) + chunk(b"IEND", b""))
    image = bpy.data.images.load(str(path))
    image.pack()
    return image


def texture_maps():
    rng = np.random.default_rng(4807)
    h, w = 256, 512
    v, u = np.mgrid[0:h, 0:w] / np.array([h, w])[:, None, None]
    waviness = .037*np.sin(TAU*u) + .014*np.cos(TAU*2*u + 2*np.sin(TAU*v))
    rings = v + waviness * np.sin(TAU*(2*v+u)) + .019*np.sin(TAU*(2*u+v))
    soft = np.sin(TAU*(3*rings)) + .40*np.sin(TAU*(7*rings+u))
    fine = (.5+.5*np.cos(TAU*(42*rings)))**7
    fibres = (.5+.5*np.cos(TAU*(86*rings+u)))**14
    light = 5.1*soft - 10*fine - 6*fibres + rng.normal(0, 1.3, (h, w))
    maple = np.array([209,163,108]) + light[:,:,None]*np.array([.85, 1, 1.1])
    speck = rng.normal(0, 1.6, (128,128))
    speck -= rng.exponential(16, (128,128)) * (rng.random((128,128)) < .028)
    ceramic = np.array([233,216,185])+speck[:,:,None]*[.8,1,1.15]
    sand = np.array([215,191,156])+speck[:,:,None]*[.9,1,1.1]
    weft, warp = np.mgrid[:128,:128]
    cloth = 1.9*np.cos(TAU*weft/6)+1.1*np.cos(TAU*warp/4)+rng.normal(0,2.1,(128,128))
    linen = np.array([56,80,72])+cloth[:,:,None]
    return png("Arce de cocina",maple), png("Gres crema",ceramic), png("Encuadernación", linen), png("Gres arena",sand)


def srgb(x):
    x /= 255
    return x/12.92 if x <= .04045 else ((x+.055)/1.055)**2.4


def material(name, color, rough=.55, metal=0, tex=None):
    mat = bpy.data.materials.new(name)
    rgba = tuple(srgb(int(color[i:i+2],16)) for i in (0,2,4)) + (1,)
    mat.diffuse_color = rgba
    mat.use_nodes = True
    pbr = mat.node_tree.nodes.get("Principled BSDF")
    pbr.inputs["Base Color"].default_value = rgba
    pbr.inputs["Roughness"].default_value = rough
    pbr.inputs["Metallic"].default_value = metal
    if tex:
        node = mat.node_tree.nodes.new("ShaderNodeTexImage")
        node.image = tex
        mat.node_tree.links.new(node.outputs["Color"], pbr.inputs["Base Color"])
    return mat


wood_img, ceramic_img, cloth_img, sand_img = texture_maps()
wood = material("Arce aceitado", "D0A877", .53, tex=wood_img)
endgrain = material("Miel tostada", "B77944", .55)
warm = material("Canto mandarina", "DF8B4C", .45)
petrol = material("Petróleo laqueado", "205752", .41)
dark = material("Sombra grabada", "19332F", .57)
cream = material("Marfil de los puntos", "F3E3BA", .36)
paper = material("Papel ahuesado", "D9C69E", .85)
paperline = material("Sombra de cuadernillo", "B4A080", .8)
binding = material("Tela encerada", "385048", .70, tex=cloth_img)
gold = material("Latón satinado", "BB9561", .36, .58)
orange = material("Bermellón de la llave", "E7813E", .39)
ceramic = material("Gres crema moteado", "E9D8B9", .32, tex=ceramic_img)
stoneware = material("Gres arena mate", "D7BF9C", .71, tex=sand_img)
foot_clay = material("Pie de gres", "BC9F79", .76)
sage = material("Esmalte salvia", "8FA89B", .31, .23)
sage_dark = material("Canto del esmalte", "466C66", .34, .24)
glass = material("Vidrio verde humo", "789D94", .14, .38)
ball_amber = material("Vidrio ámbar", "D87832", .18, .30)
ball_milk = material("Vidrio opalino", "F6DBA9", .17, .18)


def game(point):
    x,y,z = point
    return x,-z,y


def mesh(name, vertices, faces, mat, smooth=False):
    data = bpy.data.meshes.new(name)
    data.from_pydata([game(p) for p in vertices], [], faces)
    bm = bmesh.new()
    bm.from_mesh(data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bm.to_mesh(data)
    bm.free()
    obj = bpy.data.objects.new(name, data)
    collection.objects.link(obj)
    data.materials.append(mat)
    for poly in data.polygons:
        poly.use_smooth = smooth
    return obj


def bevel(obj, amount, segments=3):
    if not amount:
        return obj
    mod = obj.modifiers.new("Canto trabajado", "BEVEL")
    mod.width = amount
    mod.segments = segments
    mod.limit_method = "ANGLE"
    mod.affect = "EDGES"
    mod.harden_normals = True
    norm = obj.modifiers.new("Normales de las caras", "WEIGHTED_NORMAL")
    norm.keep_sharp = True
    return obj


def box(name, center, size, mat, radius=0):
    x,y,z = center
    a,b,c = [v/2 for v in size]
    vertices = [(x+i*a,y+j*b,z+k*c) for k in (-1,1) for j in (-1,1) for i in (-1,1)]
    faces = [(0,1,3,2),(4,5,7,6),(0,1,5,4),(2,3,7,6),(0,2,6,4),(1,3,7,5)]
    return bevel(mesh(name,vertices,faces,mat),radius)


def convex(name, flat_points, mat, radius):
    points = [flat_points[i:i+3] for i in range(0,len(flat_points),3)]
    data = bpy.data.meshes.new(name)
    bm = bmesh.new()
    verts = [bm.verts.new(game(p)) for p in points]
    bmesh.ops.convex_hull(bm, input=verts)
    bmesh.ops.dissolve_limit(bm,angle_limit=.001,verts=bm.verts[:],edges=bm.edges[:])
    bm.to_mesh(data)
    bm.free()
    obj = bpy.data.objects.new(name,data)
    collection.objects.link(obj)
    data.materials.append(mat)
    return bevel(obj,radius)


def solid_from_shape(name, spec, mat, radius=0):
    if spec["kind"] == "box":
        return box(name,spec["at"],spec["size"],mat,radius)
    if spec["kind"] == "cylinder":
        x,y,z=spec["at"]
        r,h=spec["size"][0]/2,spec["size"][1]/2
        points=[(x+r*math.cos(i*math.tau/32),y+dy,z+r*math.sin(i*math.tau/32)) for i in range(32) for dy in (-h,h)]
        return convex(name,[v for p in points for v in p],mat,radius)
    return convex(name,spec["points"],mat,radius)


def roundtile(name, width, height, depth, z, radius, mat):
    profile = []
    for n,(cx,cy) in enumerate([(1,1),(-1,1),(-1,-1),(1,-1)]):
        for k in range(7):
            ang = TAU*(n+k/6)/4
            profile.append((cx*(width/2-radius)+radius*math.cos(ang),
                            .025+cy*(height/2-radius)+radius*math.sin(ang)))
    count = len(profile)
    verts = [(x,y,zz) for zz in (z-depth/2,z+depth/2) for x,y in profile]
    faces = [tuple(range(count)),tuple(range(count,2*count))]
    faces += [(i,(i+1)%count,(i+1)%count+count,i+count) for i in range(count)]
    return bevel(mesh(name,verts,faces,mat),.00016,2)


def lathe(name, profile, mat, segments=56, hollow=False, flat_caps=False):
    verts = [(radius*math.cos(TAU*i/segments),y,radius*math.sin(TAU*i/segments))
             for radius,y in profile for i in range(segments)]
    faces = []
    for j in range(len(profile)-1):
        for i in range(segments):
            a = j*segments+i
            b = j*segments+(i+1)%segments
            faces.append((a,b,b+segments,a+segments))
    if not hollow:
        faces.extend([tuple(range(segments)),tuple(range(len(verts)-segments,len(verts)))])
    obj = mesh(name,verts,faces,mat,True)
    if flat_caps:
        for face in obj.data.polygons:
            if abs(face.normal.z) > .99999:
                face.use_smooth = False
    return obj


def cup_handle():
    rows, segments = 32,12
    verts = []
    for i in range(rows+1):
        t = math.pi*i/rows
        x = .034+.023*math.sin(t)
        y = .034+.018*math.cos(t)
        side = Vector((.018*math.sin(t),.023*math.cos(t))).normalized()
        radius = .0032+.0007*abs(math.cos(t))**4
        for k in range(segments):
            a = TAU*k/segments
            verts.append((x+radius*side.x*math.cos(a),y+radius*side.y*math.cos(a),radius*math.sin(a)))
    faces = [(j*segments+i,j*segments+(i+1)%segments,(j+1)*segments+(i+1)%segments,(j+1)*segments+i)
             for i in range(segments) for j in range(rows)]
    return mesh("Asa de gres",verts,faces,ceramic,True)


def pips(name, layout):
    verts,faces,indices = [],[],[]
    for sign in (-1,1):
        for x,y in layout:
            base = len(verts)
            for r,d in [(.00158,.003987),(.00139,.004037),(.00126,.00404)]:
                for k in range(16):
                    a=TAU*k/16
                    verts.append((x+r*math.cos(a),y+r*math.sin(a),d*sign))
            for ring in range(2):
                for k in range(16):
                    a=base+16*ring+k
                    b=base+16*ring+(k+1)%16
                    faces.append((a,b,b+16,a+16))
                    indices.append(ring)
            faces.append(tuple(range(base+32,base+48)))
            indices.append(1)
    obj=mesh(name,verts,faces,dark)
    obj.data.materials.append(cream)
    for p,idx in zip(obj.data.polygons,indices):
        p.material_index=idx
    return obj


def make_domino():
    roundtile("Núcleo de arce",.025,.05,.0068,0,.00255,wood)
    for sign in (-1,1):
        roundtile("Vivo naranja",.02496,.0499,.00043,sign*.00285,.00255,warm)
        roundtile("Cara laqueada",.02494,.04994,.00105,sign*.003475,.00252,petrol)
        box("Línea impresa",(0,.025,sign*.004017),(.018,.00044,.00009),cream,.00004)
    pips("pipset_0",[(-.0049,.0418),(.0049,.0324),(0,.0124)])
    pips("pipset_1",[(.0049,.0418),(-.0049,.0324),(-.0049,.0171),(.0049,.0077)])
    pips("pipset_2",[(0,.0371),(.0049,.0171),(-.0049,.0077)])


def make_ball():
    latitude, longitude = 46,64
    verts,faces,indices=[],[],[]
    for j in range(latitude+1):
        lat = math.pi*(j/latitude-.5)
        for k in range(longitude):
            a = TAU*k/longitude
            bend = .37*math.sin(2*a+lat)*math.cos(lat)**2
            b=lat+bend
            verts.append((.008*math.cos(b)*math.cos(a),.008*math.sin(b),.008*math.cos(b)*math.sin(a)))
    for j in range(latitude):
        for k in range(longitude):
            a=j*longitude+k; b=j*longitude+(k+1)%longitude
            faces.append((a,b,b+longitude,a+longitude))
            indices.append(1 if j in range(20,24) else 2 if j in range(25,29) else 0)
    obj=mesh("Canica de dos vetas",verts,faces,glass,True)
    obj.data.materials.append(ball_amber)
    obj.data.materials.append(ball_milk)
    for p,idx in zip(obj.data.polygons,indices):
        p.material_index=idx


def make_book():
    box("Cuadernillos",(0,.009,0),(.1374,.0152,.0828),paper,.0009)
    for y in (.0043,.0086,.0131):
        box("Línea de páginas",(0,y,0),(.13753,.00017,.08291),paperline,.00006)
    for y in (.00075,.01725):
        box("Tapa de tela",(0,y,0),(.14,.0015,.085),binding,.00065)
    box("Lomo redondeado",(-.0681,.009,0),(.0038,.018,.085),binding,.0016)
    for z in (-.034,-.030,.03,.034):
        box("Banda del lomo",(-.06987,.009,z),(.00021,.013,.00055),gold,.00009)
    for x in (-.059,.064):
        box("Filete estampado",(x,.01799,0),(.00026,.00008,.074),gold,.000025)
    for z in (-.037,.037):
        box("Filete estampado",(.0025,.01799,z),(.1233,.00008,.00026),gold,.000025)
    box("Señalador de tela",(.041,.0085,.04155),(.0046,.00028,.0024),orange,.0001)


def make_cup():
    lathe("Pie sin esmalte",[(.001,0),(.026,0),(.028,.0006),(.028,.0034),(.021,.004)],foot_clay)
    lathe("Taza torneada",[(.001,.002),(.027,.002),(.031,.0038),(.032,.006),
        (.0332,.010),(.0356,.031),(.0373,.058),(.0375,.0628),(.0374,.0636),
        (.0367,.064),(.0352,.064),(.0345,.0634),(.0343,.0628),(.034,.058),
        (.0322,.032),(.0295,.012),(.026,.0076),(.022,.006),(.001,.006)],ceramic)
    cup_handle()


def make_tumbler():
    shell_points = [part["points"] for part in catalog["tumbler"] if part["kind"] == "hull"]
    radius = max(x for points in shell_points for x in points[0::3])
    height = max(y for points in shell_points for y in points[1::3])
    lathe("Talón sin esmaltar",[(.001,0),(.0245,0),(.0253,.0008),(.0254,.0045),(.024,.005)],foot_clay)
    lathe("Vasito de gres",[(.001,.004),(.0251,.004),(.0256,.0046),(radius,.008),
          (radius,height-.0014),(radius-.0004,height-.0004),(radius-.0013,height),
          (radius-.0022,height-.0003),(radius-.0027,height-.0012),
          (.023,.010),(.0225,.007),(.020,.006),(.001,.006)],stoneware)


def make_funnel():
    # Read the rim, throat and clearance from the shared physical catalogue.
    sections=catalog["funnel"]
    tube,cone=sections[0]["points"],sections[(len(sections)-2)//2]["points"]
    bottom,mid,top=min(tube[1::3]),max(tube[1::3]),max(cone[1::3])
    lathe("Tolva de chapa esmaltada",[(.011,bottom),(.012,bottom),(.012,mid),(.02685,top-.0001),
          (.027,top+.00015),(.0264,top+.00040),(.026,top),(.011,mid),(.011,bottom)],sage,hollow=True)
    for spec in sections[-2:]:
        solid_from_shape("Pie de latón",spec,gold,.00045)
    lathe("Aro del cuello",[(.0118,bottom),(.01245,bottom),(.01245,bottom+.001),(.0118,bottom+.001),(.0118,bottom)],sage_dark,48,hollow=True)


def make_launcher_base(specs):
    base, foot, *sectors = specs
    solid_from_shape("Base esmaltada",base,sage_dark,.00030)
    # Weld the wooden sectors before beveling so the low lip has no slots
    # and the tall rear wall meets it without a seam across the inside.
    vertices, faces = {}, {}
    def face(points):
        indices = [vertices.setdefault(tuple(round(v,9) for v in p),len(vertices)) for p in points]
        key = tuple(sorted(indices))
        if key in faces: del faces[key]  # shared by two sectors
        else: faces[key] = indices

    floor, bottom = [], []
    radius, half_height = foot["size"][0]/2, foot["size"][1]/2
    foot_top = foot["at"][1]+half_height
    for sector in sectors:
        coords = sector["points"]
        a,b,c,d, e,f,g,h = [coords[k:k+3] for k in range(0,len(coords),3)]
        # Each end of a sector has inner/outer vertices at its lower and upper height.
        for surface in [(a,b,d,c),(e,f,h,g),(a,c,g,e),(b,d,h,f),(c,d,h,g)]:
            face(surface)
        if abs(a[1]-foot_top) > 1e-8:
            face((a,b,f,e))
            continue
        # The round foot supports the dish. Expose only the overhanging underside.
        def edge(p,y):
            scale = radius/math.hypot(p[0],p[2])
            return (p[0]*scale,y,p[2]*scale)
        u,v = edge(b,foot_top),edge(f,foot_top)
        l,r = edge(b,foot_top-2*half_height),edge(f,foot_top-2*half_height)
        face((b,f,v,u))
        face((u,v,r,l))
        floor.append(a)
        bottom.append(l)
    face(floor)
    face(bottom)
    bevel(mesh("Cono de arce",list(vertices),list(faces.values()),wood),.00018,2)


def make_lift_platform(specs):
    floor, side, _, back = specs
    coords = floor["points"]
    points = [coords[i:i+3] for i in range(0,len(coords),3)]
    rear = min(z for x,y,z in points)
    front = max(z for x,y,z in points)
    bottom = min(y for x,y,z in points)
    high = max(y for x,y,z in points if z == rear)
    low = max(y for x,y,z in points if z == front)
    outer = abs(side["at"][0]) + side["size"][0]/2
    inner = outer - side["size"][0]
    rim = side["at"][1] + side["size"][1]/2
    inside_back = back["at"][2] + back["size"][2]/2
    # Stop the deck short of the hinged gate, including when it swings down.
    mouth = front - catalog["liftStop"][0]["size"][2] - .0004
    def slope(z):
        return high + (low-high)*(z-rear)/(front-rear)

    # Cross sections in (height, depth). The rails share the deck's boundary
    # vertices. Only the exposed part of each inner rail needs a face.
    rail = [(bottom,rear), (bottom,mouth), (bottom,front), (rim,front), (rim,inside_back), (rim,rear)]
    deck = [rail[0], rail[1], (slope(mouth),mouth), (slope(inside_back),inside_back), rail[4], rail[5]]
    inside = [rail[1], rail[2], rail[3], rail[4], deck[3], deck[2]]
    vertices, faces, materials = {}, [], []
    def face(points, material):
        faces.append([vertices.setdefault(p, len(vertices)) for p in points])
        materials.append(material)

    def span(left, right, section, finishes):
        for i, finish in enumerate(finishes):
            a, b = section[i], section[(i+1) % len(section)]
            face([(left,*a), (right,*a), (right,*b), (left,*b)], finish)

    for sign in (-1,1):
        side_x, inside_x = sign*outer, sign*inner
        span(side_x, inside_x, rail, [sage_dark, sage_dark, wood, wood, wood, wood])
        face([(side_x,*p) for p in rail], wood)
        face([(inside_x,*p) for p in inside], wood)
    span(-inner, inner, deck, [sage_dark, sage_dark, sage_dark, wood, wood, wood])
    body = mesh("Caja del elevador", list(vertices), faces, wood)
    body.data.materials.append(sage_dark)
    for poly, finish in zip(body.data.polygons, materials):
        poly.material_index = int(finish == sage_dark)
    bevel(body,.00030)


def make_casebox(spec):
    x, y, z = spec["at"]
    width, height, depth = spec["size"]
    bottom, top = y - height/2, y + height/2
    # The central paper rectangle and the surrounding lid share an edge and a plane.
    corners = [(-1,-1), (-1,1), (1,1), (1,-1)]
    vertices = [(x + i*w/2, level, z + j*d/2)
                for level,w,d in [(bottom,width,depth), (top,width,depth), (top,.048,.025)]
                for i,j in corners]
    faces = [(3,2,1,0)]
    for start in (0,4):  # outer walls, then the lid around the label
        for i in range(4):
            a, b = start+i, start+(i+1)%4
            faces.append((a,b,b+4,a+4))
    faces.append((8,9,10,11))
    body = mesh("Caja con etiqueta",vertices,faces,warm)
    body.data.materials.append(cream)
    for face in body.data.polygons:
        if all(index >= 8 for index in face.vertices):
            face.material_index = 1
    bevel(body,.00030)
    box("Reborde de la tapa",(0,.0158,0),(.1404,.0017,.0854),sage_dark,.0003)


new_scenery = {"pencilcase", "supplies", "teabox", "shipping", "notebook", "bookend"}
workshop_assets = {"pocketbook", "atlas", "parcel", "shoebox", "mate", "kettle", "coaster", "tin", "napkins"}
steel = material("Acero pulido", "CED2CB", .24, .88)
gourd = material("Calabaza curada", "994E31", .50)
leaves = material("Yerba molida", "778049", .93)
cork = material("Corcho natural", "BE9469", .92)
atlas_blue = material("Tela azul del atlas", "36596C", .78)


def workshop_solid(name, spec, mat):
    if spec["kind"] != "cylinder":
        return solid_from_shape(name, spec, mat, .00018)
    radius, height = spec["size"][0]/2, spec["size"][1]
    obj = lathe(name, [(radius,-height/2),(radius,height/2)], mat, 40)
    rx,ry,rz = spec.get("rot", (0,0,0))
    rotation = Matrix.Rotation(rx,3,"X") @ Matrix.Rotation(ry,3,"Y") @ Matrix.Rotation(rz,3,"Z")
    for vert in obj.data.vertices:
        x,z,y = vert.co
        vert.co = game(rotation @ Vector((x,y,-z)) + Vector(spec["at"]))
    return obj


def make_workshop(asset, specs):
    w,h,d = specs[0]["size"]
    if asset in ("atlas","pocketbook"):
        cloth = atlas_blue if asset == "atlas" else gourd
        box("Cuadernillos",(0,h/2,0),(w-.002,h-.0026,d-.002),paper,.0008)
        for y in (h*.34,h*.66):
            box("Cantos de papel",(0,y,0),(w-.0019,.00018,d-.0019),paperline,.00005)
        for y in (.0006,h-.0006):
            box("Cubierta",(0,y,0),(w,.0012,d),cloth,.00048)
        box("Lomo",(-w/2+.0014,h/2,0),(.0028,h,d),cloth,.0007)
        if asset == "atlas":
            for x in (-w*.43,w*.43):
                box("Filete dorado",(x,h,0),(.00065,.000024,d*.85),gold)
            for z in (-d*.42,d*.42):
                box("Filete dorado",(0,h,z),(w*.86,.000024,.00065),gold)
            for quarter in range(4):
                a = quarter*TAU/4
                pts = [(math.cos(a+t)*r,h+.000018,math.sin(a+t)*r)
                       for t,r in [(0,.026),(.83,.007),(math.pi,.004)]]
                mesh("Rosa de los vientos",pts,[(0,1,2)],gold)
        else:
            for z,length in [(-.010,.044),(-.005,.032),(.011,.014)]:
                box("Título impreso",(.006,h,z),(length,.000026,.0016),cream)
        return
    if asset in ("shoebox","parcel"):
        alto_cuerpo = h-.0095 if asset=="shoebox" else h
        box("Caja cerrada",(0,alto_cuerpo/2,0),(w-.001,alto_cuerpo,d-.001),paperline if asset=="parcel" else petrol,.0011)
        if asset=="shoebox":
            box("Tapa de cartón", (0,h-.005,0),(w,.010,d),sage,.0008)
            box("Etiqueta del talle",(0,h*.46,d/2-.0004),(.043,.014,.00035),cream,.0006)
            for i in range(8):
                box("Código de talla",(-.014+i*.003,h*.46,d/2-.00016),(.0012,.007,.00012),dark)
        else:
            box("Faja de papel", (0,h/2,0),(.015,h+.00002,d),warm,.0002)
            box("Etiqueta postal",(.015,h,.009),(.018,.00004,.013),cream,.0002)
        return
    if asset=="mate":
        lathe("Calabaza",[(.014,0),(.020,.006),(.026,.022),(.025,.032),(.019,.048)],gourd)
        lathe("Virola de acero",[(.019,.046),(.020,.047),(.020,.050),(.017,.050),(.017,.047)],steel,hollow=True)
        lathe("Yerba cebada",[(.0175,.048),(.016,.0495),(.001,.0497)],leaves)
        rng = np.random.default_rng(46)
        for i in range(32):
            x,z = rng.uniform(-.012,.012,2)
            box("Palo de yerba",(x,.04965,z),(.0017,.00032,.00065),paperline,.00015)
        workshop_solid("Bombilla",specs[-1],steel)
        return
    if asset=="kettle":
        lathe("Panza de acero",[(.028,0),(.037,.005),(.042,.022),(.040,.038),(.026,.056)],steel)
        lathe("Tapa",[(.026,.055),(.026,.056),(.022,.060),(.008,.063)],steel)
        workshop_solid("Perilla",specs[2],dark)
        for i,spec in enumerate(specs[3:]):
            workshop_solid("Pico" if i < 24 else "Asa",spec, dark if 27 <= i < 33 else steel)
        return
    if asset in ("coaster","tin"):
        r = w/2
        if asset=="coaster":
            lathe("Disco de corcho",[(r-.0005,0),(r,.0005),(r,h-.0005),(r-.0005,h)],cork,flat_caps=True)
            rng = np.random.default_rng(81)
            for i in range(100):
                a=rng.uniform(0,TAU); rho=r*.96*math.sqrt(rng.random())
                box("Grano de corcho",(rho*math.cos(a),h,rho*math.sin(a)),(.0008,.000022,.00055),endgrain)
        else:
            body = lathe("Lata pintada", [(r-.001,0),(r,.001),(r,.013),(r,.015),
                                         (r,.043),(r,.045),(r,h-.006)], sage)
            body.data.materials.append(cream)
            for face in body.data.polygons:
                if .013 < face.center.z < .015 or .043 < face.center.z < .045:
                    face.material_index = 1
            lathe("Tapa de hojalata",[(r-.0006,h-.006),(r,h-.005),(r,h-.0005),(r-.0004,h)],steel,flat_caps=True)
            # Wrap the printed leaf around the can, clear of the curved metal.
            rows = [(-.005,.022,.00015),(-.003,.026,.003),(.0003,.031,.0048),
                    (.0035,.035,.003),(.006,.038,.00015)]
            leaf = []
            for cx,y,width in rows:
                for i in range(5):
                    x = cx + width*(i/2-1)
                    leaf.append((x, y, math.sqrt(r*r-x*x)+.00012))
            faces = [(i,i+1,i+6,i+5) for row in range(len(rows)-1) for i in range(row*5,row*5+4)]
            mesh("Hoja de yerba",leaf,faces,petrol)
        return
    for i,spec in enumerate(specs):
        workshop_solid(["Pie","Placa frontal","Placa posterior","Servilletas"][i],spec,[endgrain,sage,sage,paper][i])
    for i in range(5):
        box("Pliegue de servilleta",(0,.0478,-.006+i*.003),(.056,.0004,.00055),cream,.0001)


def make_bend():
    segments = 64
    count = len(bend_section)
    vertices = []
    for step in range(segments + 1):
        angle = math.pi * step / (2 * segments)
        for radius, height in bend_section:
            vertices.append((bend_radius / 2 - radius * math.cos(angle), height,
                             -bend_radius / 2 + radius * math.sin(angle)))
    faces = []
    for step in range(segments):
        for edge in range(count):
            a = step * count + edge
            b = step * count + (edge + 1) % count
            faces.append((a, b, b + count, a + count))
    faces.extend([tuple(reversed(range(count))), tuple(range(segments * count, len(vertices)))])
    obj = mesh("Canaleta de esmalte", vertices, faces, sage)
    obj.data.materials.append(sage_dark)
    for face in obj.data.polygons:
        if face.index < segments * count:
            edge = face.index % count
            face.use_smooth = edge in (0, 2, 4, 6)
            face.material_index = 0 if edge == 3 else 1
        else:
            face.material_index = 1
    return bevel(obj, .0003)


def build(asset):
    specs=catalog[asset]
    if asset in new_scenery:
        w,h,d=specs[0]["size"]
        if asset=="bookend":
            for spec in specs: solid_from_shape("Acero plegado",spec,steel,.0002)
            return
        if asset=="pencilcase":
            box("Estuche de lona",(0,h/2,0),(w,h,d),sage_dark,.0025)
            box("Cremallera",(0,h,0),(w*.92,.0003,.002),gold,.0001)
            box("Tirador",(w*.36,h+.0003,.002),(.011,.0005,.005),gold,.0002)
            return
        if asset=="notebook":
            box("Hojas del cuaderno",(0,h/2,0),(w-.002,h-.0014,d-.002),paper,.0002)
            for y in (.00035,h-.00035): box("Tapa de cartulina",(0,y,0),(w,.0007,d),atlas_blue,.0002)
            box("Lomo cosido",(-w/2+.0006,h/2,0),(.0012,h,d),atlas_blue,.0002)
            box("Etiqueta",(.025,h+.000015,0),(.06,.00003,.03),cream,.00005)
            return
        mat=paperline if asset=="shipping" else gourd if asset=="teabox" else petrol
        box("Cuerpo cerrado",(0,(h-.006)/2,0),(w-.0006,h-.006,d-.0006),mat,.0005)
        box("Tapa completa",(0,h-.003,0),(w,.006,d),mat,.0005)
        if asset=="shipping":
            box("Cinta de papel",(0,h+.000015,0),(.028,.00003,d-.0003),warm,.00005)
            for z in (-d/2+.0001,d/2-.0001): box("Cinta lateral",(0,h/2,z),(.028,h-.001,.0001),warm)
        else:
            box("Etiqueta de la tapa",(0,h+.000015,0),(w*.42,.00003,d*.46),cream,.00005)
        return
    if asset in workshop_assets: return make_workshop(asset,specs)
    if asset=="domino": return make_domino()
    if asset=="ball": return make_ball()
    if asset=="cup": return make_cup()
    if asset=="tumbler": return make_tumbler()
    if asset=="book": return make_book()
    if asset=="liftPlatform": return make_lift_platform(specs)
    if asset=="liftStop":
        width,height,depth = specs[0]["size"]
        # Running clearance between the gate and the insides of both rails.
        return box("Compuerta del elevador",specs[0]["at"],(width-.0008,height,depth),sage_dark,.00030)
    if asset=="casebox": return make_casebox(specs[0])
    if asset=="funnel": return make_funnel()
    if asset=="launcherBase": return make_launcher_base(specs)
    if asset=="bend": return make_bend()
    if asset=="bob":
        solid_from_shape("Varilla de latón",specs[0],gold,.0002)
        r=specs[1]["size"][0]/2
        y=specs[1]["at"][1]
        lathe("Peso de esmalte",[(max(.00001,r*math.sin(math.pi*i/24)),y-r*math.cos(math.pi*i/24)) for i in range(25)],orange)
        return
    if asset=="press":
        lathe("Pulsador esmaltado",[(.00001,0),(.0155,0),(.0155,.0035),(.0148,.004),(.00001,.004)],orange)
        return
    if asset=="pencilcase":
        box("Estuche de lona",(0,.006,0),(.037,.012,.080),sage_dark,.0025)
        box("Costura de la cremallera",(0,.012,0),(.002,.0003,.075),gold,.0001)
        box("Tirador",(.002,.0123,.027),(.005,.0005,.011),gold,.0002)
        return
    materials = {
        "stand":[wood,wood,gold,gold,gold], "lever":[wood]+[warm]*8,
        "fulcrum":[sage_dark,gold,gold], "hinge":[gold], "leaf":[wood,sage_dark,sage_dark],
        "spacer":[wood], "press":[orange],
        "socket":[sage_dark], "motor":[sage_dark], "doorleaf":[warm], "slider":[sage], "housing":[sage_dark,gold,sage_dark],
        "table":[wood], "block":[wood], "ramp":[wood,endgrain,endgrain],
        "channel":[sage,sage_dark,sage_dark,wood,wood],
        "paddle":[orange], "tray":[wood,endgrain,endgrain,endgrain],
        "diverter":[sage,sage_dark,sage_dark],
    }.get(asset, [sage_dark if i == 0 else gold if "Weight" in asset or "Pin" in asset else wood for i in range(len(specs))])
    for i,(spec,mat) in enumerate(zip(specs,materials)):
        radius = {"table":.0024,"block":.0013,"paddle":.0008}.get(asset,.00030)
        solid_from_shape(f"{asset} {i+1:02}",spec,mat,radius)
    if asset in ("socket","motor"):
        y=.006 if asset=="socket" else .012
        box("Borne de latón",(0,y+.0004,0),(.005,.0008,.005),gold,.00025)
        if asset=="motor":
            box("Tapa de la pila",(-.003,.007,.00865),(.007,.008,.0003),cream,.0002)
    if asset=="doorleaf":
        box("Tirador de latón",(.038,.014,.0017),(.004,.004,.0004),gold,.0002)
    if asset=="slider":
        for i in range(9):
            box("Diente de cremallera",(-.012+.003*i,.012,-.0015),(.0015,.002,.0006),gold,.00015)

    if asset=="stand":
        box("Casquillo del péndulo",(0,.062,0),(.0045,.009,.0045),sage_dark,.00045)
    if asset=="fulcrum":
        box("Eje entre los montantes",(0,.0378,0),(.035,.002,.002),gold,.0006)
    if asset=="paddle":
        box("Punto de golpe",(0,.0142,-.00152),(.008,.0007,.00011),cream,.00005)
        box("Punto de golpe",(0,.0123,-.00152),(.008,.0007,.00011),cream,.00005)

    if asset=="block":
        for side in (-1,1):
            box("Pintura de los testeros",(side*.01791,.006,0),(.0002,.0095,.0215),warm,.00009)


def make_uv(obj, asset):
    data=obj.data
    uv = data.uv_layers.new(name="Taller UV")
    for face in data.polygons:
        major=max(range(3),key=lambda axis: abs(face.normal[axis]))
        for index in face.loop_indices:
            p=data.vertices[data.loops[index].vertex_index].co
            if major==2: u,v=p.x,-p.y
            elif major==1: u,v=p.x,p.z
            else: u,v=-p.y,p.z
            if asset in ("ramp",) and major==2: u,v=v,u
            scale = .22 if asset=="table" else .08
            uv.data[index].uv=(u/scale+.507,v/(scale/2)+.479)


def select(obj):
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active=obj


def finish(asset):
    # Apply chamfers and merge detail surfaces before export to bound draw calls.
    for obj in list(collection.objects):
        select(obj)
        for modifier in list(obj.modifiers):
            bpy.ops.object.modifier_apply(modifier=modifier.name)
        if asset in variants:
            sx, sy, sz = variants[asset]["escala"]
            obj.data.transform(Matrix.Diagonal((sx, sz, sy, 1.0)))
        make_uv(obj,asset)
    body=[o for o in collection.objects if not o.name.startswith("pipset_")]
    select(body[0])
    for obj in body: obj.select_set(True)
    if len(body)>1: bpy.ops.object.join()
    bpy.context.object.name=asset
    bpy.context.object.data.name=asset+" · Malla"
    for obj in collection.objects: obj.select_set(True)
    if (("--scenery" not in sys.argv or asset in new_scenery)
        and ("--bend" not in sys.argv or asset == "bend")
        and ("--campaign" not in sys.argv or asset in {"spacer","casebox","pencilcase","press","socket","motor","doorleaf","slider","housing"})
        and ("--new-models" not in sys.argv or asset in {"bend","stand","bob","lever","fulcrum","hinge","leaf"})
        and ("--workshop" not in sys.argv or asset in workshop_assets or asset in variants)
        and ("--sizes" not in sys.argv or asset in variants)
        and ("--devices" not in sys.argv or (asset == "funnel" or asset.startswith(("launcher","holder","spring","lift"))))):
        bpy.ops.export_scene.gltf(filepath=str(OUT / (asset+".glb")),export_format="GLB",use_selection=True,use_active_scene=True,
        export_yup=True,export_cameras=False,export_lights=False,export_animations=False,export_texcoords=True)
    collection.asset_mark()


collections=[]
for asset in model_ids:
    scene=bpy.data.scenes.new("Pieza • "+asset)
    scene.unit_settings.system="METRIC"
    bpy.context.window.scene=scene
    collection=bpy.data.collections.new(asset+" • Original")
    scene.collection.children.link(collection)
    build(variants[asset]["original"] if asset in variants else asset)
    finish(asset)
    collections.append(collection)

bpy.context.window.scene=library
for i,collection in enumerate(collections):
    instance=bpy.data.objects.new(collection.name,None)
    instance.instance_type="COLLECTION"
    instance.instance_collection=collection
    instance.location=((i%4-1.5)*.34,(1-i//4)*.25,0)
    instance.empty_display_size=.005
    library.collection.objects.link(instance)
for screen in bpy.data.screens:
    for area in screen.areas:
        if area.type=="VIEW_3D":
            area.spaces.active.region_3d.view_distance=1.05
            area.spaces.active.overlay.show_floor=False
            area.spaces.active.clip_start=.0005
            area.spaces.active.shading.color_type="MATERIAL"
bpy.context.preferences.filepaths.save_version=0
bpy.ops.wm.save_as_mainfile(filepath=str(ROOT/"art"/"Tuki.blend"),compress=True)
print("TUKI_ASSETS",len(collections))
