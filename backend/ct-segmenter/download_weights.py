"""Pre-download open-license (Apache 2.0 + MIT) cardiac CT segmentation weights at Docker build time."""

import os
import shutil
from huggingface_hub import hf_hub_download
from totalsegmentator.libs import download_pretrained_weights

MODEL_ROOT = os.environ.get("COROVIST_MODEL_DIR", "/app/models")
TOTALSEG_HOME = os.path.join(MODEL_ROOT, "totalseg")
CORO_DIR = os.path.join(MODEL_ROOT, "coronary_nnunet")

os.environ["TOTALSEG_HOME_DIR"] = TOTALSEG_HOME
os.makedirs(TOTALSEG_HOME, exist_ok=True)
os.makedirs(os.path.join(CORO_DIR, "fold_0"), exist_ok=True)

print("Downloading TotalSegmentator Task 293 (1.5mm Cardiac & Great Vessels, Apache 2.0)...")
download_pretrained_weights(293)

print("Downloading MIT ImageCAS Coronary Artery nnU-Net v2 weights (LCA + RCA)...")
for fname, sub in [
    ("nnUNet/dataset.json", "dataset.json"),
    ("nnUNet/plans.json", "plans.json"),
    ("nnUNet/checkpoint_final.pth", "fold_0/checkpoint_final.pth"),
]:
    src = hf_hub_download(repo_id="mhyu222/coronary-segmentation-nnunet-umamba", filename=fname)
    shutil.copy2(src, os.path.join(CORO_DIR, sub))
    print(f"  Baked {sub} ({os.path.getsize(os.path.join(CORO_DIR, sub)) // 1024} KB)")

print("All weights baked cleanly into image!")
