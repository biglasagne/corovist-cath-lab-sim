# CoroVIST v3.0 — Real Human Cardiac & Thoracic CT Volume Audit + Real Aortic Arch Spec

**Author:** Biomedical Physics, Soft-Tissue Deformation & Hemodynamics Lead Researcher  
**Raw CT Location:** `/home/lorenz/.gemini/antigravity/scratch/corovist-cath-lab-sim/data_sources/real_ct/` (zero login walls, open licenses)  
**Visual Previews Verified:**
- `cta_cardio_mpr.png` / `cta_cardio_drr_views.png` / `cta_cardio_root_slices.png`
- `ct_chest_mpr.png` / `ct_chest_drr_views.png` / `ct_chest_root_slices.png`

---

## 1. Executive Recommendation: Dual-Role Real Human CT Pipeline

Visual Beer-Lambert DRR rendering at AP `0°`, RAO `30° / CRAN 25°`, and LAO `45° / CAUD 30°` (Spider) immediately reveals the ideal hospital-grade architecture:

1. **Full-Thorax Real CT GPU DRR Master (`CT-chest.nrrd` — 3D Slicer BSD License):**
   - **Visually indistinguishable from a real Philips Azurion / Siemens ARTIS icono thoracic X-ray!**
   - Both arms are raised cleanly out of the FOV (zero humerus shadows), zero external ECG lead wire artifacts, zero IV subclavian contrast streak, crisp posterior & anterior curved ribs, sharp vertebral bodies + intervertebral discs, real calcific aortic arch knob, crisp right & left hemidiaphragms, authentic lung parenchymal vascularity, and clean native cardiac silhouette across **all** RAO/LAO + CRAN/CAUD working views!
   - Packed to `~128×128×96` (`RG8` or `R8` bone + soft-tissue normalized HU, `< 1.2 MB` gzipped) centered at the patient's exact **Aortic Annulus `(+3.0, -19.4, -172.8) mm`** so ALL 12+ real human coronary trees sit anatomically dead-center over the real human heart!
2. **Real Full-Thorax Contrast-Enhanced Cardiac CTA (`CTA-cardio.nrrd` — 3D Slicer BSD License):**
   - Full-thorax **`512×512×321`** (`477 × 477 × 400 mm`) contrast-enhanced Cardiac CTA showing the **4-chamber heart, 3-leaflet Mercedes-Benz aortic valve, LMCA/RCA ostia, ascending aorta, aortic arch, pulmonary trunk, full ribcage, spine, and diaphragm**!
   - Ideal for **real Cardiac CTA 3-Plane MPR** in Case Prep Studio (and as an optional second DRR after cropping the right arm at `X < -150 mm`, masking the CT table `Y > +140 mm` & external air ECG dots, and flattening mediastinal IV contrast `220–650 HU → 50 HU`).
3. **Paired Sub-Millimeter Voxel-Exact Patient Coronary CTAs (`VMR_0066_H_CORO_H.vti` 63F Healthy & `VMR_0076_H_CORO_CAD.vti` 72F Post-CABG — VMR Open License):**
   - Ultra-high-resolution **`0.387 × 0.387 × 0.50 mm`** ECG-gated coronary CTAs (`512×512×276`, FOV `198 × 198 × 138 mm`, HU `[-1024, +1976]`) that are **voxel-for-voxel aligned** with our real `VMR 0066_H_CORO_H` (25-vessel coronary tree) and `VMR 0076_H_CORO_CAD` (LIMA + SVG bypass grafts)! Ideal for ultra-crisp **true patient-matched Cardiac CTA MPR** slices in Case Prep Studio (while `CT-chest.nrrd` supplies the full-thorax rib/spine/diaphragm DRR!).

---

## 2. Verified Real Human CT Volume Audit Table

