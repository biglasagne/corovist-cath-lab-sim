# CoroVIST v4.0 — Automated Cardiac CTA → 3D Simulation Pipeline, GCP Cloud Run (`loztop`) Architecture & Segmentation Verification UX Specification

**Document Role**: Technical Literature Benchmark, Serverless Cloud Run Architecture, TypeScript Contracts & Clinical Verification UX Spec for CoroVIST v4.0  
**Target Directory**: `/home/lorenz/.gemini/antigravity/scratch/corovist-cath-lab-sim`  
**User Problems Directly Solved**:
1. **Transparency & Clinical Trust**: Users must be able to visually inspect and verify the exact CT segmentation mask overlaid on 3-plane MPR slices side-by-side with the **real CT-extracted 3D Heart + Great Vessels + Coronary Tree** — eliminating any disconnect between real CT coronary arteries and a synthetic generic heart shell.
2. **One-Click Automated Patient CT → 4D PCI Rehearsal**: Users uploading a cardiac CTA (`.nii`, `.nii.gz`, `.nrrd`, or `.dcm` series) should get fully automated deep-learning 3D anatomy & centerline reconstruction powered by **GCP Cloud Run (`loztop` project)** (with a 100% offline browser fallback) and verify the segmentation before launching simulation.

---

## 1. State-of-the-Art Automated Cardiac CTA → 3D Pipeline (Literature & Open-Source Benchmark)

### 1.1 Open-Source & Clinical Cardiac Segmentation Stack Comparison

| Stack / Model | License & Key Requirement | Target Cardiac Structures | Reported Validation Accuracy (DSC) | Inference Time (NVIDIA L4 vs 8-vCPU) | Suitability for CoroVIST Cloud Run (`loztop`) |
| :--- | :--- | :--- | :--- | :---: | :--- |
| **TotalSegmentator v2 — `total` (`--roi_subset`)** *(Wasserthal et al., Radiology: AI 2023)* | **Apache 2.0** (**Zero license key**; free commercial & research!) | `heart`, `aorta`, `pulmonary_artery`, `pulmonary_vein`, `superior_vena_cava`, `inferior_vena_cava`, `atrial_appendage_left` | **`~0.94–0.96`** (whole heart, aorta, PA, SVC/IVC) | **L4: `10–18 s`**<br>CPU (fast): `40–75 s` | **Primary Production Backbone** — zero licensing friction, instant real patient 3D heart/aorta/PA/SVC/IVC meshes + exact aortic annulus origin! |
| **TotalSegmentator v2 — `heartchambers_highres` & `coronary_arteries`** *(v2.12+ skeleton-recall nnU-Net)* | **Free Non-Commercial / Academic Key** (`aca_...`); paid commercial license | 7 high-res classes (`heart_myocardium`, `LA`, `LV`, `RA`, `RV`, `aorta`, `PA`) + dedicated `coronary_arteries` | `heartchambers_highres`: **`~0.950`**; `coronary_arteries`: **`~0.76–0.84`** (skeleton-recall) | **L4: `12–25 s`**<br>CPU: `3–6 min` | **Optional High-Res Upgrade** — auto-enabled whenever `TOTALSEG_LICENSE_NUMBER` secret is configured on Cloud Run! |
| **PlatiPy (`pyplati/platipy`)** *(Finnegan et al.)* | **Apache 2.0** (nnU-Net + multi-atlas + geometric splining) | 17 TG-263 substructures (`LV/RV/LA/RA`, `Aorta`, `PA`, `SVC`, `LAD/LCx/RCA` splines) | Chambers **`0.87–0.93`**; coronaries lower (designed for non-contrast RT CT) | L4: `25–45 s`<br>CPU: `3–5 min` | Good non-contrast RT chamber fallback, but multi-atlas coronaries miss fine CTA stenoses & calcific luminal detail. |
| **MONAI Auto3DSeg / Corosegmentator** *(NVIDIA / MONAI Model Zoo)* | **Apache 2.0** (code); model weights vary | Whole heart + coronary trees (SegResNet / 3D U-Net / DiNTS) | Chambers `0.92–0.95`; coronaries `0.78–0.83` | L4: `12–22 s` | Strong custom-training framework; requires maintaining separate trained checkpoints vs TotalSegmentator's turnkey ecosystem. |
| **Open Coronary CTA nnU-Net / MONAI Weights** (`noahschuetz/coronary-segmentation`, `MM-DHM/nnUNet-Coronary-CTA-Segmentation`) | **MIT / Apache 2.0** (trained on **ImageCAS** 1,000 CCTAs & **ASOCA** 2020) | High-res coronary artery lumen + coronary calcified/non-calcified plaque | Lumen **Dice `0.79–0.87`**, **clDice `0.865`**; Plaque **median Dice `0.88`** | **L4: `8–15 s`** (cropped heart ROI!) | **Ideal Zero-Key Coronary Companion** alongside TotalSegmentator `total` — runs fast because we crop strictly to TotalSegmentator's `heart + aorta` bounding box! |
| **Geometry & Centerline Stack** (`scipy` EDT + `skimage` skeletonize / **VMTK** + `trimesh` Taubin + `pyfqmr`) | **BSD / MIT** (100% permissive) | Smooth anatomical 3D meshes (`< 120 KB`), exact **Maximum Inscribed Sphere Radius**, acyclic centerline trees | Exact sub-voxel topology (`±0.2 mm` radius precision) | **CPU: `1.5–3.5 s`** | **Mandatory Stage 3–4 Post-Processor** converting raw voxel masks into realistic 60 FPS browser meshes + `CoronaryGraph`! |

