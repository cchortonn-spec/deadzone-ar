"""Builds public/models/zombie.glb and public/models/pistol.glb.

Run from the project folder:  blender -b -P art/build_models.py
Each limb is its own object with its origin at the joint, so the game can
animate it by rotating it. Blender -Y becomes "forward" (+Z) for the zombie,
and Blender +Y becomes the pistol's barrel direction (-Z).
"""
import math
import os
import random

import bmesh
import bpy
from mathutils import Matrix, Vector, noise

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "public", "models")
random.seed(7)


def srgb(hex_color):
    def lin(c):
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return Vector([lin(int(hex_color[i:i + 2], 16) / 255) for i in (1, 3, 5)])


def clean_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def material(name, rough=0.9, metal=0.0, emit=None):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    m.use_backface_culling = name != "Rag"
    nodes, links = m.node_tree.nodes, m.node_tree.links
    bsdf = next(n for n in nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    if emit:
        c = (*srgb(emit), 1)
        bsdf.inputs["Base Color"].default_value = c
        bsdf.inputs["Emission Color"].default_value = c
        bsdf.inputs["Emission Strength"].default_value = 1.0
    else:
        attr = nodes.new("ShaderNodeVertexColor")
        attr.layer_name = "Col"
        links.new(attr.outputs["Color"], bsdf.inputs["Base Color"])
    return m


def to_object(name, bm, mat, paint=None, smooth=True):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    me.materials.append(mat)
    for p in me.polygons:
        p.use_smooth = smooth
    if paint:
        paint_vertices(ob, paint)
    return ob


def paint_vertices(ob, paint):
    me = ob.data
    layer = me.color_attributes.get("Col") or me.color_attributes.new("Col", "FLOAT_COLOR", "POINT")
    for v in me.vertices:
        c = paint(v.co, v.normal)
        layer.data[v.index].color = (c[0], c[1], c[2], 1)
    me.color_attributes.active_color = layer


def apply_modifiers(ob):
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
    ob.modifiers.clear()
    ob.data = me


def add_ball(bm, at, r, seg=16):
    r = Vector((r, r, r)) if isinstance(r, (int, float)) else Vector(r)
    bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=seg // 2 + 2, radius=1,
                              matrix=Matrix.Translation(at) @ Matrix.Diagonal((*r, 1)))


def add_limb(bm, a, b, ra, rb, squash=1.0):
    a, b = Vector(a), Vector(b)
    steps = max(3, int((b - a).length / (min(ra, rb) * 0.45)))
    for i in range(steps + 1):
        t = i / steps
        r = ra + (rb - ra) * t
        add_ball(bm, a.lerp(b, t), (r, r * squash, r), 12)


def sculpt(name, build, mat, paint, tris, voxel=0.012, lump=0.006, freq=14, cuts=()):
    """Fuses overlapping balls into one organic surface, then roughens and reduces it."""
    bm = bmesh.new()
    build(bm)
    ob = to_object(name, bm, mat)
    m = ob.modifiers.new("fuse", "REMESH")
    m.mode, m.voxel_size = "VOXEL", voxel
    m = ob.modifiers.new("soft", "SMOOTH")
    m.iterations, m.factor = 4, 0.5
    apply_modifiers(ob)
    for at, r in cuts:
        cb = bmesh.new()
        add_ball(cb, at, r, 20)
        cutter = to_object("cut", cb, mat)
        m = ob.modifiers.new("cut", "BOOLEAN")
        m.operation, m.object, m.solver = "DIFFERENCE", cutter, "EXACT"
        apply_modifiers(ob)
        bpy.data.objects.remove(cutter)
    for v in ob.data.vertices:
        v.co += v.normal * (noise.noise(v.co * freq) * lump + noise.noise(v.co * freq * 3) * lump * 0.35)
    ob.data.update()
    count = sum(len(p.vertices) - 2 for p in ob.data.polygons)
    if count > tris:
        m = ob.modifiers.new("reduce", "DECIMATE")
        m.ratio = tris / count
        apply_modifiers(ob)
    ob.data.materials.clear()
    ob.data.materials.append(mat)
    for p in ob.data.polygons:
        p.use_smooth = True
        p.material_index = 0
    paint_vertices(ob, paint)
    return ob