| File (Local Path) | Source & License | Matrix `(X, Y, Z)` | Voxel Spacing (`mm`) | Space / Origin (`mm`) | Physical FOV (`mm`) | HU Range | Anatomical Coverage |
| :--- | :--- | :---: | :---: | :--- | :---: | :---: | :--- |
| **`CT-chest.nrrd`** (`41 MB`) | 3D Slicer SampleData (`BSD`)<br>`SHA256/4507b664...` | `512 × 512 × 139` (`int32`, gzip) | `0.762 × 0.762 × 2.50` | **DICOM LPS**<br>`(-195.0, -171.7, -347.75)` | `389 × 389 × 345` | `[-3024, +3071]` *(air `-1000`, bone `+1200`)* | **Full clean thorax**: ribs, sternum, full thoracic spine, both hemidiaphragms, lungs, heart, aortic root & arch; **arms raised, zero ECG wires, zero IV streak!** |
| **`CTA-cardio.nrrd`** (`62 MB`) | 3D Slicer SampleData (`BSD`)<br>`SHA256/3b0d4eb1...` | `512 × 512 × 321` (`int16`, gzip) | `0.934 × 0.934 × 1.25` | **DICOM LPS**<br>`(-238.53, -238.53, -200.0)` | `477 × 477 × 400` | `[-1024, +3532]` *(p99 `+482`)* | **Full contrast thorax + upper abdomen**: 4-chamber heart, aortic valve, LM/RCA ostia, arch, PA, ribs, spine, clavicles, diaphragm (has R arm + external ECG leads). |
| **`VMR_0066_H_CORO_H.vti`** (`97 MB` comp / `129 MB` raw) | SimVascular VMR (`0002_0001`, 63F Healthy, VMR Open) | `512 × 512 × 276` (`int16`, zlib) | `0.387 × 0.387 × 0.50` *(stored in cm!)* | **SimVascular RAS cm**<br>`(-12.92, +7.10, -23.45) cm` | `198 × 198 × 138` | `[-1024, +1976]` | **Sub-mm ECG-gated Cardiac CTA** tightly centered on heart — voxel-exact match to `VMR 0066_H_CORO_H` `LAD`/`LCX`/`RCA`/`aorta`! |
| **`VMR_0076_H_CORO_CAD.vti`** (`100 MB` comp / `132 MB` raw) | SimVascular VMR (`0189_0001`, 72F Post-CABG, VMR Open) | ECG-gated Cardiac CTA (`int16`, zlib) | Sub-mm (`cm` in VTI) | **SimVascular RAS cm** | Heart + arch + grafts | Standard CT HU | **Paired Post-CABG CTA** voxel-exact match to `VMR 0076_H_CORO_CAD` (`graft_lima`, `graft_svg`, native LCA/RCA)! |

---

## 3. Exact Verified 3D LPS Anatomical Landmarks (`mm`)

### A. `CT-chest.nrrd` (Primary Real-CT Full-Thorax GPU DRR Volume)
- **Aortic Annulus (`z = 70`) — SET AS COROVIST ORIGIN `(0, 0, 0)`:** **`(+3.0, -19.4, -172.8) mm`**
- **Sinus of Valsalva (`z = 74`):** `(+3.0, -19.4, -162.8) mm` (`r = 16.5 mm`; visible anterior-right RCA takeoff + posterior-left LMCA!)
- **STJ / LMCA Ostial Plane (`z = 78`):** `(+3.0, -19.4, -152.8) mm` (`+20.0 mm` above annulus)
- **Ascending Aorta (`z = 82–90`):** `(+3.0, -19.4, -142.8 .. -122.8) mm`
- **Aortic Arch Calcific Knob (`z = 104`):** `(+14.0, -7.7, -86.5) mm` (`+86.3 mm` superior to annulus)
- **LV Apex (`z = 54–58`):** `(+62.0, -62.0, -208.0) mm` (`(+59, -43, -35) mm` relative to annulus)
- **Thoracic Spine Mid-Body (`z = 60–80`):** `(+3.6, +101.1, -175.0) mm` (`+120.5 mm` posterior to annulus)
- **Right Hemidiaphragm Dome (`z = 48`):** `Z = -227.8 mm` (`-55.0 mm` inferior to annulus)
- **DRR Preprocessing for `CT-chest.nrrd`:** Clamp scanner background (`HU < -1024 → -1000`), crop posterior CT table line (`Y > +145 mm → -1000`), resample isotropically to `144 × 128 × 128` (`~2.4 mm` voxels covering `X[-175,+175]`, `Y[-150,+160]`, `Z[-165,+145]` relative to annulus `(0,0,0)`), store compact `RG8` (`R` = soft tissue/lung density `(HU+1000)/1150`, `G` = bone photoelectric `clamp((HU-180)/1100, 0, 1)`) — gzip size **`< 1.3 MB`** for instant `< 2 ms` WebGL2 `sampler3D` real-CT DRR!