### 1.2 Why Real CT-Extracted Meshes Solve the "Fake Heart" Problem

In CoroVIST v3, real CT coronary centerlines (`ImageCAS-X` / `VMR` / `CTA-cardio`) were rendered over a **procedural ellipsoid heart shell**, causing visible mismatch in chamber proportions, ventricular apex tilt, aortic root width, and pulmonary trunk overhang. Replacing that procedural shell with **patient-specific smoothed meshes extracted directly from the patient's own CT segmentation** (`heart_myocardium`, `aorta`, `pulmonary_artery`, `svc_ivc`, `calcified_plaque`) guarantees:
- **1:1 Geometric Registration**: Every coronary artery naturally hugs the patient's real epicardial groove and emerges cleanly from the patient's actual Sinus of Valsalva (`aorta` root).
- **Auditable Clinical Confidence**: Toggling **`Split: CT + 3D`** shows the exact segmentation contours on Axial/Coronal/Sagittal CT slices moving synchronously across the 3D Heart mesh!

---

## 2. End-to-End Automated CT → 3D Simulation Pipeline (5 Stages)

```
┌─────────────────────────────────────────────────────────────────────────────────────────────────┐
│ STAGE 1: Ingestion, Local/Ingress PHI Stripping & Canonical DICOM LPS Resampling (1–2 s)        │
│  • Accepts .nii, .nii.gz, .nrrd, or multi-slice .dcm (SimpleITK / nibabel / pydicom)            │
│  • Strips all DICOM PHI tags (0010,*) in RAM; enforces canonical DICOM LPS (+X L, +Y P, +Z S)   │
│  • Computes dual grids: 1.5 mm isotropic (heart/great vessels) & 0.65 mm ROI (coronaries/Ca²⁺)  │
└──────────────────────────────────────────────┬──────────────────────────────────────────────────┘
                                               ▼
┌─────────────────────────────────────────────────────────────────────────────────────────────────┐
│ STAGE 2: Deep-Learning Semantic Segmentation + Contrast-Aware HU Sub-Segmentation (12–25 s L4)  │
│  • Zero-Key Apache 2.0 Core: TotalSegmentator v2 `total` (--roi_subset heart aorta              │
│    pulmonary_artery superior_vena_cava inferior_vena_cava atrial_appendage_left)                │
│  • Contrast-Aware HU Split inside `heart` mask:                                                 │
│      Label 1: LV/RV Myocardium (30..160 HU + morphological wall shell)                          │
│      Label 2: Contrast Blood Pool / Chambers (165..650 HU inside cardiac cavities)              │
│  • Great Vessels: Label 3 = Aorta, Label 4 = Pulmonary Artery, Label 5 = SVC ∪ IVC              │
│  • Label 6: Coronary Arteries (Open ImageCAS/ASOCA nnU-Net on cropped heart ROI, OR             │
│    TotalSegmentator `coronary_arteries` if academic key present, OR deterministic Frangi 3D     │
│    vesselness + ostial region-growing from Aorta Sinus along outer epicardial Heart shell)      │
│  • Label 7: Calcified Plaque (> 450 HU voxels within 3.5 mm of Label 6 / aortic ostia)          │
└──────────────────────────────────────────────┬──────────────────────────────────────────────────┘
                                               ▼
┌─────────────────────────────────────────────────────────────────────────────────────────────────┐
│ STAGE 3: Patient-Specific 3D Mesh Extraction — Compact < 120 KB Browser Budget (1–2 s)          │
│  • Per structure (heart_myo, aorta, pulmonary_artery, svc_ivc, calcium_plaques):                │
│      Marching Cubes -> Largest Connected Component -> Taubin Smoothing (λ=0.5, μ=-0.53, 12 it)  │
│      -> Garland-Heckbert Quadric Decimation (pyfqmr / fast-simplification):                     │
│        Heart ~2,200 tris · Aorta ~900 tris · PA ~700 tris · SVC/IVC ~450 tris (~4,250 total!)   │
│  • Origin shifted strictly to CT-measured Aortic Annulus (0,0,0) in LPS mm                      │
│  • Quantized Int16 (0.1 mm precision) + Uint16 indices + gzip -> ~45–85 KB total payload!       │
└──────────────────────────────────────────────┬──────────────────────────────────────────────────┘
                                               ▼
┌─────────────────────────────────────────────────────────────────────────────────────────────────┐
│ STAGE 4: 3D Centerline Extraction, Ostial BFS Pruning & Auto SCCT 1–18 / Stenosis (1–2 s)       │
│  • 3D Euclidean Distance Transform (`distance_transform_edt`) -> Maximum Inscribed Sphere R(mm) │
│  • 3D Thinning (`skimage.morphology.skeletonize` / VMTK Voronoi) -> voxel graph                 │
│  • Locate exact LM & RCA ostia where skeleton intersects dilated `aorta` Sinus of Valsalva      │
│  • Shortest-path BFS tree pruning (discard twigs < 6 mm, resample ~2.0 mm, smooth splines)      │
│  • Auto-classify SCCT Segments 1–18 via normalized LPS epicardial azimuth/elevation             │
│  • Auto-detect tightest focal stenosis (>50% radius drop) + adjacent Label 7 (>450 HU) calcium  │
│    arc/thickness -> populates CoronaryGraph + initialLesion + SYNTAX I + Fujino 0–4 + Pins!     │
└──────────────────────────────────────────────┬──────────────────────────────────────────────────┘
                                               ▼
┌─────────────────────────────────────────────────────────────────────────────────────────────────┐
│ STAGE 5: Return Compact Bundle to Browser (~0.5–1.5 MB gzipped total)                           │
│  • `segMaskGz`: Downsampled aligned Uint8 label volume (0..7) matching MPR dims (~40–150 KB gz) │
│  • `anatomicalMeshes`: Quantized Heart + Aorta + PA + SVC/IVC + Ca²⁺ meshes (~45–85 KB gz)      │
│  • `graph` + `lesionAnnotation` + `calloutPins` + `qualityMetrics` (JSON, ~25 KB)               │
└─────────────────────────────────────────────────────────────────────────────────────────────────┘
```

