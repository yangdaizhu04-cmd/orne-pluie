"""Export authentic Circuit d'Orne architectural venue modules from production/venue.py to Draco GLB.
Run via: blender -b --factory-startup -P web-studio/scripts/export_venue_glb.py
"""
import sys
from pathlib import Path
import bpy
from mathutils import Vector as V

ROOT = Path(__file__).resolve().parents[2]
OUT_MODELS = ROOT / "web-studio" / "public" / "models"
OUT_MODELS.mkdir(parents=True, exist_ok=True)

sys.path.insert(0, str(ROOT / "production"))


def clean_venue_materials():
    """Strip Cycles-only procedural node graphs while preserving exact PBR colors, roughness & emission."""
    semantic_map = [
        ("Board-formed concrete", "mat_venue_concrete", dict(roughness=0.72, metallic=0.04, coat=0.08)),
        ("Cast wall", "mat_venue_concrete_light", dict(roughness=0.68, metallic=0.03, coat=0.05)),
        ("anodised Al", "mat_venue_alloy", dict(roughness=0.34, metallic=0.66, coat=0.18)),
        ("granite", "mat_venue_fascia", dict(roughness=0.36, metallic=0.48, coat=0.20)),
        ("storm blue", "mat_venue_glass", dict(color=(0.14, 0.24, 0.30, 1.0), roughness=0.07, metallic=0.22, coat=0.85, alpha=0.52)),
        ("Privacy glazing", "mat_venue_greyglass", dict(color=(0.06, 0.10, 0.14, 1.0), roughness=0.09, metallic=0.38, coat=0.78, alpha=0.84)),
        ("Chromed", "mat_venue_chrome", dict(roughness=0.16, metallic=0.92, coat=0.1)),
        ("Galvanised", "mat_venue_silver", dict(roughness=0.28, metallic=0.78, coat=0.12)),
        ("Zinc", "mat_venue_metal", dict(roughness=0.38, metallic=0.74, coat=0.08)),
        ("anthracite", "mat_venue_dark", dict(roughness=0.36, metallic=0.50, coat=0.15)),
        ("Team bay", "mat_venue_team", dict(roughness=0.28, metallic=0.20, coat=0.42)),
        ("Light  /  flood", "mat_venue_flood", dict(color=(0.95, 0.98, 1.0, 1.0), roughness=0.15, metallic=0.0, emit=(0.94, 0.97, 1.0, 1.0), emit_str=6.8)),
        ("Light  /  paddock", "mat_venue_cool", dict(color=(0.86, 0.94, 1.0, 1.0), roughness=0.18, metallic=0.0, emit=(0.86, 0.94, 1.0, 1.0), emit_str=4.5)),
        ("Light  /  tungsten", "mat_venue_warm", dict(color=(1.0, 0.68, 0.34, 1.0), roughness=0.22, metallic=0.0, emit=(1.0, 0.66, 0.32, 1.0), emit_str=4.2)),
        ("Display  /  cool white", "mat_venue_led", dict(color=(0.74, 0.90, 1.0, 1.0), roughness=0.14, metallic=0.0, emit=(0.74, 0.90, 1.0, 1.0), emit_str=3.4)),
        ("Signal  /  brake", "mat_venue_redlight", dict(color=(1.0, 0.04, 0.02, 1.0), roughness=0.20, metallic=0.0, emit=(1.0, 0.04, 0.02, 1.0), emit_str=5.5)),
        ("Signal  /  marshal", "mat_venue_greenlight", dict(color=(0.04, 0.96, 0.34, 1.0), roughness=0.22, metallic=0.0, emit=(0.04, 0.96, 0.34, 1.0), emit_str=4.2)),
    ]

    for mat in list(bpy.data.materials):
        if not mat.use_nodes or not mat.node_tree:
            continue
        nt = mat.node_tree
        bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
        if not bsdf:
            continue

        base_col = tuple(bsdf.inputs["Base Color"].default_value)
        rough = float(bsdf.inputs["Roughness"].default_value)
        metal = float(bsdf.inputs["Metallic"].default_value)
        emit_col = tuple(bsdf.inputs["Emission Color"].default_value) if "Emission Color" in bsdf.inputs else (0, 0, 0, 1)
        emit_str = float(bsdf.inputs["Emission Strength"].default_value) if "Emission Strength" in bsdf.inputs else 0.0

        # Clear procedural links so glTF exports clean constant PBR parameters
        for link in list(nt.links):
            if link.to_node == bsdf:
                nt.links.remove(link)

        bsdf.inputs["Base Color"].default_value = base_col
        bsdf.inputs["Roughness"].default_value = rough
        bsdf.inputs["Metallic"].default_value = metal
        if "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = emit_col
        if "Emission Strength" in bsdf.inputs:
            bsdf.inputs["Emission Strength"].default_value = emit_str
        if "Transmission Weight" in bsdf.inputs:
            bsdf.inputs["Transmission Weight"].default_value = 0.0

        for needle, new_name, cfg in semantic_map:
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
                if "emit" in cfg and "Emission Color" in bsdf.inputs:
                    bsdf.inputs["Emission Color"].default_value = cfg["emit"]
                if "emit_str" in cfg and "Emission Strength" in bsdf.inputs:
                    bsdf.inputs["Emission Strength"].default_value = cfg["emit_str"]
                if "alpha" in cfg and "Alpha" in bsdf.inputs:
                    bsdf.inputs["Alpha"].default_value = cfg["alpha"]
                break

        out_node = next((n for n in nt.nodes if n.type == "OUTPUT_MATERIAL"), None)
        for n in list(nt.nodes):
            if n not in (bsdf, out_node):
                nt.nodes.remove(n)