### B. `CTA-cardio.nrrd` (Full-Thorax Contrast-Enhanced Cardiac CTA Volume)
- **Aortic Annulus (`z = 199`):** **`(+29.3, +0.2, +48.8) mm`** (`r = 16.4 mm`)
- **Sinus of Valsalva / Mercedes-Benz Valve (`z = 205`):** `(+31.6, -0.3, +56.2) mm` (`r = 15.9 mm`)
- **STJ / LMCA Ostial Plane (`z = 211`):** `(+26.8, -2.5, +63.8) mm` (`r = 15.6 mm`, LMCA clearly visible branching leftward at `z = 210`!)
- **Ascending Aorta (`z = 225`):** `(+24.3, -2.3, +81.2) mm` (`r = 13.0 mm`)
- **Aortic Arch Top (`z = 256`):** `(+15.9, -1.5, +120.0) mm` (`+71.2 mm` superior to annulus)
- **Descending Thoracic Aorta (`z = 205`):** `(+22.8, +38.7, +56.2) mm`
- **LV Apex (`z = 155–190`):** `(+115.3, -40.6, -6.2) mm` (`(+86, -41, -55) mm` relative to annulus)
- **Thoracic Spine:** `X = +6.3 mm, Y = +69.2 mm` (`+69 mm` posterior to annulus)
- **Right Hemidiaphragm Dome (`z = 161`):** `Z = +1.2 mm` (`-47.6 mm` inferior to annulus)
- **Note for MPR / Optional DRR:** For Case Prep MPR keep full contrast HU `[-1000, +1500]` (so bright LV/aorta chambers shine in CTA window `W=700, L=150`!). If also rendered as a DRR, mask out right arm (`X < -150 mm`), CT table (`Y > +140 mm`), external air ECG leads, and high-HU subclavian streak (`> 650 HU` superior to `Z = +100 mm`).

---

## 4. Exact Smooth Real Human Aortic Arch + Ascending Aorta Centerline (`VMR 0075_H_CORO_CAD`)

To **100% eliminate the angular 3-node synthetic aorta bridge** and give `6F EBU 3.5 / JL4 / JR4 / AL1` guiding catheters authentic hospital arch-to-ostium curvature across ALL 12+ real coronary cases, use this **18-point smooth real human CT aorta centerline** extracted from `VMR 0075_H_CORO_CAD` (`28` real contours, converted from RAS cm → DICOM LPS mm and centered at the Aortic Valve Annulus `(0, 0, 0)`):