### 2.1 Unified 7-Class Segmentation Label Schema (Shared Across Cloud, Offline Pre-Bake & Browser)

| Label ID | Key | Clinical Name | MPR Overlay Color | 1px Contour Hex | Default MPR Fill Alpha | 3D Mesh Role in `BeatingHeart3D` |
| :---: | :--- | :--- | :---: | :---: | :---: | :--- |
| `0` | `bg` | Background / Lung / Bone | Transparent | — | `0.00` | — |
| **`1`** | `myocardium` | **LV / RV Myocardium** | `#e06c75` (Rose) | `#f28b93` | `0.30` | Real patient 3D translucent beating heart wall (`opacity 0.22–0.32`) |
| **`2`** | `blood_pool` | **Blood Pool / Chambers** | `#d97757` (Coral) | `#f09a7e` | `0.26` | Optional inner cavity reference (subtle deep crimson interior) |
| **`3`** | `aorta` | **Aorta & Sinus Root** | `#ef4444` (Crimson) | `#f87171` | `0.34` | Real patient 3D ascending aorta + Sinus of Valsalva + arch |
| **`4`** | `pulmonary_artery` | **Pulmonary Artery** | `#60a5fa` (Blue) | `#93c5fd` | `0.30` | Real patient 3D main PA trunk & bifurcation (cool matte blue) |
| **`5`** | `vena_cava` | **SVC / IVC** | `#818cf8` (Indigo) | `#a5b4fc` | `0.26` | Real patient 3D superior & inferior vena cava |
| **`6`** | `coronary_arteries` | **Coronary Arteries** | `#facc15` (Gold) | `#fde047` | `0.55` | Drives 16-sided Catmull-Rom `CoronaryGraph` + live MPR cross-markers |
| **`7`** | `calcified_plaque` | **Calcified Plaque (`>450 HU`)** | `#f8fafc` (White) | `#fbbf24` | `0.68` | Bright chalk-white 3D calcific nodules embedded along vessel wall |

