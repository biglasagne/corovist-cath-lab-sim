#!/usr/bin/env python3
"""
CoroVIST v3.0 — Real Human Cardiac & Thoracic CT Volume Builder
===============================================================
Processes genuine open-access real human CT scans in `data_sources/real_ct/`
into compact, fast-loading browser assets in `public/ct-volumes/`:

  A. Primary Full-Thorax Real-CT WebGL2 DRR Volume:
     - `public/ct-volumes/thorax_drr_real.rg8.gz`  (144x128x128 RG8, ~1.1-1.5 MB)
     - `public/ct-volumes/thorax_drr_real.json`
     Source: 3D Slicer `CT-chest.nrrd` (BSD, 512x512x139 native DICOM LPS)
     Centered on exact Aortic Annulus (+3.0, -19.4, -172.8) mm.

  B. 3 Real Full-Volume Human Cardiac CTA `.nii.gz` Files for Case Prep 3-Plane MPR:
     1. `public/ct-volumes/cta_cardio_real.nii.gz`  (96x96x72 int16, 3D Slicer `CTA-cardio.nrrd`)
     2. `public/ct-volumes/vmr_0066_coro_cta.nii.gz` (96x96x72 int16, VMR 0066_H_CORO_H 63F sub-mm CTA)
     3. `public/ct-volumes/vmr_0076_cabg_cta.nii.gz` (96x96x72 int16, VMR 0076_H_CORO_CAD 72F Post-CABG CTA)

Run with `/tmp/neurovist-py/bin/python scripts/build_real_ct_volumes.py`.
"""

import base64
import gzip
import json
import math
import os
import re
import struct
import xml.etree.ElementTree as ET
import zlib

import numpy as np
from scipy.ndimage import gaussian_filter, map_coordinates

REPO_ROOT = "/home/lorenz/.gemini/antigravity/scratch/corovist-cath-lab-sim"
RAW_CT_DIR = os.path.join(REPO_ROOT, "data_sources/real_ct")
VMR_DIR = os.path.join(REPO_ROOT, "data_sources/vmr")
OUT_CT_DIR = os.path.join(REPO_ROOT, "public/ct-volumes")


# ============================================================================
# 1. NRRD Reader (gzip + little-endian int32 / int16 -> (Z, Y, X) float32)
# ============================================================================
def load_nrrd(path):
    with open(path, "rb") as f:
        header_lines = []
        while True:
            line = f.readline()
            if not line or line in (b"\n", b"\r\n"):
                break
            header_lines.append(line.decode("ascii", errors="ignore").strip())
        payload = f.read()

    meta = {}
    for ln in header_lines:
        if ln.startswith("#") or ":" not in ln:
            continue
        k, v = ln.split(":", 1)
        meta[k.strip().lower()] = v.strip()

    sizes = [int(x) for x in meta["sizes"].split()]
    nx, ny, nz = sizes[0], sizes[1], sizes[2]

    # Parse space directions: "(dx,0,0) (0,dy,0) (0,0,dz)"
    dirs = re.findall(r"\(([^)]+)\)", meta["space directions"])
    sx = abs(float(dirs[0].split(",")[0]))
    sy = abs(float(dirs[1].split(",")[1]))
    sz = abs(float(dirs[2].split(",")[2]))

    orig_m = re.search(r"\(([^)]+)\)", meta["space origin"])
    ox, oy, oz = [float(x) for x in orig_m.group(1).split(",")]

    raw = gzip.decompress(payload) if meta.get("encoding", "").lower() == "gzip" else payload

    nrrd_type = meta.get("type", "short").lower()
    if nrrd_type in ("int", "int32", "signed int"):
        dtype = "<i4"
    elif nrrd_type in ("short", "int16", "signed short"):
        dtype = "<i2"
    elif nrrd_type in ("float", "float32"):
        dtype = "<f4"
    else:
        dtype = "<i2"

    # NRRD stores X fastest, then Y, then Z -> reshape(nz, ny, nx)
    vol = np.frombuffer(raw, dtype=dtype, count=nx * ny * nz).reshape((nz, ny, nx))
    return vol, (sx, sy, sz), (ox, oy, oz)


