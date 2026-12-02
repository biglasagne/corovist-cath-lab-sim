# CoroVIST v3.0 — Complete Illustrated Cardiac Cath Lab User Manual

> **Live Simulator App:** [https://biglasagne.github.io/corovist-cath-lab-sim/](https://biglasagne.github.io/corovist-cath-lab-sim/)  
> **Interactive Web Manual (20 screenshots, search, light/dark toggle & click-to-zoom):** [https://biglasagne.github.io/corovist-cath-lab-sim/docs/](https://biglasagne.github.io/corovist-cath-lab-sim/docs/)

Welcome to **CoroVIST v3.0**, a hospital-grade browser simulator for **coronary angiography, coronary physiology (`iFR`/`FFR`), intravascular imaging (`HD-IVUS` & `FD-OCT`), *StentBoost Live*, and percutaneous coronary intervention (PCI)** — powered by a **WebGL2 `TEXTURE_3D` Real Human CT DRR engine**, **13 audited real human patient CT coronary anatomies** (including **3 paired full-volume Real 3D Cardiac CTA MPR cases**), a **sculpted translucent 4-chamber beating heart + real aortic arch**, and a **100% browser-local Upcoming Case Rehearsal Studio**.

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

## 1. Real Annotated 12-Case Library & SCCT 18-Segment Labels

![CoroVIST Case and Pre-Op Studio showing the 12-case real human library, QCA and SYNTAX I/Fujino/eGFR scores, Lead II ECG, and 3D Beating Heart with SCCT 1-18 labels and callout pins](../public/docs/screenshots/01-case-prep-preop.png)

Every built-in case uses a genuine anonymized human cardiac CT coronary tree mapped in native DICOM LPS millimeters with canonical **AHA/SCCT 18-segment labels**, dominance-adjusted **SYNTAX I** breakdowns, **Fujino OCT calcium scores (`0–4`)**, **J-CTO (`0–5`)**, **QCA proximal/distal landing zones**, 4D-anchored Callout Pins with leader lines, and **Mehran `3× eGFR` contrast ceilings**:

- **ImageCAS-X v3 (CC BY 4.0, 9 real patients):** `ICX-001` Anterior STEMI Prox-LAD (`Seg 6`), `ICX-003` Calcific 270° Mid-LAD (`Seg 7`, `FFR 0.63`), `ICX-025` Inferior STEMI Dominant RCA (`Seg 2`, real `0.13 mm` throat + `IM`), `ICX-016` Medina `1,1,1` Wrap-Around LAD/D1 (`Seg 6–7/9`), `ICX-326` Left-Dom Borderline LCx/OM1 Deferral (`Seg 11–12`, `FFR 0.86`), `ICX-668` Left-Dom LM Trifurcation + Severe LAD (`Seg 5/7/17`), `ICX-043` Co-Dom Multi-Vessel Mid-LAD (`Seg 7`), `ICX-056` Calcific Mid-RCA `J-CTO 3` (`Seg 2`, `6F AL1`), and `ICX-007` Shepherd's Crook High-Takeoff RCA (`Seg 1`, `+4.9 mm` rise).
- **SimVascular VMR (Stanford/NIH Open License, 3 real full-CT patients):** `VMR-0076` **72F Post-CABG Degenerated SVG (`4.66 mm Ø`) + Patent LIMA-to-LAD (`2.30 mm Ø`)**, `VMR-0074` **59M Adult Kawasaki Disease Giant Coronary Aneurysm (`13.8–20.2 mm Ø`)**, and `VMR-0066` **63F Normal Full-Aorta (`33.4 mm Ø`) + 24-Branch Diagnostic Physiology**.

![Real 72F VMR 0076 Post-CABG SVG bypass graft and patent LIMA-to-LAD live cine with fluoro Pins and 3x eGFR contrast readout](../public/docs/screenshots/12-post-cabg-svg-lima.png)

![Real 59M VMR 0074 Kawasaki giant 20.2 mm coronary artery aneurysm in native 15 fps cine and glossy Fresnel 3D heart](../public/docs/screenshots/13-kawasaki-giant-aneurysm.png)

---

## 2. Practice Your Upcoming Case (100% Local Rehearsal Studio)

Click **`+ Practice Upcoming Case`** (or **`Clone & Modify`** on any real case) to rehearse tomorrow's patient before scrubbing in. All file parsers run **100% locally in your browser** (`Local Only · Zero PHI Upload`) — zero patient data is ever transmitted to any server.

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
