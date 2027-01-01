"""Builds public/models/zombie.glb: one skinned body with a skeleton.

Run from the project folder:  blender -b -P art/build_zombie.py

Each part is sculpted in high detail from blended shapes, reduced to a light
mesh, and the lost detail is baked into a colour and a normal texture.
Blender -Y is the zombie's front (+Z in the game). Every bone points straight
up, so in the game all bones start with no rotation. The arms are sculpted
raised 45 degrees forward, halfway between hanging and reaching, so the
shoulders bend well both ways. game/zombie.ts relies on both facts.
"""
import math
import os
import random

import bpy
import numpy as np
import openvdb

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "public", "models", "zombie.glb")
COLOUR_SIZE, NORMAL_SIZE = 2048, 1024
RAISE = math.radians(45)
rng = random.Random(11)
V = lambda *a: np.array(a, dtype=np.float32)

# ------------------------------------------------------------ maths helpers


def vnoise(p, f, seed=0):
    """Smooth random values from -1 to 1. f may be one number or one per axis."""
    q = p * np.asarray(f, np.float32) + seed * 17.31
    i = np.floor(q).astype(np.int64)
    u = q - i
    u = u * u * (3 - 2 * u)
    out = 0
    for cx in (0, 1):
        for cy in (0, 1):
            for cz in (0, 1):
                h = ((i[:, 0] + cx) * 374761393 + (i[:, 1] + cy) * 668265263 + (i[:, 2] + cz) * 1274126177 + seed * 9973) & 0xFFFFFFFF
                h = ((h ^ (h >> 13)) * 1103515245) & 0xFFFFFFFF
                h = (h ^ (h >> 16)) & 0xFFFF
                w = (u[:, 0] if cx else 1 - u[:, 0]) * (u[:, 1] if cy else 1 - u[:, 1]) * (u[:, 2] if cz else 1 - u[:, 2])
                out = out + w * (h / 32767.5 - 1)
    return out.astype(np.float32)


def fbm(p, f, seed=0, octaves=3):
    f = np.asarray(f, np.float32)
    return sum(vnoise(p, f * 2 ** k, seed + k) * 0.5 ** k for k in range(octaves)) / 1.5


def step(x, a, b):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def ell(p, c, r):
    q = (p - V(*c)) / V(*r)
    k = np.linalg.norm(q, axis=1)
    g = np.linalg.norm(q / V(*r), axis=1)
    return k * (k - 1) / np.maximum(g, 1e-6)


def cap(p, a, b, ra, rb=None):
    a, b = V(*a), V(*b)
    rb = ra if rb is None else rb
    ab = b - a
    t = np.clip((p - a) @ ab / (ab @ ab), 0, 1)
    return np.linalg.norm(p - a - t[:, None] * ab, axis=1) - (ra + (rb - ra) * t)


def add(a, b, k):
    h = np.maximum(k - np.abs(a - b), 0) / k
    return np.minimum(a, b) - h * h * k / 4


def cut(a, b, k):
    return -add(-a, b, k)


def lower_arm(p, s):
    """Maps a point near a raised arm to where it would be if the arm hung down."""
    c, n = math.cos(RAISE), math.sin(RAISE)
    o = V(*SHOULDER(s))
    d = p - o
    return np.stack([d[:, 0], d[:, 1] * c - d[:, 2] * n, d[:, 1] * n + d[:, 2] * c], 1) + o


def raise_arm(p, s):
    c, n = math.cos(RAISE), math.sin(RAISE)
    o = V(*SHOULDER(s))
    d = np.atleast_2d(V(*p)) - o
    return (np.stack([d[:, 0], d[:, 1] * c + d[:, 2] * n, -d[:, 1] * n + d[:, 2] * c], 1) + o)[0]


SHOULDER = lambda s: (s * 0.182, 0.01, 1.405)
ELBOW = lambda s: (s * 0.19, 0.01, 1.125)
WRIST = lambda s: (s * 0.19, 0.0, 0.875)

# ------------------------------------------------------------ shapes


def torso_shape(p):
    d = ell(p, (0, 0.015, 1.30), (0.142, 0.098, 0.165))
    d = add(d, ell(p, (0, 0.012, 1.08), (0.108, 0.072, 0.16)), 0.06)
    d = add(d, ell(p, (0, 0.005, 0.95), (0.138, 0.092, 0.09)), 0.06)
    for s in (-1, 1):
        d = add(d, cap(p, (s * 0.03, 0.03, 1.465), (s * 0.15, 0.018, 1.425), 0.036, 0.034), 0.04)
        d = add(d, ell(p, (s * 0.178, 0.01, 1.408), (0.05, 0.05, 0.05)), 0.04)
        d = add(d, ell(p, (s * 0.07, 0.085, 1.31), (0.05, 0.022, 0.075)), 0.03)
    return d


def torso_skin(p):
    d = torso_shape(p)
    for s in (-1, 1):
        d = add(d, cap(p, (s * 0.02, -0.058, 1.425), (s * 0.155, -0.018, 1.432), 0.007), 0.02)
    ribs = np.sin((p[:, 2] + 0.35 * np.abs(p[:, 0]) + 0.25 * p[:, 1]) * math.tau / 0.036)
    zone = step(p[:, 2], 1.1, 1.16) * (1 - step(p[:, 2], 1.33, 1.38)) * step(np.abs(p[:, 0]), 0.015, 0.05)
    d = d - ribs * zone * 0.0045
    d = cut(d, ell(p, (0, -0.085, 1.13), (0.07, 0.03, 0.06)), 0.03)
    return d + fbm(p, 30, 3) * 0.0025


def shirt(p):
    d = torso_shape(p)
    for s in (-1, 1):
        q = lower_arm(p, s)
        d = add(d, cap(q, (s * 0.18, 0.01, 1.40), (s * 0.192, 0.012, 1.2), 0.042, 0.052), 0.02)
    d = add(d, ell(p, (0, 0.0, 0.9), (0.152, 0.106, 0.11)), 0.05) - 0.009
    drape = fbm(p, (26, 26, 6), 5) * 0.011
    bunch = np.abs(vnoise(p + fbm(p, 9, 8)[:, None] * 0.03, (9, 9, 24), 6)) * 0.011 * (1 - step(p[:, 2], 1.02, 1.2))
    pull = np.sin((p[:, 2] * 0.8 + np.abs(p[:, 0]) * 1.5) * 70 + fbm(p, 12, 9) * 4) * 0.0035 * step(p[:, 2], 1.2, 1.32)
    # Hangs clear of the ribs, rather than clinging to each one.
    return np.minimum(d + drape * 0.8 + bunch + pull, torso_shape(p) + drape * 0.3 - 0.0165)