# ============================================================================
# 2. VTK XML ImageData (.vti) Reader (vtkZLibDataCompressor base64, RAS cm -> LPS mm)
# ============================================================================
def load_vti_as_lps_mm(path):
    with open(path, "rb") as f:
        raw_bytes = f.read()

    # Locate header XML before <AppendedData
    app_idx = raw_bytes.find(b"<AppendedData")
    if app_idx < 0:
        raise ValueError(f"No <AppendedData in {path}")
    header_xml = raw_bytes[:app_idx].decode("ascii", errors="ignore")

    ext_m = re.search(r'WholeExtent="([^"]+)"', header_xml)
    ext = [int(x) for x in ext_m.group(1).split()]
    nx = ext[1] - ext[0] + 1
    ny = ext[3] - ext[2] + 1
    nz = ext[5] - ext[4] + 1

    orig_m = re.search(r'Origin="([^"]+)"', header_xml)
    ox_cm, oy_cm, oz_cm = [float(x) for x in orig_m.group(1).split()]

    sp_m = re.search(r'Spacing="([^"]+)"', header_xml)
    sx_cm, sy_cm, sz_cm = [float(x) for x in sp_m.group(1).split()]

    type_m = re.search(r'DataArray[^>]*type="([^"]+)"', header_xml)
    scalar_type = type_m.group(1) if type_m else "Int16"
    dtype = "<i2" if scalar_type == "Int16" else ("<f4" if scalar_type == "Float32" else "<i2")
    header_type_m = re.search(r'header_type="([^"]+)"', header_xml)
    hdr_fmt = "<Q" if (header_type_m and header_type_m.group(1) == "UInt64") else "<I"
    hdr_unit = 8 if hdr_fmt == "<Q" else 4

    # Find underscore '_' starting appended data stream
    us_idx = raw_bytes.find(b"_", app_idx)
    end_idx = raw_bytes.find(b"</AppendedData>", us_idx)
    if us_idx < 0 or end_idx < 0:
        raise ValueError(f"Incomplete <AppendedData> in {path}")

    b64_payload = raw_bytes[us_idx + 1 : end_idx].strip()

    # VTK XML base64 AppendedData encodes the compression header as base64,
    # optionally followed immediately (with '=' padding boundary) by the compressed blocks.
    # Decode segment-by-segment around '=' boundaries cleanly!
    def decode_vtk_b64_stream(data_bytes):
        # Remove whitespace
        clean = re.sub(rb"\s+", b"", data_bytes)
        # Split wherever '=' padding ends a chunk (VTK writes header base64 + payload base64)
        parts = re.split(rb"(?<==)(?=[^=])", clean)
        decoded_chunks = []
        for p in parts:
            if not p:
                continue
            rem = len(p) % 4
            if rem:
                p = p + b"=" * (4 - rem)
            decoded_chunks.append(base64.b64decode(p))
        return decoded_chunks

    chunks = decode_vtk_b64_stream(b64_payload)
    if len(chunks) >= 2:
        hdr_bytes = chunks[0]
        comp_bytes = b"".join(chunks[1:])
        n_blocks, blk_sz, last_blk_sz = struct.unpack_from(f"<{hdr_fmt[1]}3" if False else f"<{3}{hdr_fmt[1]}", hdr_bytes, 0)
        comp_sizes = struct.unpack_from(f"<{n_blocks}{hdr_fmt[1]}", hdr_bytes, 3 * hdr_unit)
    else:
        stream = chunks[0]
        n_blocks, blk_sz, last_blk_sz = struct.unpack_from(f"<{3}{hdr_fmt[1]}", stream, 0)
        comp_sizes = struct.unpack_from(f"<{n_blocks}{hdr_fmt[1]}", stream, 3 * hdr_unit)
        comp_bytes = stream[(3 + n_blocks) * hdr_unit :]

    out_buf = bytearray(nx * ny * nz * np.dtype(dtype).itemsize)
    c_off = 0
    o_off = 0
    for csz in comp_sizes:
        block = zlib.decompress(comp_bytes[c_off : c_off + csz])
        out_buf[o_off : o_off + len(block)] = block
        c_off += csz
        o_off += len(block)

    vol_ras = np.frombuffer(out_buf, dtype=dtype, count=nx * ny * nz).reshape((nz, ny, nx))

    # Convert SimVascular RAS cm -> DICOM LPS mm:
    #   x_lps = -10 * (ox_cm + i * sx_cm) -> flip X so x_lps increases with i!
    #   y_lps = -10 * (oy_cm + j * sy_cm) -> flip Y so y_lps increases with j!
    #   z_lps = +10 * (oz_cm + k * sz_cm)
    vol_lps = np.ascontiguousarray(vol_ras[:, ::-1, ::-1])
    sx_mm = sx_cm * 10.0
    sy_mm = sy_cm * 10.0
    sz_mm = sz_cm * 10.0

    ox_lps = -10.0 * (ox_cm + (nx - 1) * sx_cm)
    oy_lps = -10.0 * (oy_cm + (ny - 1) * sy_cm)
    oz_lps = 10.0 * oz_cm

    return vol_lps, (sx_mm, sy_mm, sz_mm), (ox_lps, oy_lps, oz_lps)


