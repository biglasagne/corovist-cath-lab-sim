# CoroVIST — Commercial Cardiac Cath Simulator Teardown, Hospital Console Physics & Clinical UX Blueprint

**Document Role**: Phase 1 Competitor Analysis, Real Cath Lab Imaging Specification & UI/UX Architecture for `CoroVIST`  
**Target Directory**: `/home/lorenz/.gemini/antigravity/scratch/corovist-cath-lab-sim`  
**Reference Platforms**: Mentice VIST® G7 / VIST® Lab · Surgical Science Simbionix ANGIO Mentor · CAE CathLabVR · Vascular Simulations · Philips Azurion (*Dynamic Coronary Roadmap*, *StentBoost Live*, *SyncVision*) · Siemens Healthineers ARTIS icono (*CLEARstent Live*, *CAREguard*) · GE Mac-Lab / Siemens Sensis  
**Target Viewports**: `1440×900` (primary workstation) and `1280×800` (compact laptop/fellowship screen) — zero scroll, zero clip  

---

## Executive Summary

Cardiac catheterization and percutaneous coronary intervention (PCI) differ fundamentally from neuro-interventional stroke thrombectomy in **imaging physics, hemodynamics, device cadence, and cognitive load**:

1. **No Subtraction — Native 15 fps Beating Cineangiography**: Because the heart contracts `60–100+` times/minute and the diaphragm oscillates `6–10 mm` with every breath, cardiac cath labs NEVER use neuro-style DSA masks. Operators work on **native `7.5 fps` low-dose fluoroscopy** and **native `15 fps` high-contrast cine runs** over a moving left-ventricular silhouette, sweeping rib cage, thoracic spine, and rising/falling hemidiaphragm.
2. **Hemodynamics & Physiology Are Co-Equal With Imaging**: In the cardiac cath lab, the **GE Mac-Lab / Siemens Sensis** waveform monitor (`Lead II ECG` + `Ao` aortic root pressure + `Pd` distal pressure wire) is watched **continuously** — before every single contrast injection (to catch **ostial pressure damping** or **ventricularization** before dissecting the Left Main or inducing VF!), during lesion sizing (**iFR** wave-free period `≤ 0.89`, hyperemic **FFR** `≤ 0.80`), and throughout STEMI reperfusion (watching ST-elevation resolve and catching balloon ischemia/PVCs or no-reflow).
3. **Signature Hospital PCI Modalities Beat Generic Fluoroscopy**: Modern interventional cardiologists rely daily on **Philips Dynamic Coronary Roadmap (DCR)** (ECG-gated motion-compensated vessel overlay moving with the heartbeat), **StentBoost Live / Siemens CLEARstent Live** (balloon-marker-registered motion-compensated stent enhancement exposing calcific under-expansion!), and **IVUS / OCT cross-sectional imaging** (measuring MLA, calcium arc, and strut apposition).
4. **Beating `$100k–$200k` Simulators on Effortless UX**: Commercial platforms (Mentice VIST G7, Simbionix ANGIO Mentor, CAE CathLabVR) suffer from steep capital/maintenance cost, multi-level nested menus to pick devices/views, mouse-clumsy C-arm positioning, and rigid scripted complications. **CoroVIST** brings their **top 8 beloved clinical capabilities** directly into a zero-install, 60 FPS WebGL2 browser experience wrapped in a **calm, 2-stage hospital console** (`1 Case & Pre-Op` → `2 Cath Lab`) with **1-click standard coronary working views**, a **live GE Mac-Lab hemodynamic strip**, a **tactile 0–22 ATM Indeflator + Cath-Lab Drug Rack**, and a **switchable `3D Heart | IVUS / OCT | StentBoost Live` auxiliary pane**.

---

## 1. Commercial Cardiac Cath Simulator Competitor Teardown

### 1.1 Side-by-Side Competitor Feature Matrix

| Capability / Dimension | Mentice VIST® G7 / VIST® Lab | Surgical Science Simbionix ANGIO Mentor | CAE CathLabVR | Vascular Simulations (Physical Flow Loops) | **CoroVIST Target Positioning** |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Typical Cost** | `$90k–$180k+` + annual module licenses | `$85k–$170k+` + MentorLearn Cloud | `$65k–$130k+` (+ HoloLens 2 AR) | `$15k–$45k` per silicone rig + real C-arm required | **`$0` browser app** (+ optional `~$138` WebSerial DIY rig + `$18` USB foot pedal) |
| **Coronary Modules** | Essentials, Intermediate, Advanced PCI, EBC Bifurcation (POT/TAP/Culotte/DK-Crush), CTO, STEMI, Post-TAVI | Basic & Complex PCI, Acute MI, Transradial, Bifurcation, CTO, Structural | Basic/Advanced PCI (procedural lesion generator) | Fixed 3D-printed anatomy per silicone vessel insert | **5 ACC/SCAI Core Cases** (Ant STEMI prox-LAD, Calcific mid-LAD FFR, Inf STEMI mid-RCA, Medina 1,1,1 LAD/D1, Borderline LCx/OM1) |
| **Simultaneous Devices** | Up to **5 devices** (VIST G7+ dual-wire bifurcation) | Multi-device coaxial (guide + wire + balloon/stent/IVUS) | Standard coaxial PCI stack | Real clinical catheters/wires | Full coaxial PCI stack (**Guide + Wire + Pressure Wire + Pre-Dil / DES / NC Balloon + IVUS/OCT**) |
| **Coronary Physiology (`FFR`/`iFR`)** | Full FFR, iFR, RFR with adenosine hyperemia & pullback | FFR/iFR measurement & hyperemia workflows | Basic FFR module | Pressure transducers possible | **Real-time Mac-Lab `Ao`/`Pd`**, equalization, **iFR wave-free period**, **IC Adenosine hyperemic FFR**, & ostial **damping/ventricularization** |
| **Intravascular Imaging (`IVUS`/`OCT`)** | Simulated IVUS & OCT pullback runs (plaque, calcium, malapposition) | Simulated IVUS/OCT imaging modules | Limited / optional add-on | Real clinical IVUS/OCT probe | **Live switchable `IVUS (40 MHz) / OCT`** cross-section with calcium acoustic shadowing vs. crisp OCT borders, MLA `mm²`, & strut apposition |
| **Stent Enhancement (`StentBoost`)** | Basic stent zoom/cine | StentBoost simulation in Complex PCI | Standard cine only | Real hospital fluoroscope | **Live `StentBoost Live / CLEARstent`** balloon-marker-stabilized view clearly revealing calcific stent waist before NC post-dil! |
| **Complications & Live Crisis** | Proctor iPad-triggered or threshold complications | Industry-leading branching complications (perf, dissection, no-reflow, arrhythmias) | Time-stamped complications log & vitals drop | Physical damage ruins silicone cartridge | **Physics-triggered live emergencies** (Damping/Ventricularization, Vasospasm → IC Nitro, No-Reflow → IC Adenosine, Ellis II/III Perf → Tamponade, Prolonged Balloon Ischemia) |
| **Cardiac Motion & Imaging** | Real-time beating fluoroscopy & 15 fps cine | Realistic fluoro/cine with thoracic anatomy & contrast washout | Fluoro/cine + HoloLens 3D | Real X-ray fluoroscopy (carries radiation!) | **4D beating + breathing GPU Thoracic DRR + 15 fps Cine** + **Philips Dynamic Coronary Roadmap** + **TIMI 0–3 / MBG 0–3** |
| **Debrief & Metrics** | Fluoro time, contrast, force, cloud video replay | Detailed automated proficiency scorecards + MentorLearn | Automated procedure scorecard | Manual faculty observation only | **Instant clinical scorecard**: Door-to-Balloon, TIMI/MBG, final MSA `%`, FFR gain, Fluoro/Cine DAP, Contrast mL, Damping/Trauma safety log |

