# CoroVIST — Cardiology-First Cath Lab Angiography, Physiology & PCI Simulator

A calm, intuitive, browser-based **interventional cardiology cath lab simulator** built specifically for cardiology trainees, fellows, and newcomers — combining **real human cardiac CT anatomy**, **live step-by-step cardiology coaching**, **voxel-exact AI CT segmentation audit**, **serverless GPU CT auto-segmentation**, and **authentic cath-lab physics & hemodynamics**.

![CoroVIST v5.0 Cath Lab featuring calm Cath Lab Dark design, numbered 5-step Cardiology Stepper, WebGL2 Real Human CT DRR, sleek GE Mac-Lab ECG/Ao/Pd monitor, live step-by-step Cardiology Coach Bar, machined J-tip wire dial, and simplified 3-group Control Dock](public/docs/screenshots/29-v5-cath-lab-coach-dock.png)

---

## Live App, Illustrated User Manual & Cloud Run GPU API

- **Live Cardiac Cath Lab Simulator:** [**https://biglasagne.github.io/corovist-cath-lab-sim/**](https://biglasagne.github.io/corovist-cath-lab-sim/)
- **Interactive Illustrated User Manual (Web, 28 screenshots):** [**https://biglasagne.github.io/corovist-cath-lab-sim/docs/**](https://biglasagne.github.io/corovist-cath-lab-sim/docs/)
- **Live Cloud Run NVIDIA L4 AI Auto-Segmentation API (`loztop`, `europe-west4`, scale-to-zero):** [`https://corovist-ct-segmenter-525803378391.europe-west4.run.app/health`](https://corovist-ct-segmenter-525803378391.europe-west4.run.app/health)
- **In-Repo User Manual (Markdown):** [**`docs/USER_MANUAL.md`**](docs/USER_MANUAL.md)
- **Automatic Cardiac CT → 3D Simulation Architecture Research:** [**`docs/RESEARCH_CT_AUTO_SEGMENTATION.md`**](docs/RESEARCH_CT_AUTO_SEGMENTATION.md)

---

## Key Capabilities (CoroVIST v5.0)

| Pillar | Capabilities |
| :--- | :--- |
| **Cardiology-First UX & Plain-English Dual Vocabulary** | Purpose-built for cardiology trainees & first-time users: calm **Cath Lab Dark**, **Bright Clinic (Light)**, and **Precision Console** themes; grouped Case Briefing with **`Start here`** beginner case, plain-English **The patient / The cath-lab plan / Live Lead II ECG / Anatomy & safety at a glance** cards; **`Help (?)`** dialog with 5-row **Essentials**, **All shortcuts**, and a searchable **22-term Interventional Cardiology Glossary** |
| **Live Cardiology Coach Bar & 3-Group Control Dock** | Deterministic, unit-tested **`CardiacCoachBar`** tells you *what to do next and why* across STEMI PCI, calcific NC post-dilatation, physiology-guided OMT deferral (`FFR > 0.80`), and all 5 cath-lab emergencies (with 1-click rescue CTAs like **`Pull guide back`**, **`Give Adenosine`**, **`Give IC Nitro`**). Paired with a decluttered **3-Group Dock (`Equipment · Move & Steer · Cath Lab Actions`)**, machined J-tip wire torque dial, contextual **`0–22 ATM` Balloon Pressure** strip, and a **`More`** slide-over drawer for secondary views/drills/settings |
| **Voxel-Exact CT Segmentation Audit & Real 5-Part 3D Heart Meshes** | Inspect the exact **TotalSegmentator v2 (Task 293, Apache 2.0) + MIT ImageCAS Coronary nnU-Net** segmentation overlays (`Myo`, `Chambers`, `Aorta`, `Pulm`, `SVC/IVC`, `LCA`, `RCA`, `Ca²⁺`) on Axial/Coronal/Sagittal Cardiac CTA slices side-by-side (`Split: CT + 3D`) with genuine CT-extracted 5-part 3D heart & great-vessel meshes (`CT MESH`) |
| **Dual Auto-Segmentation (`Cloud AI L4` + `100% Local`)** | Inside **Import or build a case**, upload any de-identified Cardiac CTA (`.nii.gz`/`.nii`/`.nrrd`) and run **`Cloud AI Auto-Segment`** on serverless GCP Cloud Run **NVIDIA L4 GPU** (ephemeral zero-retention processing → 3D meshes + voxel-exact mask + runnable coronary tree) — OR run instant **`Local Offline Auto-Segment`** with zero upload |
| **13 Real Annotated Human Coronary Cases** | Extracted from **3D Slicer `CTA-cardio`** (BSD), **ImageCAS-X v3** (CC BY 4.0) & **SimVascular VMR** (Stanford/NIH) in native DICOM LPS mm — including Anterior STEMI, Full 3D CT Mid-LAD, Calcific 270° Mid-LAD, Inferior RCA STEMI, LAD/D1 Bifurcation, Left-Dom Borderline LCx Deferral, Left-Dom LM Trifurcation, Co-Dom Multi-Vessel LAD, Calcific Mid-RCA CTO, Shepherd's Crook RCA, Post-CABG SVG + LIMA, Adult Kawasaki 20.2 mm Giant Aneurysm, and Normal 24-Branch Full-Aorta CT |
| **WebGL2 Real Human CT DRR, GE Mac-Lab, IVUS/OCT & StentBoost** | 96-step polychromatic `TEXTURE_3D` ray-marching of genuine human thoracic CT, `7.5 f/s` Fluoro (w/ Last Image Hold) & `15 f/s` Cine, live `25 mm/s` `Lead II ECG` / `Ao` / `Pd` / `iFR` / `FFR`, **`40 MHz HD-IVUS`**, **`1310 nm FD-OCT`**, **`3×` *StentBoost Live***, **Fellowship Blind Exam Mode**, and **Case Results** with **`18×9` ALARA Skin-Dose Heatmap** |

---

## Local Development, Cloud Run Backend & Verification

```bash
npm install
npm run dev      # Simulator at http://127.0.0.1:5174/ and Manual at /docs/
npm test         # 38 unit & integration tests across 4 suites (incl. cardiacCoach.test.ts)
npm run build    # Production bundle (dist/ + dist/docs/ + dist/ct-volumes/)
```

Serverless GPU auto-segmentation microservice source: [`backend/ct-segmenter/`](backend/ct-segmenter/) (`Dockerfile`, `cloudbuild.yaml`, `app.py`, `pipeline.py`, `download_weights.py`).

---

## Real Open-Access Datasets, AI Models & Research Docs

- **TotalSegmentator v2 (Task 293, Cardiac & Great Vessels)** — Wasserthal et al., *Radiology: Artificial Intelligence*, 2023 — [Apache 2.0 License](https://github.com/wasserth/TotalSegmentator)
- **ImageCAS Coronary nnU-Net (`mhyu222/coronary-segmentation-nnunet-umamba`)** — [MIT License](https://github.com/mhyu222/coronary-segmentation-nnunet-umamba)
- **3D Slicer `CTA-cardio` & `CT-chest`** — 3D Slicer Sample Data (BSD-style Open License)
- **ImageCAS-X v3** (Bransby et al., DTU Compute / Rigshospitalet, 2026) — [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) · DOI `10.5281/zenodo.23894668`
- **SimVascular Vascular Model Repository (VMR)** (Wilson, Ortiz & Johnson, Stanford / NIH R01LM013120) — VMR Open Research & Development License
- **ARCADE** (Popov et al., *Scientific Data*, 2024) — [CC0 1.0 Public Domain](https://creativecommons.org/publicdomain/zero/1.0/) · DOI `10.5281/zenodo.10390295`
- [`docs/RESEARCH_CT_AUTO_SEGMENTATION.md`](docs/RESEARCH_CT_AUTO_SEGMENTATION.md) · [`docs/REAL_CORONARY_DATASETS_INVENTORY.md`](docs/REAL_CORONARY_DATASETS_INVENTORY.md) · [`docs/SPEC_REAL_CASES_AND_REHEARSAL.md`](docs/SPEC_REAL_CASES_AND_REHEARSAL.md) · [`docs/RESEARCH_COMPETITORS_UX.md`](docs/RESEARCH_COMPETITORS_UX.md) · [`docs/RESEARCH_CARDIAC_PHYSICS.md`](docs/RESEARCH_CARDIAC_PHYSICS.md)

> **Disclaimer:** CoroVIST is a physics-based educational and procedural rehearsal simulator and is not a certified medical device. Do not upload un-anonymized patient Protected Health Information (PHI) to cloud inference endpoints.