# ============================================================================
# 3. Anti-Aliased Trilinear Resampler & NIfTI-1 (.nii.gz) Writer
# ============================================================================
def resample_box_trilinear(vol_zyx, src_spacing, src_origin, out_dims, out_min_mm, out_max_mm, cval=-1000.0):
    """
    Resamples (nz, ny, nx) volume onto target LPS box [out_min_mm, out_max_mm]
    with exact Gaussian anti-aliasing pre-filter matched to downsample ratio.
    """
    out_nx, out_ny, out_nz = out_dims
    sx, sy, sz = src_spacing
    ox, oy, oz = src_origin

    dst_sx = (out_max_mm[0] - out_min_mm[0]) / max(1, out_nx - 1)
    dst_sy = (out_max_mm[1] - out_min_mm[1]) / max(1, out_ny - 1)
    dst_sz = (out_max_mm[2] - out_min_mm[2]) / max(1, out_nz - 1)

    # Anti-aliasing sigma in source voxel units (order: Z, Y, X)
    sig_z = max(0.0, 0.42 * (dst_sz / sz - 1.0)) if dst_sz > sz else 0.0
    sig_y = max(0.0, 0.42 * (dst_sy / sy - 1.0)) if dst_sy > sy else 0.0
    sig_x = max(0.0, 0.42 * (dst_sx / sx - 1.0)) if dst_sx > sx else 0.0

    src_f = vol_zyx.astype(np.float32, copy=False)
    if sig_z > 0.15 or sig_y > 0.15 or sig_x > 0.15:
        src_f = gaussian_filter(src_f, sigma=(sig_z, sig_y, sig_x), mode="nearest")

    xs = np.linspace(out_min_mm[0], out_max_mm[0], out_nx, dtype=np.float32)
    ys = np.linspace(out_min_mm[1], out_max_mm[1], out_ny, dtype=np.float32)
    zs = np.linspace(out_min_mm[2], out_max_mm[2], out_nz, dtype=np.float32)

    ix = (xs - ox) / sx
    iy = (ys - oy) / sy
    iz = (zs - oz) / sz

    gz, gy, gx = np.meshgrid(iz, iy, ix, indexing="ij")
    coords = np.array([gz, gy, gx], dtype=np.float32)
    out = map_coordinates(src_f, coords, order=1, mode="constant", cval=cval)
    return out, (dst_sx, dst_sy, dst_sz)


def write_nifti_gz(vol_zyx, spacing_mm, origin_mm, out_path, desc_text):
    """Write standard little-endian 352-byte NIfTI-1 int16 .nii.gz (X fastest, matching parseNiftiBuffer)."""
    nz, ny, nx = vol_zyx.shape
    sx, sy, sz = spacing_mm
    ox, oy, oz = origin_mm

    hdr = bytearray(352)
    struct.pack_into("<i", hdr, 0, 348)
    struct.pack_into("<8h", hdr, 40, 3, nx, ny, nz, 1, 1, 1, 1)
    struct.pack_into("<h", hdr, 70, 4)   # DT_SIGNED_SHORT (int16)
    struct.pack_into("<h", hdr, 72, 16)  # bitpix
    struct.pack_into("<8f", hdr, 76, 1.0, sx, sy, sz, 1.0, 1.0, 1.0, 1.0)
    struct.pack_into("<f", hdr, 108, 352.0)
    struct.pack_into("<f", hdr, 112, 1.0)
    struct.pack_into("<f", hdr, 116, 0.0)
    struct.pack_into("<b", hdr, 123, 2)  # mm
    desc_b = desc_text.encode("ascii", errors="ignore")[:78]
    hdr[148 : 148 + len(desc_b)] = desc_b
    struct.pack_into("<h", hdr, 252, 1)
    struct.pack_into("<h", hdr, 254, 1)
    struct.pack_into("<4f", hdr, 280, sx, 0.0, 0.0, ox)
    struct.pack_into("<4f", hdr, 296, 0.0, sy, 0.0, oy)
    struct.pack_into("<4f", hdr, 312, 0.0, 0.0, sz, oz)
    hdr[344:348] = b"n+1\x00"

    # vol_zyx is C-contiguous (nz, ny, nx), which lays out X fastest -> exact NIfTI memory order!
    clamped = np.clip(np.rint(vol_zyx), -1024, 3071).astype("<i2")
    with gzip.open(out_path, "wb", compresslevel=9) as gz:
        gz.write(hdr)
        gz.write(clamped.tobytes())


