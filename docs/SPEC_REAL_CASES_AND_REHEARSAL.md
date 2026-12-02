# CoroVIST v2.0 — Clinical Annotation Schema, Real Patient Case Labelling & "Practice Your Upcoming Case" Rehearsal Studio Specification

**Document Role**: Architecture, Clinical Coding Standard, TypeScript Schema & Hospital UX Blueprint for CoroVIST v2.0  
**Target Directory**: `/home/lorenz/.gemini/antigravity/scratch/corovist-cath-lab-sim`  
**Benchmarked Against**: Mentice VIST® Case-It · Surgical Science PROcedure Rehearsal Studio · HeartFlow Planner · Philips SyncVision / Azurion · SCCT 2014 Guidelines · SYNTAX I (Sianos et al. 2005)  
**Target Viewports**: Zero-scroll, zero-clip at both **`1440×900`** and **`1280×800`**  
**Privacy Architecture**: **100% Browser-Local** — zero DICOM, NIfTI, mesh, angiogram, or patient metadata ever leaves the user's device.

---

## 1. Clinical Coronary Labelling & Scoring Standards

### 1.1 Canonical AHA / SCCT 18-Segment ↔ SYNTAX I Mapping Table

Real cardiac CTA repositories (SimVascular VMR, ASOCA) and diagnostic angiogram datasets (ARCADE) follow two closely aligned coding systems: **SCCT 18-Segment** (*Leipsic et al., JCCT 2014*) and **SYNTAX I** (*Sianos et al., EuroIntervention 2005*). CoroVIST adopts **SCCT 1–18** as its primary integer segment code while carrying an exact 1:1 `syntaxSegmentId` and dominance-dependent weight lookup (`SCCT_SEGMENT_CATALOG`):

| SCCT Seg | Abbr | Canonical Clinical Name | SYNTAX I ID | Right-Dom Weight | Left-Dom Weight | CoroVIST `CoronaryZone` | Anatomical Boundary Rule |
| :---: | :---: | :--- | :---: | :---: | :---: | :---: | :--- |
| **1** | `pRCA` | Proximal RCA | `1` | `1.0` | `0.0` | `rca_prox` | RCA ostium → ½ distance to acute margin |
| **2** | `mRCA` | Mid RCA | `2` | `1.0` | `0.0` | `rca_mid` | End of pRCA → acute margin bend |
| **3** | `dRCA` | Distal RCA | `3` | `1.0` | `0.0` | `rca_dist` | Acute margin → crux cordis |
| **4** | `R-PDA` | Right Posterior Descending | `4` *(4a)* | `1.0` | `—` | `pda_plv` | Posterior IV groove from RCA (R/Co-dom) |
| **5** | `LM` | Left Main Coronary Artery | `5` | **`5.0`** | **`6.0`** | `lmca` | Aortic ostium → LAD/LCx bifurcation |
| **6** | `pLAD` | Proximal LAD | `6` | **`3.5`** | **`3.5`** | `lad_prox` | End of LM → 1st major diagonal or septal |
| **7** | `mLAD` | Mid LAD | `7` | **`2.5`** | **`2.5`** | `lad_mid` | End of pLAD → ½ distance to apex |
| **8** | `dLAD` | Distal / Apical LAD | `8` | `1.0` | `1.0` | `lad_dist` | End of mLAD → cardiac apex / wrap |
| **9** | `D1` | First Diagonal Branch | `9` *(9a)* | `1.0` | `1.0` | `diagonal` | 1st major diagonal off LAD |
| **10** | `D2` | Second Diagonal Branch | `10` *(10a)* | `0.5` | `0.5` | `diagonal` | 2nd major diagonal off LAD |
| **11** | `pLCx` | Proximal Left Circumflex | `11` | `1.5` | **`2.5`** | `lcx` | LM bifurcation → 1st obtuse marginal |
| **12** | `OM1` | First Obtuse Marginal | `12a` | `1.0` | `1.0` | `om` | 1st major lateral marginal off LCx |
| **13** | `dLCx` | Mid / Distal LCx | `13` | `0.5` | **`1.5`** | `lcx` | Distal to OM1 along left AV groove |
| **14** | `OM2` | Second Obtuse Marginal | `12b` | `1.0` | `1.0` | `om` | 2nd major obtuse marginal off LCx |
| **15** | `L-PDA` | Left Posterior Descending | `15` | `—` | `1.0` | `pda_plv` | Posterior IV groove from LCx (Left-dom) |
| **16** | `R-PLB` | Right Posterolateral Branch | `16` *(4b/16a–c)* | `0.5` | `—` | `pda_plv` | Posterolateral LV branch off distal RCA |
| **17** | `RI` | Ramus Intermedius | `12` | `1.0` | `1.0` | `diagonal` | Trifurcation branch between LAD & LCx |
| **18** | `L-PLB` | Left Posterolateral Branch | `14` *(14a–b)* | `0.5` | `1.0` | `om` | Posterolateral branch off distal LCx |