def shirt_gone(p):
    """Above zero where the cloth is torn away."""
    wob = fbm(p, 24, 12) * 0.05 + vnoise(p, 75, 13) * 0.018
    gone = (0.90 + 0.06 * vnoise(p, (16, 16, 0.1), 14) + wob * 0.6) - p[:, 2]
    gone = np.maximum(gone, 0.012 - ell(p, (0, -0.012, 1.487), (0.075, 0.072, 0.05)) + wob * 0.15)
    for c, r in (((-0.085, -0.085, 1.19), (0.03, 0.06, 0.075)), ((0.1, -0.06, 1.05), (0.045, 0.06, 0.03)),
                 ((0.05, 0.11, 1.28), (0.035, 0.05, 0.08)), ((0.05, -0.1, 1.335), (0.012, 0.05, 0.05))):
        gone = np.maximum(gone, -ell(p, c, r) + wob * 0.7)
    for s in (-1, 1):
        q = lower_arm(p, s)
        arm = step(np.abs(p[:, 0]), 0.13, 0.15)
        gone = np.maximum(gone, np.where(arm > 0.5, (1.232 if s > 0 else 1.275) + wob * 1.1 - q[:, 2], -1))
    return gone


def trousers(p):
    d = ell(p, (0, 0.004, 0.935), (0.146, 0.102, 0.11))
    for s in (-1, 1):
        leg = add(cap(p, (s * 0.088, 0, 0.9), (s * 0.095, -0.004, 0.52), 0.076, 0.055),
                  cap(p, (s * 0.095, -0.002, 0.5), (s * 0.097, 0.012, 0.08), 0.055, 0.056), 0.04)
        d = add(d, leg, 0.028)
    z = p[:, 2]
    knees = np.exp(-((z - 0.5) / 0.09) ** 2) + np.exp(-((z - 0.14) / 0.09) ** 2) * 1.3 + np.exp(-((z - 0.86) / 0.06) ** 2) * 0.6
    creases = np.abs(vnoise(p + fbm(p, 8, 21)[:, None] * 0.04, (7, 9, 30), 22)) * 0.016 * np.clip(knees, 0, 1.2)
    return np.minimum(d - 0.004 + creases + fbm(p, (20, 20, 5), 23) * 0.008, leg_skin(p) - 0.009)


def trousers_gone(p):
    wob = fbm(p, 26, 25) * 0.05 + vnoise(p, 80, 26) * 0.018
    gone = p[:, 2] - 0.99
    gone = np.maximum(gone, np.where(p[:, 0] > 0, 0.095, 0.2) + wob * 1.3 - p[:, 2])
    for c, r in (((-0.1, -0.055, 0.5), (0.034, 0.05, 0.05)), ((0.1, -0.07, 0.72), (0.02, 0.05, 0.055))):
        gone = np.maximum(gone, -ell(p, c, r) + wob * 0.7)
    return gone


def leg_skin(p):
    d = None
    for s in (-1, 1):
        leg = add(cap(p, (s * 0.092, 0, 0.8), (s * 0.095, 0, 0.5), 0.055, 0.042), cap(p, (s * 0.095, 0.005, 0.47), (s * 0.095, 0.012, 0.09), 0.041, 0.028), 0.03)
        leg = add(leg, ell(p, (s * 0.095, -0.036, 0.505), (0.026, 0.016, 0.03)), 0.015)
        leg = add(leg, ell(p, (s * 0.095, 0.03, 0.36), (0.034, 0.03, 0.09)), 0.02)
        d = leg if d is None else np.minimum(d, leg)
    return d + fbm(p, 40, 31) * 0.003


def shoes(p):
    d = None
    for s in (-1, 1):
        x = s * 0.095
        shoe = ell(p, (x + s * 0.004, -0.105, 0.036), (0.045, 0.075, 0.036))
        shoe = add(shoe, ell(p, (x, 0.025, 0.045), (0.036, 0.05, 0.045)), 0.03)
        shoe = add(shoe, cap(p, (x, 0.012, 0.06), (x, 0.014, 0.115), 0.04, 0.041), 0.03)
        shoe = add(shoe, cap(p, (x, -0.02, 0.07), (x, -0.09, 0.045), 0.03, 0.026), 0.03)
        sole = np.maximum(shoe - 0.005, np.abs(p[:, 2] - 0.012) - 0.011)
        shoe = np.minimum(np.maximum(shoe, 0.01 - p[:, 2]), sole)
        d = shoe if d is None else np.minimum(d, shoe)
    laces = np.sin(p[:, 1] * 420) * step(-p[:, 1], 0.01, 0.03) * (1 - step(-p[:, 1], 0.075, 0.09)) * step(p[:, 2], 0.05, 0.06)
    return d - laces * 0.0016 + fbm(p, 45, 35) * 0.002


EYES = [(-0.031, -0.0795, 1.637), (0.031, -0.0795, 1.637)]


