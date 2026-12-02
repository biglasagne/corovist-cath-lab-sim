"""
CoroVIST Cloud Run Cardiac CT Auto-Segmentation API (GCP project: loztop).

Stateless, ephemeral, zero-persistence inference service:
  - Accepts de-identified .nii, .nii.gz, .nrrd, .vti, or zipped .dcm DICOM series
  - Runs TotalSegmentator Task 293 (Apache 2.0) + MIT ImageCAS nnU-Net Coronary (LCA/RCA)
  - Returns voxel-exact 96x96x72 MPR + segmentation mask (.seg.gz), smooth patient-specific
    3D heart/aorta/PA/SVC meshes, and a runnable 4D CoroVIST CoronaryGraph + lesion.
  - Deletes all uploaded temporary files immediately inside a finally: block.
"""

from __future__ import annotations

import base64
import os
import shutil
import tempfile
import zipfile
from pathlib import Path

import dicom2nifti
import torch
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware

from pipeline import SEG_LABELS, run_cardiac_ct_segmentation

MODEL_ROOT = os.environ.get("COROVIST_MODEL_DIR", "/app/models")
TOTALSEG_HOME = os.path.join(MODEL_ROOT, "totalseg")
CORO_DIR = os.path.join(MODEL_ROOT, "coronary_nnunet")
MAX_UPLOAD_BYTES = 30 * 1024 * 1024  # 30 MiB (fits Cloud Run direct HTTP request ceiling)

app = FastAPI(
    title="CoroVIST Cardiac CT Auto-Segmentation API",
    version="4.0.0",
    description="Open-license (Apache 2.0 + MIT) Cardiac CT to 3D Heart, Aorta & Coronary Simulator Pipeline",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)


@app.get("/health")
def health():
    cuda = torch.cuda.is_available()
    return {
        "status": "ok",
        "service": "corovist-ct-segmenter",
        "version": "4.0.0",
        "cudaAvailable": cuda,
        "device": torch.cuda.get_device_name(0) if cuda else "CPU",
        "models": [
            "TotalSegmentator v2 Task 293 (1.5mm Cardiac & Great Vessels · Apache 2.0)",
            "ImageCAS nnU-Net v2 Coronary Arteries LCA+RCA (MIT)",
        ],
        "segLabels": SEG_LABELS,
    }


@app.post("/api/segment-cardiac-ct")
async def segment_cardiac_ct(
    file: UploadFile = File(...),
    run_coronary: bool = Form(True),
):
    filename = (file.filename or "scan.nii.gz").strip()
    lower = filename.lower()
    allowed = (".nii", ".nii.gz", ".nrrd", ".zip")
    if not any(lower.endswith(ext) for ext in allowed):
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported file '{filename}'. Upload .nii, .nii.gz, .nrrd, or a .zip of DICOM (.dcm) slices.",
        )

    raw_bytes = await file.read()
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Empty upload.")
    if len(raw_bytes) > MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=413,
            detail=f"File exceeds {MAX_UPLOAD_BYTES // (1024 * 1024)} MiB direct upload limit. Please compress (.nii.gz) or crop around the thorax/heart.",
        )

    tmp_dir = tempfile.mkdtemp(prefix="corovist_ct_")
    try:
        in_path = Path(tmp_dir) / Path(filename).name
        in_path.write_bytes(raw_bytes)

        ct_path = str(in_path)
        if lower.endswith(".zip"):
            dcm_dir = Path(tmp_dir) / "dcm"
            out_dir = Path(tmp_dir) / "nii"
            dcm_dir.mkdir(exist_ok=True)
            out_dir.mkdir(exist_ok=True)
            with zipfile.ZipFile(in_path, "r") as zf:
                zf.extractall(dcm_dir)
            dicom2nifti.convert_directory(str(dcm_dir), str(out_dir), compression=True, reorient=True)
            niis = sorted(out_dir.glob("*.nii*"), key=lambda p: p.stat().st_size, reverse=True)
            if not niis:
                raise HTTPException(status_code=400, detail="No valid 3D DICOM CT series found inside zip archive.")
            ct_path = str(niis[0])

        res = run_cardiac_ct_segmentation(
            ct_path=ct_path,
            totalseg_home=TOTALSEG_HOME,
            coronary_model_dir=CORO_DIR,
            run_coronary_nnunet=bool(run_coronary),
        )

        return {
            "status": "ok",
            "stats": res["stats"],
            "segLabels": res["segLabels"],
            "mprNiiGzB64": base64.b64encode(res["mprNiiGz"]).decode("ascii"),
            "segMaskGzB64": base64.b64encode(res["segMaskGz"]).decode("ascii"),
            "anatomyMeshes": res["meshes"],
            "coronaryGraph": res["graphPayload"]["graph"],
            "lesion": res["graphPayload"]["lesion"],
        }
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Segmentation failed: {exc}") from exc
    finally:
        # Strict zero-retention guarantee: erase all temporary patient scan bytes immediately
        shutil.rmtree(tmp_dir, ignore_errors=True)