*Note*: Bifurcation junction plaques are assigned to the **more proximal** SCCT segment; co-dominant circulations use Right-Dom weights for RCA (`1–4`) while retaining `0.5–1.0` for `L-PLB (18)`. ARCADE's 25-segment SYNTAX codes (`4a, 4b, 9a, 10a, 12a, 12b, 14a, 14b, 16a–c`) map directly into `SCCT_SEGMENT_CATALOG` via an alias dictionary.

### 1.2 Automated Clinical Complexity & Safety Scoring Formulas

Every built-in real patient case and every user-created upcoming rehearsal case automatically computes five live clinical scores:

1. **SYNTAX I Lesion Score** (*Sianos et al., EuroIntervention 2005*):
   - **Base**: `segmentWeight(seg, dominance) × (5 if stenosis == 100% else 2)` (applied to lesions `≥ 50%` in vessels `≥ 1.5 mm`).
   - **Adverse Modifiers**:
     * **Total Occlusion (CTO)** features: `+1` each for age `> 3 mo`, blunt stump, bridging collaterals, first segment visible distally (`+1/seg`), side branch at occlusion (`+1`).
     * **Bifurcation** (Medina): `1,0,0 / 0,1,0 / 1,1,0` (`Type A–C`) **`+1`**; `1,1,1 / 0,0,1 / 1,0,1 / 0,1,1` (`Type D–G`) **`+2`**; **bifurcation angle `< 70°`** **`+1`**.
     * **Trifurcation**: `+3` (1 seg), `+4` (2 segs), `+5` (3 segs), `+6` (4 segs).
     * **Aorto-ostial lesion** (Seg `1` or `5`): **`+1`**.
     * **Severe tortuosity** (`≥ 1` bend `> 90°` or `≥ 3` bends `45–90°`): **`+2`**.
     * **Length `> 20 mm`**: **`+1`**.
     * **Heavy calcification** (angiographic tram-track / arc `≥ 180°`): **`+2`**.
     * **Thrombus**: **`+1`**.
   - **Tiers**: Low `≤ 22` (green), Intermediate `23–32` (amber), High `≥ 33` (crimson — Heart Team / CABG discussion).

2. **Fujino OCT Calcium Score (`0–4`)** (*Fujino et al., EuroIntervention 2018* — "Rule of 5s"):
   - Max calcium arc `> 180°` = **`+2`** · Max calcium thickness `> 0.5 mm` = **`+1`** · Calcium length `> 5 mm` = **`+1`**.
   - Score **`4`** flags **high risk of stent under-expansion** (prompts aggressive pre-dilatation / high-pressure NC post-dilatation `16–18 ATM` + IVUS/OCT verification).

3. **J-CTO Score (`0–5`)** (*Morino et al., JACC Cardiovasc Interv 2011* — active whenever `initialStenosisPct === 100` & chronic):
   - `+1` each: `bluntStump`, `calcification`, `bendGe45Deg`, `lengthGe15Mm`, `priorFailedAttempt`.
   - Tiers: `0` Easy · `1` Intermediate · `2` Hard · `≥ 3` Very Hard.

4. **ACC/AHA Lesion Complexity (`A | B1 | B2 | C`)**:
   - Auto-derived from length (`<10` / `10–20` / `>20 mm`), angulation, calcium, thrombus, bifurcation, ostial location, and CTO status.