def head(p):
    x, y, z = p.T
    d = ell(p, (0, 0.018, 1.678), (0.076, 0.095, 0.08))
    d = add(d, ell(p, (0, -0.03, 1.668), (0.064, 0.06, 0.062)), 0.03)
    d = add(d, ell(p, (0, -0.032, 1.605), (0.05, 0.052, 0.07)), 0.03)
    d = add(d, ell(p, (0, -0.066, 1.574), (0.032, 0.029, 0.03)), 0.022)
    d = add(d, ell(p, (0, -0.079, 1.535), (0.02, 0.016, 0.016)), 0.022)
    d = add(d, cap(p, (0, -0.088, 1.648), (0, -0.113, 1.61), 0.0075, 0.0095), 0.014)
    for s in (-1, 1):
        d = add(d, cap(p, (s * 0.01, -0.089, 1.657), (s * 0.05, -0.07, 1.659), 0.0115, 0.01), 0.016)
        d = add(d, cap(p, (s * 0.045, -0.066, 1.614), (s * 0.067, -0.012, 1.626), 0.0125, 0.01), 0.018)
        d = add(d, cap(p, (s * 0.056, 0.0, 1.588), (s * 0.019, -0.074, 1.54), 0.0135, 0.0125), 0.02)
        d = add(d, ell(p, (s * 0.0105, -0.1035, 1.606), (0.0078, 0.009, 0.0075)), 0.008)
        ear = cut(ell(p, (s * 0.081, 0.018, 1.632), (0.009, 0.021, 0.031)), ell(p, (s * 0.09, 0.008, 1.634), (0.008, 0.011, 0.018)), 0.006)
        d = add(d, ear, 0.01)
        d = cut(d, ell(p, (s * 0.031, -0.098, 1.637), (0.0195, 0.025, 0.0135)), 0.012)
        d = cut(d, ell(p, (s * 0.067, -0.05, 1.588), (0.02, 0.032, 0.022)), 0.028)
        d = cut(d, ell(p, (s * 0.083, -0.045, 1.668), (0.016, 0.03, 0.026)), 0.02)
        d = cut(d, ell(p, (s * 0.0062, -0.108, 1.5995), (0.0038, 0.0055, 0.0045)), 0.003)
        # Eyelids, drooping more on one side.
        lid = np.abs(np.linalg.norm((p - V(s * 0.031, -0.0795, 1.637)), axis=1) - 0.0142) - 0.0016
        open_by = 0.0062 if s > 0 else 0.0042
        lid = np.maximum(lid, open_by - np.abs(z - 1.6365 + 0.0015 * (s < 0)))
        lid = np.maximum(lid, y + 0.072)
        d = add(d, lid, 0.005)
        d = add(d, cap(p, (s * 0.022, -0.045, 1.52), (s * 0.03, 0.0, 1.455), 0.009), 0.02)
    d = add(d, cap(p, (0, 0.022, 1.57), (0, 0.018, 1.40), 0.046, 0.05), 0.03)
    d = add(d, ell(p, (0, -0.038, 1.495), (0.013, 0.012, 0.016)), 0.018)
    d = add(d, ell(p, (0, 0.0, 1.40), (0.1, 0.06, 0.04)), 0.05)
    # Lips, mouth and a torn cheek that shows the teeth.
    lips = np.abs(z - 1.5725) - 0.0095
    d = d - 0.0022 * (1 - step(np.abs(lips), 0, 0.005)) * (1 - step(np.abs(x), 0.016, 0.026)) * step(-y, 0.06, 0.075)
    mouth = ell(p, (0.002, -0.088, 1.5725), (0.0245, 0.048, 0.0095))
    tear = ell(p, (0.032, -0.072, 1.573), (0.019, 0.024, 0.0105)) + fbm(p, 90, 41) * 0.005
    d = cut(d, add(mouth, tear, 0.006), 0.004)
    gash = ell(p, (-0.042, -0.062, 1.69), (0.006, 0.03, 0.026)) + fbm(p, 80, 42) * 0.005
    d = cut(d, gash + 0.002, 0.004)
    wrinkle = np.sin((z + fbm(p, 24, 43) * 0.012) * math.tau / 0.0085) * 0.0009 * step(z, 1.663, 1.675) * step(-y, 0.05, 0.08)
    sag = np.sin((z * 1.0 + np.abs(x) * 1.6 + fbm(p, 20, 44) * 0.014) * math.tau / 0.011) * 0.0008 * (1 - step(z, 1.60, 1.625)) * step(-y, 0.0, 0.03)
    return d + wrinkle + sag + fbm(p, 45, 45) * 0.0026 + fbm(p, 150, 46) * 0.0007


def arm(s):
    turn = math.radians(62)
    thumb = V(-s * math.sin(turn), -math.cos(turn), 0)
    palm = V(-s * math.cos(turn), math.sin(turn), 0)
    down = V(0, 0, -1)
    wrist = V(*WRIST(s))

    def shape(p):
        q = lower_arm(p, s)
        sh, el = SHOULDER(s), ELBOW(s)
        d = cap(q, sh, el, 0.041, 0.031)
        d = add(d, ell(q, (s * 0.187, -0.014, 1.27), (0.033, 0.03, 0.075)), 0.02)
        d = add(d, ell(q, (s * 0.19, 0.03, 1.125), (0.019, 0.016, 0.022)), 0.015)
        d = add(d, cap(q, el, WRIST(s), 0.032, 0.0195), 0.03)
        d = add(d, ell(q, (s * 0.19, 0.0, 1.05), (0.036, 0.034, 0.075)), 0.025)
        for side in (-1, 1):
            a = wrist + thumb * 0.012 * side
            d = add(d, cap(q, a + V(0, 0, 0.16), a, 0.009, 0.0125), 0.012)
        for i in range(4):
            across = 0.031 - 0.0205 * i
            long = (0.95, 1.06, 1.0, 0.8)[i]
            base = wrist + down * (0.088 - 0.006 * abs(i - 1)) + thumb * across
            d = add(d, cap(q, wrist + thumb * across * 0.5 + down * 0.008, base, 0.0125, 0.0105), 0.013)
            bend = (0.25, 0.42, 0.3, 0.55)[i]
            at, r = base, 0.0092
            for k, length in enumerate((0.044, 0.028, 0.024)):
                a = bend + k * 0.5
                to = at + (down * math.cos(a) + palm * math.sin(a) + thumb * (1.5 - i) * 0.09) * length * long
                d = add(d, cap(q, at, to, r, r - 0.0014), 0.005)
                d = add(d, ell(q, tuple(at - palm * 0.001), (r * 1.08,) * 3), 0.004)
                at, r = to, r - 0.0012
        t0 = wrist + down * 0.022 + thumb * 0.022
        t1 = t0 + (down * 0.75 + thumb * 0.55 + palm * 0.35) * 0.045
        t2 = t1 + (down * 0.9 + thumb * 0.1 + palm * 0.4) * 0.033
        t3 = t2 + (down * 0.8 + palm * 0.6) * 0.024
        d = add(d, cap(q, t0, t1, 0.0145, 0.0108), 0.012)
        d = add(d, cap(q, t1, t2, 0.0105, 0.0088), 0.005)
        d = add(d, cap(q, t2, t3, 0.0088, 0.0066), 0.005)
        for i in range(4):
            tendon = cap(q, wrist - palm * 0.011 + thumb * 0.008 * (1.5 - i), wrist + down * 0.085 - palm * 0.0085 + thumb * (0.031 - 0.0205 * i), 0.0022)
            d = add(d, tendon, 0.005)
        if s < 0:
            d = cut(d, ell(q, (s * 0.216, -0.012, 1.02), (0.012, 0.018, 0.034)) + fbm(q, 90, 51) * 0.007, 0.004)
        veins = np.abs(vnoise(q, (55, 55, 18), 52))
        return d - 0.0012 * (1 - step(veins, 0.0, 0.12)) * (1 - step(q[:, 2], 1.1, 1.2)) + fbm(q, 55, 53) * 0.0022
    return shape