def export_current_scene(filename: str):
    clean_venue_materials()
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
    size_kb = out_path.stat().st_size / 1024
    print(f"[VENUE] {filename}: {total_verts:,} verts, {total_polys:,} polys -> {size_kb:.1f} KB", flush=True)


def build_palette():
    import core as c
    import circuit as tr
    import venue
    c.reset()
    # Reset cached Blender VectorFont references invalidated by read_factory_settings()
    if hasattr(c, "_fonts"):
        c._fonts.clear()
    if hasattr(c, "_words"):
        c._words.clear()
    p = tr.color_set()
    venue.palette(p)
    return c, tr, venue, p


def export_garage():
    c, tr, venue, p = build_palette()
    data = venue.garage(p, 0)
    c.make_obj("Venue_Garage_Bay", data)
    export_current_scene("venue_garage.glb")


def export_pitwall():
    c, tr, venue, p = build_palette()
    data = venue.pitwall(p, 0)
    c.make_obj("Venue_Pitwall_Stand", data)
    export_current_scene("venue_pitwall.glb")


def export_stand_covered():
    c, tr, venue, p = build_palette()
    # 18 rows covered cantilevered grandstand bay (12m wide) — balanced polycount & iconic arched roof truss!
    data = venue.stand_module(p, 18, True, 0)
    c.make_obj("Venue_Stand_Covered", data)
    export_current_scene("venue_stand_covered.glb")


def export_stand_open():
    c, tr, venue, p = build_palette()
    data = venue.stand_module(p, 14, False, 1)
    c.make_obj("Venue_Stand_Open", data)
    export_current_scene("venue_stand_open.glb")


def export_tower():
    c, tr, venue, p = build_palette()
    crowd = venue.Crowd(p)
    # Builds exact world-space 5-story cylindrical glass Race Control Drum + 35m ORNE 16-driver Timing Pylon!
    venue.tower(p, crowd)
    export_current_scene("venue_tower.glb")


def export_floodlight():
    c, tr, venue, p = build_palette()
    # Exact 18m steel stadium light standard with 6x3 luminaire array from venue.py
    stand = c.Mesh("Venue_Floodlight")
    stand.rod((0, 0, -0.65), (0, 0, 17.89), 0.247, p.metal, 10, 0.133)
    stand.rod((0, 0, -0.49), (0, 0, 1.802), 0.473, p.deck, 10)
    stand.box((0, 0.0, 17.919), (4.012, 0.368, 2.116), p.fascia)
    for k in range(6):
        for j in range(3):
            q = V(((k - 2.5) * 0.656, -0.239, 17.9 + (j - 1.0) * 0.676))
            stand.box(q, (0.609, 0.438, 0.592), p.silver)
            stand.box(q - c.Y * 0.229, (0.53, 0.047, 0.527), p.flood)
    stand.rod((0, 0.15, 18.607), (0, 0.15, 20.027), 0.023, p.metal, 6)
    stand.ball((0, 0.15, 20.032), 0.089, p.redlight, 10, 6)
    stand.build()
    export_current_scene("venue_floodlight.glb")


def export_marshal_hut():
    c, tr, venue, p = build_palette()
    # Exact local-origin FIA corner marshal post with concrete base, amber strip, navy canopy, glass back & CCTV
    m = c.Mesh("Venue_Marshal_Hut")
    h = V((0, 0, 0))
    a, b, z = c.X, c.Y, c.Z
    basis = (a, b, z)
    m.box(h + z * 0.59, (3.81, 2.028, 1.414), p.concrete, basis)
    m.box(h + z * 0.816 - b * 1.067, (3.594, 0.093, 0.663), p.amber, basis)
    m.box(h + z * 3.334, (4.237, 2.769, 0.249), p.navy, basis)
    m.box(h + z * 2.304 + b * 0.986, (3.786, 0.112, 2.106), p.greyglass, basis)
    for u in [-1, 1]:
        for v in [-1, 1]:
            q = h + u * a * 1.837 + v * b * 0.94
            m.rod(q + z * 1.106, q + z * 3.311, 0.067, p.silver, 6)
    m.box(h + z * 3.067 - b * 0.99, (3.973, 0.135, 0.401), p.ivory, basis)
    c.label(m, "FIA  •  POST", p.ink, h + z * 3.069 - b * 1.071, a, z, 0.23, 1.85, "fat")
    m.box(h + z * 3.104, (1.179, 0.168, 0.097), p.cool, basis)
    # Red fire extinguisher
    q = h + z * 1.285 + a * 1.482 - b * 0.604
    m.rod(q, q + z * 0.718, 0.127, p.scarlet, 10)
    m.rod(q + z * 0.698, q + z * 0.82, 0.058, p.black, 8)
    # Trackside CCTV mast
    cq = h - a * 2.375
    m.rod(cq, cq + z * 7.115, 0.068, p.fascia, 8)
    m.box(cq + z * 7.228, (0.834, 0.413, 0.395), p.paper, basis)
    m.rod(cq + z * 7.218 - a * 0.39, cq + z * 7.218 - a * 0.715, 0.138, p.ink, 8, 0.149)
    m.build()
    export_current_scene("venue_marshal.glb")


if __name__ == "__main__":
    export_garage()
    export_pitwall()
    export_stand_covered()
    export_stand_open()
    export_tower()
    export_floodlight()
    export_marshal_hut()
    print("[VENUE] All 7 Blender venue GLBs exported successfully!", flush=True)