5. **Dynamic Renal Contrast Budget (`3 × eGFR` Rule — Mehran CI-AKI Stewardship)**:
   - `maxContrastMl = Math.round(clamp(egfrMlMin * 3, 60, 300))` (e.g., `eGFR 52 mL/min → 156 mL` max safe ceiling; warning threshold `2× eGFR = 104 mL`).
   - Wired straight into `CardiacHeaderBar`: `CM 38/156 mL` (neutral below `2× eGFR`, calm amber `2×–3× eGFR`, clinical crimson `> 3× eGFR`!).

---

## 2. Backward-Compatible TypeScript Schema (`src/types/coronary.ts`)

All additions are **optional extensions** on existing `CoronaryNode`, `CoronaryGraph`, `CoronaryLesionState`, and `CardiacCase` interfaces so all current v1 tests and engines keep compiling cleanly while v2 real cases and upcoming rehearsals hydrate rich clinical dossiers:

```ts
export type ScctSegmentNumber =
  | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9
  | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17 | 18;

export type CoronaryDominance = 'right' | 'left' | 'co_dominant';
export type AccAhaLesionClass = 'A' | 'B1' | 'B2' | 'C';
export type MedinaClass = '1,1,1' | '1,1,0' | '1,0,1' | '0,1,1' | '1,0,0' | '0,1,0' | '0,0,1';

export type CaseSourceKind =
  | 'VMR_REAL_CTA'        // SimVascular Vascular Model Repository (.vtp)
  | 'ASOCA_REAL_CTA'      // MICCAI ASOCA coronary CTA
  | 'ARCADE_ANGIO_REF'    // ARCADE CC BY 4.0 X-ray reference
  | 'USER_MESH_IMPORT'    // User-imported .vtp / .vtk / .stl / .obj
  | 'USER_CTA_IMPORT'     // User-imported .nii / .nii.gz / .dcm series
  | 'USER_ANGIO_TRACE'    // User-traced 2D diagnostic angiogram
  | 'USER_CASE_BUILDER'   // 60-Second Upcoming Case Builder
  | 'SYNTHETIC_CURRICULUM';

export interface DatasetProvenance {
  sourceKind: CaseSourceKind;
  isRealHumanAnatomy: boolean;
  repositoryLabel: string;        // e.g. "SimVascular VMR" · "ASOCA 2020" · "Local Patient Import"
  sourceSubjectId?: string;       // e.g. "0186_0001" (anonymized ID)
  licenseLabel: string;           // e.g. "CC BY 4.0" · "Local Device Only (No Upload)"
  attributionUrl?: string;
  geometrySummary?: string;       // e.g. "Real CTA centerline · 214 nodes · LM 4.4 mm"
  clonedFromCaseId?: string;
}

export interface PatientClinicalProfile {
  caseCode: string;               // De-identified label, e.g. "VMR-0186" or "THU-08:30-JS"
  dominance: CoronaryDominance;
  baselineHrBpm: number;          // 50..115
  baselineBpSys: number;          // 85..180 mmHg
  baselineBpDia: number;          // 50..105 mmHg
  egfrMlMin: number;              // 20..110 -> drives 3x eGFR contrast ceiling!
  contrastBudgetMl: number;       // Math.round(egfrMlMin * 3)
  scheduledAtLabel?: string;      // e.g. "Tomorrow 08:30 · Room 2"
  operatorNotes?: string;         // Pre-op strategy notes from attending
}

export interface QcaLandingMetrics {
  rvdProxMm: number;              // Healthy proximal landing zone diameter
  rvdDistMm: number;              // Healthy distal landing zone diameter
  mldMm: number;                  // Minimum lumen diameter at tightest stenosis
  lesionLengthMm: number;
  recommendedStentLengthMm: number;
  landingZoneProxNodeId: string;
  landingZoneDistNodeId: string;
  optimalViewForeshorteningPct: number; // e.g. 4% in RAO 30 CRAN 25
}

export interface SyntaxScoreBreakdown {
  totalScore: number;
  tier: 'Low (≤22)' | 'Intermediate (23–32)' | 'High (≥33)';
  baseSegmentScore: number;
  modifiers: Array<{ label: string; points: number }>;
}

export interface JCtoBreakdown {
  totalScore: number;             // 0..5
  difficulty: 'Easy' | 'Intermediate' | 'Hard' | 'Very Hard';
  bluntStump: boolean;
  calcification: boolean;
  bendGe45Deg: boolean;
  lengthGe15Mm: boolean;
  priorFailedAttempt: boolean;
}

export type CalloutPinKind =
  | 'ostial_calcium'
  | 'carina_shift'
  | 'septal_takeoff'
  | 'tortuous_bend'
  | 'landing_prox'
  | 'landing_dist'
  | 'collateral_channel'
  | 'shepherds_crook'
  | 'side_branch';

export interface AnatomicalCalloutPin {
  id: string;
  nodeId: string;                 // Anchored to CoronaryNode -> moves in 4D automatically!
  kind: CalloutPinKind;
  shortLabel: string;             // <= 18 chars, e.g. "Prox LZ 3.2mm" or "Carina Risk"
  detail: string;                 // Tooltip / Dossier explanation
  severity: 'info' | 'caution' | 'hazard';
}

export interface LesionClinicalAnnotation {
  scctSegment: ScctSegmentNumber;
  scctLabel: string;              // e.g. "Seg 6 · pLAD"
  syntaxSegmentId: string;        // e.g. "6", "12a"
  accAhaClass: AccAhaLesionClass;
  medinaClass?: MedinaClass;
  bifurcationAngleDeg?: number;
  fujinoCalciumScore: 0 | 1 | 2 | 3 | 4;
  jCto?: JCtoBreakdown;
  syntax: SyntaxScoreBreakdown;
  qca: QcaLandingMetrics;
  baselineExpectedIfr?: number;
  baselineExpectedFfr?: number;
}

// Additive optional extensions to existing types in src/types/coronary.ts:
//   CoronaryNode  += { scctSegment?: ScctSegmentNumber }
//   CoronaryGraph += { dominance?: CoronaryDominance; anatomyTemplateId?: string }
//   CardiacCase   += {
//     provenance?: DatasetProvenance;
//     patientProfile?: PatientClinicalProfile;
//     lesionAnnotation?: LesionClinicalAnnotation;
//     calloutPins?: AnatomicalCalloutPin[];
//     isUpcomingCase?: boolean;
//     referenceAngioImageUrl?: string; // Optional traced 2D diagnostic angiogram backdrop
//   }

/** Portable versioned schema for localStorage ("corovist_upcoming_cases_v1") & .corovist.json export */
export interface CoroVistCasePackageV1 {
  schemaVersion: 'corovist.case.v1';
  exportedAtIso: string;
  cardiacCase: CardiacCase;
}
```