---

## 3. GCP Cloud Run Deployment Specification (`loztop` Project)

### 3.1 Compute Tier & Cost-to-Latency Tradeoff (`--min-instances=0` Scale-to-Zero)

| Configuration | Machine Spec | Idle Monthly Cost | Cold Start | Warm Scan Time | Cost per CT Scan | Recommendation |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| **Option A — Cloud Run NVIDIA L4 GPU** *(Recommended)* | `1 × NVIDIA L4 (24 GB VRAM)`, `4 vCPU`, `16 GiB RAM`, `--no-gpu-zonal-redundancy`, `--min-instances=0` | **`$0.00 / mo`** | `~25–40 s` *(baked weights)* | **`~15–28 s`** | **`~$0.015 – $0.025`** *(L4 `~$0.000187/s` + vCPU/RAM `~$0.00013/s`)* | **Best UX & lowest $/scan** — sub-minute turnaround, zero idle burn! |
| **Option B — High-CPU Cloud Run** *(Zero-GPU fallback)* | `8 vCPU`, `32 GiB RAM`, `--min-instances=0`, `--fast` | **`$0.00 / mo`** | `~8–12 s` | `~55–110 s` (fast) / `3–4 min` (full) | `~$0.025 – $0.05` | Easy fallback if L4 quota is temporarily constrained in target region (`us-central1` / `europe-west4`). |

### 3.2 Critical Cloud Run Engineering Guardrails

1. **Bypassing the `32 MiB` HTTP/1.1 Request Body Limit**:
   - Cloud Run rejects HTTP/1.1 bodies `> 32 MiB` with `413 Payload Too Large`. While downsampled/cropped cardiac `.nii.gz` files (`~5–18 MB`) work via direct `POST /api/v1/segment`, full `512×512×350` clinical CCTAs (`60–250 MB`) will fail!
   - **Dual Upload Path**:
     * If `file.size <= 24 MB`: Direct `POST /api/v1/segment` (`multipart/form-data`, lowest latency).
     * If `file.size > 24 MB`: `POST /api/v1/upload-url` → returns 10-minute **GCS v4 Signed PUT URL** to `gs://loztop-corovist-ephemeral-tmp/` (configured with a **1-hour GCS Lifecycle Delete rule**) → browser uploads directly to GCS → `POST /api/v1/segment-gcs { objectName }` → Cloud Run streams from GCS, processes, and **immediately deletes the GCS blob in a `finally:` block**!
2. **Weight Caching Strategy (No Runtime Zenodo Downloads)**:
   - Pre-download the Apache 2.0 TotalSegmentator `total` cardiac/vessel weights (`~450 MB`) + open ImageCAS coronary nnU-Net weights (`~120 MB`) during `docker build` into `/opt/models` (`ENV TOTALSEG_HOME_DIR=/opt/models`), OR mount `gs://loztop-corovist-models` via Cloud Storage FUSE with `--cpu-boost`. Baking `~600 MB` into the Artifact Registry container keeps cold start fast (`~25 s` vs `60–90 s` over FUSE) and immune to upstream Zenodo rate limits.
3. **Deployment Command Blueprint (`loztop`)**:
   ```bash
   gcloud run deploy corovist-ct-segmenter \
     --project=loztop \
     --region=us-central1 \
     --image=us-central1-docker.pkg.dev/loztop/corovist/ct-segmenter:v4 \
     --gpu=1 --gpu-type=nvidia-l4 --no-gpu-zonal-redundancy \
     --cpu=4 --memory=16Gi --cpu-boost \
     --min-instances=0 --max-instances=2 \
     --concurrency=1 --timeout=300 \
     --set-env-vars="TOTALSEG_HOME_DIR=/opt/models,ALLOWED_ORIGINS=https://corovist.app,http://localhost:5173" \
     --allow-unauthenticated
   ```
   *(Optional Academic Key upgrade: `--set-secrets="TOTALSEG_LICENSE_NUMBER=totalseg-aca-key:latest"` — container auto-detects and enables `heartchambers_highres` + `coronary_arteries` if present, otherwise runs 100% Apache 2.0 zero-key pipeline!)*
