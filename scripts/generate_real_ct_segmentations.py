#!/usr/bin/env python3
"""
Run REAL AI Cardiac CT Segmentation (TotalSegmentator Task 293 Apache 2.0 +
MIT ImageCAS nnU-Net Coronary Arteries LCA/RCA) on CoroVIST's 3 real human CT scans:
  1. 3D Slicer CTA-cardio.nrrd   -> public/ct-volumes/cta_cardio_real.seg.gz + cta_cardio_meshes.json.gz
  2. VMR 0066_H_CORO_H.vti (63F) -> public/ct-volumes/vmr_0066_coro_cta.seg.gz + vmr_0066_meshes.json.gz
  3. VMR 0076_H_CORO_CAD.vti(72F)-> public/ct-volumes/vmr_0076_cabg_cta.seg.gz + vmr_0076_meshes.json.gz

Every .seg.gz mask is resampled onto the EXACT voxel grid of its paired .nii.gz MPR volume,
and every _meshes.json.gz is centered at the EXACT aortic annulus LPS origin of the patient's
CoroVIST CoronaryGraph so 3D heart/aorta/PA/SVC meshes align millimeter-for-millimeter with
the coronary arteries!
"""

import gzip
import json
import os
import struct
import sys
from pathlib import Path

import numpy as np
from PIL import Image

REPO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO_ROOT / "backend" / "ct-segmenter"))
sys.path.insert(0, str(REPO_ROOT / "scripts"))

from build_real_ct_volumes import get_vmr_annulus_lps_mm
from pipeline import SEG_LABELS, run_cardiac_ct_segmentation

RAW_CT_DIR = REPO_ROOT / "data_sources" / "real_ct"
OUT_CT_DIR = REPO_ROOT / "public" / "ct-volumes"
PREVIEW_DIR = Path("/home/lorenz/.gemini/antigravity/brain/98ca1c3f-8234-4912-8ad1-28a1a8468518/scratch")
PREVIEW_DIR.mkdir(parents=True, exist_ok=True)


def read_nifti_grid_bounds(nii_gz_path: Path):
    """Read exact (nx, ny, nz) and LPS (min_mm, max_mm) directly from our existing .nii.gz header."""
    with gzip.open(nii_gz_path, "rb") as f:
        hdr = f.read(352)
    nx, ny, nz = struct.unpack_from("<3h", hdr, 42)
    sx, _, _, ox = struct.unpack_from("<4f", hdr, 280)
    _, sy, _, oy = struct.unpack_from("<4f", hdr, 296)
    _, _, sz, oz = struct.unpack_from("<4f", hdr, 312)
    min_mm = (float(ox), float(oy), float(oz))
    max_mm = (float(ox + (nx - 1) * sx), float(oy + (ny - 1) * sy), float(oz + (nz - 1) * sz))
    return (nx, ny, nz), min_mm, max_mm


def hex_to_rgb(h: str):
    h = h.lstrip("#")
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16))