---

## 3. "Practice Your Upcoming Case" (Patient-Specific Rehearsal Studio)

### 3.1 Core UX Principles (Why Cardiologists Will Actually Use It Before Scrubbing In)

1. **Zero Server / Zero PHI Exposure**: Every parser runs 100% inside the browser (`FileReader`, `DecompressionStream('gzip')`, `DOMParser` for `.vtp`, typed arrays for `.stl`/`.nii`/`.dcm`, HTML5 `<canvas>` for 2D angio tracing). A subtle green lock indicator **`Local Only · Zero PHI Upload`** sits visibly in the Rehearsal Studio header.
2. **Two Distinct Paths, One Calm Modal**: Clicking **`+ Practice Upcoming Case`** at the bottom of the `Case & Pre-Op` worklist opens a single centered hospital modal (`1020×660 px`, `max-w-[94vw] max-h-[88vh]`) with two clear top tabs:
   - **Tab 1 — `Import Patient Files`** (Mode A: real `.vtp/.vtk/.stl/.obj`, `.nii.gz/.dcm` CTA volume, or `.png/.jpg/.dcm` diagnostic angiogram)
   - **Tab 2 — `60-Second Case Builder`** (Mode B: pick real human anatomical template + set patient vitals/eGFR + target SCCT lesion + landing zones → save/launch in < 60 seconds!)
3. **1-Click `Clone & Modify`**: Any built-in real human VMR/ASOCA case displays a quiet **`Clone & Modify`** button in the Pre-Op top bar — opening Mode B pre-filled with *that real patient's exact 3D centerline* so fellows can instantly rehearse a calcific `Fujino 4`, `Medina 1,1,1` bifurcation, or `J-CTO 3` variation!

---

### 3.2 Mode A — Import Real Patient Files (3 Browser-Native Pipelines)