def rag(name, centre, rx, ry, height, flare, jag, mat, paint, seg=26):
    """An open, ragged ring of cloth."""
    bm = bmesh.new()
    rows = []
    for k in range(3):
        row = []
        for i in range(seg):
            a = math.tau * i / seg
            drop = height * k / 2 + (random.uniform(0, jag) * (1 if i % 2 else 0.2) if k == 2 else 0)
            f = 1 + flare * k / 2 + random.uniform(-0.015, 0.015)
            row.append(bm.verts.new((centre[0] + math.cos(a) * rx * f, centre[1] + math.sin(a) * ry * f, centre[2] - drop)))
        rows.append(row)
    for k in range(2):
        for i in range(seg):
            j = (i + 1) % seg
            bm.faces.new((rows[k][i], rows[k + 1][i], rows[k + 1][j], rows[k][j]))
    bm.normal_update()
    return to_object(name, bm, mat, paint)


def join(name, obs, pivot, parent=None):
    bpy.ops.object.select_all(action="DESELECT")
    for o in obs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = obs[0]
    if len(obs) > 1:
        bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    ob.name = ob.data.name = name
    ob.data.transform(Matrix.Translation(-Vector(pivot)))
    offset = Vector(pivot) - (Vector(parent["pivot"]) if parent else Vector())
    ob["pivot"] = list(pivot)
    if parent:
        ob.parent = parent
    ob.location = offset
    return ob


def export(filename):
    os.makedirs(OUT, exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, filename), export_format="GLB", export_yup=True,
                              export_vertex_color="ACTIVE", export_animations=False, export_apply=False)


# ---------------------------------------------------------------- zombie

