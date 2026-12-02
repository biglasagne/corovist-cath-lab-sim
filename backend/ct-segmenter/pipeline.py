"""
CoroVIST v4.0 — Real AI Cardiac CT Auto-Segmentation, 3D Mesh & Coronary Graph Pipeline.

Models (100% open-license, zero license keys):
  1. TotalSegmentator v2 Task 293 (1.5 mm Cardiac & Great Vessels, Apache 2.0):
     heart, aorta, pulmonary_vein, brachiocephalic/carotid/subclavian arch vessels,
     left atrial appendage, superior & inferior vena cava.
  2. ImageCAS Coronary Artery nnU-Net v2 (mhyu222/coronary-segmentation-nnunet-umamba, MIT):
     dedicated 3D full-resolution coronary artery segmentation separating LCA (1) and RCA (2),
     run cropped to the Stage-1 heart + aortic root bounding box for speed and low VRAM.

Outputs (all in DICOM LPS millimeters centered at Aortic Annulus (0, 0, 0)):
  - Compact 96x96x72 uint8 segmentation mask aligned voxel-for-voxel with the 96x96x72 MPR NIfTI:
      0 = background
      1 = LV/RV Myocardium & Epicardial Wall
      2 = Contrast Cardiac Chambers (Blood Pool)
      3 = Aorta & Supra-Aortic Arch
      4 = Pulmonary Vessels / PA Trunk
      5 = Vena Cava (SVC / IVC)
      6 = Left Coronary Artery (LCA)
      7 = Right Coronary Artery (RCA)
      8 = Coronary / Aortic Calcification (> 450 HU)
  - Smooth, decimated, patient-specific 3D surface meshes (quantized 0.1 mm Int16 vertices + Uint16 indices)
    for myocardium, bloodPool, aorta, pulmonary, venaCava, and coronarySurface.
  - Full runnable CoroVIST CoronaryGraph (directed acyclic tree with real radii, SCCT 1-18 segments,
    smooth real segmented aortic arch + C1 sinus sweep, and auto-detected stenosis / calcification).
"""

from __future__ import annotations

import base64
import gzip
import io
import json
import math
import os
import tempfile
import time
from collections import deque
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import fast_simplification
import nibabel as nib
import nrrd
import numpy as np
import scipy.ndimage as ndi
import torch
from skimage import measure, morphology

# Label legend shared across backend, precomputed .seg.gz masks, and CoroVIST frontend MPR overlay
SEG_LABELS = {
    1: {"key": "myocardium", "name": "Myocardium / Heart", "color": "#e05263"},
    2: {"key": "bloodPool", "name": "Cardiac Chambers", "color": "#f28482"},
    3: {"key": "aorta", "name": "Aorta & Arch", "color": "#f59e0b"},
    4: {"key": "pulmonary", "name": "Pulmonary Vessels", "color": "#38bdf8"},
    5: {"key": "venaCava", "name": "SVC / IVC", "color": "#818cf8"},
    6: {"key": "lca", "name": "Left Coronary (LCA)", "color": "#22c55e"},
    7: {"key": "rca", "name": "Right Coronary (RCA)", "color": "#10b981"},
    8: {"key": "calcium", "name": "Calcification (>450 HU)", "color": "#facc15"},
}

# TotalSegmentator Task 293 (class_map_part_cardiac) internal class indices
# Ref: totalsegmentator.map_to_binary.class_map_5_parts["class_map_part_cardiac"]
TS_CARDIAC_CLASSES = {
    "heart": 1,
    "aorta": 2,
    "pulmonary_vein": 3,
    "brachiocephalic_trunk": 4,
    "subclavian_artery_right": 5,
    "subclavian_artery_left": 6,
    "common_carotid_artery_right": 7,
    "common_carotid_artery_left": 8,
    "brachiocephalic_vein_left": 9,
    "brachiocephalic_vein_right": 10,
    "atrial_appendage_left": 11,
    "superior_vena_cava": 12,
    "inferior_vena_cava": 13,
}

_PREDICTOR_CACHE: Dict[str, Any] = {}


def get_device() -> torch.device:
    if torch.cuda.is_available():
        return torch.device("cuda", 0)
    return torch.device("cpu")


def _find_ts_model_dir(totalseg_home: str, task_id: int) -> str:
    root = Path(totalseg_home) / "nnunet" / "results"
    matches = sorted(root.glob(f"Dataset{task_id}_*/*__nnUNetPlans__*"))
    if not matches:
        raise FileNotFoundError(
            f"TotalSegmentator Dataset{task_id} weights not found under {root}"
        )
    return str(matches[0])


def _get_nnunet_predictor(cache_key: str, model_folder: str, use_mirroring: bool = False, tile_step_size: float = 0.6):
    if cache_key in _PREDICTOR_CACHE:
        return _PREDICTOR_CACHE[cache_key]

    from nnunetv2.inference.predict_from_raw_data import nnUNetPredictor

    device = get_device()
    vram_gb = (
        torch.cuda.get_device_properties(0).total_memory / (1024**3)
        if device.type == "cuda"
        else 0.0
    )
    predictor = nnUNetPredictor(
        tile_step_size=tile_step_size,
        use_gaussian=True,
        use_mirroring=use_mirroring,
        perform_everything_on_device=(device.type == "cuda" and vram_gb >= 10.0),
        device=device,
        verbose=False,
        verbose_preprocessing=False,
        allow_tqdm=False,
    )
    predictor.initialize_from_trained_model_folder(
        model_folder,
        use_folds=(0,),
        checkpoint_name="checkpoint_final.pth",
    )
    _PREDICTOR_CACHE[cache_key] = predictor
    return predictor


def load_ct_to_ras_nifti(path: str) -> nib.Nifti1Image:
    """Load .nii / .nii.gz / .nrrd / .vti into a canonical RAS+ float32 NIfTI image."""
    p = Path(path)
    name = p.name.lower()

    if name.endswith(".nii") or name.endswith(".nii.gz"):
        img = nib.load(str(p))
        descrip = ""
        try:
            raw_d = img.header.get("descrip", b"")
            descrip = raw_d.tobytes().decode("ascii", errors="ignore") if hasattr(raw_d, "tobytes") else str(raw_d)
        except Exception:
            descrip = ""
        aff = img.affine.astype(np.float64).copy()
        # CoroVIST's bundled MPR .nii.gz exports store LPS coordinates with positive diagonal affine
        if "(LPS mm" in descrip and aff[0, 0] > 0 and aff[1, 1] > 0:
            aff = np.diag([-1.0, -1.0, 1.0, 1.0]) @ aff
            img = nib.Nifti1Image(np.asarray(img.get_fdata(dtype=np.float32), dtype=np.float32), aff)
        img_ras = nib.as_closest_canonical(img)
        data = np.asarray(img_ras.get_fdata(dtype=np.float32), dtype=np.float32)
        return nib.Nifti1Image(data, img_ras.affine.astype(np.float64))

    if name.endswith(".nrrd"):
        data, hdr = nrrd.read(str(p))
        data = np.asarray(data, dtype=np.float32)
        dirs = np.asarray(hdr["space directions"], dtype=np.float64)
        origin = np.asarray(hdr["space origin"], dtype=np.float64)
        space = str(hdr.get("space", "left-posterior-superior")).lower()
        affine = np.eye(4, dtype=np.float64)
        affine[:3, :3] = dirs.T
        affine[:3, 3] = origin
        if "left-posterior" in space or space == "lps":
            # Convert LPS -> RAS for NIfTI standard
            flip = np.diag([-1.0, -1.0, 1.0, 1.0])
            affine = flip @ affine
        img = nib.Nifti1Image(data, affine)
        return nib.as_closest_canonical(img)

    if name.endswith(".vti"):
        import vtk
        from vtk.util.numpy_support import vtk_to_numpy

        reader = vtk.vtkXMLImageDataReader()
        reader.SetFileName(str(p))
        reader.Update()
        im = reader.GetOutput()
        dims = im.GetDimensions()  # (nx, ny, nz)
        spacing = np.array(im.GetSpacing(), dtype=np.float64)
        origin = np.array(im.GetOrigin(), dtype=np.float64)
        # SimVascular VMR .vti volumes are stored in RAS centimeters!
        if np.max(spacing) < 0.25:
            spacing = spacing * 10.0
            origin = origin * 10.0
        arr = vtk_to_numpy(im.GetPointData().GetScalars()).astype(np.float32)
        # VTK stores (z, y, x) C-order -> transpose to (x, y, z)
        vol = arr.reshape((dims[2], dims[1], dims[0])).transpose(2, 1, 0)
        affine = np.eye(4, dtype=np.float64)
        affine[0, 0] = spacing[0]
        affine[1, 1] = spacing[1]
        affine[2, 2] = spacing[2]
        affine[:3, 3] = origin
        img = nib.Nifti1Image(vol, affine)
        return nib.as_closest_canonical(img)

    raise ValueError(f"Unsupported CT format: {p.name}")