### 1.2 Top 8 Features Interventional Cardiologists Love Most (From Literature & SCAI Fellow Surveys)

1. **Authentic Guide Catheter Ostial Seating & Backup Support**: Feeling the difference between seating an **EBU 3.5 / JL4** into the Left Main vs. rotating a **JR4** clockwise into the RCA — and seeing **catheter disengagement ("kick-out")** when pushing a stiff stent across a calcified lesion without proper guide support.
2. **Real-Time Live `Ao` Pressure Damping & Ventricularization Warnings**: Nothing separates novice fellows from safe operators faster than habitually glancing at the red **`Ao`** waveform *before every puff of contrast* to verify no ostial wedging or ventricularization.
3. **Physiology-Guided PCI (`iFR` / `FFR` + Adenosine Hyperemia)**: Crossing a borderline 60% stenosis, equalizing `Pd/Pa = 1.00`, reading resting `iFR` in the diastolic wave-free period, giving **IC Adenosine** (watching transient HR pause + hyperemic `Pd` drop to `FFR = 0.64`), and re-checking post-stent `FFR ≥ 0.90`.
4. **High-Pressure Indeflator Mechanics & Calcific Dog-Boning / NC Post-Dilatation**: Watching a semi-compliant balloon or DES develop a classic **calcific hourglass waist** at nominal `10 ATM`, confirming stent under-expansion (`MSA < 80%`) on **IVUS/OCT** and **StentBoost Live**, then swapping to an **NC balloon at `18 ATM`** to crack the waist cleanly!
5. **High-Stakes Complication Rescue Under Live ECG/Hemodynamic Stress**: Experiencing acute **No-Reflow** (`TIMI 3 → 1`, persistent ST elevation → rescue with **IC Adenosine/Nitroprusside**), **Coronary Vasospasm** (rescue with **IC Nitroglycerin 200 µg**), or **Ellis III Perforation** from over-inflating past RBP (pulsatile pericardial contrast jet + dropping BP → immediate prolonged balloon tamponade!).
6. **1-Click Standard Coronary Angio Projections + Spatial 3D Understanding**: Practicing how **Spider (`LAO 45° CAUD 30°`)**, **RAO Cranial**, **LAO Cranial**, and **RAO Caudal** unwrap overlapping LAD/LCx/Diagonal/OM branches — with an optional 3D beating heart view to cement mental 3D-to-2D spatial mapping!
7. **Realistic Radiation & Contrast Stewardship (ALARA)**: Seeing steep **LAO Caudal (Spider)** spike DAP `3×` faster than AP views and learning to navigate on **`7.5 fps` Fluoro + Dynamic Coronary Roadmap** rather than holding down `15 fps` Cine.
8. **Zero-Risk Unlimited Repetition for Rare/Emergency Scenarios (STEMI & Bifurcations)**: Rehearsing primary PCI Door-to-Balloon cadence and side-branch protection without putting an unstable STEMI patient at risk.

### 1.3 Top 7 Competitor UX Frustrations — And How CoroVIST Decisively Beats Them