A single clean dropzone auto-detects file type by extension/magic bytes and routes to the right specialized browser pipeline:

| Pipeline | Accepted Formats | Client-Side Processing Pipeline | User Interaction (2–3 Clicks) |
| :--- | :--- | :--- | :--- |
| **A1. 3D Centerline / Mesh** *(3D Slicer, SimVascular, VMR, Horos)* | `.vtp` (VTK XML PolyData), `.vtk` (legacy), `.stl`, `.obj`, `.corovist.json` | 1. Parse vertices, polylines, and `MaximumInscribedSphereRadius` / `Radius` point arrays (for `.stl`/`.obj`, extract centerline via bounding-axis slice centroids & inscribed radius).<br>2. **Auto-Unit & Axis Normalizer**: Detect bounding span `< 30` → multiply `×10` (`cm → mm`, standard for SimVascular VMR!), inspect RAS vs LPS orientation, center aortic ostium at `(0,0,0)` LPS.<br>3. Auto-build directed BFS `CoronaryGraph`, auto-assign **SCCT 1–18** segments by anatomical trajectory, and validate radii (`0.6–5.5 mm`). | Drop `.vtp`/`.stl` → preview instant live 3D beating tree + unit/orientation sanity toggle (`mm/cm`, `LPS/RAS`) → pick target lesion location & stenosis `%` → **`Save & Open in Cath Lab`**! |
| **A2. Cardiac CTA Volume** *(Hospital PACS Export)* | `.nii`, `.nii.gz` (NIfTI-1 via native `DecompressionStream`), multi-file `.dcm` DICOM series | 1. Parse voxel grid & spacing (`pixdim` / `PixelSpacing + SliceThickness`), downsample gently to `<= 160³` if needed.<br>2. Display compact **3-Plane Cardiac MPR Viewer** (Axial / Coronal / Sagittal) with 2 quick window presets: **`CTA (W800/L250)`** and **`Calcium (W1200/L400)`**.<br>3. **Click-to-Trace Coronary Waypoints**: Operator clicks 5–12 sequential points on MPR slices (`Ostium → Prox → Lesion → Distal`) + optional side branch; engine fits a smooth Catmull-Rom centerline, samples local radial HU cross-sections to estimate **vessel RVD (`mm`)** and **calcium arc (`> 450 HU`)**, and grafts onto a full 4D beating aortic root! | Drop `.nii.gz` or `.dcm` folder → click 5–8 vessel waypoints on MPR (or click **`Auto-Seed High-HU Vessel`**) → confirm 3D preview & lesion specs → **`Save & Open in Cath Lab`**! |
| **A3. Diagnostic Angiogram Frame** *(Single Cath Film / Referral Screenshot)* | `.png`, `.jpg`, `.jpeg`, single-frame `.dcm` | 1. Load frame into an interactive **QCA Calibration & Trace Canvas**.<br>2. **Step 1 — Recorded C-Arm Angle**: Pick preset (`RAO Cran`, `Spider`, `LAO RCA`, etc.) or type exact `LAO/CRAN` printed on the film.<br>3. **Step 2 — 6F Guide Calibration Caliper (`2.0 mm`)**: Drag 2-point caliper bar across the visible guide catheter tip (selectable `5F = 1.67 mm`, `6F = 2.00 mm`, `7F = 2.33 mm`) → locks exact **`mm/px`** QCA scale!<br>4. **Step 3 — Vessel & Lesion Trace**: Click along main artery + optional side branch, then drag two lesion brackets (`Prox LZ` → `Dist LZ`) and set visual `% stenosis` → unprojects the 2D centerline along the recorded C-arm ray onto a curved anatomical epicardial heart surface (`R ≈ 48 mm` LV/RV ellipsoid) in 3D LPS mm! | Drop angiogram frame → set angle & 6F caliper (`2.0 mm`) → click 6–10 vessel points & lesion span → live 3D beating rehearsal ready! *(Original frame saved optionally as `referenceAngioImageUrl` for side-by-side comparison!)* |

---

### 3.3 Mode B — 60-Second Upcoming Case Builder

Designed for a busy attending or fellow who receives tomorrow's cath schedule (`"08:30 AM · 68M · eGFR 48 · Calcific Mid-LAD 85% · Medina 1,1,0"`) and wants to rehearse the exact lesion setup in under 60 seconds **without needing raw DICOM files**:

```
┌───────────────────────────────────────────────────────────────────────────────────────────────┐
│ PRACTICE YOUR UPCOMING CASE                     [🔒 100% Local · Zero PHI Upload]        [×]  │
│ [ Import Patient Files (.vtp/.nii/.dcm/.png) ]   [ ● 60-Second Case Builder ]                 │
├──────────────────────────────────────────────────────────────┬────────────────────────────────┤
│ STEP 1 · ANATOMY & PATIENT (Compact 2-row form)              │ LIVE 3D PREVIEW & SCORES       │
│  Template: [Right-Dom VMR] [Left-Dom] [Co-Dom] [Shep. Crook] │ ┌────────────────────────────┐ │
│            [LM Trifurcation] [Post-CABG SVG/LIMA]            │ │                            │ │
│  Code: [THU-0830-LAD]  Age: [68]  Sex: [M/F]  Access: [Rad]  │ │   Interactive 3D Beating   │ │
│  HR: [74]  BP: [132/78]  LVEF: [52%]  eGFR: [48] → Max 144mL │ │   Coronary Tree with Live  │ │
│                                                              │ │   Lesion, Landing Zones &  │ │
│ STEP 2 · TARGET LESION & COMPLEXITY                          │ │   Click-to-Drop Callout    │ │
│  SCCT Segment: [Seg 7 · mLAD ▾]   Morphology: [Calcific ▾]   │ │   Pins!                    │ │
│  Stenosis: [85%]  Length: [22 mm]  RVD: [3.1 mm]             │ │                            │ │
│  Ca²⁺ Arc: [240°] Thick: [0.8 mm]  Thrombus: [0.1]           │ └────────────────────────────┘ │
│  [x] Bifurcation (Medina [1,1,0 ▾] Angle [58°])  [ ] CTO     │ ┌────────────────────────────┐ │
│                                                              │ │ SYNTAX I: 18 (Low)         │ │
│ STEP 3 · PLANNING NOTES & SCHEDULE                           │ │ Fujino Ca²⁺: 4/4 (High!)   │ │
│  Schedule: [Tomorrow 08:30 · Lab 2]  Guide: [6F EBU 3.5 ▾]   │ │ ACC/AHA: Type B2 · RVD 3.1 │ │
│  Notes: [Predil 2.5 NC, check IVUS MSA >80%, protect D1...]  │ │ Est. iFR 0.78 · FFR 0.66   │ │
│  Callout Pins: [+ Prox LZ] [+ Dist LZ] [+ Ca²⁺ Ring] [+ SB]  │ │ Optimal: RAO 30° CRAN 25°  │ │
├──────────────────────────────────────────────────────────────┴────────────────────────────────┤
│ [Export .corovist.json]                    [Save to Upcoming List]  [Launch Rehearsal Now →]  │
└───────────────────────────────────────────────────────────────────────────────────────────────┘
```

- **Instant Auto-Derived Physiology**: Changing `Stenosis %`, `Length`, and `RVD` dynamically recomputes expected `iFR`, `FFR`, `SYNTAX I`, `Fujino 0–4`, `J-CTO 0–5`, `ACC/AHA Class`, `Optimal Working View` (minimum foreshortening), and recommended guide/stent sizing in real time!
- **Persistence (`localStorage` + `.corovist.json`)**: Saved cases persist under key `corovist_upcoming_cases_v1` (capped cleanly with byte-budget check; supports edit, duplicate, delete, and 1-click export/import `.corovist.json` so an attending can email an anonymized rehearsal file to a fellow before a morning conference!).

---

## 4. Zero-Scroll Hospital UI Integration & Layout Budget (`1440×900` & `1280×800`)

To keep CoroVIST as serene and uncluttered as a real **Philips Azurion / Siemens ARTIS icono** workstation — even after adding **10–15 real human cases**, full **SCCT/SYNTAX/Fujino/QCA dossiers**, and **Upcoming Case Rehearsal** — we apply strict progressive disclosure inside the existing `CasePrepStudio.tsx` footprint:

### 4.1 `1. Case & Pre-Op` Screen Wireframe (`1440×900` & `1280×800`)