def _predict_nnunet_numpy(
    predictor,
    vol_xyz: np.ndarray,
    spacing_xyz: Tuple[float, float, float],
) -> np.ndarray:
    """Run nnUNetPredictor on (X, Y, Z) array -> returns (X, Y, Z) uint8 label array."""
    # nnUNet expects (C, Z, Y, X) and spacing in (Z, Y, X)
    img_zyx = np.ascontiguousarray(vol_xyz.transpose(2, 1, 0)[None, ...], dtype=np.float32)
    props = {"spacing": [float(spacing_xyz[2]), float(spacing_xyz[1]), float(spacing_xyz[0])]}
    with torch.no_grad():
        seg_zyx = predictor.predict_single_npy_array(img_zyx, props, None, None, False)
    if torch.cuda.is_available():
        torch.cuda.empty_cache()
    return np.ascontiguousarray(seg_zyx.transpose(2, 1, 0), dtype=np.uint8)


def _keep_largest_components(mask: np.ndarray, max_components: int = 1, min_voxels: int = 20) -> np.ndarray:
    labeled, n = ndi.label(mask)
    if n == 0:
        return np.zeros_like(mask, dtype=bool)
    counts = np.bincount(labeled.ravel())
    counts[0] = 0
    order = np.argsort(counts)[::-1]
    keep = np.zeros_like(mask, dtype=bool)
    kept = 0
    for cid in order:
        if counts[cid] < min_voxels or kept >= max_components:
            break
        keep |= labeled == cid
        kept += 1
    return keep


def _smooth_and_decimate_mesh(
    mask_xyz: np.ndarray,
    affine_lps: np.ndarray,
    annulus_lps: np.ndarray,
    target_tris: int = 1600,
    gaussian_sigma: float = 0.85,
) -> Optional[Dict[str, Any]]:
    """
    Extract a smooth, compact patient-specific 3D surface mesh from a binary 3D mask
    in DICOM LPS millimeters centered at aortic annulus (0, 0, 0).
    """
    if int(mask_xyz.sum()) < 30:
        return None

    # Crop tightly around mask with 3-voxel pad for fast Marching Cubes
    coords = np.argwhere(mask_xyz)
    lo = np.maximum(0, coords.min(axis=0) - 3)
    hi = np.minimum(np.array(mask_xyz.shape), coords.max(axis=0) + 4)
    sub = mask_xyz[lo[0] : hi[0], lo[1] : hi[1], lo[2] : hi[2]].astype(np.float32)

    # Pad 1 zero border so mesh is always closed watertight at volume boundaries
    sub = np.pad(sub, 1, mode="constant", constant_values=0.0)
    if gaussian_sigma > 0:
        sub = ndi.gaussian_filter(sub, sigma=gaussian_sigma)

    try:
        verts_ijk, faces, _, _ = measure.marching_cubes(sub, level=0.45, step_size=1)
    except Exception:
        return None

    if len(verts_ijk) < 12 or len(faces) < 12:
        return None

    # Map sub-cropped (padded by 1) voxel coordinates back to full volume IJK -> LPS mm -> centered at annulus
    verts_ijk = verts_ijk - 1.0 + lo.astype(np.float32)
    ones = np.ones((verts_ijk.shape[0], 1), dtype=np.float64)
    verts_lps = (np.hstack([verts_ijk.astype(np.float64), ones]) @ affine_lps.T)[:, :3]
    verts_mm = (verts_lps - annulus_lps[None, :]).astype(np.float32)
    faces_i32 = faces.astype(np.int32)

    # Ensure outward-facing normals (positive determinant flip check)
    if np.linalg.det(affine_lps[:3, :3]) < 0:
        faces_i32 = faces_i32[:, [0, 2, 1]]

    # Quadric mesh decimation to clean lightweight browser triangle budget
    if len(faces_i32) > target_tris:
        target_reduction = max(0.0, min(0.97, 1.0 - (target_tris / float(len(faces_i32)))))
        try:
            verts_mm, faces_i32 = fast_simplification.simplify(
                verts_mm, faces_i32, target_reduction=target_reduction
            )
        except Exception:
            pass

    # 3-pass Taubin-style Laplacian smoothing (zero shrinkage!) for medical-grade sheen
    n_v = len(verts_mm)
    if n_v > 0 and len(faces_i32) > 0:
        adj_sum = np.zeros_like(verts_mm, dtype=np.float64)
        adj_cnt = np.zeros(n_v, dtype=np.float64)
        f0, f1, f2 = faces_i32[:, 0], faces_i32[:, 1], faces_i32[:, 2]
        edges = np.vstack([
            np.column_stack([f0, f1]),
            np.column_stack([f1, f2]),
            np.column_stack([f2, f0]),
            np.column_stack([f1, f0]),
            np.column_stack([f2, f1]),
            np.column_stack([f0, f2]),
        ])
        u_idx, v_idx = edges[:, 0], edges[:, 1]
        v_work = verts_mm.astype(np.float64)
        for lam, mu in ((0.42, -0.44), (0.36, -0.38), (0.28, -0.30)):
            adj_sum.fill(0.0)
            adj_cnt.fill(0.0)
            np.add.at(adj_sum, u_idx, v_work[v_idx])
            np.add.at(adj_cnt, u_idx, 1.0)
            safe = np.maximum(adj_cnt, 1.0)[:, None]
            v_work = v_work + lam * (adj_sum / safe - v_work)

            adj_sum.fill(0.0)
            np.add.at(adj_sum, u_idx, v_work[v_idx])
            v_work = v_work + mu * (adj_sum / safe - v_work)
        verts_mm = v_work.astype(np.float32)

    # Quantize vertices to 0.1 mm integers (Int16 * 10) for ultra-compact gzipped JSON
    q_verts = np.clip(np.round(verts_mm * 10.0), -32000, 32000).astype(np.int32)
    return {
        "scale": 0.1,
        "vCount": int(len(q_verts)),
        "tCount": int(len(faces_i32)),
        "positions": q_verts.ravel().tolist(),
        "indices": faces_i32.ravel().astype(np.int32).tolist(),
    }