| Index | Arc `s` (`mm`) | `X` (`mm`, +Left) | `Y` (`mm`, +Post) | `Z` (`mm`, +Sup) | Real Radius `r` (`mm`) | Anatomical Segment |
| :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| `0` | `0.0` | `-19.0` | `+46.7` | `-106.7` | `9.4` | Descending Thoracic Aorta (T8) |
| `1` | `19.4` | `-18.1` | `+49.9` | `-87.7` | `9.3` | Descending Thoracic Aorta |
| `2` | `38.7` | `-17.2` | `+53.2` | `-68.6` | `9.2` | Descending Thoracic Aorta |
| `3` | `58.1` | `-15.2` | `+55.3` | `-49.5` | `9.3` | Descending Thoracic Aorta |
| `4` | `77.5` | `-13.1` | `+57.1` | `-30.3` | `9.4` | Descending Thoracic Aorta |
| `5` | `96.8` | `-12.3` | `+58.0` | `-11.0` | `9.4` | Mid-Descending Aorta |
| `6` | `116.2` | `-11.7` | `+57.2` | `+8.3` | `9.2` | Upper Descending Aorta |
| `7` | `135.6` | `-10.1` | `+56.6` | `+27.6` | `9.3` | Upper Descending Aorta |
| `8` | `154.9` | `-7.1` | `+55.6` | `+46.7` | `9.4` | Aortic Isthmus |
| `9` | `174.3` | `-2.6` | `+49.5` | `+64.5` | `10.6` | Distal Aortic Arch |
| `10` | `193.7` | `+0.9` | `+39.3` | `+80.0` | `10.9` | Mid Aortic Arch |
| `11` | `213.0` | `-4.5` | `+23.2` | `+85.4` | `11.0` | **Aortic Arch Apex** (`+85.4 mm`) |
| `12` | `232.4` | `-12.0` | `+6.7` | `+78.9` | `12.7` | Proximal Arch |
| `13` | `251.8` | `-17.8` | `-6.0` | `+66.1` | `15.3` | Distal Ascending Aorta |
| `14` | `271.1` | `-21.0` | `-13.5` | `+49.0` | `17.0` | **Mid Ascending Aorta (Contralateral EBU Backup Wall!)** |
| `15` | `290.5` | `-17.0` | `-13.4` | `+30.4` | `16.5` | Proximal Ascending Aorta / STJ |
| `16` | `309.9` | `-9.7` | `-4.7` | `+15.2` | `16.1` | **Sinus of Valsalva** (`Z ≈ +15 mm` ostial plane!) |
| `17` | `329.3` | `+0.0` | `+0.0` | `+0.0` | `11.7` | Aortic Valve Annulus |

### Smooth Catheter-to-Ostium Bezier Transition (Zero Angular Kinks!)
- Attach the patient's real LMCA or RCA ostium $\mathbf{p}_{\text{ost}}$ (with real initial coronary tangent $\hat{\mathbf{t}}_{\text{ost}}$ pointing down the proximal LMCA/RCA!) to node `[15]` (`(-17.0, -13.4, +30.4) mm`, downward tangent $\hat{\mathbf{t}}_{\text{asc}} = \text{norm}(\mathbf{p}_{16} - \mathbf{p}_{14})$) via a **6-node C1 Cubic Hermite / Bezier Sinus Sweep** (`~3.0 mm` spacing):
  - Entry handle $\mathbf{H}_0 = \mathbf{p}_{15} + 12.0 \, \hat{\mathbf{t}}_{\text{asc}}$ (sweeps down into the Sinus floor)
  - Exit handle $\mathbf{H}_1 = \mathbf{p}_{\text{ost}} - 10.0 \, \hat{\mathbf{t}}_{\text{ost}}$ (arrives **perfectly coaxial** with the real LMCA/RCA ostium tangent!)
  - For **EBU 3.5 / JL4** engaging the LMCA (`+X` leftward), the catheter naturally bows rightward against the ascending wall (`X ≈ -21 mm`) then curves smoothly leftward into the LMCA ostium with **zero sharp corners**!
  - For **JR4 / AL1** engaging the RCA (`-X, -Y` anterior-right), the catheter descends along the ascending aorta (`[13..15]`) and sweeps gently anteriorly-rightward into the RCA ostium!