4. **Privacy, Security & CORS**:
   - **Client-Side Pre-Upload De-Identification**: Browser strips DICOM Patient Name (`0010,0010`), Patient ID (`0010,0020`), DOB (`0010,0030`) and NIfTI `descrip` header before transmitting bytes; Cloud Run strips them again on ingress.
   - **Zero Data Retention**: All working volumes live strictly in ephemeral container `/tmp` and are unlinked in `try/finally`. CORS strictly enforces `ALLOWED_ORIGINS` (plus localhost dev).

---

## 4. Segmentation Audit & Verification UX Spec (`CasePrepStudio.tsx` & `UpcomingCaseModal.tsx`)

### 4.1 `CasePrepStudio.tsx` — 3-Mode Preview & Synchronized `Split: CT + 3D` Audit View

Upgrade the existing preview header (`CasePrepStudio.tsx:926–1045`) from a 2-way toggle (`[3D Heart] [Real CT MPR]`) to a **3-way hospital switcher**:

```
┌─────────────────────────────────────────────────────────────────────────────────────────────────┐
│ [3D Heart] [Real CT MPR] [● Split: CT + 3D]   │ [CTA 800/250] [Ca 1200/400] [↻]  [Seg On] 32%  │
├───────────────────────────────────────────────┴─────────────────────────────────────────────────┤
│ [26px COMPACT STRUCTURE AUDIT STRIP — toggles BOTH CT MPR & 3D Heart simultaneously!]             │
│  [● Myo]  [● Blood]  [● Aorta]  [● PA]  [● Vena Cava]  [● Coronaries]  [● Ca²⁺ >450]  [+CL]    │
├────────────────────────────────────────────────────────┬────────────────────────────────────────┤
│ LEFT (56% W): 3-PLANE REAL CT MPR + SEG OVERLAY        │ RIGHT (44% W): REAL CT-EXTRACTED 3D    │
│ ┌─────────────────────────┬──────────────────────────┐ │ ┌────────────────────────────────────┐ │
│ │ AXIAL (Z=52/112)   [A]  │ CORONAL (Y=64/128)  [S]  │ │ │ Real CT 3D Heart + Aorta + PA      │ │
│ │  • Crisp 1px contour +  │  • Synced crosshairs     │ │ │ (Extracted from this patient CT!)  │ │
│ │    30% translucent fill │  • Seg mask + contours   │ │ │                                    │ │
│ │  • Gold cross-markers   │  • Gold coronary dots    │ │ │  • Patient-specific Taubin-smooth  │ │
│ │    where 3D centerline  ├──────────────────────────┤ │ │    Myocardium, Aorta, PA, SVC/IVC  │ │
│ │    pierces this slice!  │ SAGITTAL (X=58/128) [S]  │ │ │  • Live 3D MPR Slice Indicator     │ │
│ │                         │  • Live scroll / click   │ │ │    Planes (Sky/Emerald/Amber) move │ │
│ │  [R]               [L]  │    updates 3D planes!    │ │ │    live as you scrub CT slices!    │ │
│ └─────────────────────────┴──────────────────────────┘ │ └────────────────────────────────────┘ │
│ [20px Footer] Real CT · 128×128×112 (1.4mm) · TotalSegmentator v2 · Seg Dice Audit: Ready       │
└─────────────────────────────────────────────────────────────────────────────────────────────────┘
```

#### Exact Visual & Interaction Rules (Zero Clutter, Zero Scroll at `1440×900` & `1280×800`)
1. **Default Mode for Real CT Cases**: Cases carrying `hasRealCtMpr && segMaskUrl` default cleanly to **`Split: CT + 3D`** (in Practice Mode; Blind Exam Mode stays on plain `3D Heart` hidden/minimal) so the user immediately sees **proof** that the 3D Heart, Aorta, PA, and Coronary Tree derive 1:1 from the real CT slices!
2. **Contour + Translucent Fill Rendering (`RealCtMprPane`)**:
   - For every non-zero visible label pixel `(x, y)` in the extracted 2D label slice:
     * If any 4-neighbor `(x±1, y)` or `(x, y±1)` has a different label ID → blend **crisp 1px boundary contour** at `alpha = 0.88`!
     * Otherwise → blend **translucent interior fill** at `alpha = segOpacity` (`0.00–0.75`, default `0.30`)!
   - Drawn into the same `Uint8ClampedArray` RGBA buffer before `putImageData` → **< 0.4 ms CPU cost per slice scrub**, zero extra canvas passes!
