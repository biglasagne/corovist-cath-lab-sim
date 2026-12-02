# CoroVIST — Cardiac Cath Lab Angiography, AI CT Segmentation & PCI Simulator

Medical-grade, browser-based **interventional cardiology cath lab simulator** powered by:
- **Voxel-Exact AI CT Segmentation Audit & Split CT + 3D View** — inspect the actual **TotalSegmentator v2 (Apache 2.0)** + **MIT ImageCAS nnU-Net** multi-class segmentation overlays (`Myocardium`, `Chambers`, `Aorta`, `Pulmonary`, `SVC/IVC`, `LCA`, `RCA`, `Calcification > 450 HU`) directly on Axial / Coronal / Sagittal Cardiac CTA MPR slices synchronized side-by-side with the live 3D model;
- **Genuine CT-Extracted 5-Part 3D Surface Meshes (`CT MESH`)** — authentic patient-specific 3D Heart, Blood Pool, Ascending/Descending Aorta, Pulmonary Trunk & Vena Cava surface meshes extracted from real human Cardiac CT scans via Marching Cubes with real physiological dimensions and Siemens *syngo.via*-style Fresnel glass shading;
- **Live Serverless NVIDIA L4 GPU Auto-Segmentation Microservice (GCP Cloud Run)** — upload any de-identified Cardiac CTA (`.nii.gz` / `.nii` / `.nrrd`) to run **TotalSegmentator Task 293 + MIT ImageCAS Coronary nnU-Net** on GPU (zero-retention ephemeral processing, scale-to-zero) OR run instant `<150 ms` **100% browser-local offline auto-segmentation**;
- **WebGL2 `TEXTURE_3D` Real Human CT DRR Engine**, **13 audited real human CT coronary anatomies**, **GE Mac-Lab hemodynamics (`ECG`, `Ao`, `Pd`, `iFR`, `FFR`)**, **`40 MHz HD-IVUS` & `1310 nm FD-OCT`**, ***StentBoost Live***, and a tactile **`0–22 ATM` Indeflator**.

![CoroVIST v4.0 Split CT + 3D Segmentation Audit showing Axial/Coronal/Sagittal Cardiac CTA with voxel-exact AI segmentation masks and contour outlines side-by-side with the genuine CT-extracted 5-part 3D heart and coronary tree](public/docs/screenshots/22-split-ct-seg-3d-mesh.png)

---

## Live App, Illustrated User Manual & Cloud Run GPU API

- **Live Cardiac Cath Lab Simulator:** [**https://biglasagne.github.io/corovist-cath-lab-sim/**](https://biglasagne.github.io/corovist-cath-lab-sim/)
- **Interactive Illustrated User Manual (Web, 22 screenshots):** [**https://biglasagne.github.io/corovist-cath-lab-sim/docs/**](https://biglasagne.github.io/corovist-cath-lab-sim/docs/)
- **Live Cloud Run NVIDIA L4 AI Auto-Segmentation API (`loztop`, `europe-west4`, scale-to-zero):** [`https://corovist-ct-segmenter-525803378391.europe-west4.run.app/health`](https://corovist-ct-segmenter-525803378391.europe-west4.run.app/health)
- **In-Repo User Manual (Markdown):** [**`docs/USER_MANUAL.md`**](docs/USER_MANUAL.md)
- **Automatic Cardiac CT → 3D Simulation Architecture Research:** [**`docs/RESEARCH_CT_AUTO_SEGMENTATION.md`**](docs/RESEARCH_CT_AUTO_SEGMENTATION.md)

---

## Key Capabilities

| Pillar | Capabilities |
| :--- | :--- |
| **Voxel-Exact CT Segmentation Audit & `Split: CT + 3D`** | Inspect the exact AI segmentation behind the 3D model on Axial, Coronal & Sagittal Cardiac CTA slices: `Seg Mask` toggle, `Opacity` slider, 8 clickable structure chips (`Myo`, `Chambers`, `Aorta`, `Pulm`, `SVC/IVC`, `LCA`, `RCA`, `Ca²⁺`), 1 px contour outlines, glowing coronary centerline intersection rings, and synchronized 3D MPR slice frames in `Split: CT + 3D` mode |
| **Genuine CT-Extracted 5-Part 3D Heart & Aorta Meshes** | Real human CT Marching Cubes meshes (`heart`, `bloodPool`, `aorta`, `pulmonary`, `venaCava`) extracted from *3D Slicer CTA-cardio*, *VMR-0066*, and *VMR-0076* in native DICOM LPS mm with automatic outward-normal signed-volume verification (`CT MESH`), Fresnel glass translucency, and 4D cardiac cycle contraction |
| **Dual Auto-Segmentation (`Cloud AI` + `100% Local`)** | Inside **Practice Your Upcoming Case**, click **`Cloud AI Auto-Segment`** to run **TotalSegmentator Task 293 + MIT ImageCAS Coronary nnU-Net** on our serverless GCP Cloud Run **NVIDIA L4 GPU** (ephemeral zero-retention processing → returns 3D meshes, voxel-exact mask & runnable coronary graph) — OR click **`Local Auto-Segment`** for instant `<150 ms` 100% browser-local segmentation with zero upload |
| **13 Real Annotated Human Coronary Cases** | Extracted from peer-reviewed open-access **3D Slicer CTA-cardio** (BSD), **ImageCAS-X v3** (CC BY 4.0, DTU/Rigshospitalet) & **SimVascular VMR** (Stanford/NIH) cardiac CT datasets in native DICOM LPS mm — including **3 full-volume paired Real 3D CT + AI Segmentation + 5-Part 3D Mesh cases** (`CTA-001`, `VMR-0076` Post-CABG SVG + LIMA, `VMR-0066` Normal 24-Branch Full Aorta) plus Adult Kawasaki 20.2 mm Giant Aneurysm, STEMI, Medina `1,1,1`, Calcific 270° LAD, Left-Dom LM Trifurcation, Calcific RCA CTO, and Shepherd's Crook RCA |
| **WebGL2 Real Human CT DRR & Cath Lab Suite** | 96-step polychromatic `TEXTURE_3D` ray-marching of genuine human thoracic CT ribs, spine, lungs & diaphragm (`REAL CT`), `7.5 f/s` Fluoro (w/ Last Image Hold) & `15 f/s` Cine, C2-smooth real aortic-arch 6F guide catheters, monochrome `0.014″` guidewire, 6 working views, and ECG-gated **Dynamic Coronary Roadmap (DCR)** |
| **GE Mac-Lab, IVUS/OCT, StentBoost & PCI** | Live `25 mm/s` `Lead II ECG`, `Ao` & `Pd` traces, shaded **iFR (`≤ 0.89`)** & Young–Tsai hyperemic **`FFR ≤ 0.80`**, **`40 MHz HD-IVUS`**, **`1310 nm FD-OCT`**, **`3×` *StentBoost Live***, `0–22 ATM` Indeflator with calcific dog-boning & NC calcium fracture, 5 cath-lab complications + rescues, **Fellowship Blind Exam Mode**, and ACC/SCAI Debrief with **`18×9` ALARA Skin-Dose Heatmap** |

---

## Local Development, Cloud Run Backend & Verification

```bash
npm install
npm run dev      # Simulator at http://127.0.0.1:5174/ and Manual at /docs/
npm test         # 33 unit & integration tests across 3 suites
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