def get_vmr_annulus_lps_mm(proj_name, l_file, r_file):
    """Compute exact aortic annulus shift matching extract_real_coronary_cases.py."""
    def first_pt_lps(path):
        with open(path, "r", errors="ignore") as f:
            txt = re.sub(r"<format[^>]*/>", "", f.read())
        root = ET.fromstring(txt)
        c = root.find(".//contour")
        cpts = c.findall("contour_points/point")
        xs = [-10.0 * float(p.attrib["x"]) for p in cpts]
        ys = [-10.0 * float(p.attrib["y"]) for p in cpts]
        zs = [10.0 * float(p.attrib["z"]) for p in cpts]
        return (sum(xs) / len(xs), sum(ys) / len(ys), sum(zs) / len(zs))

    sdir = os.path.join(VMR_DIR, proj_name, "Segmentations")
    lm = first_pt_lps(os.path.join(sdir, l_file))
    rc = first_pt_lps(os.path.join(sdir, r_file))
    return (0.5 * (lm[0] + rc[0]), 0.5 * (lm[1] + rc[1]), 0.5 * (lm[2] + rc[2]) - 14.0)


# ============================================================================
# Main Build Pipeline
# ============================================================================
def build_thorax_drr():
    print("[A] Building Primary Full-Thorax Real-CT WebGL2 DRR from CT-chest.nrrd...")
    nrrd_path = os.path.join(RAW_CT_DIR, "CT-chest.nrrd")
    vol, spacing, origin = load_nrrd(nrrd_path)

    # Clean scanner outside-FOV values (-3024 -> -1000) & mask posterior CT table (Y > +145 mm)
    vol_clean = np.where(vol < -1024, -1000, vol).astype(np.float32)
    ny = vol_clean.shape[1]
    ys_raw = origin[1] + np.arange(ny, dtype=np.float32) * spacing[1]
    table_mask = ys_raw > 145.0
    if np.any(table_mask):
        vol_clean[:, table_mask, :] = -1000.0

    # Shift origin so Aortic Annulus (+3.0, -19.4, -172.8) mm becomes (0, 0, 0)
    annulus = (3.0, -19.4, -172.8)
    rel_origin = (origin[0] - annulus[0], origin[1] - annulus[1], origin[2] - annulus[2])

    out_dims = (144, 128, 128)
    min_mm = (-185.0, -150.0, -175.0)
    max_mm = (185.0, 165.0, 155.0)

    resampled, dst_sp = resample_box_trilinear(
        vol_clean, spacing, rel_origin, out_dims, min_mm, max_mm, cval=-1000.0
    )

    # Pack interleaved RG8 (z, y, x, 2):
    #   R = soft tissue + lung density: clamp((HU + 1000) / 1180, 0, 1) * 255
    #   G = bone photoelectric:         clamp((HU - 160) / 1050, 0, 1) * 255
    r_ch = np.clip(np.rint(np.clip((resampled + 1000.0) / 1180.0, 0.0, 1.0) * 255.0), 0, 255).astype(np.uint8)
    g_ch = np.clip(np.rint(np.clip((resampled - 160.0) / 1050.0, 0.0, 1.0) * 255.0), 0, 255).astype(np.uint8)
    rg8 = np.stack([r_ch, g_ch], axis=-1).tobytes()

    rg8_gz_path = os.path.join(OUT_CT_DIR, "thorax_drr_real.rg8.gz")
    with open(rg8_gz_path, "wb") as f:
        f.write(gzip.compress(rg8, compresslevel=9))

    meta = {
        "dims": list(out_dims),
        "minMm": list(min_mm),
        "maxMm": list(max_mm),
        "spacingMm": [round(float(x), 3) for x in dst_sp],
        "format": "rg8",
        "source": "3D Slicer CT-chest (BSD)",
        "annulusOriginalLpsMm": list(annulus),
        "rChannel": "clamp((HU + 1000) / 1180, 0, 1)",
        "gChannel": "clamp((HU - 160) / 1050, 0, 1)",
    }
    json_path = os.path.join(OUT_CT_DIR, "thorax_drr_real.json")
    with open(json_path, "w") as f:
        json.dump(meta, f, indent=2)

    print(
        f"  [OK] thorax_drr_real.rg8.gz: {os.path.getsize(rg8_gz_path) / 1024:.1f} KB "
        f"(raw {len(rg8) / 1024:.0f} KB, dims={out_dims}, boneVox={(g_ch > 20).sum()})"
    )