```
┌─────────────────────────────────────────────────────────────────────────────────────────────────┐
│ [40px Top Bar] CoroVIST | [● 1 Case & Pre-Op] [2 Cath Lab]  Seg 7 mLAD · VMR-0186  [🔊] [?]    │
├──────────────────────────────┬──────────────────────────────────────────────────────────────────┤
│ LEFT WORKLIST                │ RIGHT PRE-OP PLANNING DECK (flex-1, zero scroll!)                │
│ 300px @ 1280 | 330px @ 1440  │ ┌──────────────────────────────────────────────────────────────┐ │
│                              │ │ [REAL CTA · VMR] [CALCIFIC] Real CTA — Calcific Mid-LAD PCI  │ │
│ Filter Pills (28px):         │ │ 68M · R-Dom · EF 54% · eGFR 52 (Max 156 mL) · SYNTAX 19     │ │
│ [All 14][Real 10][Upcoming 2]│ │          [Clone & Modify] [Practice|Exam] [Open in Cath Lab→]│ │
│ ──────────────────────────── │ └──────────────────────────────────────────────────────────────┘ │
│ Scrollable Case Cards:       │ ┌──────────────────────────────────────────────────────────────┐ │
│ ┌──────────────────────────┐ │ │ Pre-Op Plan | Radial 6F · 6F EBU 3.5 · Seg 7 mLAD · RVD 3.1 │ │
│ │ [REAL CTA] VMR-0186  68M │ │ │ Optimal: RAO 30° CRAN 25° (4% fsh) · DES 3.0×24 mm          │ │
│ │ Calcific Mid-LAD (Seg 7) │ │ └──────────────────────────────────────────────────────────────┘ │
│ │ 85% · Ca²⁺ 240° · SYN 19 │ │ ┌─────────────────────────────────┬────────────────────────────┐ │
│ └──────────────────────────┘ │ │ [● Clinical Dossier] [QCA & Scores]│ Lead II ECG (Green)      │ │
│ ┌──────────────────────────┐ │ │ (110px fixed-height tabbed card │  ──/\──/\──/\──            │ │
│ │ [UPCOMING] THU 08:30 71F │ │ │  so vertical height NEVER grows!)│  ST +0.0 mm · NSR 72 BPM  │ │
│ │ LM Bifurcation (Seg 5)   │ │ │  • Tab 1: Vignette + 3 key plan │  Dominance: Right · VMR    │ │
│ │ Medina 1,1,1 · eGFR 44   │ │ │    bullets + Provenance/License │  CC BY 4.0 · 214 nodes     │ │
│ └──────────────────────────┘ │ │  • Tab 2: SYNTAX breakdown,     │                            │ │
│   ...                        │ │    Fujino 4/4, ACC/AHA B2,      │                            │ │
│                              │ │    J-CTO, Prox/Dist LZ (mm)     │                            │ │
│ ──────────────────────────── │ └─────────────────────────────────┴────────────────────────────┘ │
│ [44px Sticky Footer CTA]     │ ┌──────────────────────────────────────────────────────────────┐ │
│ ┌──────────────────────────┐ │ │ 3D Beating Coronary Anatomy   [Seg 1–18 Labels] [Pins (4)]   │ │
│ │ + Practice Upcoming Case │ │ │                                                              │ │
│ │   Import Scan or Build   │ │ │   [Interactive 4D BeatingHeart3D — ~54–58% total height!]    │ │
│ └──────────────────────────┘ │ │   • Subtle SCCT 1–18 segment tags (toggleable)               │ │
└──────────────────────────────┴─│   • 4D-anchored Callout Pins (Prox LZ, Dist LZ, Ca²⁺ Ring)   │─┘
                                 └──────────────────────────────────────────────────────────────┘
```

### 4.2 Exact Vertical Height Budget Verification (Zero Overflow Guaranteed)