3. **Live Coronary Centerline Intersection Cross-Markers (`[+CL]` toggle, default ON)**:
   - On every Axial, Coronal, and Sagittal pane, iterate `activeCase.graph.orderedNodeIds`: for any node whose world-mm coordinate lies within `±1.25 × sliceSpacingMm` of the current slice plane, convert its LPS `(x, y, z)` to `(u, v)` on that pane and draw a crisp **`4.5 px` gold target ring + hairline cross** (`#fde047`; pulsing crimson `#ef4444` if node is inside `initialLesion.coveredNodeIds`!).
   - Clicking any slice updates `ctSlices` AND moves the **3 synchronized translucent slice indicator rectangles inside `BeatingHeart3D`** (Axial sky-blue `#38bdf8`, Coronal emerald `#34d399`, Sagittal amber `#f5ce7a`, `opacity 0.14` + `1px` colored frame)!
4. **Offline Pre-Baked Real CT Cases**: Run the exact same Stage 2–3 pipeline offline on our existing `public/ct-volumes/` real human scans (`cta_cardio_real.nii.gz`, `vmr_0066_coro_cta.nii.gz`, `vmr_0076_cabg_cta.nii.gz`) so built-in real cases ALSO ship with their genuine `*_seg.u8.gz` mask + `*_meshes.json.gz` real 3D Heart/Aorta/PA/SVC meshes — immediately upgrading the heart anatomy realism across the entire library!

---

### 4.2 `UpcomingCaseModal.tsx` — Uploaded CT Auto-Segmentation & Mandatory Verification Flow

When a user drops or selects `.nii`, `.nii.gz`, `.nrrd`, or `.dcm` files in Tab 1 (`Import Patient Files`), replace the manual-only waypoint screen with a calm **2-Step Clinical Auto-Segmentation & Audit Workflow**:

```
┌─────────────────────────────────────────────────────────────────────────────────────────────────┐
│ STEP 1 · CHOOSE SEGMENTATION ENGINE (shown upon CT upload: "patient_cta.nii.gz · 24.8 MB")      │
│ ┌─────────────────────────────────────────────┐ ┌─────────────────────────────────────────────┐ │
│ │ ● Cloud AI Auto-Segment (Recommended)       │ │   Local Browser Auto-Segment (Zero Upload)  │ │
│ │   TotalSegmentator v2 + Coronary AI         │ │   100% Offline HU + Pericardial Seed        │ │
│ │   GCP Cloud Run NVIDIA L4 (`loztop`)        │ │   Instant (~1 s) · Click MPR to refine      │ │
│ │   Extracts Real 3D Heart, Aorta, PA, SVC,   │ │   Zero network traffic; uses template heart │ │
│ │   Coronaries & Calcified Plaque (~20–35 s)  │ │   mesh + local traced coronary centerline   │ │
│ │                                             │ │                                             │ │
│ │   [✓] Confirm de-identified scan (DICOM     │ │                                             │ │
│ │       PHI tags stripped locally; deleted    │ │                                             │ │
│ │       immediately after inference)          │ │                                             │ │
│ └─────────────────────────────────────────────┘ └─────────────────────────────────────────────┘ │
│                                                    [ Run Auto-Segmentation → ]                  │
├─────────────────────────────────────────────────────────────────────────────────────────────────┤
│ LIVE 4-STAGE PROGRESS (while Cloud Run L4 runs — with Cancel / Switch to Local button)          │
│  [✓] 1. De-identify & Upload   [⟳] 2. AI Segment (L4)   [ ] 3. Extract 3D Mesh   [ ] 4. SCCT   │
├─────────────────────────────────────────────────────────────────────────────────────────────────┤
│ STEP 2 · VERIFY SEGMENTATION (Interactive Split Audit — MANDATORY before simulation!)           │
│  • Left: 3-Plane CT MPR with 7-class Segmentation Overlay, Opacity slider, Structure Chips,     │
│    and clickable coronary centerline waypoints (optional manual tweak if distal branch missed)  │
│  • Right: Live Real CT-Extracted 3D Heart + Great Vessels + Coronary Tree + Synced MPR Planes   │
│  • Bottom Strip: Auto-detected Target Segment, Stenosis %, Fujino Ca²⁺, SYNTAX I, RVD           │
│                                                                                                 │
│  [← Re-Run / Local Fallback]    [Export .corovist.json]    [Save & Launch 4D PCI Rehearsal →]   │
└─────────────────────────────────────────────────────────────────────────────────────────────────┘
```