def build_zombie():
    clean_scene()
    skin = material("Skin", 0.72)
    shirt = material("Shirt", 0.95)
    trousers = material("Trousers", 0.95)
    rags = material("Rag", 0.95)
    eyes = material("Eyes", 0.4, emit="#d8761c")

    pale, rot, bruise = srgb("#a7a78c"), srgb("#6a7058"), srgb("#4a3a44")
    blood, dried = srgb("#6d0f0c"), srgb("#3a0e0b")
    bone, pit = srgb("#cdbf98"), srgb("#120a08")
    cloth, dirt = srgb("#b9b4a6"), srgb("#4b4234")

    def n(co, f, off=0.0):
        return max(0.0, min(1.0, noise.noise(co * f + Vector((off, off, off))) * 0.9 + 0.5))

    def splat(co, centre, r):
        d = (co - Vector(centre)).length / r
        return max(0.0, min(1.0, (1.25 - d) * 1.6 + (n(co, 38) - 0.5) * 1.3))

    def skin_paint(co, _):
        c = pale.lerp(rot, n(co, 9)).lerp(bruise, max(0, n(co, 6, 4) - 0.6) * 1.8)
        return c

    def hand_paint(co, nor):
        return skin_paint(co, nor).lerp(dried, max(0.0, min(1.0, (0.93 - co.z) * 7)) * (0.5 + n(co, 30) * 0.5))

    def shirt_paint(co, _):
        c = cloth.lerp(dirt, n(co, 7) * 0.65 + max(0, 1.12 - co.z) * 1.1)
        for at, r in (((0.05, -0.13, 1.33), 0.13), ((-0.09, -0.12, 1.12), 0.08), ((0.02, -0.1, 1.46), 0.09)):
            c = c.lerp(blood, splat(co, at, r))
        return c

    def trouser_paint(co, _):
        c = cloth.lerp(dirt, n(co, 8) * 0.6 + max(0, 0.45 - co.z) * 1.0)
        if co.z < 0.1:
            c = srgb("#231d18").lerp(dirt, n(co, 20) * 0.5)
        return c

    eye_at = [(-0.041, -0.1, 1.692), (0.041, -0.1, 1.692)]
    mouth = (0.004, -0.112, 1.585)

    def head_paint(co, nor):
        c = skin_paint(co, nor)
        for e in eye_at:
            c = c.lerp(pit, max(0.0, min(1.0, 1.9 - (co - Vector(e)).length / 0.022)))
        c = c.lerp(blood, splat(co, (0.01, -0.1, 1.555), 0.05))
        d = Vector(((co.x - mouth[0]) / 0.036, (co.y - mouth[1]) / 0.05, (co.z - mouth[2]) / 0.03)).length
        c = c.lerp(pit, max(0.0, min(1.0, (1.15 - d) * 5)))
        return c.lerp(dried, splat(co, (-0.07, -0.01, 1.77), 0.055))

    def torso(bm):
        add_ball(bm, (0, 0.005, 1.3), (0.165, 0.112, 0.16))
        add_ball(bm, (0, 0.03, 1.38), (0.17, 0.095, 0.1))
        add_ball(bm, (0, -0.005, 1.12), (0.148, 0.102, 0.19))
        add_ball(bm, (0, 0.005, 0.98), (0.145, 0.1, 0.09))
        for s in (-1, 1):
            add_limb(bm, (s * 0.03, 0.02, 1.46), (s * 0.19, 0.01, 1.41), 0.055, 0.062)

    def neck(bm):
        add_limb(bm, (0, 0.02, 1.43), (0, -0.015, 1.57), 0.058, 0.052)
        add_ball(bm, (0, -0.03, 1.44), (0.085, 0.05, 0.022))

    t = [
        sculpt("torso", torso, shirt, shirt_paint, 2600, lump=0.013, freq=13),
        sculpt("neck", neck, skin, skin_paint, 260, lump=0.004, freq=24),
        rag("hem", (0, 0, 1.0), 0.153, 0.11, 0.1, 0.12, 0.09, rags, shirt_paint),
    ]
    torso_ob = join("Torso", t, (0, 0, 0.95))

    def head(bm):
        add_ball(bm, (0, 0.012, 1.715), (0.088, 0.108, 0.098))
        add_ball(bm, (0, -0.045, 1.665), (0.072, 0.07, 0.075))
        add_ball(bm, (0, -0.05, 1.56), (0.05, 0.058, 0.032))
        add_limb(bm, (-0.056, -0.006, 1.6), (-0.03, -0.07, 1.55), 0.026, 0.024)
        add_limb(bm, (0.056, -0.006, 1.6), (0.03, -0.07, 1.55), 0.026, 0.024)
        add_limb(bm, (-0.044, -0.087, 1.72), (0.044, -0.087, 1.72), 0.02, 0.02)
        for s in (-1, 1):
            add_ball(bm, (s * 0.056, -0.075, 1.65), (0.022, 0.026, 0.02))
            add_limb(bm, (s * 0.056, -0.06, 1.65), (s * 0.042, -0.05, 1.575), 0.022, 0.02)
            add_limb(bm, (s * 0.06, 0.0, 1.67), (s * 0.054, -0.01, 1.6), 0.03, 0.026)
            add_ball(bm, (s * 0.088, 0.012, 1.67), (0.011, 0.022, 0.032))
        add_limb(bm, (0, -0.108, 1.7), (0, -0.126, 1.652), 0.011, 0.015)

    parts = [sculpt("head", head, skin, head_paint, 2600, voxel=0.006, lump=0.005, freq=30,
                    cuts=[(e, (0.022, 0.032, 0.018)) for e in eye_at]
                    + [(mouth, (0.034, 0.05, 0.026)), ((0, -0.136, 1.644), (0.009, 0.012, 0.011))])]
    for e in eye_at:
        bm = bmesh.new()
        add_ball(bm, (e[0], e[1] + 0.012, e[2]), 0.0085, 10)
        parts.append(to_object("eye", bm, eyes, lambda *_: Vector((1, 1, 1))))
    bm = bmesh.new()
    for row, z, tip in ((0, 1.607, -0.014), (1, 1.563, 0.013)):
        for i in range(7):
            if (row, i) in ((0, 2), (1, 5)):
                continue
            a = (i - 3) * 0.3
            at = Vector((math.sin(a) * 0.033, -0.068 - math.cos(a) * 0.036, z))
            bmesh.ops.create_cone(bm, cap_ends=True, segments=5, radius1=0.005, radius2=0.0028,
                                  depth=abs(tip) * random.uniform(0.8, 1.35),
                                  matrix=Matrix.Translation(at) @ Matrix.Rotation(math.pi if tip < 0 else 0, 4, "X"))
    parts.append(to_object("teeth", bm, skin, lambda co, _: bone.lerp(dried, n(co, 60) * 0.5)))
    bm = bmesh.new()
    for _ in range(70):
        a, h = random.uniform(-0.3, math.pi + 0.3), random.uniform(0.25, 1.35)
        d = Vector((math.cos(a) * math.cos(h), math.sin(a) * math.cos(h), math.sin(h)))
        root = Vector((0, 0.012, 1.715)) + Vector((d.x * 0.087, d.y * 0.107, d.z * 0.097))
        side = d.cross(Vector((0, 0, 1))).normalized() * random.uniform(0.006, 0.012)
        fall = root + d * 0.014 + Vector((0, 0.012, -random.uniform(0.04, 0.1)))
        bm.faces.new([bm.verts.new(p) for p in (root - side, root + side, fall)])
    bm.normal_update()
    parts.append(to_object("hair", bm, rags, lambda co, _: srgb("#1d1712").lerp(dirt, n(co, 40) * 0.4)))
    join("Head", parts, (0, 0.005, 1.52), torso_ob)

    for side, s in (("L", 1), ("R", -1)):
        x = s * 0.215
        upper = [
            sculpt("upper", lambda bm: add_limb(bm, (x, 0, 1.4), (x + s * 0.012, 0, 1.13), 0.047, 0.037), skin, skin_paint, 260, lump=0.006, freq=22),
            sculpt("sleeve", lambda bm: add_limb(bm, (x - s * 0.01, 0.005, 1.415), (x + s * 0.006, 0, 1.29), 0.064, 0.056), shirt, shirt_paint, 260, lump=0.009, freq=18),
            rag("cuff", (x + s * 0.007, 0, 1.29), 0.057, 0.057, 0.045, 0.1, 0.05, rags, shirt_paint, 14),
        ]
        arm = join("Arm" + side, upper, (x, 0, 1.4), torso_ob)
        ex = x + s * 0.012

        def forearm(bm):
            add_limb(bm, (ex, 0, 1.13), (ex, 0, 0.89), 0.038, 0.024)
            add_ball(bm, (ex, -0.002, 0.845), (0.022, 0.038, 0.045))
            for i in range(4):
                y = -0.03 + i * 0.02
                knuckle = (ex, y, 0.81)
                mid = (ex - s * 0.012, y * 1.35, 0.772)
                add_limb(bm, knuckle, mid, 0.0105, 0.0095)
                add_limb(bm, mid, (ex - s * 0.034, y * 1.5, 0.742), 0.0095, 0.0065)
            add_limb(bm, (ex - s * 0.008, -0.035, 0.85), (ex - s * 0.03, -0.06, 0.8), 0.012, 0.008)

        join("Forearm" + side, [sculpt("forearm", forearm, skin, hand_paint, 900, voxel=0.006, lump=0.004, freq=30)], (ex, 0, 1.13), arm)

    for side, s in (("L", 1), ("R", -1)):
        x = s * 0.085
        thigh = sculpt("thigh", lambda bm: (add_limb(bm, (x, 0, 0.93), (x + s * 0.01, -0.005, 0.5), 0.083, 0.06)), trousers, trouser_paint, 420, lump=0.01, freq=15)
        leg = join("Leg" + side, [thigh], (x, 0, 0.92))
        kx = x + s * 0.01

        def shin(bm):
            add_limb(bm, (kx, -0.005, 0.5), (kx, 0.01, 0.15), 0.06, 0.056)

        def shoe(bm):
            add_limb(bm, (kx, 0.03, 0.05), (kx + s * 0.012, -0.13, 0.038), 0.047, 0.037)
            add_ball(bm, (kx, 0.02, 0.085), (0.042, 0.05, 0.05))

        bits = [
            sculpt("shin", shin, trousers, trouser_paint, 340, lump=0.011, freq=16),
            sculpt("shoe", shoe, skin, trouser_paint, 260, lump=0.004, freq=20),
            rag("ankle", (kx, 0.01, 0.16), 0.06, 0.062, 0.05, 0.14, 0.045, rags, trouser_paint, 14),
        ]
        join("Shin" + side, bits, (kx, -0.005, 0.5), leg)
    export("zombie.glb")


