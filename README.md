# CoroVIST — Cardiac Cath Lab Angiography, Physiology & PCI Simulator

Medical-grade, browser-based **interventional cardiology cath lab simulator** powered by a **WebGL2 `TEXTURE_3D` Real Human CT DRR engine** (*3D Slicer CT-chest*), **13 audited real human CT coronary anatomies** (including **3 genuine full-volume Cardiac CTA 3-plane MPR cases** from *3D Slicer CTA-cardio* and *SimVascular VMR* alongside *ImageCAS-X v3* CC BY 4.0), a **sculpted translucent 4-chamber beating heart + real aortic arch**, **100% browser-local Upcoming Case Rehearsal** (`.vtp`/`.vtk`/`.stl`/`.obj`, `.nii.gz`/`.dcm` 3-plane Cardiac CTA MPR tracer, 2D angiogram 6F QCA caliper unprojector, and 60-Second Case Builder), **real-time GE Mac-Lab hemodynamics (`ECG`, `Ao`, `Pd`, `iFR`, `FFR`)**, **`40 MHz HD-IVUS` & `1310 nm FD-OCT`**, ***StentBoost Live***, and a tactile **`0–22 ATM` Indeflator**.

![CoroVIST v3.0 Cath Lab showing WebGL2 Real Human CT 3D-Texture DRR, C2-smooth real aortic-arch 6F guide catheter, photographic monochrome wire, liquid-ink cine coronaries, docked GE Mac-Lab strip, and sculpted 4-chamber 3D heart](public/docs/screenshots/02-cath-lab-cine-maclab.png)

---

## Live App & Public User Manual

- **Live Cardiac Cath Lab Simulator:** [**https://biglasagne.github.io/corovist-cath-lab-sim/**](https://biglasagne.github.io/corovist-cath-lab-sim/)
- **Interactive Illustrated User Manual (Web, 20 screenshots):** [**https://biglasagne.github.io/corovist-cath-lab-sim/docs/**](https://biglasagne.github.io/corovist-cath-lab-sim/docs/)
- **In-Repo User Manual (Markdown):** [**`docs/USER_MANUAL.md`**](docs/USER_MANUAL.md)

---

## Key Capabilities

| Pillar | Capabilities |
| :--- | :--- |
| **12 Real Annotated Human Coronary Cases** | Extracted from peer-reviewed open-access **ImageCAS-X v3** (CC BY 4.0, DTU/Rigshospitalet) & **SimVascular VMR** (Stanford/NIH) cardiac CT datasets in native DICOM LPS mm: Anterior STEMI (`ICX-001`), Calcific 270° Mid-LAD (`ICX-003`), Dominant RCA STEMI (`ICX-025`), Medina `1,1,1` LAD/D1 (`ICX-016`), Left-Dom Borderline LCx Deferral (`ICX-326`), Left-Dom LM Trifurcation (`ICX-668`), Co-Dom Multi-Vessel LAD (`ICX-043`), Calcific Mid-RCA `J-CTO 3` (`ICX-056`), Shepherd's Crook RCA (`ICX-007`), **Post-CABG SVG + Patent LIMA** (`VMR-0076`), **Adult Kawasaki 20.2 mm Giant Aneurysm** (`VMR-0074`), and **Normal Full-Aorta 24-Branch CT** (`VMR-0066`) |
| **SCCT 18-Segment Labels & Clinical Scores** | Every vessel carries canonical **AHA/SCCT 1–18 segment codes**, dominance-adjusted **SYNTAX I** breakdowns, **Fujino OCT calcium scores (`0–4`)**, **J-CTO (`0–5`)**, **ACC/AHA class**, **QCA proximal/distal landing zones**, glowing 3D LZ rings, zero-overlap 4D Callout Pins (auto-hidden in Blind Exam Mode), and **Mehran `3× eGFR` renal contrast ceilings** |
| **Practice Your Upcoming Case (`100% Local`)** | Rehearse tomorrow's specific patient with **zero PHI upload**: import **3D meshes/centerlines** (`.vtp/.vtk/.stl/.obj` w/ auto `cm→mm` & `RAS→LPS`), **Cardiac CTA volumes** (`.nii/.nii.gz/.dcm` 3-plane MPR + coronary vesselness `Auto-Seed High-HU`), **2D diagnostic angiograms** (`.png/.jpg/.dcm` w/ 5F/6F/7F QCA caliper + 3D epicardial unprojection), or build in 60 seconds from **7 real human anatomy templates** (+ `Clone & Modify`, `localStorage` schedule, & `.corovist.json` sharing) |
| **WebGL2 4D Beating Thoracic Cine & DCR** | Native unsubtracted `7.5 f/s` Fluoro (with true hospital **Last Image Hold**) & `15 f/s` Cine over beating LV shadow, curved 3D ribs, thoracic spine, breathing diaphragm (**Breath-Hold `H`**), tapered liquid-ink contrast (smooth even across 20 mm giant aneurysms & SVG grafts), 6 working views, and ECG-gated **Dynamic Coronary Roadmap (DCR)** |
| **GE Mac-Lab, IVUS/OCT, StentBoost & PCI** | Live `25 mm/s` `Lead II ECG`, `Ao` & `Pd` traces, shaded **iFR (`≤ 0.89`)** & Young–Tsai hyperemic **`FFR ≤ 0.80`**, **`40 MHz HD-IVUS`**, **`1310 nm FD-OCT`**, **`3×` *StentBoost Live***, `0–22 ATM` Indeflator with calcific dog-boning & NC calcium fracture, `6F EBU 3.5 / JL4 / JR4 / AL1 / LIMA` guide mechanics, and 5 cath-lab complications + rescues |
| **Assessment, ALARA & Audio** | Live **Auto Demo (`P`)** verified across all 12 real cases + imported cases, **Fellowship Blind Exam Mode**, procedural WebAudio soundscape, ACC/SCAI Debrief with **`18×9` ALARA Thoracic Skin-Dose Heatmap**, **Export PDF**, and **DICOM-SR JSON** |

---

## Local Development & Verification

```bash
npm install
npm run dev      # Simulator at http://127.0.0.1:5174/ and Manual at /docs/
npm test         # 28 unit & integration tests across 3 suites
npm run build    # Production bundle (dist/ + dist/docs/ + dist/sample-imports/)
```

---

## Real Open-Access Dataset Attribution & Research Docs

- **ImageCAS-X v3** (Bransby et al., DTU Compute / Rigshospitalet, 2026) — [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) · DOI `10.5281/zenodo.23894668`
- **SimVascular Vascular Model Repository (VMR)** (Wilson, Ortiz & Johnson, Stanford / NIH R01LM013120) — VMR Open Research & Development License
- **ARCADE** (Popov et al., *Scientific Data*, 2024) — [CC0 1.0 Public Domain](https://creativecommons.org/publicdomain/zero/1.0/) · DOI `10.5281/zenodo.10390295`
- [`docs/REAL_CORONARY_DATASETS_INVENTORY.md`](docs/REAL_CORONARY_DATASETS_INVENTORY.md) · [`docs/SPEC_REAL_CASES_AND_REHEARSAL.md`](docs/SPEC_REAL_CASES_AND_REHEARSAL.md) · [`docs/RESEARCH_COMPETITORS_UX.md`](docs/RESEARCH_COMPETITORS_UX.md) · [`docs/RESEARCH_CARDIAC_PHYSICS.md`](docs/RESEARCH_CARDIAC_PHYSICS.md)

> **Disclaimer:** CoroVIST is a physics-based educational and procedural rehearsal simulator and is not a certified medical device.