**Graceful Degradation Rule**: If the Cloud Run endpoint is unconfigured, times out, or returns offline/network error, the UI surfaces a calm 1-line notice (*"Cloud AI service unavailable — switch to instant Local Browser Auto-Segment?"*) with a 1-click switch button so the user is NEVER blocked!

---

## 5. Exact TypeScript Contracts (Shared Across Frontend & Cloud Run API)

```ts
/** Unified 7-class cardiac CT segmentation label IDs */
export type CtSegLabelId = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;

export interface CtSegmentationVolume {
  /** Exact dims matching CardiacCtaVolume [nx, ny, nz] */
  dims: [number, number, number];
  spacingMm: [number, number, number];
  originMm: [number, number, number];
  /** Flat Z-major Uint8Array (0..7) aligned 1:1 with CT voxels */
  labels: Uint8Array;
  /** Provenance: e.g. "TotalSegmentator v2 (NVIDIA L4)" or "Local Browser HU + Vesselness" */
  engineLabel: string;
  /** Per-label voxel counts for quick audit tooltip */
  voxelCounts: Record<number, number>;
}

export interface CompactAnatomicalMesh {
  labelId: Exclude<CtSegLabelId, 0>;
  name: 'heart_myocardium' | 'blood_pool' | 'aorta' | 'pulmonary_artery' | 'vena_cava' | 'calcified_plaque';
  /** Flat LPS mm coordinates centered at Aortic Annulus (0,0,0): [x0,y0,z0, ...] */
  positionsMm: Float32Array;
  /** Flat triangle vertex indices: [i0,i1,i2, ...] */
  indices: Uint32Array;
  /** Optional quantized wire serialization for JSON/Cloud Run transport (0.1 mm Int16) */
  quantizedScaleMm?: number;
}

export interface ExtractedHeartMeshSet {
  sourceLabel: string;
  /** Measured bounding dimensions in mm (proving realistic patient proportions!) */
  heartDimsMm: [number, number, number];
  aorticAnnulusOffsetLpsMm: [number, number, number];
  meshes: CompactAnatomicalMesh[];
}

export interface SegmentationAuditState {
  overlayEnabled: boolean;
  opacity: number;                    // 0..0.75 (default 0.30)
  showCenterlineMarkers: boolean;     // default true
  visibleLabels: Record<Exclude<CtSegLabelId, 0>, boolean>;
}

export interface MprSlicePlanesMm {
  axialZMm: number;
  coronalYMm: number;
  sagittalXMm: number;
}

/** Cloud Run REST API Contract (`corovist-ct-segmenter` on GCP `loztop`) */
export interface CloudSegmentResponseV1 {
  schemaVersion: 'corovist.seg.v1';
  engineLabel: string;
  inferenceSec: number;
  /** Base64 gzipped Uint8Array matching returned ctDims */
  segMaskB64Gz: string;
  ctDims: [number, number, number];
  ctSpacingMm: [number, number, number];
  ctOriginMm: [number, number, number];
  /** Compact quantized meshes (<120 KB total gzipped) */
  meshes: Array<{
    labelId: Exclude<CtSegLabelId, 0>;
    name: CompactAnatomicalMesh['name'];
    /** Base64 Int16Array (values * 0.1 = LPS mm centered on aortic annulus) */
    positionsI16B64: string;
    /** Base64 Uint16Array triangle indices */
    indicesU16B64: string;
    vertexCount: number;
    triangleCount: number;
  }>;
  /** Extracted patient coronary tree ready for CoronaryGraph hydration */
  centerlineNodes: Array<{
    id: string;
    parentId: string | null;
    p: [number, number, number]; // LPS mm centered at aortic annulus
    r: number;                   // Maximum Inscribed Sphere Radius (mm)
    scctSegment: number;         // 1..18
  }>;
  detectedLesion?: {
    anchorNodeId: string;
    stenosisPct: number;
    lengthMm: number;
    calcificationArcDeg: number;
    calcificationThicknessMm: number;
  };
}
```

