# CoroVIST v5.0 — Cardiology-First Cath Lab User Manual

> **Live Simulator App:** [https://biglasagne.github.io/corovist-cath-lab-sim/](https://biglasagne.github.io/corovist-cath-lab-sim/)  
> **Interactive Web Manual (28 screenshots, search, light/dark toggle & click-to-zoom):** [https://biglasagne.github.io/corovist-cath-lab-sim/docs/](https://biglasagne.github.io/corovist-cath-lab-sim/docs/)  
> **Live Serverless GPU CT Auto-Segmentation API (`loztop`, NVIDIA L4, scale-to-zero):** [`https://corovist-ct-segmenter-525803378391.europe-west4.run.app/health`](https://corovist-ct-segmenter-525803378391.europe-west4.run.app/health)

Welcome to **CoroVIST v5.0**, a calm, cardiology-first browser simulator built specifically for **interventional cardiology trainees, fellows, and first-time newcomers** — featuring a **live step-by-step Cardiology Coach Bar**, **simplified 3-group Control Dock**, **slide-over `More` drawer**, **3 switchable clinical themes** (*Cath Lab Dark*, *Bright Clinic*, *Precision Console*), a **searchable 22-term Cardiology Glossary (`?`)**, **voxel-exact AI CT segmentation audit**, **genuine CT-extracted 5-part 3D heart meshes**, a **live GCP Cloud Run NVIDIA L4 auto-segmentation pipeline**, **WebGL2 Real Human CT DRR**, and **13 audited real human coronary cases**.

![CoroVIST v5.0 Cardiology-First Case Briefing showing grouped Start here case list, Welcome banner, real CT 3D heart, plain-English Patient and Cath-Lab Plan cards, Live ECG, and Start case button](../public/docs/screenshots/27-v5-cases-briefing-dark.png)

![CoroVIST v5.0 Cath Lab featuring numbered 5-step Cardiology Stepper, quiet X-ray HUD, sleek Mac-Lab strip, live Step 1 of 5 Cardiology Coach Bar, machined J-tip wire dial, and simplified 3-group Control Dock](../public/docs/screenshots/29-v5-cath-lab-coach-dock.png)

---

## Table of Contents

1. [60-Second Quick Start](#60-second-quick-start)
2. [Real Annotated 12-Case Library & SCCT 18-Segment Labels](#1-real-annotated-12-case-library--scct-18-segment-labels)
3. [Practice Your Upcoming Case (100% Local Rehearsal Studio)](#2-practice-your-upcoming-case-100-local-rehearsal-studio)
4. [Cath Lab: 15 f/s Thoracic Cine & GE Mac-Lab Hemodynamics](#3-cath-lab-15-fs-thoracic-cine--ge-mac-lab-hemodynamics)
5. [Standard Coronary Working Views & Dynamic Coronary Roadmap](#4-standard-coronary-working-views--dynamic-coronary-roadmap)
6. [Smooth 4D Beating Heart & Endoluminal Wire Biomechanics](#5-smooth-4d-beating-heart--endoluminal-wire-biomechanics)
7. [iFR / FFR Physiology & 40 MHz HD-IVUS](#6-ifr--ffr-physiology--40-mhz-hd-ivus)
8. [1310 nm FD-OCT, 0–22 ATM Indeflator & *StentBoost Live*](#7-1310-nm-fd-oct-022-atm-indeflator--stentboost-live)
9. [Cath-Lab Complications & Crisis Rescue](#8-cath-lab-complications--crisis-rescue)
10. [ACC/SCAI Case Debrief, ALARA Skin Dose & Blind Exam Mode](#9-accscai-case-debrief-alara-skin-dose--blind-exam-mode)
11. [Complete Keyboard & Mouse Reference](#10-complete-keyboard--mouse-reference)

---

## 60-Second Quick Start

1. **Select a Real Annotated Case — or Rehearse Tomorrow's Patient:** Pick any of the **12 real human CT coronary cases** in `Case & Pre-Op` (filterable by `All | Real | Upcoming`), inspect `Clinical Dossier | QCA & Scores` (SYNTAX I, Fujino Ca²⁺, J-CTO, `3× eGFR` renal contrast ceiling), or click **`+ Practice Upcoming Case`** to import a patient's `.vtp`/`.nii.gz`/`.dcm`/`.png` scan or build a custom rehearsal in 60 seconds.
2. **Follow the Guidance Strip — or Click Auto Demo (`P`):** The single-line top strip guides every step (`Step 1/5 → 5/5`). Press **`P`** anytime to watch a textbook `TIMI 3` PCI (or physiology-guided OMT deferral); press any key to take control immediately.
3. **Core Keys:** `1–5` select PCI device · `W/S` advance/retract · `A/D` torque wire J-tip · `X` `15 f/s` Cine · `R` Dynamic Roadmap · `[`/`]`/`0` Indeflator (`0–22 ATM`) · `E`/`F`/`N` Equalize-iFR / IC Adenosine / IC Nitro.

---

## 1. Real Annotated 13-Case Library, Voxel-Exact CT Segmentation Audit & Real 3D Meshes

![CoroVIST v4.0 Split CT + 3D Segmentation Audit showing Axial, Coronal, and Sagittal Cardiac CTA with TotalSegmentator and nnU-Net masks synchronized beside the genuine CT-extracted 5-part 3D heart mesh](../public/docs/screenshots/22-split-ct-seg-3d-mesh.png)

CoroVIST v4.0 lets you **inspect and verify the exact AI segmentation that generated every 3D cardiac model**:
- **`Split: CT + 3D` Audit Mode (default for all `REAL 3D CT` cases):** Inspect Axial, Coronal, and Sagittal Cardiac CTA slices overlaid with voxel-exact **TotalSegmentator v2 (Task 293, Apache 2.0) + MIT ImageCAS Coronary nnU-Net** masks, 1 px contour outlines, and glowing coronary centerline intersection rings directly beside the synchronized **CT-extracted 5-part 3D Heart & Aorta mesh (`CT MESH`)** with live 3D MPR slice frames.
- **Interactive Audit Controls:** Toggle **`Seg Mask`**, adjust **Opacity (`0–100%`)**, or toggle any of the 8 structures (`Myo`, `Chambers`, `Aorta`, `Pulm`, `SVC/IVC`, `LCA`, `RCA`, `Ca²⁺`) in real time across both CT MPR and 3D views.

![Full-width Real CT MPR AI segmentation audit on 72F VMR-0076 Post-CABG Cardiac CTA](../public/docs/screenshots/23-full-mpr-seg-vmr0076.png)

![Genuine CT-extracted 5-part 3D Heart and Great Vessel surface mesh rendered in Fresnel translucency with epicardial coronaries](../public/docs/screenshots/24-real-ct-3d-heart-mesh.png)

Every built-in case uses a genuine anonymized human cardiac CT coronary tree mapped in native DICOM LPS millimeters with canonical **AHA/SCCT 18-segment labels**, dominance-adjusted **SYNTAX I** breakdowns, **Fujino OCT calcium scores (`0–4`)**, **J-CTO (`0–5`)**, **QCA proximal/distal landing zones**, 4D-anchored Callout Pins with leader lines, and **Mehran `3× eGFR` contrast ceilings**:

- **3D Slicer `CTA-cardio` (BSD) + ImageCAS-X v3:** `CTA-001` **Real 3D Cardiac CTA — Severe Prox-Mid LAD (`Seg 7`)** with full 3-plane CT MPR + AI segmentation mask + 5-part CT-extracted 3D mesh.

- **ImageCAS-X v3 (CC BY 4.0, 9 real patients):** `ICX-001` Anterior STEMI Prox-LAD (`Seg 6`), `ICX-003` Calcific 270° Mid-LAD (`Seg 7`, `FFR 0.63`), `ICX-025` Inferior STEMI Dominant RCA (`Seg 2`, real `0.13 mm` throat + `IM`), `ICX-016` Medina `1,1,1` Wrap-Around LAD/D1 (`Seg 6–7/9`), `ICX-326` Left-Dom Borderline LCx/OM1 Deferral (`Seg 11–12`, `FFR 0.86`), `ICX-668` Left-Dom LM Trifurcation + Severe LAD (`Seg 5/7/17`), `ICX-043` Co-Dom Multi-Vessel Mid-LAD (`Seg 7`), `ICX-056` Calcific Mid-RCA `J-CTO 3` (`Seg 2`, `6F AL1`), and `ICX-007` Shepherd's Crook High-Takeoff RCA (`Seg 1`, `+4.9 mm` rise).
- **SimVascular VMR (Stanford/NIH Open License, 3 real full-CT patients):** `VMR-0076` **72F Post-CABG Degenerated SVG (`4.66 mm Ø`) + Patent LIMA-to-LAD (`2.30 mm Ø`)**, `VMR-0074` **59M Adult Kawasaki Disease Giant Coronary Aneurysm (`13.8–20.2 mm Ø`)**, and `VMR-0066` **63F Normal Full-Aorta (`33.4 mm Ø`) + 24-Branch Diagnostic Physiology**.

![Real 72F VMR 0076 Post-CABG SVG bypass graft and patent LIMA-to-LAD live cine with fluoro Pins and 3x eGFR contrast readout](../public/docs/screenshots/12-post-cabg-svg-lima.png)

![Real 59M VMR 0074 Kawasaki giant 20.2 mm coronary artery aneurysm in native 15 fps cine and glossy Fresnel 3D heart](../public/docs/screenshots/13-kawasaki-giant-aneurysm.png)

---

## 2. Practice Your Upcoming Case — Cloud AI & 100% Local Auto-Segmentation

Click **`+ Practice Upcoming Case`** (or **`Clone & Modify`** on any real case) to convert a real Cardiac CT scan (`.nii.gz`, `.nii`, `.nrrd`, `.dcm`), 3D centerline/mesh, or 2D angiogram into a runnable 4D PCI rehearsal:
- **Cloud AI Auto-Segment (GCP Cloud Run NVIDIA L4 GPU):** Sends de-identified CT volumes ephemerally (zero retention — deleted immediately in `finally:`) to our live **TotalSegmentator v2 Task 293 + MIT ImageCAS Coronary nnU-Net** microservice on `loztop` (`europe-west4`), automatically returning 5-part 3D heart/aorta meshes, voxel-exact segmentation overlays, and a runnable coronary centerline graph in `~6s` warm (`~30s` cold).
- **Local Auto-Segment (`100% Browser-Local · Zero PHI Upload`):** Runs instant `<150 ms` multi-class cardiac CT auto-segmentation directly inside browser memory with zero network transfer.

![CoroVIST v4.0 Upcoming Case Modal running live GCP Cloud Run NVIDIA L4 AI Auto-Segmentation returning voxel-exact CT overlays and 5-part 3D meshes](../public/docs/screenshots/26-cloud-run-l4-auto-seg.png)

- **Pipeline A1 — 3D Centerlines & Meshes (`.vtp`, `.vtk`, `.stl`, `.obj`, `.corovist.json`):** Drop files from 3D Slicer, SimVascular, or Horos (or click **`ASOCA .vtp`** to test with a real patient sample) with automatic `cm → mm` and `RAS → LPS` normalization.

![Upcoming Case Modal with 1-click real ASOCA .vtp coronary centerline parsed into 256 nodes in 3D preview](../public/docs/screenshots/14-upcoming-vtp-import.png)

- **Pipeline A2 — Volumetric Cardiac CTA (`.nii`, `.nii.gz`, multi-file `.dcm` series):** Inspect Axial, Coronal, and Sagittal MPR slices (`CTA W800/L250` & `Calcium W1200/L400`), place coronary waypoints manually, or click **`Auto-Seed High-HU`** to extract the curved epicardial coronary artery automatically (excluding cortical spine bone).

![Upcoming Case Modal 3-plane Cardiac CTA MPR viewer with connected-component Auto-Seed High-HU tracing the curved epicardial LAD into 3D](../public/docs/screenshots/15-upcoming-cta-mpr-tracer.png)

- **Pipeline A3 — 2D Diagnostic Angiogram QCA Caliper & 3D Unprojection (`.png`, `.jpg`, `.dcm`):** Set the recorded C-arm angle, calibrate exact `mm/px` across the visible `5F / 6F / 7F` guide catheter, trace main artery & side branch (or click **`Quick Demo Trace`** on the built-in CC0 `ARCADE` real angiogram), and unproject onto a 3D beating epicardial model.

![Upcoming Case Modal real CC0 ARCADE angiogram calibrated with 6F guide caliper and unprojected into a 3D beating LAD/D1 tree](../public/docs/screenshots/16-upcoming-angio-qca-tracer.png)

- **Mode B — 60-Second Case Builder & Local Schedule Queue:** Pick from **7 real human anatomy templates**, set patient vitals/`eGFR`, configure SCCT lesion parameters, watch live **SYNTAX I / Fujino / J-CTO / iFR / FFR / 3D preview** update instantly, save to your persistent **`Upcoming`** worklist (`localStorage`), export `.corovist.json`, and launch directly into the Cath Lab!

![60-Second Case Builder showing 7 real human templates, patient vitals and eGFR 45 giving 135 mL contrast budget, and live SYNTAX/Fujino/3D preview](../public/docs/screenshots/17-upcoming-60sec-builder.png)

![Saved upcoming patient TOMORROW-0830-LM rehearsing live inside CoroVIST Cath Lab with CM 5/135 mL renal budget and live iFR/FFR](../public/docs/screenshots/18-upcoming-rehearsal-live.png)

---

## 3. Cath Lab: 15 f/s Thoracic Cine & GE Mac-Lab Hemodynamics

![CoroVIST Cath Lab showing native 15 fps beating thoracic cineangiography, docked GE Mac-Lab ECG/Ao/Pd strip, smooth 3D Beating Heart, and 4-zone tableside console](../public/docs/screenshots/02-cath-lab-cine-maclab.png)

- **Native Unsubtracted Cardiac Cine (`15 f/s`) & Low-Dose Fluoro (`7.5 f/s` + LIH):** Rendered via WebGL2 over beating LV shadow, curved ribs, thoracic spine, and breathing diaphragm.
- **Docked GE Mac-Lab Hemodynamic Strip:** Real-time `Lead II ECG` (green, acute STEMI ST↑ resolving post-PCI), `Ao` aortic root pressure (red), `Pd` distal wire pressure (amber), and shaded green diastolic **Wave-Free Period** curtain.
- **Dynamic Renal Contrast Guard (`CM X/Y mL`):** Automatically enforces each patient's `3× eGFR` CI-AKI contrast limit (`amber > 2× eGFR`, `red > 3× eGFR`).

---

## 4. Standard Coronary Working Views & Dynamic Coronary Roadmap

![Spider view LAO 45 CAUD 30 with Dynamic Coronary Roadmap and 6-view C-Arm Working Views and ALARA popover](../public/docs/screenshots/03-carm-views-dcr-roadmap.png)

Open **C-Arm & Views** for one-click access to all **6 standard coronary views** with authentic ALARA dose factors (`Spider 3.2×`, `RAO Cran 1.5×`, `LAO Cran 2.1×`, `RAO Caud 1.4×`, `LAO RCA 1.6×`, `AP Cran 1.7×`), collimation, **Breath-Hold (`H`)**, live `ALARA PSD`, and quiet crisis drills. Press **`R`** after a cine run to lock an ECG-gated **Dynamic Coronary Roadmap (DCR)**.

---

## 5. Smooth 4D Beating Heart & Endoluminal Wire Biomechanics

![10x macro 3D Beating Heart showing seamless Fresnel glass coronary walls, rounded thrombus meniscus, and endoluminal 0.014 inch wire](../public/docs/screenshots/10-3d-heart-macro-wire.png)

Seamless Catmull-Rom **Fresnel glass coronary tubes** beat in 4D with the myocardium (`MYO`, `FLOW`, `Seg`, `Pins` toggles). The `0.014″` guidewire and C1-smooth curved J-tip are solved in the comoving 4D vessel frame so the wire never escapes the beating lumen while elastically deflecting and subtly tenting the endothelium.

---

## 6. iFR / FFR Physiology & 40 MHz HD-IVUS

![Calcific mid-LAD lesion showing hyperemic FFR 0.63 and iFR 0.75 on Mac-Lab alongside 40 MHz HD-IVUS 270 degree calcific acoustic shadow](../public/docs/screenshots/04-calcific-ffr-ivus.png)

Cross the lesion with `0.014″ Wire` (`2`), press **`E` (Equalize / iFR)** for resting `iFR` (`≤ 0.89` ischemic), and press **`F` (IC Adenosine)** for maximal hyperemic **`FFR`** (`≤ 0.80` treat; `> 0.80` click **Defer OMT**). Switch the right pane to **`IVUS`** (`40 MHz`) to size RVD, measure MLA, and detect severe calcific arcs (`270°` bright arc + black dorsal acoustic shadow).

---

## 7. 1310 nm FD-OCT, 0–22 ATM Indeflator & *StentBoost Live*

![Flushed sepia-gold 1310 nm FD-OCT revealing 74% under-expanded struts alongside 12 ATM Indeflator with calcific Dog-bone warning](../public/docs/screenshots/05-oct-flush-indeflator-dogbone.png)

Switch to **`OCT`** and click **Flush Contrast (OCT)** for crisp sepia-gold `1310 nm` strut & calcium imaging. Selecting `Pre-Dil (3)`, `DES Stent (4)`, or `NC Balloon (5)` opens the **`0–22 ATM` Indeflator** in Zone 4 — revealing calcific hourglass **dog-boning** (`~74%` under-expansion) until an **NC Balloon (`5`)** inflated to **`≥ 15.5–18 ATM`** fractures the calcium ring! Switch to **`StentBoost`** (`3×` marker-locked enhancer) to verify crisp symmetric expansion (`99% MSA`):

![StentBoost Live 3x marker-locked view verifying 99% optimal stent expansion after 18 ATM NC calcium fracture](../public/docs/screenshots/06-stentboost-nc-optimization.png)

---

## 8. Cath-Lab Complications & Crisis Rescue

![Ostial ventricularization crisis on Mac-Lab showing collapsed diastolic Ao 96/18 pressure and 1-click Pull Guide Back rescue banner](../public/docs/screenshots/07-complications-ventricularization.png)

- **Ostial Damping / Ventricularization:** Flashing red Mac-Lab alarm (`Ao 96/18`) — **do NOT inject**; pull the 6F guide back 2–3 mm (`S` or **Pull Guide Back**).
- **Coronary Vasospasm:** Rescue with **IC Nitroglycerin 200 mcg (`N`)**.
- **STEMI No-Reflow:** Rescue with **IC Adenosine (`F`)**.
- **Ellis III Perforation:** Hold prolonged `4–6 ATM` balloon tamponade across the rent until sealed.
- **Prolonged Balloon Ischemia (`> 16 s`):** Deflate Indeflator immediately (`0`).

---

## 9. ACC/SCAI Case Debrief, ALARA Skin Dose & Blind Exam Mode

![ACC/SCAI Case Debrief showing TIMI 3 100/100 Grade A+ outcome, 7 clinical benchmarks, 18x9 ALARA Thoracic Skin Dose heatmap, and Export PDF/JSON](../public/docs/screenshots/08-debrief-alara-skin-dose.png)

Inspect all 7 ACC/SCAI benchmarks (including dataset provenance, SYNTAX I / Fujino / J-CTO, and `3× eGFR` contrast stewardship), compare hemodynamics/force over time, review the **`18×9` ALARA Thoracic Skin-Dose Heatmap**, and export printable **PDF** reports or **DICOM-SR JSON**. Toggle **Exam** for **Fellowship Blind Exam Mode** — pure single-plane fluoroscopy + Mac-Lab strip with all SCCT labels, pins, and provenance stamps strictly hidden:

![Fellowship Blind Exam Mode at 1280x800 showing pure single-plane fluoroscopy, GE Mac-Lab strip, and clean Indeflator console](../public/docs/screenshots/09-blind-exam-1280x800.png)

---

## 10. Complete Keyboard & Mouse Reference

| Input | Action |
| :--- | :--- |
| **`1` – `5`** | Select: `1` 6F Guide · `2` 0.014″ Wire · `3` Pre-Dil · `4` DES Stent · `5` NC Balloon |
| **`W` / `S`** or **`↑` / `↓`** | Advance / retract active device (hold **`Shift`** for fine precision) |
| **`A` / `D`** or **`←` / `→`** | Torque `0.014″` wire J-tip (tap = ±15°, hold = smooth spin) |
| **`Space` (hold)** | Low-dose `7.5 f/s` Live Fluoroscopy pedal (release = Last Image Hold) |
| **`C` (hold)** | Inject iodinated contrast via 6F guide catheter |
| **`X` · `R`** | **`X`**: `15 f/s` Cineangiogram · **`R`**: ECG-gated Dynamic Coronary Roadmap (DCR) |
| **`[` / `]` · `0`** | Indeflator −2 / +2 ATM step · **`0`**: Instant Deflate (`0 ATM`) |
| **`E` · `F` · `N`** | **`E`**: Equalize / iFR · **`F`**: IC Adenosine (FFR / No-Reflow) · **`N`**: IC Nitroglycerin |
| **`H` · `P` · `?`** | **`H`**: Breath-Hold · **`P`**: Auto Demo · **`?`**: Controls & Workflow Guide |
| **Mouse on Cine Monitor** | Drag: rotate C-arm LAO/CRAN · **`Shift`+Drag**: pan · Wheel: FOV zoom · Double-click: reset pan |