def save_seg_audit_png(mpr_hu: np.ndarray, mpr_seg: np.ndarray, out_png: Path):
    """Render Axial/Coronal/Sagittal CT + translucent AI segmentation overlay for visual audit."""
    nx, ny, nz = mpr_hu.shape
    slices = [
        ("AXIAL", mpr_hu[:, :, nz // 2].T, mpr_seg[:, :, nz // 2].T),
        ("CORONAL", np.flipud(mpr_hu[:, ny // 2, :].T), np.flipud(mpr_seg[:, ny // 2, :].T)),
        ("SAGITTAL", np.flipud(mpr_hu[nx // 2, :, :].T), np.flipud(mpr_seg[nx // 2, :, :].T)),
    ]
    panels = []
    lut = {k: hex_to_rgb(v["color"]) for k, v in SEG_LABELS.items()}
    for _, hu2d, seg2d in slices:
        # CTA window W800 / L250
        gray = np.clip((hu2d - (-150.0)) / 800.0, 0.0, 1.0)
        rgb = np.stack([gray * 255.0] * 3, axis=-1)
        for lbl, col in lut.items():
            m = seg2d == lbl
            if np.any(m):
                alpha = 0.58 if lbl >= 6 else 0.34
                rgb[m, 0] = rgb[m, 0] * (1 - alpha) + col[0] * alpha
                rgb[m, 1] = rgb[m, 1] * (1 - alpha) + col[1] * alpha
                rgb[m, 2] = rgb[m, 2] * (1 - alpha) + col[2] * alpha
        im = Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8)).resize((256, 256), Image.BILINEAR)
        panels.append(im)

    canvas = Image.new("RGB", (256 * 3 + 16, 256), (12, 16, 24))
    for i, p in enumerate(panels):
        canvas.paste(p, (i * 264, 0))
    canvas.save(out_png)


def main():
    jobs = [
        {
            "name": "CTA-cardio (3D Slicer)",
            "raw": RAW_CT_DIR / "CTA-cardio.nrrd",
            "nii": OUT_CT_DIR / "cta_cardio_real.nii.gz",
            "seg": OUT_CT_DIR / "cta_cardio_real.seg.gz",
            "meshes": OUT_CT_DIR / "cta_cardio_meshes.json.gz",
            "annulus": (29.3, 0.2, 48.8),
            "preview": PREVIEW_DIR / "audit_seg_cta_cardio.png",
        },
        {
            "name": "VMR 0066 (63F Sub-mm Coronary CTA)",
            "raw": RAW_CT_DIR / "VMR_0066_H_CORO_H.vti",
            "nii": OUT_CT_DIR / "vmr_0066_coro_cta.nii.gz",
            "seg": OUT_CT_DIR / "vmr_0066_coro_cta.seg.gz",
            "meshes": OUT_CT_DIR / "vmr_0066_meshes.json.gz",
            "annulus": get_vmr_annulus_lps_mm("0066_H_CORO_H", "LAD.ctgr", "RCA.ctgr"),
            "preview": PREVIEW_DIR / "audit_seg_vmr_0066.png",
        },
        {
            "name": "VMR 0076 (72F Post-CABG Sub-mm CTA)",
            "raw": RAW_CT_DIR / "VMR_0076_H_CORO_CAD.vti",
            "nii": OUT_CT_DIR / "vmr_0076_cabg_cta.nii.gz",
            "seg": OUT_CT_DIR / "vmr_0076_cabg_cta.seg.gz",
            "meshes": OUT_CT_DIR / "vmr_0076_meshes.json.gz",
            "annulus": get_vmr_annulus_lps_mm("0076_H_CORO_CAD", "lc1_segment.ctgr", "rc1.ctgr"),
            "preview": PREVIEW_DIR / "audit_seg_vmr_0076.png",
        },
    ]

    for j in jobs:
        print(f"\n=== Segmenting {j['name']} ===")
        dims, min_mm, max_mm = read_nifti_grid_bounds(j["nii"])
        print(f"  Grid: {dims}, box X[{min_mm[0]:.1f},{max_mm[0]:.1f}] Y[{min_mm[1]:.1f},{max_mm[1]:.1f}] Z[{min_mm[2]:.1f},{max_mm[2]:.1f}]")
        res = run_cardiac_ct_segmentation(
            ct_path=str(j["raw"]),
            override_annulus_lps=j["annulus"],
            mpr_bounds=(min_mm, max_mm),
            run_coronary_nnunet=True,
        )
        # Save voxel-exact segmentation mask (.seg.gz)
        j["seg"].write_bytes(res["segMaskGz"])
        # Save real CT-extracted 3D surface meshes (.json.gz)
        mesh_bytes = gzip.compress(json.dumps(res["meshes"], separators=(",", ":")).encode("utf-8"), compresslevel=9)
        j["meshes"].write_bytes(mesh_bytes)
        # Save visual audit preview PNG
        save_seg_audit_png(res["mprHu"], res["mprSeg"], j["preview"])

        print("  Stats:", json.dumps(res["stats"]))
        print(
            f"  Saved: {j['seg'].name} ({j['seg'].stat().st_size / 1024:.1f} KB), "
            f"{j['meshes'].name} ({j['meshes'].stat().st_size / 1024:.1f} KB), "
            f"parts={list(res['meshes']['parts'].keys())}"
        )


if __name__ == "__main__":
    main()
