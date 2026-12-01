# CoroVIST — Cardiac Cath Lab Angiography, Physiology & PCI Simulator

Medical-grade, browser-based **interventional cardiology cath lab simulator** powered by **WebGL2 4D beating thoracic cineangiography**, **real-time GE Mac-Lab hemodynamics (`ECG`, `Ao`, `Pd`, `iFR`, `FFR`)**, **`40 MHz HD-IVUS` & `1310 nm FD-OCT`**, ***StentBoost Live***, a tactile **`0–22 ATM` Indeflator**, and a smooth **Fresnel glass 3D Beating Heart**.

![CoroVIST Cardiac Cath Lab showing native 15 fps WebGL2 beating thoracic cineangiography, GE Mac-Lab strip, and smooth Fresnel glass 3D Beating Heart](public/docs/screenshots/02-cath-lab-cine-maclab.png)

---

## Live App & Public User Manual

- **Live Cardiac Cath Lab Simulator:** [**https://biglasagne.github.io/corovist-cath-lab-sim/**](https://biglasagne.github.io/corovist-cath-lab-sim/)
- **Interactive Illustrated User Manual (Web):** [**https://biglasagne.github.io/corovist-cath-lab-sim/docs/**](https://biglasagne.github.io/corovist-cath-lab-sim/docs/)
- **In-Repo User Manual (Markdown):** [**`docs/USER_MANUAL.md`**](docs/USER_MANUAL.md)

---

## Key Capabilities

| Pillar | Capabilities |
| :--- | :--- |
| **5 ACC / SCAI Clinical Cases** | Anterior STEMI (Proximal LAD 100%, `TIMI 0`), Calcific `270°` Mid-LAD (`FFR 0.63`), Inferior STEMI (Mid-RCA 98%, `12.5 mm` C-loop swing), Medina `1,1,1` LAD/D1 Bifurcation, and Borderline `58%` LCx/OM1 Physiology Deferral (`FFR 0.86` → OMT) |
| **WebGL2 4D Beating Thoracic Cine & DCR** | Native unsubtracted `7.5 f/s` Fluoro (with true hospital **Last Image Hold**) & `15 f/s` Cine over beating LV shadow, curved 3D ribs, thoracic spine (LAO right / RAO left), breathing diaphragm (**Breath-Hold `H`**), seamless liquid-ink coronary contrast, 6 one-click working views (`Spider` → `AP Cran`), and ECG-gated **Dynamic Coronary Roadmap (DCR)** |
| **GE Mac-Lab Hemodynamics & Physiology** | Live `25 mm/s` scrolling `Lead II ECG` (acute STEMI ST↑ resolving post-PCI, PVCs, adenosine AV pause), `Ao` & `Pd` traces, shaded **iFR Wave-Free Period (`≤ 0.89`)**, Young–Tsai hyperemic **`FFR ≤ 0.80`** (`IC Adenosine`), and flashing **Ostial Damping / Ventricularization** alarms |
| **Intravascular Imaging & *StentBoost Live*** | Switchable **`40 MHz HD-IVUS`** (calcific acoustic shadow, MLA/RVD pullback), **`1310 nm FD-OCT`** (contrast blood flush, malapposed strut shadows), and **`3×` marker-locked *StentBoost Live*** exposing calcific under-expansion (`~74%`) before NC fracture (`99%`) |
| **Endoluminal 4D PCI Physics & Complications** | Zero-wall-escape 4D comoving `0.014″` J-tip wire + wall tenting, `6F EBU 3.5 / JL4 / JR4` ostial seating & kick-out, `0–22 ATM` Indeflator compliance + calcific dog-boning & NC calcium fracture, plus **Damping**, **Vasospasm (`IC NTG`)**, **STEMI No-Reflow (`IC Adenosine`)**, **Ellis III Perforation Tamponade**, and **Prolonged Ischemia** |
| **Assessment, ALARA & Audio** | Live 5-case **Auto Demo (`P`)**, **Fellowship Blind Exam Mode**, procedural WebAudio cath-lab soundscape, ACC/SCAI 7-benchmark Debrief with **`18×9` ALARA Thoracic Skin-Dose Heatmap**, **Export PDF**, and **DICOM-SR JSON** |

---

## Local Development & Verification

```bash
npm install
npm run dev      # Simulator at http://127.0.0.1:5174/ and Manual at /docs/
npm test         # 22 unit tests across 3 suites (anatomy/kinematics, PCI/hemo, thoracic WebGL)
npm run build    # Production bundle (dist/ + dist/docs/)
```

---

## Architecture & Clinical Research

- [`docs/RESEARCH_COMPETITORS_UX.md`](docs/RESEARCH_COMPETITORS_UX.md) — Benchmark analysis of Mentice VIST G7, Simbionix ANGIO Mentor, Philips Azurion, Siemens ARTIS icono, and GE Mac-Lab.
- [`docs/RESEARCH_CARDIAC_PHYSICS.md`](docs/RESEARCH_CARDIAC_PHYSICS.md) — Quantitative 4D epicardial kinematics (Shechter 2004/2006), Kim (2010) diastolic coronary flow, Young–Tsai (1973) `FFR`/`iFR`, Fujino (2018) calcium scoring, and IVUS/OCT imaging physics.

> **Disclaimer:** CoroVIST is a physics-based educational and training simulator and is not a certified medical device.