# ------------------------------------------------------------ colour


def srgb(h):
    c = np.array([int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)])
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4).astype(np.float32)


def mix(a, b, t):
    return a + (b - a) * np.clip(t, 0, 1)[:, None]


BLOOD, DRIED, DIRT = srgb("#480a06"), srgb("#230a07"), srgb("#40382c")


def flesh(p):
    c = np.repeat(srgb("#9c9480")[None], len(p), 0)
    c = mix(c, srgb("#787a66"), fbm(p, 11, 61) * 0.9 + 0.35)
    c = mix(c, srgb("#6d5660"), (fbm(p, 8, 62) - 0.1) * 1.5)
    veins = np.abs(vnoise(p + fbm(p, 20, 63)[:, None] * 0.02, 26, 64))
    c = mix(c, srgb("#56596a"), (1 - step(veins, 0.0, 0.07)) * 0.5 * step(fbm(p, 9, 65), -0.1, 0.3))
    c = mix(c, srgb("#57332c"), step(vnoise(p, 120, 66), 0.72, 0.9) * 0.6)
    return c


def splat(p, c, r, seed=70):
    d = np.linalg.norm((p - V(*c)) / (V(*r) if isinstance(r, tuple) else r), axis=1)
    return np.clip((0.95 - d) * 2.6 + fbm(p, (46, 46, 13), seed) * 3.2, 0, 1)


def paint_head(p, n):
    c = flesh(p)
    x, y, z = p.T
    for e in EYES:
        d = np.linalg.norm((p - V(*e)) * V(0.85, 0.6, 1.0), axis=1)
        c = mix(c, srgb("#4a3138"), (1 - step(d, 0.012, 0.03)) * 0.85)
        c = mix(c, srgb("#6e2a26"), (1 - step(d, 0.0135, 0.0165)) * 0.7)
    c = mix(c, srgb("#6b4a4a"), (1 - step(np.abs(z - 1.5725), 0.006, 0.014)) * (1 - step(np.abs(x), 0.02, 0.03)) * step(-y, 0.06, 0.07))
    c = mix(c, BLOOD, splat(p, (0.012, -0.085, 1.545), (0.034, 0.05, 0.034)) * 0.9)
    c = mix(c, DRIED, splat(p, (0.008, -0.05, 1.49), (0.03, 0.05, 0.05), 72) * 0.8)
    c = mix(c, BLOOD, splat(p, (-0.042, -0.068, 1.685), (0.014, 0.03, 0.03), 73))
    c = mix(c, DRIED, splat(p, (-0.05, -0.06, 1.63), (0.012, 0.03, 0.05), 74) * 0.7)
    inside = np.minimum(ell(p, (0.002, -0.084, 1.5725), (0.0255, 0.05, 0.0105)), ell(p, (0.032, -0.07, 1.573), (0.0195, 0.0245, 0.011)))
    c = mix(c, srgb("#260a09"), 1 - step(inside, -0.0005, 0.0012))
    return mix(c, srgb("#3a322b"), step(z, 1.70, 1.74) * 0.45 * step(y, -0.06, 0.0))


def paint_arm(s):
    def paint(p, n):
        q = lower_arm(p, s)
        c = flesh(p)
        low = 0.9 - q[:, 2]
        c = mix(c, DRIED, step(low + fbm(p, 30, 81) * 0.07, 0.0, 0.1) * 0.85)
        c = mix(c, DIRT, step(low + fbm(p, 50, 82) * 0.06, 0.08, 0.16) * 0.5)
        if s < 0:
            wound = ell(q, (s * 0.212, -0.012, 1.02), (0.016, 0.022, 0.038)) + fbm(q, 90, 51) * 0.007
            c = mix(c, DRIED, splat(q, (s * 0.2, -0.012, 0.99), (0.04, 0.045, 0.08), 83) * 0.9)
            c = mix(c, srgb("#7a1a14"), 1 - step(wound, -0.002, 0.003))
        return c
    return paint


def paint_torso(p, n):
    c = flesh(p)
    c = mix(c, BLOOD, splat(p, (-0.08, -0.08, 1.19), (0.05, 0.06, 0.07), 85))
    return mix(c, DRIED, splat(p, (0.1, -0.06, 1.04), (0.05, 0.06, 0.05), 86) * 0.8)


def paint_legs(p, n):
    return mix(mix(flesh(p), DRIED, splat(p, (-0.095, -0.04, 0.5), 0.06, 87) * 0.9), DIRT, 1 - step(p[:, 2], 0.08, 0.3))


def cloth(p, seed, low):
    c = np.repeat(srgb("#c9c4b6")[None], len(p), 0)
    c = mix(c, DIRT, fbm(p, 7, seed) * 0.8 + 0.28)
    c = mix(c, DIRT, (1 - step(p[:, 2], low, low + 0.25)) * (0.55 + fbm(p, 14, seed + 3)))
    return mix(c, srgb("#8d8676"), step(fbm(p, 30, seed + 5), 0.1, 0.5) * 0.5)


