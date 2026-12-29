"""Export low-poly instanced crowd, rain umbrella & FIA marshal GLB archetypes from production/venue.py.
Run via: blender -b --factory-startup -P web-studio/scripts/export_crowd_glb.py
"""
import sys
from pathlib import Path
import bpy
from mathutils import Vector as V

ROOT = Path(__file__).resolve().parents[2]
OUT_MODELS = ROOT / "web-studio" / "public" / "models"
OUT_MODELS.mkdir(parents=True, exist_ok=True)

sys.path.insert(0, str(ROOT / "production"))


def strip_procedural_nodes():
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
        for link in list(nt.links):
            if link.to_node == bsdf:
                nt.links.remove(link)
        bsdf.inputs["Base Color"].default_value = base_col
        bsdf.inputs["Roughness"].default_value = rough
        bsdf.inputs["Metallic"].default_value = metal
        if "Transmission Weight" in bsdf.inputs:
            bsdf.inputs["Transmission Weight"].default_value = 0.0
        out_node = next((n for n in nt.nodes if n.type == "OUTPUT_MATERIAL"), None)
        for n in list(nt.nodes):
            if n not in (bsdf, out_node):
                nt.nodes.remove(n)


def build_palette():
    import core as c
    import circuit as tr
    import venue

    c.reset()
    if hasattr(c, "_fonts"):
        c._fonts.clear()
    if hasattr(c, "_words"):
        c._words.clear()
    p = tr.color_set()
    venue.palette(p)
    return c, tr, venue, p


def split_mesh_by_material_name(src_data, tint_mat_name: str, tint_obj_name: str, static_obj_name: str, c):
    """Split a Blender Mesh datablock into two separate mesh objects without relying on bpy.ops mode context."""
    mats = list(src_data.materials)
    verts = [tuple(v.co) for v in src_data.vertices]

    tint_polys = []
    tint_smooth = []
    static_polys = []
    static_smooth = []
    static_mat_indices = []
    static_mats = []
    static_mat_map = {}

    for poly in src_data.polygons:
        mi = poly.material_index
        mat = mats[mi] if mi < len(mats) else None
        if mat and mat.name == tint_mat_name:
            tint_polys.append(tuple(poly.vertices))
            tint_smooth.append(bool(poly.use_smooth))
        else:
            if mat not in static_mat_map:
                static_mat_map[mat] = len(static_mats)
                static_mats.append(mat)
            static_polys.append(tuple(poly.vertices))
            static_smooth.append(bool(poly.use_smooth))
            static_mat_indices.append(static_mat_map[mat])

    def make_compact(name, polys, smooths, mat_list, mat_idxs=None):
        used = {}
        new_verts = []
        new_polys = []
        for p in polys:
            remapped = []
            for vi in p:
                if vi not in used:
                    used[vi] = len(new_verts)
                    new_verts.append(verts[vi])
                remapped.append(used[vi])
            new_polys.append(tuple(remapped))
        me = bpy.data.meshes.new(name)
        me.from_pydata(new_verts, [], new_polys)
        for m in mat_list:
            if m is not None:
                me.materials.append(m)
        if mat_idxs is not None and len(mat_list) > 1:
            me.polygons.foreach_set("material_index", mat_idxs)
        if smooths:
            me.polygons.foreach_set("use_smooth", smooths)
        me.update()
        return c.make_obj(name, me)

    tint_mat = bpy.data.materials.get(tint_mat_name)
    if tint_polys:
        make_compact(tint_obj_name, tint_polys, tint_smooth, [tint_mat])
    if static_polys:
        make_compact(static_obj_name, static_polys, static_smooth, static_mats, static_mat_indices)


def export_glb(filename: str):
    strip_procedural_nodes()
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
        export_texcoords=False,
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=6,
    )
    print(f"[CROWD] {filename}: {total_verts:,} verts, {total_polys:,} polys -> {out_path.stat().st_size / 1024:.1f} KB", flush=True)


def export_seated():
    c, tr, venue, p = build_palette()
    tint_mat = c.mat("mat_crowd_tint", "f2f2f2", rough=0.62, metal=0.0)
    # Route all coat/cap choices to tint_mat so InstancedMesh.setColorAt() tints ONLY outerwear!
    p.coats = [tint_mat] * 16
    src_data = venue.figure(p, k=1, seated=True, official=False)
    split_mesh_by_material_name(src_data, "mat_crowd_tint", "Crowd_Seated_Tint", "Crowd_Seated_Static", c)
    bpy.data.meshes.remove(src_data, do_unlink=True)
    export_glb("crowd_seated.glb")


def export_umbrella():
    c, tr, venue, p = build_palette()
    tint_mat = c.mat("mat_umbrella_tint", "f2f2f2", rough=0.42, metal=0.04)
    m = c.Mesh("Umbrella_Src")
    venue.umbrella(m, p, V((0, 0, 0)), tint_mat, 0.62)
    src_data = c.to_data(m)
    split_mesh_by_material_name(src_data, "mat_umbrella_tint", "Umbrella_Tint", "Umbrella_Static", c)
    bpy.data.meshes.remove(src_data, do_unlink=True)
    export_glb("crowd_umbrella.glb")


def export_marshal():
    c, tr, venue, p = build_palette()
    src_data = venue.figure(p, k=0, seated=False, official=True)
    c.make_obj("Crowd_Marshal", src_data)
    export_glb("crowd_marshal.glb")


if __name__ == "__main__":
    export_seated()
    export_umbrella()
    export_marshal()
    print("[CROWD] All 3 crowd GLBs exported successfully!", flush=True)
