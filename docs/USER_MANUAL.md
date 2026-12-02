# Vasa — Operator Manual & Interventional Cardiology Guide

> **Live Simulator:** [https://biglasagne.github.io/vasa/](https://biglasagne.github.io/vasa/)  
> **Illustrated Web Manual (with embedded 90s Walkthrough Video & Ice/Midnight Toggle):** [https://biglasagne.github.io/vasa/docs/](https://biglasagne.github.io/vasa/docs/)  
> **90-Second Walkthrough Video (MP4):** [`public/media/vasa-cath-lab-walkthrough.mp4`](../public/media/vasa-cath-lab-walkthrough.mp4)  
> **Live Serverless GPU CT Auto-Segmentation API (`loztop`, NVIDIA L4):** [`https://corovist-ct-segmenter-525803378391.europe-west4.run.app/health`](https://corovist-ct-segmenter-525803378391.europe-west4.run.app/health)

**Vasa** (*Quiet hands. Clear vessels.*) is a calm, cardiology-first browser simulator built specifically for **interventional cardiology trainees, fellows, and first-time newcomers**.

![Vasa Ice Case Briefing showing grouped Start here case list, real CT 3D heart mesh, and plain-English briefing cards](../public/media/screenshots/vasa_01_briefing_ice.png)

---

## 60-Second Quick Start

1. **Pick a Case (`Vasa Cases`):** Start with **`Proximal LAD Heart Attack`** (`Start here`) or **`Tight Mid-LAD Narrowing (Full 3D CT)`** (`Full 3D CT`). Review the two calm briefing cards (*The patient & plan* with live ECG + *Key numbers*), inspect **CT & AI Segmentation** on any `Full 3D CT` case, and click **`Start case`** (or **`Watch demo`**).
2. **Follow the Live Cardiology Coach Bar:** Right beneath the X-ray and Mac-Lab monitor, the Coach Bar tells you what to do next and why — with a one-click primary button or a pulsing ring on the exact control below.
3. **Core Keys:** `1–5` select equipment (`1 Guide · 2 Wire · 3 Balloon · 4 Stent · 5 NC Balloon`) · `W/S` advance/pull back (`Shift` for fine motion) · `A/D` steer wire J-tip · `X` `15 fps` Cine · `R` Dynamic Roadmap · `E`/`F`/`N` iFR / Adenosine stress FFR / IC Nitro · `[`/`]`/`0` Balloon pressure (`0–22 ATM`) · `M` Vasa Controls drawer · `?` Help & 22-term Cardiology Glossary.

---

## 1. Vasa Cases, Real Human CT Anatomy & AI Segmentation Audit

![Vasa Ice Split CT and AI Segmentation Audit beside genuine CT-extracted 5-part 3D heart mesh](../public/media/screenshots/vasa_02_ct_seg_audit_ice.png)

All 13 built-in cases come from real anonymized human cardiac CT datasets (**3D Slicer `CTA-cardio`**, **ImageCAS-X v3**, and **SimVascular VMR**). On `Full 3D CT` cases, the **`CT & AI Segmentation`** tab opens in **`Split: CT + 3D`** so you can inspect voxel-exact **TotalSegmentator v2 + MIT ImageCAS nnU-Net** overlays across Axial, Coronal, and Sagittal slices synchronized beside the CT-extracted 5-part 3D heart & great-vessel mesh (`CT MESH`).

---

## 2. Import & Auto-Segment Any Patient CT Scan

Click **`+ Import or build a case…`** to rehearse an upcoming patient before scrubbing in:
- **Cloud AI Auto-Segment (GPU):** Ephemeral zero-retention inference on GCP Cloud Run **NVIDIA L4** (`TotalSegmentator Task 293 + MIT ImageCAS Coronary nnU-Net`) returning 5-part 3D meshes, voxel-exact segmentation overlays, and a runnable coronary centerline tree.
- **Local Offline Auto-Segment (`Zero PHI Upload`):** Runs completely inside browser memory with zero network transfer.
- **Also supports:** `.vtp / .vtk / .stl / .obj` 3D centerlines, 2D angiogram 6F QCA unprojection, 60-Second Case Builder (7 real templates), and `.vasa.json` case packages.

---

## 3. Cath Lab Suite, Switchable Vasa Themes & Controls Drawer

![Vasa Ice Cath Lab live Real-CT cine, GE Mac-Lab hemodynamics, CT Mesh 3D Heart, live Coach Bar, and 3-group Control Dock](../public/media/screenshots/vasa_03_cath_lab_ice.png)

![Vasa Midnight dark cath lab mode with 40 MHz HD-IVUS and contextual Balloon pressure strip](../public/media/screenshots/vasa_04_cath_lab_midnight.png)

- Switch smoothly between **`Vasa Ice`** (airy Nordic light default with high-contrast dark diagnostic wells), **`Vasa Midnight`** (dark-room cath lab), and **`Vasa Graphite`** anytime from the top bar.
- Open **`More`** (`Vasa Controls`) for all 6 coronary working views (`Spider`, `RAO Cran`, `LAO Cran`, `RAO Caud`, `LAO RCA`, `AP Cran` + 1-click *Best view for this case*), Breath-Hold (`H`), Cine Replay, ALARA radiation & `3× eGFR` kidney safety, Auto Demo (`P`), and 4 Emergency Crisis Drills.

![Vasa Controls 380px slide-over drawer showing Best view for this case and all 6 standard coronary working views](../public/media/screenshots/vasa_05_more_drawer_ice.png)

---

## 4. Vasa Debrief, Vasa Exam & 22-Term Cardiology Glossary

![Vasa Debrief Case Results modal with 7 ACC/SCAI benchmarks and clean single-row footer](../public/media/screenshots/vasa_07_debrief_results_ice.png)

![Vasa Exam blind timed mode at 1280x800 with zero overflow](../public/media/screenshots/vasa_08_blind_exam_1280x800.png)

![Vasa Help dialog open to the searchable 22-term Interventional Cardiology Glossary](../public/media/screenshots/vasa_06_help_glossary_ice.png)

> **For training only — not for clinical use.** Vasa is a physics-based educational simulator and is not a certified medical device.
