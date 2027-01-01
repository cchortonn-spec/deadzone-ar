"""Builds public/models/pistol.glb.

Run from the project folder:  blender -b -P art/build_pistol.py
Blender +Y becomes the pistol's barrel direction (-Z in the game).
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


build_pistol()
