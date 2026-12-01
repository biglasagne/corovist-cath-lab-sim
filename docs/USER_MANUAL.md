# CoroVIST — Complete Illustrated Cardiac Cath Lab User Manual

> **Live Simulator App:** [https://biglasagne.github.io/corovist-cath-lab-sim/](https://biglasagne.github.io/corovist-cath-lab-sim/)
> **Interactive Web Manual (with search, light/dark toggle & click-to-zoom):** [https://biglasagne.github.io/corovist-cath-lab-sim/docs/](https://biglasagne.github.io/corovist-cath-lab-sim/docs/)

Welcome to **CoroVIST**, a hospital-grade browser simulator for **coronary angiography, coronary physiology (`iFR`/`FFR`), intravascular imaging (`HD-IVUS` & `FD-OCT`), *StentBoost Live*, and percutaneous coronary intervention (PCI)**.

---

## Table of Contents

1. [60-Second Quick Start](#60-second-quick-start)
2. [Case & Pre-Op Studio](#1-case--pre-op-studio)
3. [Cath Lab: 15 f/s Thoracic Cine & GE Mac-Lab Hemodynamics](#2-cath-lab-15-fs-thoracic-cine--ge-mac-lab-hemodynamics)
4. [Standard Coronary Working Views & Dynamic Coronary Roadmap](#3-standard-coronary-working-views--dynamic-coronary-roadmap)
5. [Smooth 4D Beating Heart & Endoluminal Wire Biomechanics](#4-smooth-4d-beating-heart--endoluminal-wire-biomechanics)
6. [iFR / FFR Physiology & 40 MHz HD-IVUS](#5-ifr--ffr-physiology--40-mhz-hd-ivus)
7. [1310 nm FD-OCT, 0–22 ATM Indeflator & *StentBoost Live*](#6-1310-nm-fd-oct-022-atm-indeflator--stentboost-live)
8. [Cath-Lab Complications & Crisis Rescue](#7-cath-lab-complications--crisis-rescue)
9. [ACC/SCAI Case Debrief, ALARA Skin Dose & Blind Exam Mode](#8-accscai-case-debrief-alara-skin-dose--blind-exam-mode)
10. [Complete Keyboard & Mouse Reference](#9-complete-keyboard--mouse-reference)

---

## 60-Second Quick Start

1. **Select a Case:** Pick any of the **5 ACC/SCAI scenarios** in Case & Pre-Op (`Anterior STEMI`, `Calcific 270° Mid-LAD`, `Inferior STEMI RCA`, `Medina 1,1,1 LAD/D1 Bifurcation`, or `Borderline LCx FFR Deferral`) and click **Open in Cath Lab →**.
2. **Follow the Guidance Strip — or Click Auto Demo (`P`):** The single-line top strip guides every step (`Step 1/5 → 5/5`) with 1-click contextual CTAs. Press **`P`** anytime to watch a full first-pass `TIMI 3` PCI (or physiology-guided OMT deferral); press any key to take control immediately.
3. **Core Keys:** `1–5` select PCI device · `W/S` advance/retract · `A/D` torque wire J-tip · `X` `15 f/s` Cine · `R` Dynamic Roadmap · `[`/`]`/`0` Indeflator (`0–22 ATM`) · `E`/`F`/`N` Equalize-iFR / IC Adenosine / IC Nitro.

---

## 1. Case & Pre-Op Studio

![Case and Pre-Op Studio showing 5 ACC/SCAI cases, Lead II ST-elevation ECG preview, Pre-Op strategy strip, and 3D Beating Heart](../public/docs/screenshots/01-case-prep-preop.png)

Review the clinical vignette, live Lead II ECG preview, 1-line Pre-Op Plan (`Access`, `Guide`, `Target RVD`, `Optimal View`, `Stent`), and interactive smooth Fresnel glass 3D Beating Heart. Toggle **Practice** or **Exam** (Fellowship Blind Exam) before entering the Cath Lab.

---

## 2. Cath Lab: 15 f/s Thoracic Cine & GE Mac-Lab Hemodynamics

![CoroVIST Cath Lab showing native 15 fps beating thoracic cineangiography, docked GE Mac-Lab ECG/Ao/Pd strip, smooth 3D Beating Heart, and 4-zone tableside console](../public/docs/screenshots/02-cath-lab-cine-maclab.png)

- **Native Unsubtracted Cardiac Cine (`15 f/s`) & Low-Dose Fluoro (`7.5 f/s` + LIH):** Rendered via WebGL2 over beating LV shadow, curved ribs, thoracic spine, and breathing diaphragm.
- **Docked GE Mac-Lab Hemodynamic Strip:** Real-time `Lead II ECG` (green, showing acute STEMI ST↑ resolving post-PCI), `Ao` aortic root pressure (red), `Pd` distal wire pressure (amber), and shaded green diastolic **Wave-Free Period** curtain.
- **4-Zone Bedside Console:** `PCI Stack (1–5)` · `Drive & J-Tip Torque` · `Fluoro / Inject / Cine / DCR Roadmap / C-Arm Views` · progressive-disclosure `Indeflator (0–22 ATM)` or `Physiology & Drugs`.

---

## 3. Standard Coronary Working Views & Dynamic Coronary Roadmap

![Spider view LAO 45 CAUD 30 with Dynamic Coronary Roadmap and 6-view C-Arm Working Views and ALARA popover](../public/docs/screenshots/03-carm-views-dcr-roadmap.png)

Open **C-Arm & Views** for one-click access to all **6 standard coronary views** with authentic ALARA dose factors (`Spider 3.2×`, `RAO Cran 1.5×`, `LAO Cran 2.1×`, `RAO Caud 1.4×`, `LAO RCA 1.6×`, `AP Cran 1.7×`), collimation, **Breath-Hold (`H`)**, live `ALARA PSD`, and quiet crisis drills. Press **`R`** after a cine run to lock an ECG-gated **Dynamic Coronary Roadmap (DCR)** moving in sync with the beating heart.

---

## 4. Smooth 4D Beating Heart & Endoluminal Wire Biomechanics

![10x macro 3D Beating Heart showing seamless Fresnel glass coronary walls, rounded thrombus meniscus, and endoluminal 0.014 inch wire](../public/docs/screenshots/10-3d-heart-macro-wire.png)

Seamless 16-sided Catmull-Rom **Fresnel glass coronary tubes** (zero hexagonal facets, zero overlapping cross-section rings) beat in 4D with the myocardium (`MYO` & `FLOW` toggles). The `0.014″` guidewire and C1-smooth curved J-tip are solved in the comoving 4D vessel frame so the wire never escapes the beating lumen while elastically deflecting and subtly tenting the endothelium.

---

## 5. iFR / FFR Physiology & 40 MHz HD-IVUS

![Calcific mid-LAD lesion showing hyperemic FFR 0.63 and iFR 0.75 on Mac-Lab alongside 40 MHz HD-IVUS 270 degree calcific acoustic shadow](../public/docs/screenshots/04-calcific-ffr-ivus.png)

Cross the lesion with `0.014″ Wire` (`2`), press **`E` (Equalize / iFR)** for resting `iFR` (`≤ 0.89` ischemic), and press **`F` (IC Adenosine)** for maximal hyperemic **`FFR`** (`≤ 0.80` treat; `> 0.80` click **Defer OMT** on Case 5). Switch the right pane to **`IVUS`** (`40 MHz`) to size RVD, measure MLA, and detect severe calcific arcs (`270°` bright arc + black dorsal acoustic shadow).

---

## 6. 1310 nm FD-OCT, 0–22 ATM Indeflator & *StentBoost Live*

![Flushed sepia-gold 1310 nm FD-OCT revealing 74% under-expanded struts alongside 12 ATM Indeflator with calcific Dog-bone warning](../public/docs/screenshots/05-oct-flush-indeflator-dogbone.png)

Switch to **`OCT`** and click **Flush Contrast (OCT)** for crisp sepia-gold `1310 nm` strut & calcium imaging. Selecting `Pre-Dil (3)`, `DES Stent (4)`, or `NC Balloon (5)` opens the **`0–22 ATM` Indeflator** in Zone 4 — revealing calcific hourglass **dog-boning** (`~74%` under-expansion) until an **NC Balloon (`5`)** inflated to **`≥ 15.5–18 ATM`** fractures the calcium ring!

Switch to **`StentBoost`** (`3×` marker-locked motion-compensated enhancer) to verify crisp symmetric stent expansion (`99% MSA`, `0.02 mm` malapposition):

![StentBoost Live 3x marker-locked view verifying 99% optimal stent expansion after 18 ATM NC calcium fracture](../public/docs/screenshots/06-stentboost-nc-optimization.png)

---

## 7. Cath-Lab Complications & Crisis Rescue

![Ostial ventricularization crisis on Mac-Lab showing collapsed diastolic Ao 96/18 pressure and 1-click Pull Guide Back rescue banner](../public/docs/screenshots/07-complications-ventricularization.png)

- **Ostial Damping / Ventricularization:** Flashing red Mac-Lab alarm (`Ao 96/18`, lost dicrotic notch) — **do NOT inject**; pull the 6F guide back 2–3 mm (`S` or **Pull Guide Back**).
- **Coronary Vasospasm:** Rescue with **IC Nitroglycerin 200 mcg (`N`)**.
- **STEMI No-Reflow:** Rescue with **IC Adenosine (`F`)**.
- **Ellis III Perforation:** Hold prolonged `4–6 ATM` balloon tamponade across the rent until sealed.
- **Prolonged Balloon Ischemia (`> 16 s`):** Deflate Indeflator immediately (`0`).

---

## 8. ACC/SCAI Case Debrief, ALARA Skin Dose & Blind Exam Mode

![ACC/SCAI Case Debrief showing TIMI 3 100/100 Grade A+ outcome, 7 clinical benchmarks, 18x9 ALARA Thoracic Skin Dose heatmap, and Export PDF/JSON](../public/docs/screenshots/08-debrief-alara-skin-dose.png)

Inspect all 7 ACC/SCAI benchmarks, compare hemodynamics/force over time, review the **`18×9` ALARA Thoracic Skin-Dose Heatmap**, and export printable **PDF** reports or **DICOM-SR JSON**.

Toggle **Exam** for **Fellowship Blind Exam Mode** — pure single-plane fluoroscopy + Mac-Lab hemodynamic strip with all training aids hidden (zero overflow even at `1280×800`):

![Fellowship Blind Exam Mode at 1280x800 showing pure single-plane fluoroscopy, GE Mac-Lab strip, and clean Indeflator console](../public/docs/screenshots/09-blind-exam-1280x800.png)

---

## 9. Complete Keyboard & Mouse Reference

| Input | Action |
| :--- | :--- |
| **`1` – `5`** | Select: `1` 6F Guide · `2` 0.014″ Wire · `3` Pre-Dil · `4` DES Stent · `5` NC Balloon |
| **`W` / `S`** or **`↑` / `↓`** | Advance / retract active device (hold **`Shift`** for fine precision) |
| **`A` / `D`** or **`←` / `→`** | Torque `0.014″` wire J-tip (tap = ±15°, hold = smooth spin) |
| **`Space` (hold)** | Low-dose `7.5 f/s` Live Fluoroscopy pedal (release = Last Image Hold) |
| **`C` (hold)** | Inject iodinated contrast via 6F guide catheter |
| **`X` · `R`** | **`X`**: `15 f/s` Cineangiogram · **`R`**: ECG-gated Dynamic Coronary Roadmap (DCR) |
| **`[` / `]` · `0`** | Indeflator −2 / +2 ATM · **`0`**: Instant Deflate (0 ATM) |
| **`E` · `F` · `N`** | **`E`**: Equalize / iFR · **`F`**: IC Adenosine (FFR / No-Reflow) · **`N`**: IC Nitroglycerin |
| **`H` · `P` · `?`** | **`H`**: Patient Breath-Hold · **`P`**: Auto Demo · **`?`**: Controls & Clinical Guide |
| **Mouse on Fluoro** | Drag: C-arm LAO/CRAN · `Shift`+Drag: table pan · Wheel: FOV zoom · Double-click: reset |