| Element (`1. Case & Pre-Op`) | Height @ `1440×900` | Height @ `1280×800` | Progressive Disclosure Rule |
| :--- | :---: | :---: | :--- |
| **`CardiacHeaderBar`** | `40 px` | `38 px` | Unchanged calm 1-row hospital header |
| **Top Case Banner + Launch Bar** | `58 px` | `54 px` | Provenance badge + Title + `Clone & Modify` + `Practice/Exam` + **`Open in Cath Lab →`** |
| **1-Line Pre-Op Plan Strip** | `28 px` | `28 px` | Access · Guide · SCCT Segment · RVD · Optimal View · Recommended Stent |
| **Tabbed Clinical Dossier / QCA + ECG Row** | `116 px` | `108 px` | **2-tab compact card (`Dossier` \| `QCA & Scores`)** prevents vertical sprawl while exposing 100% of SYNTAX/Fujino/J-CTO/Landing-Zone/eGFR data! |
| **3D Beating Heart + Segment/Pin Toggles** | **`630 px`** (`70%`!) | **`544 px`** (`68%`!) | `flex-1 min-h-0` — generous unobstructed 3D anatomy with optional `SCCT Labels` & `Callout Pins` pills (default ON in Practice, auto-OFF in Exam Mode) |
| **Outer padding & gaps** | `28 px` | `28 px` | — |
| **Total Height** | **`900 px` (0 scroll)** | **`800 px` (0 scroll)** | Exact fit on both workstation & laptop displays! |

### 4.3 Cath Lab (`2. Cath Lab`) Minimal-Noise Enhancements

To preserve the **uncluttered hospital cine monitor** inside `2. Cath Lab`, v2.0 adds only **three surgical, zero-clutter hooks**:
1. **Dynamic Renal Contrast Ceiling in `CardiacHeaderBar`**: Upgrade `CM 42 mL` → `CM 42/156 mL` (driven by `patientProfile.contrastBudgetMl = 3 × eGFR`), turning calm amber at `> 66%` (`2× eGFR`) and clinical red at `> 100%` (`3× eGFR`), plus logging CI-AKI stewardship in `CardiacDebriefModal`.
2. **Toggleable 4D Callout Pins (`Pins` pill inside `C-Arm Views ▾` popover & `BeatingHeart3D` header)**: Defaults **OFF** on native fluoroscopy (keeping pure monochrome X-ray untouched!) and **ON** in `3D Heart` during Practice Mode; automatically locked **OFF** in Blind Exam Mode.
3. **Dataset Provenance Stamp in DICOM Telemetry & Debrief**: Top-left fluoro subtitle quietly displays the anonymized real case code (`VMR-0186 · Seg 7 mLAD`) and `CardiacDebriefModal` prints full provenance (`SimVascular VMR · CC BY 4.0`) + QCA / SYNTAX / Fujino / Contrast-to-eGFR ratio!

---

## 5. Module Implementation Blueprint (Clean File Ownership)

1. **`src/data/scctSegments.ts`** *(New)*: Canonical `SCCT_SEGMENT_CATALOG` (`1..18` + SYNTAX I weights + ARCADE 25-segment alias map) + deterministic calculators (`computeSyntaxIScore`, `computeFujinoScore`, `computeJCtoScore`, `deriveAccAhaClass`, `computeContrastBudgetMl`).
2. **`src/engine/realCaseImporters.ts`** *(New)*: Pure browser-local parsers for `.vtp` (VTK XML PolyData), `.vtk` legacy, `.stl`/`.obj`, `.nii`/`.nii.gz` (using native `DecompressionStream`), multi-file `.dcm` DICOM series, 2D angiogram QCA 6F-caliper unprojection, and `.corovist.json` import/export + `localStorage` upcoming-case store.
3. **`src/components/UpcomingCaseModal.tsx`** *(New)*: Calm hospital modal (`Import Patient Files` with 3-plane cardiac MPR tracer & 2D QCA caliper tracer + `60-Second Case Builder` + `Clone & Modify` pre-fill).
4. **`src/components/CasePrepStudio.tsx`** *(Enhanced)*: Filter tabs (`All | Real Data | Upcoming`), provenance badges, `Clone & Modify` button, tabbed `Dossier | QCA & Scores` card, sticky `+ Practice Upcoming Case` footer CTA, and `SCCT Labels / Pins` toggles on `BeatingHeart3D`.
5. **`src/components/BeatingHeart3D.tsx` & `src/components/CardiacHeaderBar.tsx`** *(Targeted polish)*: Render optional 4D-anchored `AnatomicalCalloutPin` & SCCT segment badges in Practice Mode + `CM X/Y mL` (`3× eGFR`) renal budget guard in header.