def paint_shirt(p, n):
    c = cloth(p, 91, 0.9)
    for at, r, seed in (((0.02, -0.11, 1.38), (0.085, 0.09, 0.1), 95), ((-0.085, -0.09, 1.17), (0.06, 0.07, 0.11), 96), ((0.03, -0.1, 1.24), (0.035, 0.09, 0.12), 97), ((0.12, 0.05, 1.33), (0.07, 0.07, 0.06), 98)):
        t = splat(p, at, r, seed)
        c = mix(mix(c, DRIED, t * 0.9), BLOOD, (t - 0.55) * 1.6)
    edge = shirt_gone(p)
    return mix(c, DIRT * 0.6, step(edge, -0.022, -0.002) * 0.75)


def paint_trousers(p, n):
    c = cloth(p, 101, 0.1)
    c = mix(c, DRIED, splat(p, (-0.09, -0.06, 0.47), (0.05, 0.06, 0.09), 105) * 0.85)
    c = mix(c, DRIED, splat(p, (0.08, -0.07, 0.8), (0.05, 0.07, 0.07), 106) * 0.7)
    seam = 1 - step(np.abs(np.abs(p[:, 0]) - 0.093 - 0.055) + np.abs(p[:, 1]) * 0.3, 0.0, 0.006)
    return mix(mix(c, DIRT, seam * 0.5), DIRT * 0.6, step(trousers_gone(p), -0.022, -0.002) * 0.75)


def paint_shoes(p, n):
    c = np.repeat(srgb("#2a231d")[None], len(p), 0)
    c = mix(c, DIRT, fbm(p, 22, 111) + 0.25)
    return mix(c, srgb("#5a5142"), (1 - step(p[:, 2], 0.02, 0.026)) * 0.8)


# ------------------------------------------------------------ meshes


def mesh_object(name, verts, faces):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(v) for v in verts], [], [tuple(f) for f in faces])
    me.update()
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
    return ob


def coords(ob):
    a = np.empty(len(ob.data.vertices) * 3, np.float32)
    ob.data.vertices.foreach_get("co", a)
    return a.reshape(-1, 3)


def normals(ob):
    a = np.empty(len(ob.data.vertices) * 3, np.float32)
    ob.data.vertices.foreach_get("normal", a)
    return a.reshape(-1, 3)