---

## 6. Clean Implementation Roadmap for CoroVIST v4.0

1. **Cloud Run Backend (`cloudrun-seg/`)**: FastAPI + `Dockerfile` (`pytorch/pytorch:2.4-cuda12.1` + TotalSegmentator v2 `total` baked weights + open ImageCAS coronary vessel extractor + `trimesh`/`pyfqmr` Taubin/quadric mesh pipeline + `scipy` EDT/skeletonize centerline builder + GCS v4 Signed URL `>24 MB` upload path + strict PHI stripping + CORS + `deploy_cloudrun.sh` targeting GCP `loztop`).
2. **Offline Real-Case Upgrade (`scripts/generate_real_ct_segmentations.py`)**: Generate real 7-class `*_seg.u8.gz` masks + compact real CT-extracted 3D Heart/Aorta/PA/SVC meshes (`*_meshes.json.gz`) for our existing real CT volumes in `public/ct-volumes/` so built-in cases immediately gain 100% real patient 3D heart proportions and auditable CT overlays!
3. **3D Real Mesh Renderer (`BeatingHeart3D.tsx`)**: Render `ExtractedHeartMeshSet` (real CT Heart, Aorta, PA, SVC/IVC, Calcium plaques) with physiological 4D systolic wall contraction + **synchronized 3D MPR slice indicator planes** when in `Split: CT + 3D` mode (falling back cleanly to procedural anatomy only for cases without CT meshes).
4. **Segmentation Audit UI (`CasePrepStudio.tsx` & `UpcomingCaseModal.tsx`)**: Add `Split: CT + 3D` mode, 1px contour + translucent fill mask overlay, `Seg Overlay` toggle + `Opacity` slider + 7 structure visibility chips, live coronary centerline intersection markers, and dual-mode `Cloud AI Auto-Segment (loztop)` vs `Local Browser Auto-Segment` + mandatory **Verify Segmentation** review step!

---

## 7. References

1. **Wasserthal, J. et al. (2023)**. "TotalSegmentator: Robust Segmentation of 104 Anatomic Structures in CT Images." *Radiology: Artificial Intelligence*, 5(5), e230024. GitHub: `wasserth/TotalSegmentator` (Apache 2.0 core `total`; academic/commercial keys for `heartchambers_highres` & v2.12+ skeleton-recall `coronary_arteries`).
2. **Finnegan, R. et al. (2023)**. "PlatiPy: Processing Library and Analysis Toolkit for Medical Imaging in Python." GitHub: `pyplati/platipy` (Apache 2.0 hybrid nnU-Net + multi-atlas TG-263 cardiac auto-segmentation).
3. **Zeng, A. et al. (2023)**. "ImageCAS: A Large-Scale Dataset and Benchmark for Coronary Artery Segmentation Based on Computed Tomography Angiography Images." *Computerized Medical Imaging and Graphics*, 109, 102287.
4. **Gharleghi, R. et al. (2022/2023)**. "Automated Segmentation of Normal and Diseased Coronary Arteries — The ASOCA Challenge." *Computerized Medical Imaging and Graphics*, 97, 102049.
5. **Open Coronary CTA Benchmarks**: `noahschuetz/coronary-segmentation` (MONAI 3D U-Net / Attention-Mamba2, Dice `0.791`, clDice `0.865`); `MM-DHM/nnUNet-Coronary-CTA-Segmentation` (3D nnU-Net coronary plaque median Dice `0.88`).
6. **Taubin, G. (1995)**. "A Signal Processing Approach to Fair Surface Design." *ACM SIGGRAPH 1995*, pp. 351–358; **Garland, M. & Heckbert, P. S. (1997)**. "Surface Simplification Using Quadric Error Metrics." *ACM SIGGRAPH 1997*.
7. **Antiga, L. et al. (2008)**. "An image-based modeling framework for patient-specific computational hemodynamics (VMTK)." *Medical & Biological Engineering & Computing*, 46, 1097–1112.
8. **Google Cloud Run GPU Documentation (2025/2026)**. NVIDIA L4 serverless GPU configuration (`--gpu=1 --gpu-type=nvidia-l4 --no-gpu-zonal-redundancy --min-instances=0`), per-second lifecycle billing, Cloud Storage FUSE volume mounts, and `32 MiB` HTTP/1.1 request limit bypass via GCS v4 Signed URLs.