# ---------------------------------------------------------------- pistol

def box(name, at, size, mat, colour, bevel=0.0015, tilt=0.0, taper=1.0):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    for v in bm.verts:
        if v.co.z > 0:
            v.co.x *= taper
    bmesh.ops.transform(bm, verts=bm.verts, matrix=Matrix.Translation(at) @ Matrix.Rotation(tilt, 4, "X") @ Matrix.Diagonal((*size, 1)))
    bmesh.ops.bevel(bm, geom=bm.edges[:], offset=bevel, segments=2, profile=0.6, affect="EDGES")
    c = srgb(colour)
    ob = to_object(name, bm, mat, lambda co, _: c * (0.85 + 0.3 * (noise.noise(co * 90) * 0.5 + 0.5)))
    m = ob.modifiers.new("n", "WEIGHTED_NORMAL")
    m.keep_sharp = True
    apply_modifiers(ob)
    return ob


def tube(name, a, b, r, mat, colour, seg=16):
    a, b = Vector(a), Vector(b)
    bm = bmesh.new()
    rot = (b - a).to_track_quat("Z", "Y").to_matrix().to_4x4()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=seg, radius1=r, radius2=r, depth=(b - a).length,
                          matrix=Matrix.Translation((a + b) / 2) @ rot)
    c = srgb(colour)
    return to_object(name, bm, mat, lambda *_: c, smooth=False)