def sculpt(name, shape, lo, hi, voxel):
    """Turns a shape (distance function) into a detailed mesh."""
    lo, hi = V(*lo), V(*hi)
    size = np.ceil((hi - lo) / voxel).astype(int) + 1
    axes = [lo[i] + np.arange(size[i], dtype=np.float32) * voxel for i in range(3)]
    d = np.empty(size, np.float32)
    for i, x in enumerate(np.array_split(np.arange(size[0]), max(1, size[0] // 24))):
        g = np.stack(np.meshgrid(axes[0][x], axes[1], axes[2], indexing="ij"), -1).reshape(-1, 3)
        d[x] = shape(g).reshape(len(x), size[1], size[2])
    grid = openvdb.FloatGrid(float(d.max()))
    grid.copyFromArray(d)
    pts, quads = grid.convertToQuads(0.0)
    ob = mesh_object(name, pts * voxel + lo, quads[:, ::-1])
    keep_largest(ob)
    me = ob.data
    c, n = coords(ob), normals(ob)
    if np.mean(shape(c[::50] + n[::50] * voxel) > 0) < 0.5:
        me.flip_normals()
    return ob


def keep_largest(ob):
    """Drops stray islands, such as sealed air pockets inside the sculpt."""
    me = ob.data
    parent = np.arange(len(me.vertices))
    edges = np.empty(len(me.edges) * 2, np.int64)
    me.edges.foreach_get("vertices", edges)
    a, b = edges.reshape(-1, 2).T
    while True:
        low = np.minimum(parent[a], parent[b])
        new = parent.copy()
        np.minimum.at(new, a, low)
        np.minimum.at(new, b, low)
        new = new[new]
        if (new == parent).all():
            break
        parent = new
    ids, counts = np.unique(parent, return_counts=True)
    drop = np.isin(parent, ids[counts < max(400, counts.max() * 0.15)])
    remove_vertices(ob, drop)


def remove_vertices(ob, mask):
    import bmesh
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bm.verts.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[bm.verts[i] for i in np.nonzero(mask)[0]], context="VERTS")
    bm.to_mesh(ob.data)
    bm.free()


def colour(ob, paint):
    me = ob.data
    layer = me.color_attributes.new("Col", "FLOAT_COLOR", "POINT")
    c = np.ones((len(me.vertices), 4), np.float32)
    c[:, :3] = np.clip(paint(coords(ob), normals(ob)), 0, 1)
    layer.data.foreach_set("color", c.ravel())
    me.color_attributes.active_color = layer


def reduce(ob, tris, gone=None):
    low = ob.copy()
    low.data = ob.data.copy()
    low.name = ob.name + "_low"
    bpy.context.collection.objects.link(low)
    if gone:
        remove_vertices(low, gone(coords(low)) > 0)
    count = sum(len(p.vertices) - 2 for p in low.data.polygons)
    m = low.modifiers.new("reduce", "DECIMATE")
    m.ratio = min(1, tris / count)
    m.use_collapse_triangulate = True
    me = bpy.data.meshes.new_from_object(low.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    low.modifiers.clear()
    low.data = me
    return low


def ball(c, r, seg=14):
    vs, fs = [], []
    for i in range(seg // 2 + 1):
        a = math.pi * i / (seg // 2)
        for j in range(seg):
            b = math.tau * j / seg
            vs.append((c[0] + r * math.sin(a) * math.cos(b), c[1] - r * math.cos(a), c[2] + r * math.sin(a) * math.sin(b)))
    for i in range(seg // 2):
        for j in range(seg):
            k = (j + 1) % seg
            fs.append((i * seg + j, i * seg + k, (i + 1) * seg + k, (i + 1) * seg + j))
    return vs, fs


def eyes_and_teeth():
    vs, fs, cols = [], [], []

    def put(v, f, c):
        fs.extend(tuple(i + len(vs) for i in face) for face in f)
        vs.extend(v)
        cols.extend(c)
    for e in EYES:
        v, f = ball(e, 0.0132)
        a = np.array(v, np.float32) - V(*e)
        aim = np.degrees(np.arccos(np.clip(-a[:, 1] / 0.0132, -1, 1)))
        c = np.repeat(srgb("#d6cdb2")[None], len(v), 0)
        c = mix(c, srgb("#7d3b32"), step(aim, 45, 80) * 0.8)
        c = mix(c, srgb("#c4cdc4"), 1.0 * (aim < 30))
        put(v, f, mix(c, srgb("#4c5250"), 1.0 * (aim < 5)))
    for top in (True, False):
        for i in range(11):
            if (top, i) in ((True, 3), (False, 7), (False, 2)):
                continue
            a = (i - 5) * 0.235
            r = 0.0285 if top else 0.0265
            at = V(math.sin(a) * r, -0.056 - math.cos(a) * 0.030, 1.5825 if top else 1.5615)
            out, side = V(math.sin(a), -math.cos(a), 0), V(math.cos(a), math.sin(a), 0)
            w, h = 0.0031 * rng.uniform(0.85, 1.1), rng.uniform(0.0075, 0.0115) * (-1 if top else 1)
            v = [at + side * w * sx * (0.8 if k else 1) + out * 0.0022 * sy + V(0, 0, h * k + 0.0) for k in (0, 1) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
            f = [(0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7), (4, 5, 6, 7)]
            c = srgb("#c2ad7c") * rng.uniform(0.65, 1.1)
            put(v, f if not top else [x[::-1] for x in f], [mix(c[None], DRIED, V(0.75 if k < 4 else 0.15))[0] for k in range(8)])
    ob = mesh_object("wet", vs, fs)
    cols = np.array(cols)
    colour(ob, lambda p, n: cols)
    return ob


def hair():
    vs, fs, cols = [], [], []
    c, r = V(0, 0.018, 1.678), V(0.079, 0.098, 0.083)
    while len(fs) < 900:
        az, up = rng.uniform(-math.pi, math.pi), rng.uniform(0.15, 1.0)
        flat = math.sqrt(1 - up * up)
        d = V(math.sin(az) * flat, math.cos(az) * flat, up)
        root = c + d * r
        if root[1] < -0.045 or vnoise(root[None], 22, 121)[0] < -0.25 or (root[2] < 1.66 and abs(root[0]) > 0.06 and root[1] < 0.03):
            continue
        at, heading = root, d * 0.25 + V(rng.uniform(-0.5, 0.5), rng.uniform(-0.15, 0.7), 0)
        width, length = rng.uniform(0.0025, 0.0065), rng.uniform(0.05, 0.16)
        shade = srgb("#2b231b") * rng.uniform(0.5, 1.6)
        base = len(vs)
        for k in range(6):
            q = (at - c) / r
            out = q / np.linalg.norm(q)
            lift = np.linalg.norm(q)
            if lift < 1.03:
                at = c + out * r * (1.03 + rng.uniform(0, 0.05))
            heading = heading * 0.6 + V(0, 0, -0.75) + V(rng.uniform(-0.12, 0.12), rng.uniform(-0.12, 0.12), 0)
            heading -= out * min(0.0, heading @ out)
            go = heading / np.linalg.norm(heading)
            side = np.cross(go, out)
            side = side / max(np.linalg.norm(side), 1e-4) * width * (1 - (k / 5) ** 2 * 0.85)
            vs += [at - side, at + side]
            cols += [shade, shade]
            if k:
                fs.append((base + k * 2 - 2, base + k * 2 - 1, base + k * 2 + 1, base + k * 2))
            at = at + go * length / 5
    ob = mesh_object("hair", vs, fs)
    cols = np.array(cols)
    colour(ob, lambda p, n: cols)
    return ob


# ------------------------------------------------------------ skeleton

BONES = {
    "Hips": (None, (0, 0, 0.93)), "Spine": ("Hips", (0, 0.01, 1.04)), "Chest": ("Spine", (0, 0.015, 1.2)),
    "Neck": ("Chest", (0, 0.02, 1.45)), "Head": ("Neck", (0, 0.01, 1.55)), "Jaw": ("Head", (0, 0.0, 1.592)),
}
for tag, s in (("L", 1), ("R", -1)):
    BONES["Arm" + tag] = ("Chest", SHOULDER(s))
    BONES["Forearm" + tag] = ("Arm" + tag, tuple(raise_arm(ELBOW(s), s)))
    BONES["Hand" + tag] = ("Forearm" + tag, tuple(raise_arm(WRIST(s), s)))
    BONES["Leg" + tag] = ("Hips", (s * 0.095, 0, 0.92))
    BONES["Shin" + tag] = ("Leg" + tag, (s * 0.095, 0, 0.5))
    BONES["Foot" + tag] = ("Shin" + tag, (s * 0.095, 0, 0.09))


def reach_of(bone):
    """The line segments a bone moves, with how thick the body is around each."""
    s = 1 if bone.endswith("L") else -1
    up = lambda *c: tuple(raise_arm(c, s))
    return {
        "Hips": [((-0.06, 0, 0.93), (0.06, 0, 0.93), 0.1)],
        "Spine": [((0, 0.01, 1.05), (0, 0.01, 1.15), 0.1)],
        "Chest": [((0, 0.01, 1.25), (0, 0.01, 1.38), 0.12), ((-0.11, 0.015, 1.415), (0.11, 0.015, 1.415), 0.06)],
        "Neck": [((0, 0.02, 1.46), (0, 0.01, 1.53), 0.05)],
        "Head": [((0, 0, 1.6), (0, 0.01, 1.7), 0.08), ((0, -0.05, 1.59), (0, -0.05, 1.65), 0.05)],
        "Arm": [(SHOULDER(s), raise_arm(ELBOW(s), s), 0.045)],
        "Forearm": [(raise_arm(ELBOW(s), s), raise_arm(WRIST(s), s), 0.033)],
        "Hand": [(raise_arm(WRIST(s), s), up(s * 0.18, 0.01, 0.75), 0.03)],
        "Leg": [((s * 0.092, 0, 0.84), (s * 0.095, 0, 0.5), 0.07)],
        "Shin": [((s * 0.095, 0, 0.5), (s * 0.095, 0, 0.09), 0.05)],
        "Foot": [((s * 0.095, 0, 0.06), (s * 0.1, -0.12, 0.03), 0.05)],
    }[bone[:-1] if bone[-1] in "LR" and bone[:-1] in ("Arm", "Forearm", "Hand", "Leg", "Shin", "Foot") else bone]


def bind(ob, bones, jaw=None):
    p = coords(ob)
    w = np.stack([np.max([(r / np.maximum(cap(p, a, b, 0), 0.004)) ** 5 for a, b, r in reach_of(k)], 0) for k in bones], 1)
    w /= w.sum(1, keepdims=True)
    names = list(bones)
    if jaw:
        j = jaw(p)
        w = np.concatenate([w * (1 - j)[:, None], j[:, None]], 1)
        names.append("Jaw")
    w[w < 0.02] = 0
    if w.shape[1] > 4:
        w[w < np.sort(w, 1)[:, -4:-3]] = 0
    w /= w.sum(1, keepdims=True)
    for k, name in enumerate(names):
        group = ob.vertex_groups.new(name=name)
        for i in np.nonzero(w[:, k])[0]:
            group.add([int(i)], float(w[i, k]), "REPLACE")


def jaw_skin(p):
    x, y, z = p.T
    spread = 0.004 + 0.03 * step(np.hypot(x * 1.0, np.minimum(0, -y - 0.085) * 0.8), 0.022, 0.06)
    return step(1.5725 - z, -spread, spread) * step(-y, -0.005, 0.03) * step(z, 1.5, 1.53)


def jaw_teeth(p):
    return ((p[:, 2] < 1.5725) & (p[:, 2] > 1.5)).astype(np.float32)


# ------------------------------------------------------------ textures


def sculpt_material(name, bump, scale):
    """Shown only while baking: painted colour plus fine surface grain."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    col = nt.nodes.new("ShaderNodeVertexColor")
    col.layer_name = "Col"
    where = nt.nodes.new("ShaderNodeTexCoord")
    grain = nt.nodes.new("ShaderNodeTexNoise")
    grain.inputs["Scale"].default_value = scale
    grain.inputs["Detail"].default_value = 4
    nt.links.new(where.outputs["Object"], grain.inputs["Vector"])
    shade = nt.nodes.new("ShaderNodeMapRange")
    shade.inputs["To Min"].default_value, shade.inputs["To Max"].default_value = 0.62, 1.38
    nt.links.new(grain.outputs[0], shade.inputs["Value"])
    mul = nt.nodes.new("ShaderNodeVectorMath")
    mul.operation = "SCALE"
    nt.links.new(col.outputs["Color"], mul.inputs[0])
    nt.links.new(shade.outputs[0], mul.inputs["Scale"])
    nt.links.new(mul.outputs[0], bsdf.inputs["Base Color"])
    b = nt.nodes.new("ShaderNodeBump")
    b.inputs["Strength"].default_value = 1
    b.inputs["Distance"].default_value = bump
    nt.links.new(grain.outputs[0], b.inputs["Height"])
    nt.links.new(b.outputs[0], bsdf.inputs["Normal"])
    return m


def select(obs, active=None):
    bpy.ops.object.select_all(action="DESELECT")
    for o in obs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = active or obs[0]


def unwrap(parts):
    lows = [p["low"] for p in parts]
    select(lows)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(70), island_margin=0.0)
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.average_islands_scale()
    bpy.ops.object.mode_set(mode="OBJECT")
    for p in parts:
        uv = p["low"].data.uv_layers.active.data
        a = np.empty(len(uv) * 2, np.float32)
        uv.foreach_get("uv", a)
        uv.foreach_set("uv", a * p["detail"])
    select(lows)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.pack_islands(margin=0.003)
    bpy.ops.object.mode_set(mode="OBJECT")


def bake(parts):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    target = bpy.data.materials.new("target")
    target.use_nodes = True
    node = target.node_tree.nodes.new("ShaderNodeTexImage")
    target.node_tree.nodes.active = node
    for p in parts:
        p["low"].data.materials.clear()
        p["low"].data.materials.append(target)
    images = {}
    for kind, size, samples in (("DIFFUSE", COLOUR_SIZE, 4), ("AO", NORMAL_SIZE, 48), ("NORMAL", NORMAL_SIZE, 8)):
        image = bpy.data.images.new(kind, size, size, float_buffer=False, alpha=False)
        image.colorspace_settings.name = "sRGB" if kind == "DIFFUSE" else "Non-Color"
        image.generated_color = {"DIFFUSE": (0.3, 0.27, 0.22, 1), "AO": (1, 1, 1, 1), "NORMAL": (0.5, 0.5, 1, 1)}[kind]
        node.image = images[kind] = image
        scene.cycles.samples = samples
        for p in parts:
            for q in parts:
                q["low"].hide_render = q["high"].hide_render = q is not p
                q["torn"].hide_render = q is p
            select([p["high"], p["low"]], p["low"])
            extra = {"pass_filter": {"COLOR"}} if kind == "DIFFUSE" else {}
            bpy.ops.object.bake(type=kind, use_selected_to_active=True, cage_extrusion=p["cage"], max_ray_distance=p["cage"] * 2.5,
                                margin=6, use_clear=False, **extra)
        print("baked", kind)
    px = np.empty(COLOUR_SIZE ** 2 * 4, np.float32)
    images["DIFFUSE"].pixels.foreach_get(px)
    ao = np.empty(NORMAL_SIZE ** 2 * 4, np.float32)
    images["AO"].pixels.foreach_get(ao)
    k = COLOUR_SIZE // NORMAL_SIZE
    ao = ao.reshape(NORMAL_SIZE, NORMAL_SIZE, 4)[..., 0].repeat(k, 0).repeat(k, 1)
    px = px.reshape(COLOUR_SIZE, COLOUR_SIZE, 4)
    px[..., :3] *= (0.42 + 0.58 * np.clip(ao * 1.15, 0, 1))[..., None]
    images["DIFFUSE"].pixels.foreach_set(px.ravel())
    images["DIFFUSE"].update()
    for i in images.values():
        i.pack()
    return images["DIFFUSE"], images["NORMAL"]


def game_material(name, rough, two_sided, base, normal):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    m.use_backface_culling = not two_sided
    nt = m.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Roughness"].default_value = rough
    a = nt.nodes.new("ShaderNodeTexImage")
    a.image = base
    nt.links.new(a.outputs["Color"], bsdf.inputs["Base Color"])
    b = nt.nodes.new("ShaderNodeTexImage")
    b.image = normal
    bump = nt.nodes.new("ShaderNodeNormalMap")
    nt.links.new(b.outputs["Color"], bump.inputs["Color"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    return m


# ------------------------------------------------------------ put it together


def build():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    skin_grain = sculpt_material("skin grain", 0.0012, 260)
    cloth_grain = sculpt_material("cloth grain", 0.0012, 420)
    plain = sculpt_material("plain", 0.0001, 60)
    parts = []

    def part(high, tris, slot, grain, bones, detail=1.0, gone=None, cage=0.012, jaw=None, paint=None):
        if paint:
            colour(high, paint)
        low = reduce(high, tris, gone)
        high.data.materials.clear()
        high.data.materials.append(grain)
        bind(low, bones, jaw)
        # Torn cloth shades the skin below it only where there is still cloth.
        torn = high.copy()
        torn.data = high.data.copy()
        bpy.context.collection.objects.link(torn)
        if gone:
            remove_vertices(torn, gone(coords(torn)) > 0)
        parts.append(dict(high=high, low=low, torn=torn, slot=slot, detail=detail, cage=cage))
        print("part", high.name, len(high.data.vertices), "->", len(low.data.polygons))

    part(sculpt("head", head, (-0.12, -0.14, 1.39), (0.12, 0.13, 1.78), 0.0022), 3000, "Skin", skin_grain,
         ["Chest", "Neck", "Head"], 2.3, cage=0.006, jaw=jaw_skin, paint=paint_head)
    for s, t in ((1, "L"), (-1, "R")):
        lo = (min(s * 0.11, s * 0.26), -0.52, 0.85)
        hi = (max(s * 0.11, s * 0.26), 0.08, 1.48)
        part(sculpt("arm" + t, arm(s), lo, hi, 0.003), 1250, "Skin", skin_grain, ["Arm" + t, "Forearm" + t, "Hand" + t], 1.15, cage=0.005, paint=paint_arm(s))
    part(sculpt("torso", torso_skin, (-0.26, -0.13, 0.84), (0.26, 0.15, 1.5), 0.005), 700, "Skin", skin_grain,
         ["Hips", "Spine", "Chest", "ArmL", "ArmR"], 0.6, paint=paint_torso)
    part(sculpt("legs", leg_skin, (-0.17, -0.09, 0.05), (0.17, 0.1, 0.86), 0.005), 420, "Skin", skin_grain,
         ["Hips", "LegL", "LegR", "ShinL", "ShinR"], 0.5, paint=paint_legs)
    part(sculpt("shirt", shirt, (-0.3, -0.28, 0.76), (0.3, 0.2, 1.53), 0.005), 2300, "Shirt", cloth_grain,
         ["Hips", "Spine", "Chest", "ArmL", "ArmR"], 1.0, gone=shirt_gone, paint=paint_shirt)
    part(sculpt("trousers", trousers, (-0.21, -0.15, 0.0), (0.21, 0.16, 1.07), 0.005), 1900, "Trousers", cloth_grain,
         ["Hips", "LegL", "LegR", "ShinL", "ShinR"], 0.85, gone=trousers_gone, paint=paint_trousers)
    part(sculpt("shoes", shoes, (-0.16, -0.2, -0.01), (0.16, 0.1, 0.17), 0.004), 620, "Dark", skin_grain,
         ["ShinL", "ShinR", "FootL", "FootR"], 0.7, paint=paint_shoes)
    part(hair(), 99999, "Dark", plain, ["Head"], 0.5, cage=0.0006)
    part(eyes_and_teeth(), 99999, "Wet", plain, ["Head"], 2.2, cage=0.0006, jaw=jaw_teeth)

    unwrap(parts)
    base, normal = bake(parts)

    slots = {n: game_material(n, r, two, base, normal) for n, r, two in (
        ("Skin", 0.62, False), ("Shirt", 0.93, True), ("Trousers", 0.93, True), ("Dark", 0.75, True), ("Wet", 0.22, False))}
    arm_data = bpy.data.armatures.new("Skeleton")
    skeleton = bpy.data.objects.new("Skeleton", arm_data)
    bpy.context.collection.objects.link(skeleton)
    select([skeleton])
    bpy.ops.object.mode_set(mode="EDIT")
    for name, (parent, at) in BONES.items():
        b = arm_data.edit_bones.new(name)
        b.head, b.tail, b.roll = at, (at[0], at[1], at[2] + 0.06), 0
        if parent:
            b.parent = arm_data.edit_bones[parent]
    bpy.ops.object.mode_set(mode="OBJECT")
    for p in parts:
        low = p["low"]
        low.data.materials.clear()
        low.data.materials.append(slots[p["slot"]])
        for a in list(low.data.color_attributes):
            low.data.color_attributes.remove(a)
        bpy.data.objects.remove(p["high"])
        bpy.data.objects.remove(p["torn"])
    loose = next(p["low"] for p in parts if p["low"].name.startswith("hair"))
    body = [p["low"] for p in parts if p["low"] is not loose]
    select(body)
    bpy.ops.object.join()
    body = bpy.context.view_layer.objects.active
    for ob, name in ((body, "Body"), (loose, "Hair")):
        ob.name = ob.data.name = name
        ob.hide_render = False
        ob.parent = skeleton
        ob.modifiers.new("Skeleton", "ARMATURE").object = skeleton
    select([skeleton, body, loose])
    print("TRIANGLES", sum(len(f.vertices) - 2 for o in (body, loose) for f in o.data.polygons))
    bpy.ops.export_scene.gltf(filepath=OUT, export_format="GLB", use_selection=True, export_yup=True, export_animations=False,
                              export_image_format="WEBP", export_image_quality=82, export_all_influences=False)


build()
