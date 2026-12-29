"""Export OR-25 high-detail (showroom) and LOD (race) GLB models from production/car.py.
Run via: blender -b --factory-startup -P web-studio/scripts/export_car_glb.py
"""
import sys
import math
from pathlib import Path
import bpy

ROOT = Path(__file__).resolve().parents[2]
OUT_MODELS = ROOT / "web-studio" / "public" / "models"
OUT_TEX = ROOT / "web-studio" / "public" / "textures"
OUT_MODELS.mkdir(parents=True, exist_ok=True)
OUT_TEX.mkdir(parents=True, exist_ok=True)

sys.path.insert(0, str(ROOT / "production"))


def make_carbon_textures():
    """Generate crisp seamless 2x2 twill carbon fiber albedo + normal PNGs."""
    size = 256
    tile = 16  # 16px per weave repeat -> crisp twill
    y, x = np.mgrid[0:size, 0:size]
    # 2x2 twill pattern
    u = (x // (tile // 4)) % 4
    v = (y // (tile // 4)) % 4
    warp = ((u + v) % 4) < 2  # alternating 2x2 diagonal twill

    # Sub-pixel fiber sheen variation
    fx = (x % (tile // 4)) / (tile / 4)
    fy = (y % (tile // 4)) / (tile / 4)
    ridge_x = np.sin(fx * math.pi)
    ridge_y = np.sin(fy * math.pi)
    height = np.where(warp, 0.55 + 0.45 * ridge_x, 0.25 + 0.35 * ridge_y)

    # Albedo: deep metallic charcoal weave
    lum = np.where(warp, 34 + 20 * ridge_x, 18 + 12 * ridge_y)
    alb = np.stack([lum * 0.96, lum * 0.99, lum * 1.06], axis=-1).clip(0, 255).astype(np.uint8)
    alb_path = OUT_TEX / "carbon_diff.png"
    Image.fromarray(alb, "RGB").save(alb_path)

    # Normal map from height gradient
    gx = np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1)
    gy = np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)
    strength = 2.4
    nx = -gx * strength
    ny = -gy * strength
    nz = np.ones_like(height)
    nlen = np.sqrt(nx * nx + ny * ny + nz * nz)
    nor = np.stack([
        (nx / nlen * 0.5 + 0.5) * 255,
        (ny / nlen * 0.5 + 0.5) * 255,
        (nz / nlen * 0.5 + 0.5) * 255,
    ], axis=-1).clip(0, 255).astype(np.uint8)
    nor_path = OUT_TEX / "carbon_nor.png"
    Image.fromarray(nor, "RGB").save(nor_path)
    return alb_path, nor_path


def clean_materials_for_gltf():
    """Normalize procedural Blender materials into clean glTF-friendly PBR materials with semantic names."""
    rename_rules = [
        ("sprayed base", "mat_paint_base", dict(roughness=0.16, metallic=0.38, coat=0.92, coat_rough=0.05)),
        ("fluorescent", "mat_paint_accent", dict(roughness=0.18, metallic=0.22, coat=0.80, coat_rough=0.06)),
        ("printed", "mat_paint_ink", dict(roughness=0.24, metallic=0.10, coat=0.55, coat_rough=0.09)),
        ("shadow", "mat_paint_dark", dict(roughness=0.20, metallic=0.28, coat=0.72, coat_rough=0.08)),
        ("Cap   /", "mat_helmet_cap", dict(roughness=0.14, metallic=0.22, coat=0.95, coat_rough=0.04)),
        ("Carbon", "mat_carbon", dict(color=(0.045, 0.050, 0.058, 1.0), roughness=0.30, metallic=0.28, coat=0.45, coat_rough=0.14)),
        ("Satin", "mat_suspension", dict(roughness=0.34, metallic=0.25, coat=0.15, coat_rough=0.22)),
        ("Inlets", "mat_hole", dict(color=(0.012, 0.015, 0.020, 1.0), roughness=0.75, metallic=0.0, coat=0.0)),
        ("Titanium", "mat_titanium", dict(roughness=0.22, metallic=0.95, coat=0.0)),
        ("Forged Mg", "mat_rim_alu", dict(roughness=0.24, metallic=0.86, coat=0.15, coat_rough=0.12)),
        ("Anodised axle", "mat_axle_nut", dict(roughness=0.22, metallic=0.90, coat=0.0)),
        ("Carboceramic", "mat_brake_disk", dict(roughness=0.52, metallic=0.25, coat=0.0)),
        ("compound", "mat_tyre_rubber", dict(color=(0.025, 0.027, 0.031, 1.0), roughness=0.42, metallic=0.0, coat=0.18, coat_rough=0.24)),
        ("sidewall", "mat_tyre_sidewall", dict(color=(0.028, 0.030, 0.035, 1.0), roughness=0.52, metallic=0.0, coat=0.08, coat_rough=0.30)),
        ("stencil", "mat_tyre_stripe", dict(roughness=0.38, metallic=0.05, coat=0.12, coat_rough=0.22)),
        ("Lacquer", "mat_white", dict(roughness=0.20, metallic=0.12, coat=0.65, coat_rough=0.08)),
        ("Signal lens", "mat_red_lens", dict(roughness=0.16, metallic=0.15, coat=0.55, coat_rough=0.06)),
        ("Rain diodes", "mat_rain_led", dict(color=(1.0, 0.03, 0.01, 1.0), roughness=0.20, metallic=0.0, emit=(1.0, 0.04, 0.01, 1.0), emit_str=6.5)),
        ("Visor", "mat_visor", dict(color=(0.86, 0.34, 0.05, 1.0), roughness=0.06, metallic=0.88, coat=0.90, coat_rough=0.03)),
        ("Optical", "mat_glass", dict(color=(0.65, 0.78, 0.88, 1.0), roughness=0.06, metallic=0.05, coat=0.60, coat_rough=0.04, alpha=0.32)),
        ("Silvered glass", "mat_mirror", dict(color=(0.88, 0.91, 0.95, 1.0), roughness=0.04, metallic=1.0, coat=0.0)),
        ("Lime", "mat_strip", dict(roughness=0.30, metallic=0.10, coat=0.20, coat_rough=0.15)),
        ("LED", "mat_dash_led", dict(roughness=0.20, metallic=0.0, emit_str=4.5)),
        ("Screen", "mat_dash_screen", dict(color=(0.02, 0.04, 0.05, 1.0), roughness=0.12, metallic=0.1, coat=0.5)),
    ]

    for mat in list(bpy.data.materials):
        if not mat.use_nodes or not mat.node_tree:
            continue
        nt = mat.node_tree
        bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
        if not bsdf:
            continue

        # Capture current static base color & emission before removing procedural links
        base_col = tuple(bsdf.inputs["Base Color"].default_value)
        emit_col = tuple(bsdf.inputs["Emission Color"].default_value) if "Emission Color" in bsdf.inputs else (0, 0, 0, 1)
        emit_str = float(bsdf.inputs["Emission Strength"].default_value) if "Emission Strength" in bsdf.inputs else 0.0

        # Remove procedural nodes that glTF cannot evaluate reliably
        for link in list(nt.links):
            if link.to_node == bsdf:
                nt.links.remove(link)

        bsdf.inputs["Base Color"].default_value = base_col
        if "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = emit_col
        if "Emission Strength" in bsdf.inputs:
            bsdf.inputs["Emission Strength"].default_value = emit_str

        # Apply semantic rename + calibrated PBR settings
        matched = False
        for needle, new_name, cfg in rename_rules:
            if needle in mat.name:
                if not bpy.data.materials.get(new_name):
                    mat.name = new_name
                if "color" in cfg:
                    bsdf.inputs["Base Color"].default_value = cfg["color"]
                if "roughness" in cfg:
                    bsdf.inputs["Roughness"].default_value = cfg["roughness"]
                if "metallic" in cfg:
                    bsdf.inputs["Metallic"].default_value = cfg["metallic"]
                if "coat" in cfg and "Coat Weight" in bsdf.inputs:
                    bsdf.inputs["Coat Weight"].default_value = cfg["coat"]
                if "coat_rough" in cfg and "Coat Roughness" in bsdf.inputs:
                    bsdf.inputs["Coat Roughness"].default_value = cfg["coat_rough"]
                if "emit" in cfg and "Emission Color" in bsdf.inputs:
                    bsdf.inputs["Emission Color"].default_value = cfg["emit"]
                if "emit_str" in cfg and "Emission Strength" in bsdf.inputs:
                    bsdf.inputs["Emission Strength"].default_value = cfg["emit_str"]
                if "alpha" in cfg and "Alpha" in bsdf.inputs:
                    bsdf.inputs["Alpha"].default_value = cfg["alpha"]
                    mat.blend_method = "BLEND" if hasattr(mat, "blend_method") else None
                matched = True
                break

        # Clean up unused nodes
        out_node = next((n for n in nt.nodes if n.type == "OUTPUT_MATERIAL"), None)
        for n in list(nt.nodes):
            if n not in (bsdf, out_node):
                nt.nodes.remove(n)


def rename_nodes_for_web():
    """Give exported objects stable, clean names for Three.js animation & customization."""
    for ob in list(bpy.data.objects):
        n = ob.name
        if n.startswith("CAR"):
            ob.name = "OR25_Root"
        elif n.startswith("Chassis"):
            ob.name = "OR25_Chassis"
        elif n.startswith("Body"):
            ob.name = "OR25_Body"
        elif n.startswith("Machined"):
            ob.name = "OR25_Machined"
        elif n.startswith("Lettering"):
            ob.name = "OR25_Lettering"
        elif n.startswith("Helmet"):
            ob.name = "OR25_Helmet"
        elif "Steering  L" in n:
            ob.name = "OR25_Steer_FL"
        elif "Steering  R" in n:
            ob.name = "OR25_Steer_FR"
        elif n.startswith("Steering  /"):
            ob.name = "OR25_Steering"
        elif "Hub  L" in n:
            ob.name = "OR25_Hub_RL"
        elif "Hub  R" in n:
            ob.name = "OR25_Hub_RR"
        elif "F L" in n and ("Intermediate" in n or "Inter LOD" in n):
            ob.name = "OR25_Wheel_FL"
        elif "F R" in n and ("Intermediate" in n or "Inter LOD" in n):
            ob.name = "OR25_Wheel_FR"
        elif "R L" in n and ("Intermediate" in n or "Inter LOD" in n):
            ob.name = "OR25_Wheel_RL"
        elif "R R" in n and ("Intermediate" in n or "Inter LOD" in n):
            ob.name = "OR25_Wheel_RR"
        elif any(k in n for k in ("Droplet", "Bead", "Water", "Hydrophobic")):
            # Remove tiny Cycles-only water droplet reference meshes for clean WebGL export
            bpy.data.objects.remove(ob, do_unlink=True)


def install_animated_wings_hook(car_mod, include_lettering: bool):
    """Wrap car.wings during GLB export so DRS upper flap & front wing endplates export as independent pivoted meshes."""
    import numpy as np
    from core import Mesh, V, X, Y, Z, label
    from math import sin, cos, exp, pi, sqrt

    def web_wings(me, hard, art, p, high):
        # 1. Four-element curved front wing mainplanes (stay on chassis)
        for k in range(4):
            def front(t):
                y = (2 * t - 1) * .978
                u = abs(y)
                z = .107 + .041 * (u ** 1.4) + .034 * sin(u * pi * 1.18) + .006 * cos(u * 7)
                rake = 1. + .77 * exp(-((u - .49) / .25) ** 2) - .57 * u ** 3
                sweep = 2.948 - .206 * u ** 1.7
                x = sweep - [0, .202, .304, .391][k] - .012 * u * k
                chord = [.24, .118, .1, .086][k] * (1 - .1 * u)
                frontz = z + [0, .028, .065, .106][k] * rake
                return y, x, frontz, x - chord, frontz + (.031 if not k else .035) * rake, .018 if not k else .004, .033 if not k else .014
            car_mod.foil(me, front, [p.cf, p.main, p.main, p.dark][k], 44 if high else 24, 8)
            if k in [0, 3]:
                for s in (-1, 1):
                    pts = []
                    for t in np.linspace(.08, .98, 28):
                        y, x, z, b, h, _, _ = front(.5 + s * t * .5)
                        pts.append((x, y, z + .004) if not k else (b + .004, y, h + .003))
                    me.path(pts, .005, p.trim if not k else p.ink, 6)

        # 2. Detachable Left / Right Front Wing Endplate assemblies (pivoted cleanly!)
        web_wings._extras = []
        for s in [-1, 1]:
            fw_name = "OR25_FW_Left" if s > 0 else "OR25_FW_Right"
            fw_pivot = V((2.48, s * .97, .21))
            fw_mesh = Mesh(fw_name)
            side = [(2.29, .122), (2.675, .118), (2.747, .146), (2.719, .202), (2.49, .311), (2.355, .326), (2.297, .296)]
            car_mod.extrude(fw_mesh, [V((x, s * .97, z)) for x, z in side], Y * (.015 * s), p.main)
            fw_mesh.path([(x, s * .987, z) for x, z in side[1:]], .007, p.trim, 6)
            fw_mesh.path([(2.32, s * .966, .116), (2.55, s * .99, .105), (2.72, s * .975, .126)], .019, p.cf, 10, .43)
            fw_mesh.v = [V(v) - fw_pivot for v in fw_mesh.v]
            web_wings._extras.append((fw_mesh, fw_pivot, None))

            if include_lettering:
                fw_txt = Mesh(fw_name + "_Text")
                label(fw_txt, p.name, p.ink, (2.477, s * .989, .218), -s * X, Z, .058, .235, 'fat', .16)
                fw_txt.v = [V(v) - fw_pivot for v in fw_txt.v]
                web_wings._extras.append((fw_txt, fw_pivot, fw_name))

            for y in (.25, .71):
                hard.beam((2.563 - y * .18, s * y, .161), (2.603 - y * .18, s * y, .303), .011, .016, p.alu)
                me.rod((2.54 - y * .18, s * y, .254), (2.563 - y * .18, s * y, .295), .008, p.chr, 8)
            hard.beam((2.565, s * .09, .225), (2.479, s * .095, .126), .021, .067, p.cf)
            if high:
                for y in [.38, .89]:
                    me.rod((2.497 - y * .18, s * y, .189), (2.461 - y * .18, s * y, .323), .006, p.black, 8)

        # 3. Swan necks, beam wing and deep wrap-around rear main plane (stay on chassis)
        for i in range(2):
            car_mod.foil(me, lambda t: ((2 * t - 1) * .452, -1.994 - i * .132, .304 + i * .112, -2.18 - i * .132, .372 + i * .112, .033, .03), p.cf, 16)
        for s in [-1, 1]:
            pts = [(-2.105, s * .071, .346), (-2.125, s * .084, .532), (-2.044, s * .071, .724), (-2.041, s * .069, .811), (-2.096, s * .069, .833), (-2.237, s * .071, .82)]
            me.path(pts, [.058, .047, .035, .029, .026, .017], p.cf, 12, .38, guide=Y)
            side = [(-2.426, .39), (-2.108, .371), (-2.024, .505), (-2.016, .734), (-2.059, .86), (-2.226, .9), (-2.358, .962), (-2.439, .937)]
            car_mod.extrude(hard, [V((x, s * .486, z)) for x, z in side], Y * (s * .014), p.dark)
            me.path([(x, s * .498, z) for x, z in side[1:]], .011, p.trim, 8)
            label(art, p.no, p.ink, (-2.217, s * .503, .713), -s * X, Z, .175, .211, 'race', .14)
            label(art, 'ORNE', p.white, (-2.223, s * .503, .548), -s * X, Z, .045, .207, 'fat', .16)
            hard.box((-2.428, s * .484, .576), (.041, .036, .322), p.black)
            hard.box((-2.45, s * .484, .581), (.01, .022, .235), p.red)
            for j in range(12):
                me.box((-2.457, s * .484, .48 + .018 * j), (.004, .014, .012), p.led)

        def main(t):
            y = 2 * t - 1
            return y * .495, -2.015 - .024 * y * y, .795 - .215 * y ** 12, -2.355, .878 - .177 * y ** 12, .082, .058
        car_mod.foil(me, main, p.main, 46, 14)

        # 4. Articulated Rear Wing DRS Upper Flap (pivoted on trailing hinge (-2.455, 0, 0.978))
        drs_pivot = V((-2.455, 0.0, .978))
        drs_mesh = Mesh("OR25_DRS_Flap")
        def flap(t):
            y = 2 * t - 1
            return y * .475, -2.25 - .033 * y * y, .859 - .028 * y ** 10, -2.463, .988 - .028 * y ** 10, .018, .027
        car_mod.foil(drs_mesh, flap, p.dark, 42, 12)
        drs_mesh.path([(-2.463, .473 * t, .985 - .028 * t ** 10) for t in np.linspace(-1., 1., 37)], .009, p.trim, 8)
        drs_mesh.v = [V(v) - drs_pivot for v in drs_mesh.v]
        web_wings._extras.append((drs_mesh, drs_pivot, None))

        if include_lettering:
            drs_txt = Mesh("OR25_DRS_Flap_Text")
            def rear_text(v):
                t = (v.z - .857) / .131
                y = v.y / .475
                t = .24 + .785 * t
                z = .859 + .129 * t - .028 * y ** 10 - .018 * sin(pi * t) - .0135 * sqrt(max(0, 4 * t * (1 - t))) * (1.32 - .64 * t)
                return (-2.25 - .213 * t - .033 * (1 - t) * y * y, v.y, z - .0024)
            label(drs_txt, p.sp, p.white, (-2.443, 0, .924), -Y, Z, .086, .766, 'fat', .13, rear_text)
            drs_txt.v = [V(v) - drs_pivot for v in drs_txt.v]
            web_wings._extras.append((drs_txt, drs_pivot, "OR25_DRS_Flap"))

        me.ball((-2.168, 0, .909), (.18, .026, .032), p.cf, 18, 8)
        hard.beam((-2.044, 0, .788), (-2.088, 0, .91), .024, .044, p.black)
        me.rod((-2.173, 0, .917), (-2.395, 0, .951), .01, p.chr, 10)

    web_wings._extras = []
    car_mod.wings = web_wings
    return web_wings


def export_variant(filename: str, high: bool, include_lettering: bool, decimate_ratio: float | None = None):
    import core as c
    import car

    c.reset()
    if hasattr(c, "_fonts"):
        c._fonts.clear()
    if hasattr(c, "_words"):
        c._words.clear()
    if hasattr(c, "word") and hasattr(c.word, "cache_clear"):
        c.word.cache_clear()
    hook = install_animated_wings_hook(car, include_lettering)
    built = car.build(0, high=high)
    # Build detached movable aero assemblies parented cleanly to Chassis!
    built_map = {}
    for m_obj, piv, parent_key in hook._extras:
        if parent_key and parent_key in built_map:
            ob = m_obj.build(built_map[parent_key], (0.0, 0.0, 0.0))
        else:
            ob = m_obj.build(built.chassis, piv)
        built_map[m_obj.name] = ob

    rename_nodes_for_web()
    clean_materials_for_gltf()

    if not include_lettering:
        ob = bpy.data.objects.get("OR25_Lettering")
        if ob:
            bpy.data.objects.remove(ob, do_unlink=True)

    # Optional light decimation for race LOD to keep 8 cars blazingly fast at 60 FPS
    if decimate_ratio is not None:
        for ob in bpy.data.objects:
            if ob.type == "MESH" and len(ob.data.polygons) > 2500:
                mod = ob.modifiers.new("DecimateLOD", "DECIMATE")
                mod.ratio = decimate_ratio
                mod.use_collapse_triangulate = True

    total_verts = sum(len(o.data.vertices) for o in bpy.data.objects if o.type == "MESH")
    total_polys = sum(len(o.data.polygons) for o in bpy.data.objects if o.type == "MESH")
    out_path = OUT_MODELS / filename

    bpy.ops.export_scene.gltf(
        filepath=str(out_path),
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_materials="EXPORT",
        export_normals=True,
        export_texcoords=True,
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=6,
    )
    size_mb = out_path.stat().st_size / (1024 * 1024)
    key_nodes = [o.name for o in bpy.data.objects if o.name.startswith("OR25_")]
    print(f"[EXPORT] {filename}: {total_verts} verts, {total_polys} polys -> {size_mb:.2f} MB | nodes={key_nodes}", flush=True)


if __name__ == "__main__":
    export_variant("or25_showroom.glb", high=True, include_lettering=True, decimate_ratio=None)
    export_variant("or25_race.glb", high=False, include_lettering=False, decimate_ratio=0.45)
    print("[EXPORT] Done!", flush=True)
