# Vasa — Cardiac Cath Lab Simulator

A calm, Nordic, cardiology-first **cardiac cath lab simulator** built for interventional cardiology trainees, fellows, and first-time users — powered by **13 real anonymized human cardiac CT anatomies**, **voxel-exact TotalSegmentator v2 + MIT nnU-Net AI segmentation overlays**, **genuine CT-extracted 5-part 3D heart meshes**, a **live serverless GCP Cloud Run NVIDIA L4 auto-segmentation pipeline**, **WebGL2 Real Human CT DRR**, live **Cardiology Coach guidance**, **GE Mac-Lab `ECG / Ao / Pd / iFR / FFR`**, **`40 MHz HD-IVUS` & `1310 nm FD-OCT`**, and ***StentBoost Live***.

![Vasa Ice Case Briefing showing Vasa Nordic design, grouped Start here case list, real CT-extracted 3D heart mesh, and plain-English patient and cath-lab plan](public/media/screenshots/vasa_01_briefing_ice.png)

---

## Live App, Illustrated Operator Manual & 90-Second Walkthrough

- **Live Cardiac Cath Lab Simulator:** [**https://biglasagne.github.io/vasa/**](https://biglasagne.github.io/vasa/)
- **Illustrated Vasa Operator Manual (Web + Embedded 90s Video):** [**https://biglasagne.github.io/vasa/docs/**](https://biglasagne.github.io/vasa/docs/)
- **90-Second Real-World Workflow Video (MP4, 1280×800):** [**Watch MP4 directly**](https://biglasagne.github.io/vasa/media/vasa-cath-lab-walkthrough.mp4) · [**In-repo file (`public/media/vasa-cath-lab-walkthrough.mp4`)**](public/media/vasa-cath-lab-walkthrough.mp4)
- **Live Serverless GPU CT Auto-Segmentation API (`loztop`, NVIDIA L4, scale-to-zero):** [`https://corovist-ct-segmenter-525803378391.europe-west4.run.app/health`](https://corovist-ct-segmenter-525803378391.europe-west4.run.app/health)
- **Brand Rules & SVG Assets:** [`docs/branding/VASA_BRAND.md`](docs/branding/VASA_BRAND.md) · [`public/brand/`](public/brand/)
- **In-Repo Manual (Markdown):** [`docs/USER_MANUAL.md`](docs/USER_MANUAL.md)

### Watch the 90-Second Real-World Workflow Walkthrough

[![Watch the 90-second Vasa Cardiac Cath Lab Simulator walkthrough](public/media/vasa-walkthrough-poster.png)](https://biglasagne.github.io/vasa/media/vasa-cath-lab-walkthrough.mp4)

*Click the preview above to watch the 90-second real-world CT-to-PCI walkthrough (`1280×800`, H.264 MP4), or watch it inline inside the [Vasa Operator Manual](https://biglasagne.github.io/vasa/docs/#walkthrough-video).*

---

## Visual Tour

| Vasa Ice — Split CT & AI Segmentation Audit | Vasa Ice — Live Real-CT Cine & Coach Bar |
| :---: | :---: |
| ![Vasa Split CT + 3D AI Segmentation Audit](public/media/screenshots/vasa_02_ct_seg_audit_ice.png) | ![Vasa Ice Cath Lab Live Cine and 3-Group Dock](public/media/screenshots/vasa_03_cath_lab_ice.png) |

| Vasa Midnight — Dark Cath Lab & HD-IVUS | Vasa Debrief — 7 ACC/SCAI Benchmarks |
| :---: | :---: |
| ![Vasa Midnight Dark Cath Lab with 40 MHz HD-IVUS](public/media/screenshots/vasa_04_cath_lab_midnight.png) | ![Vasa Debrief Case Results Scorecard](public/media/screenshots/vasa_07_debrief_results_ice.png) |

---

## Key Capabilities

| Pillar | Capabilities |
| :--- | :--- |
| **Vasa Nordic Design & Plain-English Coaching** | Serene **Vasa Ice** (light default), **Vasa Midnight** (dark cath lab), and **Vasa Graphite** themes in `Outfit` + `Geist Mono`; plain-English **Vasa Cases** briefing (`Start here` pathway, 2 calm briefing cards); deterministic **Cardiology Coach Bar** guiding STEMI PCI, calcific NC post-dilatation, safe OMT deferral (`FFR > 0.80`), and 1-click emergency rescues; decluttered **3-Group Dock** with machined J-tip wire dial; slide-over **`Vasa Controls`** drawer; searchable **22-term Cardiology Glossary (`?`)** |
| **Voxel-Exact CT Segmentation Audit & Real 5-Part 3D Meshes** | Inspect **TotalSegmentator v2 (Task 293, Apache 2.0) + MIT ImageCAS Coronary nnU-Net** overlays (`Myo`, `Chambers`, `Aorta`, `Pulm`, `SVC/IVC`, `LCA`, `RCA`, `Ca²⁺`) on Axial/Coronal/Sagittal real human Cardiac CTA slices side-by-side (`Split: CT + 3D`) with genuine CT-extracted 5-part 3D heart & great-vessel meshes (`CT MESH`) |
| **Automatic Uploaded CT → 3D Simulation (`Cloud AI L4` + `Local`)** | Click **`+ Import or build a case…`** to upload any de-identified Cardiac CTA (`.nii.gz`/`.nii`/`.nrrd`/`.dcm`), 3D centerline/mesh (`.vtp`/`.vtk`/`.stl`/`.obj`), or 2D angiogram (`.png`/`.jpg`): run **Cloud AI Auto-Segment (GPU)** on serverless Cloud Run NVIDIA L4 (zero retention) OR instant **100% Local Offline Auto-Segment** with zero upload |
| **13 Real Annotated Human Coronary Cases** | Extracted from **3D Slicer `CTA-cardio`** (BSD), **ImageCAS-X v3** (CC BY 4.0) & **SimVascular VMR** (Stanford/NIH) in native DICOM LPS mm — including Anterior STEMI, Full 3D CT Mid-LAD, Calcific 270° Mid-LAD, Inferior RCA STEMI, LAD/D1 Bifurcation, Left-Dom Borderline LCx Deferral, Left-Dom LM Trifurcation, Co-Dom Multi-Vessel LAD, Calcific Mid-RCA CTO, Shepherd's Crook RCA, Post-CABG SVG + LIMA, Adult Kawasaki 20.2 mm Giant Aneurysm, and Normal 24-Branch Full-Aorta CT |
| **WebGL2 Real Human CT DRR, GE Mac-Lab, IVUS/OCT & StentBoost** | 96-step polychromatic `TEXTURE_3D` ray-marching of genuine human thoracic CT, `7.5 fps` Fluoro (w/ Last Image Hold) & `15 fps` Cine, live `25 mm/s` `Lead II ECG` / `Ao` / `Pd` / `iFR` / `FFR`, **`40 MHz HD-IVUS`**, **`1310 nm FD-OCT`**, **`3×` *StentBoost Live***, **`Vasa Exam`** blind timed mode, and **`Vasa Debrief`** with **`18×9` ALARA Skin-Dose Map** |

---

## Local Development, Cloud Run Backend & Tests

```bash
npm install
npm run dev      # Vasa at http://127.0.0.1:5174/ and Operator Manual at /docs/
npm test         # 38 unit & integration tests across 4 suites
npm run build    # Production bundle (dist/ + dist/docs/ + dist/media/ + dist/ct-volumes/)
```

Serverless GPU auto-segmentation microservice source: [`backend/ct-segmenter/`](backend/ct-segmenter/) (`Dockerfile`, `cloudbuild.yaml`, `app.py`, `pipeline.py`, `download_weights.py`).

---

## Open-Access Datasets, AI Models & Research Docs

- **TotalSegmentator v2 (Task 293, Cardiac & Great Vessels)** — Wasserthal et al., *Radiology: Artificial Intelligence*, 2023 — [Apache 2.0 License](https://github.com/wasserth/TotalSegmentator)
- **ImageCAS Coronary nnU-Net (`mhyu222/coronary-segmentation-nnunet-umamba`)** — [MIT License](https://github.com/mhyu222/coronary-segmentation-nnunet-umamba)
- **3D Slicer `CTA-cardio` & `CT-chest`** — 3D Slicer Sample Data (BSD-style Open License)
- **ImageCAS-X v3** (Bransby et al., DTU Compute / Rigshospitalet, 2026) — [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) · DOI `10.5281/zenodo.23894668`
- **SimVascular Vascular Model Repository (VMR)** (Wilson, Ortiz & Johnson, Stanford / NIH R01LM013120) — VMR Open Research & Development License
- **ARCADE** (Popov et al., *Scientific Data*, 2024) — [CC0 1.0 Public Domain](https://creativecommons.org/publicdomain/zero/1.0/) · DOI `10.5281/zenodo.10390295`
- [`docs/branding/VASA_BRAND.md`](docs/branding/VASA_BRAND.md) · [`docs/RESEARCH_CT_AUTO_SEGMENTATION.md`](docs/RESEARCH_CT_AUTO_SEGMENTATION.md) · [`docs/REAL_CORONARY_DATASETS_INVENTORY.md`](docs/REAL_CORONARY_DATASETS_INVENTORY.md)

> **For training only — not for clinical use.** Vasa is a physics-based educational and procedural rehearsal simulator and is not a certified medical device. Do not upload un-anonymized patient Protected Health Information (PHI) to cloud inference endpoints.