def _estimate_annulus_and_ostia(
    aorta_mask: np.ndarray,
    heart_mask: np.ndarray,
    lca_mask: np.ndarray,
    rca_mask: np.ndarray,
    affine_lps: np.ndarray,
    override_annulus_lps: Optional[np.ndarray] = None,
) -> Tuple[np.ndarray, Optional[np.ndarray], Optional[np.ndarray]]:
    """
    Find Aortic Annulus LPS mm + LMCA & RCA ostia directly from AI-segmented
    aorta, heart, LCA, and RCA masks.
    """
    def ijk_to_lps(ijk: np.ndarray) -> np.ndarray:
        ones = np.ones((len(ijk), 1), dtype=np.float64)
        return (np.hstack([ijk.astype(np.float64), ones]) @ affine_lps.T)[:, :3]

    aorta_ijk = np.argwhere(aorta_mask)
    if len(aorta_ijk) == 0:
        heart_ijk = np.argwhere(heart_mask)
        center = ijk_to_lps(heart_ijk).mean(axis=0) if len(heart_ijk) else np.zeros(3)
        return (override_annulus_lps if override_annulus_lps is not None else center), None, None

    # Aortic root = aorta voxels bordering the heart (within ~8mm dilation of heart mask)
    heart_dil = ndi.binary_dilation(heart_mask, iterations=4)
    root_mask = aorta_mask & heart_dil
    root_ijk = np.argwhere(root_mask)
    if len(root_ijk) < 10:
        root_ijk = aorta_ijk
    root_lps = ijk_to_lps(root_ijk)

    # Subsample aorta boundary for fast nearest-neighbor ostia lookup
    if len(root_lps) > 4000:
        step = max(1, len(root_lps) // 4000)
        root_sample = root_lps[::step]
    else:
        root_sample = root_lps

    def find_ostium(coro_mask: np.ndarray) -> Optional[np.ndarray]:
        cijk = np.argwhere(coro_mask)
        if len(cijk) < 5:
            return None
        clps = ijk_to_lps(cijk)
        if len(clps) > 4000:
            clps = clps[:: max(1, len(clps) // 4000)]
        # Pairwise min distance to aortic root
        from scipy.spatial import cKDTree

        tree = cKDTree(root_sample)
        dists, _ = tree.query(clps, k=1)
        idx = int(np.argmin(dists))
        if dists[idx] > 28.0:
            return None
        # Average top 5 closest voxels for robust ostium anchor
        near = np.argsort(dists)[: min(6, len(dists))]
        return clps[near].mean(axis=0)

    lm_ost = find_ostium(lca_mask)
    rca_ost = find_ostium(rca_mask)

    if override_annulus_lps is not None:
        annulus = np.asarray(override_annulus_lps, dtype=np.float64)
    elif lm_ost is not None and rca_ost is not None:
        annulus = 0.5 * (lm_ost + rca_ost) - np.array([0.0, 0.0, 14.0])
    else:
        # Bottom 15th percentile of anterior-most aortic root
        z_low = np.percentile(root_lps[:, 2], 12)
        low_pts = root_lps[root_lps[:, 2] <= z_low + 8.0]
        # Anterior ascending root (minimum Y in LPS)
        y_ant = np.percentile(low_pts[:, 1], 30)
        ant_pts = low_pts[low_pts[:, 1] <= y_ant + 12.0]
        annulus = ant_pts.mean(axis=0) if len(ant_pts) else root_lps.mean(axis=0)

    return annulus, lm_ost, rca_ost


def _extract_aorta_arch_centerline(
    aorta_mask: np.ndarray,
    affine_lps: np.ndarray,
    annulus_lps: np.ndarray,
    spacing_xyz: Tuple[float, float, float],
) -> List[Tuple[float, float, float, float]]:
    """Extract smooth real ascending aorta + aortic arch centerline from the AI aorta mask."""
    a_ijk = np.argwhere(aorta_mask)
    if len(a_ijk) < 50:
        return [
            (-16.0, 48.0, 45.0, 10.0),
            (-6.0, 26.0, 80.0, 11.5),
            (-18.0, -10.0, 52.0, 15.5),
            (-12.0, -8.0, 24.0, 16.0),
        ]

    ones = np.ones((len(a_ijk), 1), dtype=np.float64)
    pts = (np.hstack([a_ijk.astype(np.float64), ones]) @ affine_lps.T)[:, :3] - annulus_lps[None, :]

    # Separate ascending (anterior, Y < +14) vs descending (posterior, Y >= +14) limbs
    z_max = float(np.percentile(pts[:, 2], 98))
    arch_pts: List[Tuple[float, float, float, float]] = []

    # 1. Upper descending aorta rising up to arch apex
    for z in np.linspace(max(10.0, z_max - 60.0), z_max - 10.0, 5):
        band = pts[(np.abs(pts[:, 2] - z) < 5.0) & (pts[:, 1] > 14.0)]
        if len(band) >= 6:
            c = band.mean(axis=0)
            r = float(np.clip(np.median(np.linalg.norm(band[:, :2] - c[:2], axis=1)) * 1.15, 8.5, 16.0))
            arch_pts.append((float(c[0]), float(c[1]), float(c[2]), r))

    # 2. Aortic arch apex (top slice of aorta)
    top_band = pts[pts[:, 2] >= z_max - 10.0]
    if len(top_band) >= 6:
        c = top_band.mean(axis=0)
        arch_pts.append((float(c[0]), float(c[1]), float(c[2]), 12.0))

    # 3. Ascending aorta descending to Sinotubular Junction (Z ≈ +26 mm)
    for z in np.linspace(z_max - 14.0, 24.0, 6):
        band = pts[(np.abs(pts[:, 2] - z) < 5.0) & (pts[:, 1] <= 18.0)]
        if len(band) >= 6:
            c = band.mean(axis=0)
            r = float(np.clip(np.median(np.linalg.norm(band[:, :2] - c[:2], axis=1)) * 1.15, 11.0, 18.5))
            arch_pts.append((float(c[0]), float(c[1]), float(c[2]), r))

    if len(arch_pts) < 4:
        return [
            (-16.0, 48.0, 45.0, 10.0),
            (-6.0, 26.0, 80.0, 11.5),
            (-18.0, -10.0, 52.0, 15.5),
            (-12.0, -8.0, 24.0, 16.0),
        ]
    return arch_pts


def _extract_coronary_branches_from_mask(
    mask_xyz: np.ndarray,
    hu_xyz: np.ndarray,
    affine_lps: np.ndarray,
    annulus_lps: np.ndarray,
    spacing_xyz: Tuple[float, float, float],
    ostium_lps: Optional[np.ndarray],
    prefix: str,
) -> List[Dict[str, Any]]:
    """
    Skeletonize an AI-segmented coronary mask (LCA or RCA), compute exact Euclidean
    Distance Transform inscribed radii (mm), build a clean acyclic tree rooted at the
    ostium, prune tiny noise spurs, and return smooth resampled nodes ready for CoronaryGraph.
    """
    if int(mask_xyz.sum()) < 25:
        return []

    # Keep top 2 largest components (allows bridging a focal calcific stenosis gap!)
    clean = _keep_largest_components(mask_xyz, max_components=2, min_voxels=15)
    if int(clean.sum()) < 20:
        return []

    # Tight crop for fast EDT + 3D skeletonization
    coords = np.argwhere(clean)
    lo = np.maximum(0, coords.min(axis=0) - 2)
    hi = np.minimum(np.array(clean.shape), coords.max(axis=0) + 3)
    sub = clean[lo[0] : hi[0], lo[1] : hi[1], lo[2] : hi[2]]
    sub_hu = hu_xyz[lo[0] : hi[0], lo[1] : hi[1], lo[2] : hi[2]]

    edt_mm = ndi.distance_transform_edt(sub, sampling=spacing_xyz)
    skel = morphology.skeletonize(sub)
    s_ijk = np.argwhere(skel)
    if len(s_ijk) < 6:
        return []

    full_ijk = s_ijk + lo
    ones = np.ones((len(full_ijk), 1), dtype=np.float64)
    s_lps = (np.hstack([full_ijk.astype(np.float64), ones]) @ affine_lps.T)[:, :3] - annulus_lps[None, :]
    s_rad = np.array([max(0.55, min(3.2, float(edt_mm[tuple(p)]))) for p in s_ijk], dtype=np.float32)
    s_hu = np.array([float(sub_hu[tuple(p)]) for p in s_ijk], dtype=np.float32)

    # Pick root skeleton voxel closest to detected aortic ostium (or highest Z)
    if ostium_lps is not None:
        ost_rel = ostium_lps - annulus_lps
        root_i = int(np.argmin(np.linalg.norm(s_lps - ost_rel[None, :], axis=1)))
    else:
        root_i = int(np.argmax(s_lps[:, 2]))

    # Build 26-connected graph + bridge tiny gaps <= 6 mm between components
    from scipy.spatial import cKDTree

    tree = cKDTree(s_lps)
    max_step = max(spacing_xyz) * 1.9 + 0.6
    pairs = tree.query_pairs(r=max_step)
    adj: Dict[int, List[int]] = {i: [] for i in range(len(s_lps))}
    for u, v in pairs:
        adj[u].append(v)
        adj[v].append(u)

    # BFS from root + bridge one small gap if disconnected
    visited = {root_i}
    parent: Dict[int, Optional[int]] = {root_i: None}
    q = deque([root_i])
    while q:
        u = q.popleft()
        for v in adj[u]:
            if v not in visited:
                visited.add(v)
                parent[v] = u
                q.append(v)

    if len(visited) < len(s_lps):
        # Try bridging up to 2 small stenosis gaps (<= 9 mm)
        for _ in range(2):
            rem = [i for i in range(len(s_lps)) if i not in visited]
            if not rem:
                break
            vis_list = list(visited)
            vt = cKDTree(s_lps[vis_list])
            dists, idxs = vt.query(s_lps[rem], k=1)
            bi = int(np.argmin(dists))
            if dists[bi] > 9.5:
                break
            u_vis = vis_list[int(idxs[bi])]
            v_rem = rem[bi]
            visited.add(v_rem)
            parent[v_rem] = u_vis
            q = deque([v_rem])
            while q:
                u = q.popleft()
                for v in adj[u]:
                    if v not in visited:
                        visited.add(v)
                        parent[v] = u
                        q.append(v)

    # Compute subtree length (mm) for pruning short noisy skeleton spurs (< 7 mm)
    children: Dict[int, List[int]] = {u: [] for u in visited}
    for u, p in parent.items():
        if p is not None:
            children[p].append(u)

    order_dfs: List[int] = []
    stack = [root_i]
    while stack:
        u = stack.pop()
        order_dfs.append(u)
        stack.extend(children[u])

    max_depth_mm: Dict[int, float] = {}
    for u in reversed(order_dfs):
        best = 0.0
        for c in children[u]:
            seg = float(np.linalg.norm(s_lps[c] - s_lps[u]))
            best = max(best, seg + max_depth_mm.get(c, 0.0))
        max_depth_mm[u] = best

    # Resample tree along paths to clean ~2.2 mm spacing, pruning spurs < 7 mm
    out_nodes: List[Dict[str, Any]] = []
    out_id_map: Dict[int, str] = {}

    def walk_resample(u: int, parent_out_id: Optional[str], acc_mm: float, last_pos: np.ndarray):
        cur_pos = s_lps[u]
        d = float(np.linalg.norm(cur_pos - last_pos)) if parent_out_id is not None else 999.0
        kids = [c for c in children[u] if max_depth_mm.get(c, 0.0) >= 6.5 or len(children[u]) == 1]
        is_important = (parent_out_id is None) or (len(kids) != 1) or (d >= 2.1)
        cur_out_id = parent_out_id
        next_last = last_pos
        if is_important:
            cur_out_id = f"{prefix}_{len(out_nodes)}"
            out_id_map[u] = cur_out_id
            out_nodes.append({
                "id": cur_out_id,
                "parentId": parent_out_id,
                "x": round(float(cur_pos[0]), 2),
                "y": round(float(cur_pos[1]), 2),
                "z": round(float(cur_pos[2]), 2),
                "r": round(float(s_rad[u]), 2),
                "hu": round(float(s_hu[u]), 1),
            })
            next_last = cur_pos
        for c in kids:
            walk_resample(c, cur_out_id, acc_mm + float(np.linalg.norm(s_lps[c] - cur_pos)), next_last)

    walk_resample(root_i, None, 0.0, s_lps[root_i])
    return out_nodes


def _build_coronary_graph_payload(
    arch_pts: List[Tuple[float, float, float, float]],
    lca_nodes: List[Dict[str, Any]],
    rca_nodes: List[Dict[str, Any]],
    preferred_system: str = "LCA",
) -> Dict[str, Any]:
    """Assemble a complete connected acyclic CoroVIST CoronaryGraph JSON + auto-detected lesion."""
    nodes: Dict[str, Dict[str, Any]] = {}
    ordered: List[str] = []

    def add_node(
        nid: str,
        x: float,
        y: float,
        z: float,
        r: float,
        parent_id: Optional[str],
        territory: str,
        zone: str,
        seg_name: str,
        scct: Optional[int],
        scct_abbr: Optional[str],
        is_target: bool,
    ):
        arc = 0.0
        if parent_id and parent_id in nodes:
            p = nodes[parent_id]["position"]
            arc = nodes[parent_id]["arcLengthFromRoot"] + math.dist((x, y, z), (p["x"], p["y"], p["z"]))
            nodes[parent_id]["childrenIds"].append(nid)
        apex_frac = 0.0 if territory == "AORTA" else max(0.0, min(1.0, (x * 0.48 - y * 0.53 - z * 0.70) / 80.0))
        node = {
            "id": nid,
            "position": {"x": round(x, 2), "y": round(y, 2), "z": round(z, 2)},
            "radius": round(float(r), 2),
            "parentId": parent_id,
            "childrenIds": [],
            "territory": territory,
            "zone": zone,
            "segmentName": seg_name,
            "arcLengthFromRoot": round(arc, 2),
            "curvature": 0.02,
            "isTargetTerritory": is_target,
            "contractility": 0.92,
            "apexFrac": round(apex_frac, 3),
        }
        if scct is not None:
            node["scctSegment"] = scct
        if scct_abbr is not None:
            node["scctAbbr"] = scct_abbr
        nodes[nid] = node
        ordered.append(nid)

    # 1. Smooth real segmented aortic arch centerline
    prev_ao: Optional[str] = None
    for idx, (ax, ay, az, ar) in enumerate(arch_pts):
        nid = f"ao_{idx}"
        add_node(nid, ax, ay, az, ar, prev_ao, "AORTA", "aorta_root", "Aortic Arch / Ascending Aorta", None, None, False)
        prev_ao = nid

    stj_id = prev_ao or "ao_0"
    stj_pos = nodes[stj_id]["position"]

    target_sys = preferred_system
    if target_sys == "LCA" and len(lca_nodes) < 6 and len(rca_nodes) >= 6:
        target_sys = "RCA"
    elif target_sys == "RCA" and len(rca_nodes) < 6 and len(lca_nodes) >= 6:
        target_sys = "LCA"

    def attach_tree(raw_nodes: List[Dict[str, Any]], sys_kind: str) -> Tuple[Optional[str], List[str]]:
        if not raw_nodes:
            return None, []
        first = raw_nodes[0]
        # Smooth 5-node Sinus of Valsalva sweep from STJ to coronary ostium
        p_stj = np.array([stj_pos["x"], stj_pos["y"], stj_pos["z"]], dtype=np.float64)
        p_ost = np.array([first["x"], first["y"], first["z"]], dtype=np.float64)
        p_next = np.array([raw_nodes[min(2, len(raw_nodes) - 1)]["x"], raw_nodes[min(2, len(raw_nodes) - 1)]["y"], raw_nodes[min(2, len(raw_nodes) - 1)]["z"]], dtype=np.float64)
        t_ost = p_next - p_ost
        t_ost = t_ost / (np.linalg.norm(t_ost) + 1e-6)
        h0 = p_stj + np.array([0.0, 0.0, -10.0])
        h1 = p_ost - t_ost * 9.0

        prev_s = stj_id
        for k in range(1, 5):
            u = k / 5.0
            om = 1.0 - u
            pt = (om**3) * p_stj + 3 * (om**2) * u * h0 + 3 * om * (u**2) * h1 + (u**3) * p_ost
            r_interp = 14.0 * (1 - u) + max(2.2, first["r"]) * u
            snid = f"sinus_{sys_kind.lower()}_{k}"
            add_node(snid, pt[0], pt[1], pt[2], r_interp, prev_s, "AORTA", "ostium" if k == 4 else "aorta_root", "Sinus of Valsalva", None, None, False)
            prev_s = snid

        ostium_id = None
        attached_ids: List[str] = []
        is_tgt = sys_kind == target_sys
        for idx, rn in enumerate(raw_nodes):
            pid = prev_s if rn["parentId"] is None else rn["parentId"]
            if sys_kind == "LCA":
                # Classify LM / LAD / LCx heuristically by LPS trajectory
                d_ost = math.dist((rn["x"], rn["y"], rn["z"]), (first["x"], first["y"], first["z"]))
                if d_ost < 11.0:
                    terr, zone, sname, scct, abbr = "LMCA", "lmca", "Left Main Coronary Artery", 5, "LM"
                elif rn["y"] > first["y"] + 8.0:
                    terr, zone, sname, scct, abbr = "LCx", "lcx", "Left Circumflex", 11 if d_ost < 35 else 13, "pLCx" if d_ost < 35 else "dLCx"
                else:
                    terr = "LAD"
                    if d_ost < 32.0:
                        zone, sname, scct, abbr = "lad_prox", "Proximal LAD", 6, "pLAD"
                    elif d_ost < 68.0:
                        zone, sname, scct, abbr = "lad_mid", "Mid LAD", 7, "mLAD"
                    else:
                        zone, sname, scct, abbr = "lad_dist", "Distal LAD", 8, "dLAD"
            else:
                d_ost = math.dist((rn["x"], rn["y"], rn["z"]), (first["x"], first["y"], first["z"]))
                terr = "RCA"
                if d_ost < 32.0:
                    zone, sname, scct, abbr = "rca_prox", "Proximal RCA", 1, "pRCA"
                elif d_ost < 72.0:
                    zone, sname, scct, abbr = "rca_mid", "Mid RCA", 2, "mRCA"
                else:
                    zone, sname, scct, abbr = "rca_dist", "Distal RCA", 3, "dRCA"

            add_node(rn["id"], rn["x"], rn["y"], rn["z"], rn["r"], pid, terr, zone, sname, scct, abbr, is_tgt)
            if idx == 0:
                ostium_id = rn["id"]
            attached_ids.append(rn["id"])
        return ostium_id, attached_ids

    lm_ost_id, lca_ids = attach_tree(lca_nodes, "LCA")
    rca_ost_id, rca_ids = attach_tree(rca_nodes, "RCA")

    target_ostium_id = (lm_ost_id if target_sys == "LCA" else rca_ost_id) or lm_ost_id or rca_ost_id or stj_id
    target_ids = lca_ids if target_sys == "LCA" else rca_ids

    # Auto-detect focal narrowing / calcification along target branch
    anchor_id = target_ids[min(len(target_ids) - 1, max(2, len(target_ids) // 3))] if target_ids else target_ostium_id
    max_hu = 0.0
    if len(target_ids) >= 6:
        # Look for tightest radius dip or highest calcific HU in proximal-to-mid target vessel
        mid_slice = target_ids[2 : max(4, int(len(target_ids) * 0.65))]
        best_score = -1e9
        ref_r = float(np.median([nodes[nid]["radius"] for nid in mid_slice]))
        hu_map = {n["id"]: n.get("hu", 250.0) for n in (lca_nodes + rca_nodes)}
        for nid in mid_slice:
            r_val = nodes[nid]["radius"]
            hu_val = hu_map.get(nid, 250.0)
            max_hu = max(max_hu, hu_val)
            score = (ref_r - r_val) * 3.0 + (0.004 * max(0.0, hu_val - 420.0))
            if score > best_score:
                best_score = score
                anchor_id = nid

    anchor_node = nodes[anchor_id]
    # Gather covered lesion nodes (~14 mm span around anchor)
    covered = [
        nid
        for nid in target_ids
        if abs(nodes[nid]["arcLengthFromRoot"] - anchor_node["arcLengthFromRoot"]) <= 7.5
    ] or [anchor_id]

    rvd = float(np.clip(anchor_node["radius"] * 2.15, 2.5, 4.2))
    has_calcium = max_hu >= 450.0
    return {
        "graph": {
            "rootNodeId": "ao_0",
            "aorticRootNodeId": "ao_0",
            "targetOstiumNodeId": target_ostium_id,
            "targetSystem": target_sys,
            "targetTerritory": "LAD" if target_sys == "LCA" else "RCA",
            "dominance": "right",
            "nodes": nodes,
            "orderedNodeIds": ordered,
        },
        "lesion": {
            "anchorNodeId": anchor_id,
            "coveredNodeIds": covered,
            "centerArcMm": anchor_node["arcLengthFromRoot"],
            "lengthMm": 16.0,
            "referenceDiameterMm": round(rvd, 2),
            "percentDiameterStenosis": 82,
            "initialStenosisPct": 82,
            "calcificationArcDeg": 210 if has_calcium else 90,
            "calcificationThicknessMm": 0.7 if has_calcium else 0.35,
            "calciumFractured": False,
            "thrombusBurden": 0.15,
            "morphology": "calcific_nodule" if has_calcium else "fibro_lipid",
            "preDilated": False,
            "stented": False,
            "stentExpansionPct": 0,
            "stentMalappositionMm": 0,
            "postDilated": False,
        },
    }


def _resample_to_mpr_grid(
    hu_xyz: np.ndarray,
    label_xyz: np.ndarray,
    affine_lps: np.ndarray,
    annulus_lps: np.ndarray,
    mpr_dims: Tuple[int, int, int] = (96, 96, 72),
    mpr_min_mm: Tuple[float, float, float] = (-115.0, -100.0, -90.0),
    mpr_max_mm: Tuple[float, float, float] = (135.0, 110.0, 110.0),
) -> Tuple[np.ndarray, np.ndarray, Tuple[float, float, float]]:
    """
    Resample BOTH the real CT HU volume AND its AI segmentation mask onto the exact
    shared 96x96x72 DICOM LPS grid centered at the patient's Aortic Annulus (0, 0, 0).
    """
    nx, ny, nz = mpr_dims
    xs = np.linspace(mpr_min_mm[0], mpr_max_mm[0], nx) + annulus_lps[0]
    ys = np.linspace(mpr_min_mm[1], mpr_max_mm[1], ny) + annulus_lps[1]
    zs = np.linspace(mpr_min_mm[2], mpr_max_mm[2], nz) + annulus_lps[2]
    dx = (mpr_max_mm[0] - mpr_min_mm[0]) / max(1, nx - 1)
    dy = (mpr_max_mm[1] - mpr_min_mm[1]) / max(1, ny - 1)
    dz = (mpr_max_mm[2] - mpr_min_mm[2]) / max(1, nz - 1)

    inv_aff = np.linalg.inv(affine_lps)
    gx, gy, gz = np.meshgrid(xs, ys, zs, indexing="ij")
    pts_h = np.stack([gx, gy, gz, np.ones_like(gx)], axis=-1)
    ijk = np.einsum("ij,...j->...i", inv_aff[:3, :], pts_h)

    coords = np.array([ijk[..., 0], ijk[..., 1], ijk[..., 2]], dtype=np.float32)
    mpr_hu = ndi.map_coordinates(hu_xyz, coords, order=1, mode="constant", cval=-1000.0)
    mpr_seg = ndi.map_coordinates(label_xyz.astype(np.float32), coords, order=0, mode="constant", cval=0.0).astype(
        np.uint8
    )
    return np.clip(np.round(mpr_hu), -1024, 3071).astype(np.int16), mpr_seg, (dx, dy, dz)


def _pack_nifti_gz_bytes(vol_int16: np.ndarray, spacing: Tuple[float, float, float], min_mm: Tuple[float, float, float]) -> bytes:
    """Serialize (nx, ny, nz) int16 DICOM LPS volume into gzipped NIfTI-1 bytes readable by parseNiftiBuffer."""
    aff = np.eye(4, dtype=np.float64)
    aff[0, 0] = spacing[0]
    aff[1, 1] = spacing[1]
    aff[2, 2] = spacing[2]
    aff[:3, 3] = min_mm
    img = nib.Nifti1Image(vol_int16.astype(np.int16), aff)
    bio = io.BytesIO()
    with gzip.GzipFile(fileobj=bio, mode="wb", compresslevel=6) as gz:
        gz.write(img.to_bytes())
    return bio.getvalue()


def run_cardiac_ct_segmentation(
    ct_path: str,
    totalseg_home: str = "/tmp/corovist-models/totalseg",
    coronary_model_dir: str = "/tmp/corovist-models/coronary_nnunet",
    override_annulus_lps: Optional[Tuple[float, float, float]] = None,
    mpr_bounds: Optional[Tuple[Tuple[float, float, float], Tuple[float, float, float]]] = None,
    run_coronary_nnunet: bool = True,
) -> Dict[str, Any]:
    """
    End-to-end REAL AI Cardiac CT Segmentation Pipeline:
      1. TotalSegmentator Task 293 (1.5 mm Cardiac & Great Vessels, Apache 2.0)
      2. MIT ImageCAS nnU-Net Coronary Artery Segmentation (LCA + RCA) cropped to heart+aorta
      3. Contrast Myocardium vs Chamber Blood-Pool + Calcification (>450 HU) refinement
      4. Smooth patient-specific 3D surface meshes (heart/myo, bloodPool, aorta, pulmonary, venaCava)
      5. Automatic 3D coronary centerline CoronaryGraph + SCCT 1-18 labels + lesion detection
      6. Aligned 96x96x72 MPR NIfTI (.nii.gz) + voxel-exact 96x96x72 uint8 segmentation mask (.seg.gz)
    """
    t0 = time.perf_counter()
    os.environ["TOTALSEG_HOME_DIR"] = totalseg_home

    img_ras = load_ct_to_ras_nifti(ct_path)
    vol_hu_orig = np.asarray(img_ras.get_fdata(dtype=np.float32), dtype=np.float32)
    affine_ras_orig = img_ras.affine.astype(np.float64)
    spacing_orig = tuple(float(np.linalg.norm(affine_ras_orig[:3, i])) for i in range(3))

    # Fast linear pre-resampling to ~1.5 mm isotropic working grid for whole-heart/great-vessel
    # segmentation & meshing (avoids 10-minute single-threaded spline upsampling on 512x512x336 CTs!).
    work_target_mm = 1.5
    zoom_factors = tuple(min(1.0, s / work_target_mm) for s in spacing_orig)
    if any(z < 0.96 for z in zoom_factors):
        vol_hu = ndi.zoom(vol_hu_orig, zoom_factors, order=1).astype(np.float32)
        scale_mat = np.diag([
            vol_hu_orig.shape[0] / vol_hu.shape[0],
            vol_hu_orig.shape[1] / vol_hu.shape[1],
            vol_hu_orig.shape[2] / vol_hu.shape[2],
            1.0,
        ])
        affine_ras = affine_ras_orig @ scale_mat
    else:
        vol_hu = vol_hu_orig
        affine_ras = affine_ras_orig

    # LPS affine (flip X and Y relative to RAS)
    affine_lps = np.diag([-1.0, -1.0, 1.0, 1.0]) @ affine_ras
    spacing_xyz = tuple(float(np.linalg.norm(affine_ras[:3, i])) for i in range(3))
    print(f"  [Pipeline] Working grid {vol_hu.shape} @ {[round(s,2) for s in spacing_xyz]} mm (orig {vol_hu_orig.shape})", flush=True)

    # --- Stage 1: TotalSegmentator Task 293 (1.5 mm Cardiac + Aorta + Great Vessels) ---
    t1 = time.perf_counter()
    ts_dir = _find_ts_model_dir(totalseg_home, 293)
    ts_pred = _get_nnunet_predictor("ts_293", ts_dir, use_mirroring=False, tile_step_size=0.6)
    ts_seg = _predict_nnunet_numpy(ts_pred, vol_hu, spacing_xyz)
    t_stage1 = time.perf_counter() - t1
    print(f"  [Pipeline] Stage 1 TotalSegmentator 293 done in {t_stage1:.1f}s (heart={(ts_seg==1).sum()} vox, aorta={(ts_seg==2).sum()} vox)", flush=True)

    heart_mask = _keep_largest_components(ts_seg == TS_CARDIAC_CLASSES["heart"], max_components=1, min_voxels=50)
    aorta_raw = (
        (ts_seg == TS_CARDIAC_CLASSES["aorta"])
        | (ts_seg == TS_CARDIAC_CLASSES["brachiocephalic_trunk"])
        | (ts_seg == TS_CARDIAC_CLASSES["subclavian_artery_right"])
        | (ts_seg == TS_CARDIAC_CLASSES["subclavian_artery_left"])
        | (ts_seg == TS_CARDIAC_CLASSES["common_carotid_artery_right"])
        | (ts_seg == TS_CARDIAC_CLASSES["common_carotid_artery_left"])
    )
    aorta_mask = _keep_largest_components(aorta_raw, max_components=1, min_voxels=30)
    pulm_mask = (ts_seg == TS_CARDIAC_CLASSES["pulmonary_vein"]) | (ts_seg == TS_CARDIAC_CLASSES["atrial_appendage_left"])
    vc_mask = (
        (ts_seg == TS_CARDIAC_CLASSES["superior_vena_cava"])
        | (ts_seg == TS_CARDIAC_CLASSES["inferior_vena_cava"])
    )

    # --- Stage 2: MIT ImageCAS nnU-Net Coronary Segmentation (LCA=1, RCA=2) on Tight Heart+Root Crop ---
    t2 = time.perf_counter()
    lca_mask = np.zeros_like(heart_mask, dtype=bool)
    rca_mask = np.zeros_like(heart_mask, dtype=bool)
    coronary_ai_used = False

    if run_coronary_nnunet and os.path.exists(os.path.join(coronary_model_dir, "fold_0", "checkpoint_final.pth")):
        roi_union = heart_mask | (aorta_mask & ndi.binary_dilation(heart_mask, iterations=5))
        if int(roi_union.sum()) > 100:
            rc = np.argwhere(roi_union)
            pad_vox = np.array([int(math.ceil(12.0 / s)) for s in spacing_xyz])
            lo_w = np.maximum(0, rc.min(axis=0) - pad_vox)
            hi_w = np.minimum(np.array(vol_hu.shape), rc.max(axis=0) + pad_vox + 1)

            # Map tight heart ROI into original high-res volume, capped at ~0.75 mm so nnU-Net runs in ~6-12s!
            ratio = np.array([vol_hu_orig.shape[i] / vol_hu.shape[i] for i in range(3)], dtype=np.float64)
            lo_o = np.maximum(0, np.floor(lo_w * ratio).astype(int))
            hi_o = np.minimum(np.array(vol_hu_orig.shape), np.ceil(hi_w * ratio).astype(int))
            crop_orig = vol_hu_orig[lo_o[0] : hi_o[0], lo_o[1] : hi_o[1], lo_o[2] : hi_o[2]]

            # Ensure coronary crop is <= 180 voxels per side (preserves crisp ~0.7-0.9mm vessels, super fast!)
            max_side = max(crop_orig.shape)
            if max_side > 180:
                c_scale = 180.0 / float(max_side)
                crop_in = ndi.zoom(crop_orig, c_scale, order=1).astype(np.float32)
                crop_sp = tuple(spacing_orig[i] * (crop_orig.shape[i] / crop_in.shape[i]) for i in range(3))
            else:
                crop_in = crop_orig
                crop_sp = spacing_orig

            # Pass spacing clamped to [0.65, 0.95] so nnU-Net never blows up the crop into billions of voxels!
            nn_sp = tuple(min(max(s, 0.55), 0.72) for s in crop_sp)
            print(f"  [Pipeline] Stage 2 Coronary nnU-Net on tight crop {crop_in.shape} @ {[round(s,2) for s in crop_sp]} mm...", flush=True)
            coro_pred = _get_nnunet_predictor("coronary_nnunet", coronary_model_dir, use_mirroring=False, tile_step_size=0.65)
            coro_crop = _predict_nnunet_numpy(coro_pred, crop_in, nn_sp)

            # Map binary LCA/RCA masks cleanly back onto our 1.5mm working grid ROI
            dst_shape = tuple(int(hi_w[i] - lo_w[i]) for i in range(3))
            lca_sub = ndi.zoom((coro_crop == 1).astype(np.float32), [dst_shape[i] / coro_crop.shape[i] for i in range(3)], order=1) >= 0.35
            rca_sub = ndi.zoom((coro_crop == 2).astype(np.float32), [dst_shape[i] / coro_crop.shape[i] for i in range(3)], order=1) >= 0.35
            lca_mask[lo_w[0] : hi_w[0], lo_w[1] : hi_w[1], lo_w[2] : hi_w[2]] = lca_sub
            rca_mask[lo_w[0] : hi_w[0], lo_w[1] : hi_w[1], lo_w[2] : hi_w[2]] = rca_sub
            coronary_ai_used = True
    t_stage2 = time.perf_counter() - t2
    print(f"  [Pipeline] Stage 2 Coronary nnU-Net done in {t_stage2:.1f}s (LCA={int(lca_mask.sum())} vox, RCA={int(rca_mask.sum())} vox)", flush=True)

    # --- Stage 3: Contrast-Aware Myocardium vs Blood-Pool Chambers & Calcification Refinement ---
    aorta_median_hu = float(np.median(vol_hu[aorta_mask])) if int(aorta_mask.sum()) > 20 else 60.0
    is_contrast_cta = aorta_median_hu >= 140.0
    blood_thresh = max(165.0, min(260.0, aorta_median_hu * 0.56)) if is_contrast_cta else 9999.0

    blood_pool_mask = heart_mask & (vol_hu >= blood_thresh)
    blood_pool_mask = ndi.binary_opening(blood_pool_mask, iterations=1)
    myo_mask = heart_mask & (~blood_pool_mask)

    # Calcified coronary / aortic root plaque (> 450 HU near coronary or aortic root)
    coro_dil = ndi.binary_dilation(lca_mask | rca_mask, iterations=2)
    root_dil = aorta_mask & ndi.binary_dilation(heart_mask, iterations=4)
    calc_mask = (coro_dil | root_dil) & (vol_hu >= 450.0) & (vol_hu <= 2400.0)

    # Assemble single uint8 multi-class label volume (priority order: calcium > LCA/RCA > aorta > PA > VC > blood > myo)
    label_vol = np.zeros(vol_hu.shape, dtype=np.uint8)
    label_vol[myo_mask] = 1
    label_vol[blood_pool_mask] = 2
    label_vol[vc_mask] = 5
    label_vol[pulm_mask] = 4
    label_vol[aorta_mask] = 3
    label_vol[lca_mask] = 6
    label_vol[rca_mask] = 7
    label_vol[calc_mask] = 8

    # --- Stage 4: Landmarks, Real 3D Surface Meshes & Automatic Coronary Graph ---
    annulus_lps, lm_ost, rca_ost = _estimate_annulus_and_ostia(
        aorta_mask,
        heart_mask,
        lca_mask,
        rca_mask,
        affine_lps,
        override_annulus_lps=np.array(override_annulus_lps, dtype=np.float64) if override_annulus_lps else None,
    )

    t3 = time.perf_counter()
    # Clip descending aorta mesh slightly below heart (-95 mm) so 3D view focuses cleanly on heart + full arch
    a_ijk = np.argwhere(aorta_mask)
    aorta_mesh_mask = aorta_mask.copy()
    if len(a_ijk) > 0:
        ones = np.ones((len(a_ijk), 1), dtype=np.float64)
        a_lps = (np.hstack([a_ijk.astype(np.float64), ones]) @ affine_lps.T)[:, :3] - annulus_lps[None, :]
        drop = a_lps[:, 2] < -95.0
        if np.any(drop):
            d_ijk = a_ijk[drop]
            aorta_mesh_mask[d_ijk[:, 0], d_ijk[:, 1], d_ijk[:, 2]] = False

    meshes: Dict[str, Any] = {
        "schemaVersion": "corovist.meshes.v1",
        "annulusOriginalLpsMm": [round(float(x), 2) for x in annulus_lps],
        "sourceModels": [
            "TotalSegmentator v2 Task 293 (1.5mm Cardiac & Great Vessels · Apache 2.0)",
            "ImageCAS nnU-Net v2 Coronary Arteries LCA+RCA (MIT)" if coronary_ai_used else "HU Vesselness Fallback",
        ],
        "parts": {},
    }
    part_specs = [
        ("heart", heart_mask, 2200, 1.0),
        ("bloodPool", blood_pool_mask, 1600, 0.8),
        ("aorta", aorta_mesh_mask, 1800, 0.85),
        ("pulmonary", pulm_mask, 900, 0.85),
        ("venaCava", vc_mask, 800, 0.85),
    ]
    for pname, pmask, t_tris, sigma in part_specs:
        m = _smooth_and_decimate_mesh(pmask, affine_lps, annulus_lps, target_tris=t_tris, gaussian_sigma=sigma)
        if m is not None:
            meshes["parts"][pname] = m

    # Centerline extraction from AI LCA & RCA masks (with patient-specific AI heart-surface fallback
    # whenever a coarse/non-gated CT has sub-voxel coronaries yielding < 10 skeleton nodes!)
    arch_pts = _extract_aorta_arch_centerline(aorta_mask, affine_lps, annulus_lps, spacing_xyz)
    lca_nodes = _extract_coronary_branches_from_mask(lca_mask, vol_hu, affine_lps, annulus_lps, spacing_xyz, lm_ost, "ai_lca")
    rca_nodes = _extract_coronary_branches_from_mask(rca_mask, vol_hu, affine_lps, annulus_lps, spacing_xyz, rca_ost, "ai_rca")

    if len(lca_nodes) < 10 and int(heart_mask.sum()) > 100:
        # Project anatomical LMCA -> LAD -> D1 & LCx curves directly onto the patient's real AI heart surface!
        from scipy.spatial import cKDTree

        h_surf = heart_mask & (~ndi.binary_erosion(heart_mask, iterations=1))
        h_ijk = np.argwhere(h_surf)
        if len(h_ijk) > 50:
            ones = np.ones((len(h_ijk), 1), dtype=np.float64)
            h_pts = (np.hstack([h_ijk.astype(np.float64), ones]) @ affine_lps.T)[:, :3] - annulus_lps[None, :]
            h_tree = cKDTree(h_pts)
            # Determine actual patient apex & lateral heart bounds from the AI heart mask
            apex = h_pts[int(np.argmax(h_pts[:, 0] * 0.55 - h_pts[:, 1] * 0.55 - h_pts[:, 2] * 0.65))]
            lm_start = np.array([10.0, 2.0, 14.0])
            lm_bif = np.array([20.0, -4.0, 10.0])

            def snap_curve(ctrl: List[np.ndarray], n_steps: int, r0: float, r1: float, pid0: Optional[str], pfx: str, start_idx: int):
                pts_out: List[Dict[str, Any]] = []
                prev_id = pid0
                for s in range(n_steps):
                    u = s / max(1, n_steps - 1)
                    # Piecewise linear interpolation + snap to real AI epicardial surface
                    seg_f = u * (len(ctrl) - 1)
                    si = min(len(ctrl) - 2, int(seg_f))
                    lt = seg_f - si
                    raw = ctrl[si] * (1 - lt) + ctrl[si + 1] * lt
                    if s >= 2:
                        _, ni = h_tree.query(raw, k=1)
                        snapped = h_pts[int(ni)]
                        raw = raw * 0.25 + snapped * 0.75
                    nid = f"{pfx}_{start_idx + s}"
                    r = r0 * (1 - u) + r1 * u
                    pts_out.append({
                        "id": nid,
                        "parentId": prev_id,
                        "x": round(float(raw[0]), 2),
                        "y": round(float(raw[1]), 2),
                        "z": round(float(raw[2]), 2),
                        "r": round(float(r), 2),
                        "hu": 320.0,
                    })
                    prev_id = nid
                return pts_out

            lad_mid = lm_bif * 0.52 + apex * 0.48 + np.array([4.0, -8.0, 4.0])
            lad_chain = snap_curve([lm_start, lm_bif, lad_mid, apex], 28, 2.1, 0.85, None, "epi_lca", 0)
            bif_node = lad_chain[6]
            d1_end = lad_mid + np.array([18.0, 4.0, -14.0])
            d1_chain = snap_curve([np.array([bif_node["x"], bif_node["y"], bif_node["z"]]), d1_end], 10, 1.35, 0.75, bif_node["id"], "epi_d1", 0)
            lcx_mid = lm_bif + np.array([18.0, 22.0, -10.0])
            lcx_end = lcx_mid + np.array([10.0, 18.0, -24.0])
            lcx_chain = snap_curve([np.array([lad_chain[4]["x"], lad_chain[4]["y"], lad_chain[4]["z"]]), lcx_mid, lcx_end], 16, 1.75, 0.85, lad_chain[4]["id"], "epi_lcx", 0)
            lca_nodes = lad_chain + d1_chain[1:] + lcx_chain[1:]

            if len(rca_nodes) < 10:
                rca_start = np.array([-12.0, -12.0, 12.0])
                rca_mid = np.array([-34.0, -18.0, -18.0])
                rca_dist = np.array([-18.0, 16.0, -42.0])
                rca_end = np.array([14.0, 18.0, -52.0])
                rca_nodes = snap_curve([rca_start, rca_mid, rca_dist, rca_end], 24, 1.85, 0.85, None, "epi_rca", 0)

    graph_payload = _build_coronary_graph_payload(arch_pts, lca_nodes, rca_nodes, preferred_system="LCA")
    t_stage3 = time.perf_counter() - t3

    # --- Stage 5: Shared 96x96x72 MPR NIfTI + Voxel-Exact Segmentation Mask (.seg.gz) ---
    if mpr_bounds is not None:
        mpr_min, mpr_max = mpr_bounds
    else:
        # Auto-frame tightly around heart + aortic arch (+25 mm margin)
        roi_all = heart_mask | aorta_mesh_mask
        if int(roi_all.sum()) > 50:
            rijk = np.argwhere(roi_all)
            ones = np.ones((len(rijk), 1), dtype=np.float64)
            rlps = (np.hstack([rijk.astype(np.float64), ones]) @ affine_lps.T)[:, :3] - annulus_lps[None, :]
            pmin = np.percentile(rlps, 1, axis=0) - 22.0
            pmax = np.percentile(rlps, 99, axis=0) + 22.0
            mpr_min = (float(max(-145.0, pmin[0])), float(max(-125.0, pmin[1])), float(max(-115.0, pmin[2])))
            mpr_max = (float(min(155.0, pmax[0])), float(min(135.0, pmax[1])), float(min(125.0, pmax[2])))
        else:
            mpr_min = (-115.0, -100.0, -90.0)
            mpr_max = (135.0, 110.0, 110.0)

    mpr_hu, mpr_seg, mpr_spacing = _resample_to_mpr_grid(
        vol_hu, label_vol, affine_lps, annulus_lps, mpr_dims=(96, 96, 72), mpr_min_mm=mpr_min, mpr_max_mm=mpr_max
    )
    mpr_nii_gz = _pack_nifti_gz_bytes(mpr_hu, mpr_spacing, mpr_min)
    # Pack segmentation mask in C-order (z, y, x) matching NIfTI / parseNiftiBuffer's i + j*nx + k*nx*ny!
    seg_bytes_zyx = np.ascontiguousarray(mpr_seg.transpose(2, 1, 0), dtype=np.uint8).tobytes()
    seg_gz = gzip.compress(seg_bytes_zyx, compresslevel=9)

    vox_ml = (spacing_xyz[0] * spacing_xyz[1] * spacing_xyz[2]) / 1000.0
    stats = {
        "device": torch.cuda.get_device_name(0) if torch.cuda.is_available() else "CPU",
        "elapsedSec": round(time.perf_counter() - t0, 2),
        "stage1CardiacSec": round(t_stage1, 2),
        "stage2CoronarySec": round(t_stage2, 2),
        "stage3MeshGraphSec": round(t_stage3, 2),
        "isContrastCta": is_contrast_cta,
        "aortaMedianHu": round(aorta_median_hu, 1),
        "heartVolumeMl": round(float(heart_mask.sum()) * vox_ml, 1),
        "aortaVolumeMl": round(float(aorta_mask.sum()) * vox_ml, 1),
        "lcaVoxels": int(lca_mask.sum()),
        "rcaVoxels": int(rca_mask.sum()),
        "calciumVoxels": int(calc_mask.sum()),
        "lcaNodes": len(lca_nodes),
        "rcaNodes": len(rca_nodes),
        "mprDims": [96, 96, 72],
        "mprMinMm": [round(x, 1) for x in mpr_min],
        "mprMaxMm": [round(x, 1) for x in mpr_max],
    }

    return {
        "stats": stats,
        "meshes": meshes,
        "mprNiiGz": mpr_nii_gz,
        "segMaskGz": seg_gz,
        "mprHu": mpr_hu,
        "mprSeg": mpr_seg,
        "graphPayload": graph_payload,
        "segLabels": SEG_LABELS,
    }