def build_cta_cardio_mpr():
    print("[B1] Building Real Cardiac CTA 3-Plane MPR from CTA-cardio.nrrd...")
    nrrd_path = os.path.join(RAW_CT_DIR, "CTA-cardio.nrrd")
    vol, spacing, origin = load_nrrd(nrrd_path)

    annulus = (29.3, 0.2, 48.8)
    rel_origin = (origin[0] - annulus[0], origin[1] - annulus[1], origin[2] - annulus[2])

    out_dims = (96, 96, 72)
    min_mm = (-115.0, -100.0, -90.0)
    max_mm = (135.0, 110.0, 110.0)
    resampled, dst_sp = resample_box_trilinear(
        vol, spacing, rel_origin, out_dims, min_mm, max_mm, cval=-1000.0
    )

    out_path = os.path.join(OUT_CT_DIR, "cta_cardio_real.nii.gz")
    write_nifti_gz(resampled, dst_sp, min_mm, out_path, "3D Slicer Real Cardiac CTA (LPS mm, Annulus=0)")
    print(
        f"  [OK] cta_cardio_real.nii.gz: {os.path.getsize(out_path) / 1024:.1f} KB "
        f"(HU [{int(resampled.min())}, {int(resampled.max())}])"
    )


def build_vmr_mpr(vti_filename, out_filename, proj_name, l_ctgr, r_ctgr, desc_label):
    vti_path = os.path.join(RAW_CT_DIR, vti_filename)
    if not os.path.exists(vti_path):
        print(f"  [SKIP] {vti_filename} not present")
        return False

    print(f"[B] Building Sub-mm VMR Cardiac CTA MPR from {vti_filename}...")
    vol_lps, spacing_mm, origin_lps = load_vti_as_lps_mm(vti_path)
    annulus = get_vmr_annulus_lps_mm(proj_name, l_ctgr, r_ctgr)
    rel_origin = (
        origin_lps[0] - annulus[0],
        origin_lps[1] - annulus[1],
        origin_lps[2] - annulus[2],
    )

    nz, ny, nx = vol_lps.shape
    src_min = rel_origin
    src_max = (
        rel_origin[0] + (nx - 1) * spacing_mm[0],
        rel_origin[1] + (ny - 1) * spacing_mm[1],
        rel_origin[2] + (nz - 1) * spacing_mm[2],
    )

    # Preserve full cardiac CTA box cleanly at 96x96x72
    out_dims = (96, 96, 72)
    resampled, dst_sp = resample_box_trilinear(
        vol_lps, spacing_mm, rel_origin, out_dims, src_min, src_max, cval=-1000.0
    )

    out_path = os.path.join(OUT_CT_DIR, out_filename)
    write_nifti_gz(resampled, dst_sp, src_min, out_path, desc_label)
    print(
        f"  [OK] {out_filename}: {os.path.getsize(out_path) / 1024:.1f} KB "
        f"(src {nx}x{ny}x{nz}, box X[{src_min[0]:.0f},{src_max[0]:.0f}] "
        f"Y[{src_min[1]:.0f},{src_max[1]:.0f}] Z[{src_min[2]:.0f},{src_max[2]:.0f}], "
        f"HU [{int(resampled.min())}, {int(resampled.max())}])"
    )
    return True


def main():
    os.makedirs(OUT_CT_DIR, exist_ok=True)
    build_thorax_drr()
    build_cta_cardio_mpr()
    build_vmr_mpr(
        "VMR_0066_H_CORO_H.vti",
        "vmr_0066_coro_cta.nii.gz",
        "0066_H_CORO_H",
        "LAD.ctgr",
        "RCA.ctgr",
        "VMR 0066_H_CORO_H Real 63F Coronary CTA (LPS mm)",
    )
    build_vmr_mpr(
        "VMR_0076_H_CORO_CAD.vti",
        "vmr_0076_cabg_cta.nii.gz",
        "0076_H_CORO_CAD",
        "lc1_segment.ctgr",
        "rc1.ctgr",
        "VMR 0076_H_CORO_CAD Real 72F Post-CABG CTA (LPS mm)",
    )


if __name__ == "__main__":
    main()