def build_pistol():
    clean_scene()
    steel = material("Steel", 0.38, 0.55)
    polymer = material("Polymer", 0.7)
    glove = material("Glove", 0.9)
    sight = material("Sight", 0.5, emit="#d9ffe6")

    frame = [
        box("frame", (0, 0.02, -0.004), (0.023, 0.172, 0.016), polymer, "#2c2f31"),
        box("rail", (0, 0.078, -0.014), (0.019, 0.055, 0.008), polymer, "#2c2f31"),
        box("grip", (0, -0.052, -0.055), (0.028, 0.046, 0.098), polymer, "#26292b", 0.005, -0.3),
        box("trigger", (0, 0.012, -0.022), (0.006, 0.006, 0.02), steel, "#3b3e40", 0.001, 0.25),
        tube("guard1", (0, 0.042, -0.01), (0, 0.04, -0.034), 0.0032, polymer, "#2c2f31", 8),
        tube("guard2", (0, 0.04, -0.034), (0, 0.0, -0.038), 0.0032, polymer, "#2c2f31", 8),
        tube("guard3", (0, 0.0, -0.038), (0, -0.026, -0.024), 0.0032, polymer, "#2c2f31", 8),
        box("lever", (-0.0125, -0.02, 0.0), (0.003, 0.026, 0.005), steel, "#55595c", 0.001),
        tube("barrel", (0, 0.06, 0.018), (0, 0.113, 0.018), 0.0068, steel, "#8b8f92"),
        tube("bore", (0, 0.11, 0.018), (0, 0.1135, 0.018), 0.0044, polymer, "#050505"),
    ]
    frame_ob = join("Frame", frame, (0, 0, 0))

    slide = [
        box("slide", (0, 0.016, 0.018), (0.025, 0.186, 0.026), steel, "#4a4e51", 0.003, 0, 0.82),
        box("port", (0.0065, 0.03, 0.0275), (0.0125, 0.034, 0.009), steel, "#9a9da0", 0.001),
        box("front", (0, 0.1, 0.0335), (0.0038, 0.007, 0.007), steel, "#26292b", 0.0006),
        box("rearL", (-0.0062, -0.066, 0.034), (0.0066, 0.008, 0.008), steel, "#26292b", 0.0006),
        box("rearR", (0.0062, -0.066, 0.034), (0.0066, 0.008, 0.008), steel, "#26292b", 0.0006),
    ]
    for i in range(6):
        for s in (-1, 1):
            slide.append(box("cut", (s * 0.0118, -0.064 + i * 0.006, 0.017), (0.0022, 0.0022, 0.02), steel, "#1b1d1e", 0.0004))
    for x, z, y in ((0, 0.0345, 0.0962), (-0.0062, 0.0345, -0.0702), (0.0062, 0.0345, -0.0702)):
        slide.append(box("dot", (x, y, z), (0.0022, 0.0008, 0.0022), sight, "#ffffff", 0.0002))
    join("Slide", slide, (0, 0, 0), frame_ob)

    mag = [
        box("mag", (0, -0.054, -0.06), (0.019, 0.032, 0.1), steel, "#3b3e40", 0.002, -0.3),
        box("base", (0, -0.0695, -0.107), (0.027, 0.046, 0.009), polymer, "#1d2021", 0.002, -0.3),
    ]
    join("Mag", mag, (0, 0, 0), frame_ob)

    leather, seam, sleeve = srgb("#3a352c"), srgb("#191611"), srgb("#4d5138")

    def glove_paint(co, _):
        return leather.lerp(seam, max(0, min(1, noise.noise(co * 60) * 0.8 + 0.35)))

    def hand(bm):
        add_limb(bm, (0.004, -0.08, -0.02), (0.006, -0.096, -0.07), 0.021, 0.022)
        add_ball(bm, (0.018, -0.066, -0.045), (0.014, 0.03, 0.038))
        add_limb(bm, (-0.006, -0.082, -0.016), (-0.021, -0.045, -0.006), 0.014, 0.011)
        add_limb(bm, (-0.021, -0.045, -0.006), (-0.02, -0.012, -0.008), 0.011, 0.009)
        for i in range(3):
            z, y = -0.046 - i * 0.02, -0.02 - i * 0.006
            add_limb(bm, (0.022, y - 0.035, z), (0.02, y, z - 0.001), 0.0115, 0.0115)
            add_limb(bm, (0.02, y, z - 0.001), (-0.016, y - 0.004, z), 0.0115, 0.0105)
            add_limb(bm, (-0.016, y - 0.004, z), (-0.019, y - 0.028, z), 0.0105, 0.0095)
        add_limb(bm, (0.021, -0.052, -0.024), (0.018, -0.008, -0.022), 0.0115, 0.0105)
        add_limb(bm, (0.018, -0.008, -0.022), (0.004, 0.014, -0.024), 0.0105, 0.009)
        add_limb(bm, (0.006, -0.096, -0.07), (0.016, -0.14, -0.115), 0.024, 0.026)

    def cuff(bm):
        add_limb(bm, (0.014, -0.132, -0.106), (0.06, -0.34, -0.3), 0.034, 0.05)

    arm = [
        sculpt("hand", hand, glove, glove_paint, 3000, voxel=0.0028, lump=0.0012, freq=70),
        sculpt("sleeve", cuff, glove, lambda co, _: sleeve.lerp(seam, max(0, noise.noise(co * 35)) * 0.7), 700, voxel=0.007, lump=0.007, freq=26),
    ]
    join("Hand", arm, (0, 0, 0), frame_ob)
    export("pistol.glb")


build_zombie()
build_pistol()