| Commercial Simulator Frustration (SCAI / Fellow Feedback) | How CoroVIST Solves It Cleanly |
| :--- | :--- |
| **1. `$100k–$200k` Capital Cost & Locked Lab Room** (zero home/call-room access; SCAI surveys cite "lack of protected lab time" as #1 barrier!) | Runs instantaneously in any modern Chrome/Edge/Safari browser (`$0`) with keyboard, mouse/trackpad, or optional `$138` WebSerial DIY hardware. |
| **2. Slow, Cluttered Nested Device Menus** (5–7 clicks through vendor catalogs just to swap from a `2.5 mm` pre-dil balloon to a `3.0 mm` DES or NC balloon!) | **Flat, context-aware Coaxial PCI Stack** right in Zone 1 — one click selects or swaps Guide, Wire, Pressure Wire, Pre-Dil Balloon, DES Stent, NC Balloon, or IVUS/OCT with sensible case-matched diameters pre-staged. |
| **3. Clumsy Mouse/Joystick C-Arm Positioning** (manually dragging two angle sliders to find Spider or RAO Cranial breaks flow mid-case!) | **1-Click Clinical Working View Presets** (`Spider`, `RAO Cran`, `LAO Cran`, `RAO Caud`, `LAO RCA`, `AP Cran`) inside a sleek C-Arm popover + direct drag-orbit on the cine monitor + instant preset hotkeys. |
| **4. Disconnected "Toy" Vitals Bar** (static digital HR/BP numbers instead of a real scrolling hemodynamic trace!) | **Authentic Docked GE Mac-Lab / Siemens Sensis Strip** scrolling smoothly at `25 mm/s` with true Lead II ECG (`#22c55e`), `Ao` (`#ef4444`), `Pd` (`#facc15`), shaded **iFR wave-free window**, and unmistakable damping/ventricularization morphology. |
| **5. Stent Struts Either Invisible or Cartoony Thick** (no realistic way to inspect stent expansion vs. calcium!) | Realistic hairline CoCr struts on live fluoro **paired with a 1-click `StentBoost Live` pane** (balloon-marker-stabilized high-contrast stent zoom) AND **live `IVUS / OCT` cross-section** showing exact MSA `%` and strut apposition! |
| **6. No Audio/Tactile Cath-Lab Presence** (silent clinical screens miss the urgency of STEMI ST elevation, PVCs, or Indeflator clicks!) | Subtle optional **WebAudio Cath-Lab Soundscape** (ECG tone synced to HR/SpO₂, low fluoro hum, 15 fps cine click cadence, Indeflator pressure ratchet ticks, and damping/hypotension tone). |
| **7. Wall-of-Numbers Debrief Without Clinical Insight** (raw spreadsheets without teaching *why* something went wrong!) | **Structured Attending Debrief Card** with clear clinical grades: **Final TIMI / MBG**, **Stent Expansion (MSA `%`)**, **Post-PCI FFR**, **Complications Avoided/Rescued**, **ALARA Dose & Contrast**, and 3 concise actionable coaching points. |

---

## 2. Real Hospital Cardiac Cath Lab Consoles & Signature Modalities

### 2.1 Philips Azurion & Siemens Healthineers ARTIS icono Coronary Suite Signatures

| Real Hospital Feature | Vendor System | How It Works Clinically | Exact CoroVIST Implementation Spec |
| :--- | :--- | :--- | :--- |
| **Dynamic Coronary Roadmap (DCR)** | Philips Azurion | Captures one diagnostic coronary cine cycle (`~1.5 s`), tracks ECG R-R cardiac phase & respiratory shift, and overlays a **translucent motion-compensated vessel tree** onto live `7.5 fps` fluoro — cutting contrast usage by **~28.8%** (*DCR4Contrast* trial). | One-click **`Roadmap [R]`** button captures the beating coronary centerline across cardiac phases and overlays a subtle translucent **amber-gold / soft steel-cyan** motion-locked lumen contour moving seamlessly in phase with the live beating heart during `7.5 fps` fluoro! |
| **StentBoost Live / CLEARstent Live** | Philips Azurion / Siemens ARTIS icono | Automatically detects the **proximal & distal radiopaque balloon markers**, warps and averages `~20–40` consecutive cine frames around those moving markers to cancel heartbeat motion blur, dramatically boosting SNR so ultra-thin `60–81 µm` metallic stent struts pop into crisp zoomed focus. | Switchable **`StentBoost`** tab in the right auxiliary pane (auto-suggests when a balloon/stent is across the lesion!): locks camera frame tightly onto the twin Pt-Ir balloon markers, suppresses moving ribs/heart background via temporal averaging look, and renders a **razor-sharp `3×` zoomed high-contrast metallic stent mesh** clearly revealing **calcific hourglass waist / under-expansion** before NC post-dilatation and uniform parallel barrel expansion afterward! |
| **SyncVision (iFR / IVUS Co-Registration)** | Philips Azurion | Maps continuous `iFR` pullback pressure steps (`0.01` yellow tick marks along the artery!) or `IVUS` cross-section position directly onto the angiographic centerline so operators see *exactly* which millimeter of plaque causes the pressure drop. | When **`IVUS / OCT`** or **`Pressure Wire`** is active, display a crisp live **cursor ring** along the vessel on the main cine/roadmap monitor synced 1:1 with the IVUS/OCT cross-section slice and live `Pd/Pa` gradient! |
| **Dual Pulse-Rate ALARA Workflow** | Both (Azurion ClarityIQ / ARTIS OPTIQ) | Routine wire/catheter navigation runs at **`7.5 pps` low-dose Fluoro** (heavier `0.4–0.9 mm Cu` filtration, higher grain, ~50% lower dose); diagnostic contrast runs switch to **`15 fps` Cine** (`0.1 mm Cu`, higher mA, crisp diagnostic frames stored to Cine Review loop). | Distinct visual & dosimetric separation between **`FLUORO (7.5 fps)`** (grainier, lower DAP rate, subtle motion cadence) and **`CINE (15 fps)`** (crisp, clean diagnostic contrast frames automatically saved as replayable loops in the **Cine Loop Scrubber**!). |
| **CAREguard / Peak Skin Dose** | Siemens ARTIS icono | Tracks real-time cumulative air kerma (`mGy`) & DAP (`Gy·cm²`), visually warning when steep projections (especially **LAO Caudal Spider**) accelerate skin dose toward `2,000 mGy`. | Subtle bottom-right DICOM dose readout (`AK mGy` + `DAP Gy·cm²`) plus a quiet **Dose Rate Multiplier pill** in the C-Arm popover (`Spider: 3.2× dose`) encouraging operators to rotate out of steep LAO Caudal when not needed. |

### 2.2 GE Mac-Lab / Siemens Sensis Hemodynamic Monitor Specification

Every real cardiac cath lab displays a live scrolling hemodynamic monitor directly beside or beneath the primary cine image. CoroVIST MUST match standard hospital display conventions verbatim so any cardiologist reads it reflexively in `< 0.2 seconds`:

#### Display Geometry, Grid & Standard Clinical Color Palette
- **Sweep Speed**: `25 mm/s` scrolling oscilloscope trace with a clean sweeping erase bar (`~6 s` visible time window on a `118–128 px` tall docked strip!).
- **Pressure Grid**: Horizontal hairline scale markings at `0`, `50`, `100`, `150`, `200 mmHg` (`#1e2736`), crisp right-side tabular-nums digital readouts (`Ao 124/76 (92)`, `Pd 78/48 (58)`, `HR 74`, `SpO₂ 98%`).
- **Standard Hospital Trace Colors** *(reserved strictly for the Hemodynamic Strip — never used as decorative UI chrome elsewhere!)*:
  - **Lead II ECG**: **Clinical Monitor Green (`#22c55e`)** — top sub-track (`~38%` strip height)
  - **Aortic Pressure (`Ao` / `Pa`)**: **Arterial Red (`#ef4444`)** — bottom shared pressure sub-track (`~62%` strip height)
  - **Distal Coronary Pressure (`Pd`)**: **Pressure-Wire Yellow (`#facc15`)** — overlaid on the EXACT same pressure scale as `Ao` so pressure separation/drop is visually unmistakable!
  - **iFR Wave-Free Period Band**: Subtle translucent cool-blue/white vertical shaded curtain (`rgba(148, 163, 184, 0.14)`) spanning **`25%` into diastole → `5 ms` before end-diastole** during active iFR sampling!
  - **SpO₂ / Pleth** *(numeric + optional micro-indicator)*: **Monitor Cyan (`#38bdf8`)**

#### Diagnostic Waveform Signatures Required in CoroVIST

| Clinical State | Lead II ECG Appearance | `Ao` (Red) & `Pd` (Yellow) Pressure Morphology | Clinical Trigger & Visual Alarm |
| :--- | :--- | :--- | :--- |
| **Normal Sinus / Baseline** | Crisp P-QRS-T at `65–78 BPM`, isoelectric ST segment | `Ao` `122/74 (90) mmHg` with sharp systolic upstroke & crisp **dicrotic notch**; `Pd` superimposed on `Ao` (`Pd/Pa = 1.00`) when equalized at ostium | Calm neutral readout (`Pd/Pa 1.00`) |
| **Acute STEMI (Pre-Reperfusion)** | Pronounced **convex ST-segment elevation (`+2.5–4.0 mm` tombstoning)** + tall hyperacute T-waves, mild sinus tachycardia (`88–102 BPM`) | Normal or mildly hypotensive `Ao` (`105/68 mmHg`); once **TIMI 3** restored, ST elevation visibly trends downward by `> 50%` over `10–20 s`! | Subtle clinical note in header (`ST +3.2 mm` → resolving) |
| **Catheter Ostial Pressure Damping** | Normal rhythm (initially) | `Ao` systolic peak **drops and rounds off** (`~85/62 mmHg`), **dicrotic notch disappears**, narrow flattened pulse amplitude! | **HIGH-PRIORITY AMBER/RED BANNER ON STRIP**: `⚠ PRESSURE DAMPING — Check Guide Ostium Before Injecting!` |
| **Catheter Ventricularization** | Risk of PVCs / VF if contrast injected! | **`Ao` diastolic pressure plunges sharply toward LVEDP (`10–15 mmHg`)** with steep narrow LV-like systolic spike & absent dicrotic notch (`115/14 mmHg`)! | **CRITICAL RED FLASHING STRIP ALARM**: `⚠ VENTRICULARIZATION — PULL GUIDE BACK 2–3 mm IMMEDIATELY!` |
| **Resting `iFR` Measurement** | Normal sinus | Yellow `Pd` separates below red `Ao` specifically across diastole; shaded vertical **Wave-Free Period (`25%` diastole → `5 ms` pre-systole)** highlights the sampled beats; live **`iFR 0.81`** readout (`≤ 0.89` ischemic in amber/red, `> 0.89` defer in green) | One-click `iFR` capture (5-beat average, no adenosine needed) |
| **Hyperemic `FFR` (`IC Adenosine`)** | Brief mild sinus slowing or **transient 1.5–2.2 s 2:1 / AV block pause** (especially in RCA!) resolving spontaneously in 4–6 s! | Mean `Ao` dips slightly (`~8–12 mmHg`); `Pd` drops markedly below `Ao` across entire cardiac cycle as microvascular resistance falls `4×`, displaying live nadir **`FFR 0.64`** (`≤ 0.80` ischemic!) | Clear `HYPEREMIA ACTIVE` countdown + latched lowest 3-beat `FFR` readout |
| **Prolonged Balloon Ischemia (`> 20 s`)** | Progressive **transient ST elevation + occasional PVCs** (wide bizarre QRS) + rising HR | Mild transient `Ao` dip (`-10 mmHg`); resolves promptly on Quick-Release Deflation! | Gentle amber cue: `Balloon Inflation 22s — Deflate Soon` |
| **Ellis III Perforation / Tamponade** | Tachycardia (`115–135 BPM`) + ischemic ST depression/elevation | Progressive **hypotension (`Ao 78/52 → 62/44 mmHg`)** + narrowing pulse pressure until prolonged balloon tamponade seals the leak! | Critical red alarm: `⚠ CORONARY PERFORATION — Inflate Balloon for Tamponade!` |

---

## 3. Standard Coronary Angiographic Projections (C-Arm Working Views)

### 3.1 Exact 3D LPS Geometry & Orientation Law (Zero Guesswork for Rendering)

CoroVIST preserves the exact DICOM LPS coordinate convention proven in NeuroVIST (`+X = Patient Left`, `+Y = Patient Posterior`, `+Z = Patient Superior`, under-table focal spot → anterior flat-panel detector, `SOD = 750 mm`, `SID = 1150 mm`, `laoRao > 0 = LAO`, `laoRao < 0 = RAO`, `cranCaud > 0 = CRAN`, `cranCaud < 0 = CAUD`):

- **Thoracic Spine Rule**: Because the thoracic spine lies posterior (`+Y`), projecting onto horizontal screen axis $\mathbf{u} = (\cos\theta, \sin\theta, 0)$ places:
  - **LAO ($\theta > 0$)**: **Spine on the RIGHT edge** of the monitor.
  - **RAO ($\theta < 0$)**: **Spine on the LEFT edge** of the monitor.
  - **AP ($\theta = 0$)**: **Spine centered** behind the heart.
- **Hemidiaphragm Rule**:
  - **CRANIAL ($\phi > 0$)**: Detector tilts toward the patient's head (`+Z`) — the **diaphragm dome rises UP** into the lower 25–35% of the FOV (partially overlapping the distal inferior wall unless the patient inspires!).
  - **CAUDAL ($\phi < 0$)**: Detector tilts toward the patient's feet (`-Z`) — the **diaphragm drops DOWN** out of the inferior FOV.

### 3.2 Master Clinical Working-View Preset Table (1-Click C-Arm Presets)

| Preset Button Label | Exact Angles (`laoRao`, `cranCaud`) | Spine / Diaphragm Position | Best Coronary Segments Visualized | Typical Angiographic Visual Pattern | AEC Dose Factor |
| :--- | :---: | :--- | :--- | :--- | :---: |
| **1. Spider** *(LAO Caudal)* | **`LAO 45°`, `CAUD 30°`** (`+45, -30`) | Spine **right/upper-right**; diaphragm low | **LMCA**, **LM bifurcation**, **ostial/proximal LAD**, **ostial/proximal LCx** | Iconic "spider" legs: LMCA enters from top-right, LAD sweeps up-left/outward, LCx sweeps down-right toward spine | **`3.2×`** *(highest skin dose!)* |
| **2. RAO Cran** | **`RAO 30°`, `CRAN 25°`** (`-30, +25`) | Spine **left**; diaphragm **high/inferior** | **Mid & distal LAD**, **D1/D2 diagonal origins**, apical wrap; distal RCA PDA | LAD courses cleanly across the upper-right cardiac border toward apex; diagonals sweep upward, septals drop straight down | `1.5×` |
| **3. LAO Cran** | **`LAO 40°`, `CRAN 25°`** (`+40, +25`) | Spine **right**; diaphragm **visible bottom** | **Mid-to-distal LAD** (clean separation of **Septals left** vs **Diagonals right**); **Distal RCA crux & PDA/PLV bifurcation** | Classic "long axial" LAD dropping vertically down center-left; opens RCA crux into clean inverted-Y (PDA + PLV) | `2.1×` |
| **4. RAO Caud** | **`RAO 30°`, `CAUD 20°`** (`-30, -20`) | Spine **left**; diaphragm **dropped low** (clear lungs) | **LMCA bifurcation**, **proximal & mid LCx**, **OM1 / OM2 obtuse marginals** | Best view for LCx/OM PCI: LAD runs along upper margin while LCx & OM1/OM2 fan cleanly downward-right without overlap | `1.4×` |
| **5. LAO RCA** *(LAO Straight)* | **`LAO 45°`, `0°`** (`+45, 0`) | Spine **right**; diaphragm bottom | **RCA ostium**, **proximal & mid RCA**, Conus & Acute Marginal branches | Unwraps the entire RCA into a sweeping **"C" shape** cleanly separated to the left of the thoracic spine | `1.6×` |
| **6. AP Cran** | **`0°`, `CRAN 35°`** (`0, +35`) | Spine **center**; diaphragm **high bottom** | **Mid LAD**, **proximal D1**, **distal RCA crux / PDA** | Rapid low-obliquity bifurcation check for LAD/D1 Medina 1,1,1 and RCA crux | `1.7×` |
| *(Optional 7. AP Caud)* | `0°`, `CAUD 25°` (`0, -25`) | Spine **center**; diaphragm low | Distal LMCA & proximal LCx/LAD | Quick non-steep alternative to Spider with ~45% less radiation dose | `1.3×` |

---

## 4. Authentic Thoracic Fluoroscopy & 15 fps Cineangiography Visual Signature

### 4.1 Why Cardiac Cine Looks Radically Different From Neuro DSA

A cardiologist will immediately reject a cardiac simulator that looks like neuro DSA or clean 2D vector lines on gray. The **six non-negotiable photographic cues** of real cardiac cath lab imaging (`Siemens ARTIS icono` / `Philips Azurion`) are:

1. **Pure Native Transmission Polarity (NO Subtraction Mask)**:
   - Radiolucent air-filled **lung fields** appear **bright soft light-gray** (`L ≈ 0.78–0.88`, NOT clipped white `#ffffff`).
   - The **beating cardiac silhouette** (LV/RV/LA/RA myocardium + blood pool, centered left of midline) forms a smooth, darker **mid-gray soft-tissue oval (`L ≈ 0.42–0.56`)** whose left lateral border visibly contracts inward `5–8 mm` every systole!
   - The **thoracic vertebral column** (`T4–T10` rectangular vertebral bodies with intervertebral disc bands and spinous processes) sits as a dense charcoal-gray vertical band (`L ≈ 0.24–0.36`) shifting right in LAO and left in RAO.
   - **Curved posterior ribs** (sharper, downward-sloping arcs) and fainter **anterior ribs** cross the bright lung fields with realistic `2–4 mm` upward/downward respiratory motion (`~0.24 Hz`).
   - **Right & Left Hemidiaphragm Domes** (dense liver/subdiaphragmatic shadow `L ≈ 0.20–0.32`) form a smooth dark curved horizon at the inferior FOV, **oscillating `6–10 mm` with every breath** and rising dramatically on Cranial views.
2. **Continuous 4D Cardiac + Respiratory Coronary Sweeping**:
   - Even with zero contrast, the **dark radiopaque guiding catheter (`EBU 3.5 / JL4 / JR4`)** pulses gently at the aortic root while the **`0.014″` guidewire distal coil** and **twin balloon Pt-Ir marker dots** dance smoothly along the beating epicardial trajectory (RCA sweeping `8–14 mm` in a whip-like C-arc; LAD dipping `5–9 mm` toward the apex every systole!).
3. **Dual Exposure Regimes (`7.5 fps` Fluoro vs. `15 fps` Cine)**:
   - **`FLUORO (7.5 fps)`**: Noticeably lower photon budget (`~22 nGy/pulse`), stronger **signal-dependent CsI quantum mottle** (visibly grainier over the dark spine & liver dome than over the bright lung fields!), heavier `0.4 mm Cu` filtration (`74–88 kVp`), subtle `7.5 Hz` step feel, freezes cleanly on **Last Image Hold (LIH)** when pedal released.
   - **`CINE (15 fps)`**: High-dose diagnostic run (`~200 nGy/frame`, `~9×` more photons → silky fine grain!), `0.1 mm Cu` filtration (`76–106 kVp`, hitting `100+ kVp` in steep **Spider**!), smooth `15 fps` cadence, auto-recorded into a **replayable Cine Loop** (which real cardiologists loop continuously at `15 fps` or step frame-by-frame to size stents!).
4. **Authentic PCI Hardware Radiopacity Hierarchy**:
   - **Darkest (`Δτ ≈ 1.4–2.0`)**: **Twin Pt-Ir balloon markers** (crisp pitch-black `1.0 mm` dots framing the balloon shoulders), **guide catheter distal tip marker**, and **0.014″ wire distal 3 cm Pt-W coil**.
   - **High (`Δτ ≈ 0.6–1.1`)**: **Iodinated contrast bolus** (`Omnipaque 350 / Visipaque 320`) filling epicardial arteries (`2.0–4.5 mm`), plus **guide catheter braided shaft** (`6F = 2.0 mm` dark hollow double-rail looping cleanly from descending aorta around the aortic arch into the coronary cusp).
   - **Medium (`Δτ ≈ 0.28–0.48`)**: **Inflated balloon filled with 50/50 contrast-saline** — forms a smooth translucent-gray elongated sausage between the twin black marker dots, visibly showing a **pinched "dog-bone" waist** in tight calcified lesions at `6–10 ATM` before snapping flat at `16–18 ATM`!
   - **Gossamer Faint (`Δτ ≈ 0.04–0.09`)**: **Deployed CoCr (`Xience / Onyx`, `60–81 µm`) DES struts** — barely visible faint metallic shadow on live `7.5 fps` fluoro, becoming razor-sharp ONLY inside **`StentBoost Live`** (or `PtCr` slightly more visible at `~0.11`)!
5. **Realistic `TIMI 0–3` Flow & `Myocardial Blush Grade (MBG 0–3)`**:
   - **TIMI 0**: Abrupt dark contrast cutoff at the acute thrombus (classic **blunt convex meniscus** in STEMI prox-LAD / mid-RCA) with retrograde contrast reflux out of the ostium into the Sinus of Valsalva!
   - **TIMI 1**: Thin faint contrast wisp penetrates past the lesion but hangs up and never reaches the distal vessel.
   - **TIMI 2 (Slow-Flow / No-Reflow)**: Contrast crawls sluggishly (`> 20` frames at `15 fps` to reach apex) and clears lazily over 3–4 heartbeats; minimal or absent myocardial blush (**MBG 0–1**).
   - **TIMI 3 + MBG 3**: Brisk systolic/diastolic surge fills the entire artery to the distal apical/PDA landmarks in **`~10–12` frames at `15 fps`** (`~0.75 s`), followed by a **soft smoky dark-gray myocardial tissue blush** across the perfused LV wall that washes cleanly into the **coronary sinus** within 2–3 beats!
6. **Subtle Collimation Wedge Filters & Panning**:
   - Cardiac cath labs use both **rectangular lead collimation blades** (soft `5 px` penumbra) AND optional **translucent lung-field wedge filters** (preventing bright lung fields from blowing out AEC while keeping the heart silhouette rich in mid-gray contrast!).

---

## 5. Hospital-Grade Simplified UI Blueprint (`1440×900` & `1280×800`)

### 5.1 Design Philosophy: Calm Medical Authority, Strict Progressive Disclosure

Carrying forward and refining NeuroVIST's hospital-grade design language (inspired by **Philips Azurion FlexVision**, **Siemens ARTIS icono**, and **GE Mac-Lab**):

- **Neutral Dark Radiology Palette (Zero Neon Glows, Zero Rainbow Badges)**:
  - `--bg-canvas`: `#090c10` (deep matte radiology charcoal)
  - `--bg-surface`: `#121720` (matte graphite console & top bar)
  - `--bg-control`: `#1b2230` (tactile physical medical buttons, `1px` top specular edge `rgba(255,255,255,0.05)`)
  - `--border-subtle`: `#252f3f` (crisp hairline dividers)
  - `--accent-clinical`: `#2f6ea8` (calm Siemens/Philips steel-blue for active tabs & primary CTA)
  - `--accent-xray`: `#d99b26` (**ONLY** active X-ray beam-on `FLUORO/CINE` & balloon inflation active)
  - `--accent-ok`: `#2d936c` (**ONLY** TIMI 3 / adequate MSA `≥ 80%` / `FFR > 0.80`)
  - `--accent-hazard`: `#cf4a4a` (**ONLY** Pressure Damping, Ventricularization, RBP exceed, Perforation, or high wall force)
  - **Hemodynamic Strip Trace Colors (Isolated strictly inside Mac-Lab Strip)**: ECG `#22c55e`, Ao `#ef4444`, Pd `#facc15`, SpO₂ `#38bdf8`.
- **Two Clean Workflow Stages**:
  1. **`1. Case & Pre-Op`**: Clean 2-column case selector (5 ACC/SCAI cardiac cases on left: Anterior STEMI prox-LAD, Calcific mid-LAD FFR, Inferior STEMI mid-RCA, Medina 1,1,1 LAD/D1 Bifurcation, Borderline LCx/OM1) → Right clinical preview (12-lead ECG vignette, Interactive 3D Beating Coronary Tree, Clinical History/Vitals, Recommended Guide Catheter) → **Single authoritative steel-blue CTA: `"Open in Cath Lab →"`**! (Zero exposed physics/tuning sliders!)
  2. **`2. Cath Lab`**: Zero-scroll single-screen hospital workstation engineered cleanly for both `1440×900` and `1280×800`.

### 5.2 Exact Responsive Layout & Pixel Budgets (`1440×900` & `1280×800`)

```
┌─────────────────────────────────────────────────────────────────────────────────────────────────┐
│ [40px CALM HOSPITAL TOP BAR — #121720]                                                          │
│ CoroVIST | [1 Case & Pre-Op] [● 2 Cath Lab]   Ant STEMI · Prox LAD · 62M   ⏱ 03:42   TIMI 0     │
│                                                  [Auto Demo] [Exam Mode] [Finish & Debrief] [?] │
├──────────────────────────────────────────────────────────────┬──────────────────────────────────┤
│ PRIMARY CARDIAC CINE MONITOR (FlexVision Main)               │ SWITCHABLE AUXILIARY PANE        │
│ [~69% width × 596px @ 1440×900 | ~68% width × 506px @ 1280]  │ [~31% width: 420px @ 1440 | 384px│
│ ┌──────────────────────────────────────────────────────────┐ │ ┌──────────────────────────────┐ │
│ │ CINE 15 fps   DCR ON                         LAO 40°     │ │ │ [3D Heart] [IVUS/OCT] [Boost]│ │
│ │ CASE #1 · 62M · PROX LAD                     CRAN 25°    │ │ ├──────────────────────────────┤ │
│ │                                              FOV 20 cm   │ │ │                              │ │
│ │                                                          │ │ │  • 3D Beating Heart:         │ │
│ │        [ Native GPU Thoracic Fluoroscopy /               │ │ │    Smooth Fresnel Glass      │ │
│ │          15 fps Beating Coronary Cine +                  │ │ │    4D coronary tree +        │ │
│ │          ECG-Gated Dynamic Coronary Roadmap ]            │ │ │    live C-arm cone           │ │
│ │                                                          │ │ │                              │ │
│ │        Spine (R in LAO) · Ribs · Diaphragm               │ │ │  • IVUS (40MHz) / OCT:       │ │
│ │                                                          │ │ │    Live vessel cross-section │ │
│ │ 82 kV  410 mA  0.1Cu                        LIH / X-RAY  │ │ │    MLA 2.4 mm² · Ca++ 240°   │ │
│ │ 15 fps  SID 115   [◀ Loop F12/24 ▶]        AK 142 mGy    │ │ │    MSA 88% · Apposed         │ │
│ └──────────────────────────────────────────────────────────┘ │ │                              │ │
├──────────────────────────────────────────────────────────────┤ │  • StentBoost Live:          │ │
│ LIVE HEMODYNAMIC STRIP (GE Mac-Lab / Siemens Sensis)         │ │    Marker-locked 3× stent    │ │
│ [120px @ 1440×900 | 112px @ 1280×800 — #0a0e14]              │ │    zoom showing waist vs     │ │
│ ┌───────────────────────────────────────────┬──────────────┐ │ │    full expansion!           │ │
│ │ ECG II  ──/\──/\──/\── (ST +3.2mm)        │ HR  88  SpO2 │ │ │                              │ │
│ │ 25mm/s  (Green #22c55e)                   │         97%  │ │ │  [Compact Contextual Footer] │ │
│ ├───────────────────────────────────────────┤ Ao 118/72(87)│ │ │  (Pullback scrubber or       │ │
│ │ Ao/Pd   ~~~/\~~/\~~  (Red Ao + Yellow Pd) │ Pd  74/46(55)│ │ │   Acquire StentBoost btn)    │ │
│ │ 0..200  [Shaded iFR Wave-Free Window]     │ FFR 0.64 ⚠   │ │ └──────────────────────────────┘ │
│ └───────────────────────────────────────────┴──────────────┘ │                                  │
├──────────────────────────────────────────────────────────────┴──────────────────────────────────┤
│ [140px CALM 4-ZONE TABLESIDE CONSOLE (TSM) — #121720]                                           │
│ ┌──────────────────────┐ ┌─────────────────────────┐ ┌─────────────────────┐ ┌────────────────┐ │
│ │ 1. PCI DEVICE STACK  │ │ 2. DRIVE & STEER        │ │ 3. CINE & C-ARM     │ │ 4. INDEFLATOR  │ │
│ │ [1] 6F EBU 3.5  LM ● │ │ [Retract S] [Advance W] │ │ [FLUORO 7.5] [Space]│ │  14 ATM (Nom12)│ │
│ │ [2] 0.014 Wire  LAD  │ │ ◀═══[ ◉ SLIDE ]═══▶  ◯  │ │ [CINE + INJ] [X/C]  │ │ [-][===◉===][+]│ │
│ │ [3] Pres Wire  [Eq]  │ │  Ostium: Seated ●  360° │ │ [DCR ROADMAP] [R]   │ │ [QUICK DEFLATE]│ │
│ │ [4] Pre-Dil 2.5mm    │ │  Force 2.8 N ██░░  Dial │ │ [C-Arm Views ▾]     │ │ Drugs: [NTG]   │ │
│ │ [5] DES 3.0×18  STBY │ │                         │ │  ↳ Spider/RAO/LAO.. │ │ [Aden] [Verap] │ │
│ │ [6] NC 3.25 · IVUS   │ │                         │ │                     │ │                │ │
│ └──────────────────────┘ └─────────────────────────┘ └─────────────────────┘ └────────────────┘ │
└─────────────────────────────────────────────────────────────────────────────────────────────────┘
```

#### Exact Vertical & Horizontal Fit Verification (Zero Scroll, Zero Clip)

| Viewport | Top Bar | Primary Cine Monitor | Docked Mac-Lab Strip | 4-Zone TSM Console | Right Auxiliary Pane (`3D \| IVUS/OCT \| StentBoost`) | Total Height |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **`1440 × 900`** | `40 px` | `996 × 596 px` (`~69%` W) | `996 × 120 px` | `1440 × 140 px` | `428 × 720 px` (full height beside Cine + Strip!) | **`896 px` (`4 px` gap)** |
| **`1280 × 800`** | `38 px` | `868 × 506 px` (`~68%` W) | `868 × 112 px` | `1280 × 138 px` | `396 × 622 px` | **`794 px` (`6 px` gap)** |

*Why the Right Auxiliary Pane Spans Beside BOTH Cine & Mac-Lab Strip*:
- Gives the **IVUS / OCT circular cross-section**, **StentBoost Live zoom**, and **3D Beating Heart** generous vertical room (`622–720 px` tall) without shrinking the primary cine monitor or squishing the 4-zone console!
- Keeps the **GE Mac-Lab Hemodynamic Strip** directly underneath the primary cine monitor (`868–996 px` wide = full `~6 seconds` of crisp `25 mm/s` ECG + `Ao`/`Pd` waveforms!) — exactly where an interventional cardiologist's peripheral vision naturally rests!

### 5.3 Detailed 4-Zone Tableside Console Breakdown

1. **Zone 1 — Coaxial PCI Stack (`~22%` width)**:
   - Compact, matte tactile stack showing active devices with hotkey `[1–6]` and tip location (`LMCA`, `Prox LAD`, `Mid LAD`):
     * **`[1]` Guide Catheter** (`6F EBU 3.5` / `JL4` for LCA, `6F JR4` for RCA — auto-matched to case, swappable in a compact dropdown)
     * **`[2]` `0.014″` Workhorse Wire** (`Sion Blue / BMW`)
     * **`[3]` Pressure Wire (`FFR / iFR`)** — includes tiny inline **`[Equalize]`** pill when tip sits at guide ostium!
     * **`[4]` Balloon / Stent Slot** (clean 3-pill sub-toggle: **`Pre-Dil`** `2.5×15` | **`DES`** `3.0×18` | **`NC`** `3.25×12` — prevents overcrowding Zone 1 with 8 tiny rows while keeping swaps 1 click away!)
     * **`[5]` Imaging Catheter** (`IVUS / OCT` — selecting it automatically switches the Right Auxiliary Pane to the live `IVUS / OCT` tab!)
2. **Zone 2 — Drive & Steer (`~27%` width)**:
   - Large tactile **`Retract [S]`** & **`Advance [W]`** buttons + smooth spring-return horizontal shuttle slider.
   - Large **`78×78 px` tactile `360°` Wire / Guide Torque Dial** (controls J-tip direction for wire; controls clockwise/CCW ostial engagement torque for `EBU/JL4/JR4` guide catheter!).
   - Clean 2-signal status line: **Guide Ostial Status** (`Coaxial` / `Damped ⚠` / `Ventricularized ⚠`) + quiet **Wall Force bar (`0–20 N`)** that stays neutral gray in safe zones and lights amber/red only on trauma/buckling.
3. **Zone 3 — C-Arm, Cine & Roadmap (`~25%` width)**:
   - Three big tactile hospital buttons:
     * **`FLUORO 7.5 [Space]`** — Low-dose live guidance pedal (lights IEC Amber `#d99b26` when live).
     * **`CINE 15 + INJECT [X]`** *(plus hold `[C]` for quick puff!)* — High-dose `15 fps` diagnostic contrast run that auto-saves into the **Cine Loop Player**!
     * **`DCR ROADMAP [R]`** — Toggles ECG-gated **Philips Dynamic Coronary Roadmap** overlay.
   - One clean **`C-Arm Views ▾`** button opening a compact floating popover right above Zone 3:
     * **6 Big 1-Click Clinical View Buttons**: `Spider (LAO45/CAUD30)`, `RAO Cran`, `LAO Cran`, `RAO Caud`, `LAO RCA`, `AP Cran` (each displays its live dose multiplier badge like `3.2×`).
     * Fine `LAO/RAO`, `CRAN/CAUD`, `FOV (25/20/16/12 cm)`, `Collimation`, and **`Loop Cine Review`** toggle (`◀ Frame ▶`).
4. **Zone 4 — Indeflator & Cath-Lab Drugs (`~26%` width)**:
   - **Tactile Indeflator (`0–22 ATM`)**: Shows active balloon/stent specs (`Nom 12 · RBP 18 ATM`), horizontal manometer bar with subtle green Nominal zone & red RBP danger zone, `-2` / `+2` ATM step buttons + draggable plunger (keyboard `]` / `[`), live inflation timer (`08s` — turns amber `> 20s` ischemia!), and a prominent matte-crimson **`DEFLATE [Esc/U]`** Quick-Release button!
   - **1-Click Cath-Lab Medication Rack** (bottom row of Zone 4, 3 crisp matte medical buttons):
     * **`IC Nitro`** (`200 µg` — relieves coronary vasospasm in 2–3 s!)
     * **`IC Adenosine`** (`150 µg` — induces `12 s` maximal hyperemia for **FFR** OR rescues **No-Reflow**!)
     * **`iFR / FFR`** (one-click physiological capture & Auto-Pullback trigger!)

### 5.4 Visual & UX QA Checklist for CoroVIST Verification

- [ ] **No Subtraction Artifacts**: Primary monitor renders pure native thoracic X-ray (`7.5 fps` Fluoro / `15 fps` Cine) with beating LV silhouette, sweeping curved ribs, thoracic spine shifting **Right in LAO / Left in RAO**, and breathing diaphragm rising in **Cranial** views.
- [ ] **Working View Fidelity**: Clicking `Spider`, `RAO Cran`, `LAO Cran`, `RAO Caud`, `LAO RCA`, and `AP Cran` moves spine, diaphragm, and coronary branching exactly per Table 3.2; Spider visibly increases AEC `kVp` and dose rate.
- [ ] **Live Mac-Lab Hemodynamic Truth**: Scrolling `25 mm/s` strip shows green Lead II ECG (visible ST elevation in STEMI resolving after TIMI 3!), red `Ao`, yellow `Pd`, shaded iFR wave-free band, and unmistakable **Pressure Damping / Ventricularization** morphology + alarm when the guide deep-seats.
- [ ] **Real PCI Visual Progression**: Balloon inflates between twin dark Pt-Ir markers with a visible **calcific dog-bone waist** at `10 ATM`; **`StentBoost Live`** reveals stent under-expansion before NC post-dil and parallel full apposition after `18 ATM` NC post-dil; **`IVUS / OCT`** shows calcium arc shadowing (IVUS) vs. sharp edges (OCT) and live `MSA %` improvement.
- [ ] **Zero Viewport Clutter / Zero Clipping**: Both `1440×900` and `1280×800` fit 100% inside the viewport with zero scrollbars, zero clipped text, calm matte charcoal surfaces (`#090c10` / `#121720`), and zero cyberpunk cyan glows.

---

## 6. Key Clinical & Technical References

1. **Mentice AB**. *VIST® G7 & VIST® G7+ Coronary Essentials / Intermediate / Advanced / Bifurcation / CTO Training Documentation* (2023–2025).
2. **Surgical Science / Simbionix**. *ANGIO Mentor Suite & PROcedure Rehearsal Studio — Coronary PCI & Complications Validation Studies* (PubMed systematic reviews of endovascular VR simulation LoE).
3. **SCAI (Society for Cardiovascular Angiography & Interventions)**. *Survey of Interventional Cardiology Fellowship Simulation Utilization, Barriers & Curriculum Integration*.
4. **Philips Healthcare**. *Azurion 7 FlexVision XL, TSM Pro, Dynamic Coronary Roadmap (DCR4Contrast Trial — 28.8% contrast reduction), StentBoost Live, & SyncVision iFR/IVUS Co-Registration Technical Documentation*.
5. **Siemens Healthineers**. *ARTIS icono Cardiology Edition, CLEARstent Live, OPTIQ Dynamic Cu Filtration & CAREguard Peak Skin Dose Specifications*.
6. **GE HealthCare / Siemens**. *Mac-Lab Hemodynamic Recording System & Sensis Vibe Clinical User Manuals* (ECG Lead II, `Ao`/`Pd` pressure scales, damping vs. ventricularization criteria).
7. **Sen, S. et al. (2012)**. "Development and Validation of a New Adenosine-Independent Index of Stenosis Severity From Coronary Wave-Intensity Analysis (iFR)." *JACC*, 59(15), 1392–1402 (Wave-free period: `25%` into diastole → `5 ms` before end-diastole; cutoff `≤ 0.89`).
8. **Tonino, P. A. L. et al. (2009) & Pijls, N. H. J. et al. (1996)**. *FAME Trial* & FFR Validation (`FFR = Pd/Pa ≤ 0.80` under maximal adenosine hyperemia). *NEJM*, 360:213–224.
9. **Gibson, C. M. et al. (1996)**. "TIMI Frame Count: A Quantitative Method of Assessing Coronary Artery Flow." *Circulation*, 93(5), 879–888.
10. **van 't Hof, A. W. J. et al. (1998)**. "Angiographic Assessment of Myocardial Reperfusion in Patients Treated With Primary Angioplasty for Acute Myocardial Infarction: Myocardial Blush Grade (MBG)." *Circulation*, 97(23), 2302–2306.
11. **Kern, M. J., Sorajja, P., & Lim, M. J. (2019)**. *The Cardiac Catheterization Handbook* (7th Ed.), Elsevier — Standard Coronary Angiographic Projections, Ostial Damping/Ventricularization, and Cath Lab Hemodynamics.
12. **Abdelaal, E. et al. (2014)**. "Effectiveness of Low Rate Fluoroscopy (`7.5 fps`) at Reducing Operator and Patient Radiation Dose During Transradial Coronary Angiography and Interventions." *JACC: Cardiovascular Interventions*, 7(5), 567–574.
