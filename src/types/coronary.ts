// ============================================================================
// CoroVIST — Shared Domain Types for 4D Cardiac Cath Lab & PCI Simulation
// DICOM LPS Coordinate System (mm) centered at Aortic Root Annulus (0, 0, 0):
//   +X = Patient Left, +Y = Patient Posterior, +Z = Patient Superior
// ============================================================================

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type CoronaryTerritory = 'AORTA' | 'LMCA' | 'LAD' | 'LCx' | 'RCA';

export type ScctSegmentNumber =
  | 1
  | 2
  | 3
  | 4
  | 5
  | 6
  | 7
  | 8
  | 9
  | 10
  | 11
  | 12
  | 13
  | 14
  | 15
  | 16
  | 17
  | 18;

export type CoronaryDominance = 'right' | 'left' | 'co_dominant';
export type AccAhaLesionClass = 'A' | 'B1' | 'B2' | 'C';
export type MedinaClass =
  | '1,1,1'
  | '1,1,0'
  | '1,0,1'
  | '0,1,1'
  | '1,0,0'
  | '0,1,0'
  | '0,0,1';

export type AnatomyTemplateId =
  | 'right_dom'
  | 'left_dom'
  | 'co_dom'
  | 'shepherds_crook'
  | 'lm_trifurcation'
  | 'post_cabg'
  | 'normal_full_aorta';

export type CaseSourceKind =
  | 'IMAGECAS_X_REAL_CTA'
  | 'VMR_REAL_CTA'
  | 'ASOCA_REAL_CTA'
  | 'ARCADE_ANGIO_REF'
  | 'USER_MESH_IMPORT'
  | 'USER_CTA_IMPORT'
  | 'USER_ANGIO_TRACE'
  | 'USER_CASE_BUILDER'
  | 'SYNTHETIC_CURRICULUM';

export interface DatasetProvenance {
  sourceKind: CaseSourceKind;
  isRealHumanAnatomy: boolean;
  repositoryLabel: string;
  sourceSubjectId?: string;
  licenseLabel: string;
  attributionUrl?: string;
  geometrySummary?: string;
  clonedFromCaseId?: string;
}

export interface PatientClinicalProfile {
  caseCode: string;
  dominance: CoronaryDominance;
  baselineHrBpm: number;
  baselineBpSys: number;
  baselineBpDia: number;
  egfrMlMin: number;
  contrastBudgetMl: number;
  scheduledAtLabel?: string;
  operatorNotes?: string;
}

export interface QcaLandingMetrics {
  rvdProxMm: number;
  rvdDistMm: number;
  mldMm: number;
  lesionLengthMm: number;
  recommendedStentLengthMm: number;
  landingZoneProxNodeId: string;
  landingZoneDistNodeId: string;
  optimalViewForeshorteningPct: number;
}

export interface SyntaxScoreBreakdown {
  totalScore: number;
  tier: 'Low (≤22)' | 'Intermediate (23–32)' | 'High (≥33)';
  baseSegmentScore: number;
  modifiers: Array<{ label: string; points: number }>;
}

export interface JCtoBreakdown {
  totalScore: number;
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
  nodeId: string;
  kind: CalloutPinKind;
  shortLabel: string;
  detail: string;
  severity: 'info' | 'caution' | 'hazard';
}

export interface LesionClinicalAnnotation {
  scctSegment: ScctSegmentNumber;
  scctLabel: string;
  syntaxSegmentId: string;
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

export type SegLabelId = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

export type AnatomyMeshPartKey =
  | 'heart'
  | 'bloodPool'
  | 'aorta'
  | 'pulmonary'
  | 'venaCava';

export interface QuantizedSurfaceMesh {
  /** Multiply integer entries in positions by scale (0.1) to obtain DICOM LPS mm */
  scale: number;
  vCount: number;
  tCount: number;
  positions: number[];
  indices: number[];
}

export interface RealAnatomyMeshes {
  schemaVersion: string;
  annulusOriginalLpsMm: [number, number, number];
  sourceModels: string[];
  parts: Partial<Record<AnatomyMeshPartKey, QuantizedSurfaceMesh>>;
}

export interface SegLabelInfo {
  id: SegLabelId;
  key: string;
  name: string;
  shortName: string;
  color: string;
  meshPart?: AnatomyMeshPartKey;
}

export interface CloudSegStats {
  device: string;
  elapsedSec: number;
  stage1CardiacSec: number;
  stage2CoronarySec: number;
  stage3MeshGraphSec: number;
  isContrastCta: boolean;
  aortaMedianHu: number;
  heartVolumeMl: number;
  aortaVolumeMl: number;
  lcaVoxels: number;
  rcaVoxels: number;
  calciumVoxels: number;
  lcaNodes: number;
  rcaNodes: number;
  mprDims: [number, number, number];
  mprMinMm: [number, number, number];
  mprMaxMm: [number, number, number];
}

export type CoronaryZone =
  | 'aorta_root'
  | 'ostium'
  | 'lmca'
  | 'lad_prox'
  | 'lad_mid'
  | 'lad_dist'
  | 'diagonal'
  | 'septal'
  | 'lcx'
  | 'om'
  | 'rca_prox'
  | 'rca_mid'
  | 'rca_dist'
  | 'pda_plv';

export interface CoronaryNode {
  id: string;
  position: Vec3;
  radius: number; // rest luminal radius in mm
  parentId: string | null;
  childrenIds: string[];
  territory: CoronaryTerritory;
  zone: CoronaryZone;
  segmentName: string;
  arcLengthFromRoot: number;
  curvature: number;
  isTargetTerritory: boolean;
  /** Regional myocardial contractility factor 0..1 (reduced in STEMI akinetic zone) */
  contractility: number;
  /** Epicardial fractional depth along LV/RV base-to-apex axis (0 = annulus, 1 = apex) */
  apexFrac: number;
  /** Canonical SCCT 18-segment integer code (1..18, optional for aorta/grafts) */
  scctSegment?: ScctSegmentNumber;
  /** Short clinical SCCT/conduit label, e.g. "pLAD", "OM1", "RI", "SVG" */
  scctAbbr?: string;
}

export interface CoronaryGraph {
  rootNodeId: string;
  /** Node ID right at the coronary ostium (LMCA or RCA takeoff) */
  targetOstiumNodeId: string;
  /** Node ID in ascending aorta / sinus of Valsalva where guide catheter begins */
  aorticRootNodeId: string;
  /** Dominant coronary tree engaged for this case */
  targetSystem: 'LCA' | 'RCA';
  nodes: Record<string, CoronaryNode>;
  orderedNodeIds: string[];
  targetTerritory: CoronaryTerritory;
  dominance?: CoronaryDominance;
  anatomyTemplateId?: AnatomyTemplateId;
}

export type PlaqueMorphology =
  | 'thrombotic_soft'
  | 'fibro_lipid'
  | 'calcific_nodule'
  | 'borderline_fibrous';

export interface CoronaryLesionState {
  anchorNodeId: string;
  coveredNodeIds: string[];
  centerArcMm: number;
  lengthMm: number;
  referenceDiameterMm: number;
  /** Current diameter stenosis 0..100% (100% = TIMI 0 total occlusion) */
  percentDiameterStenosis: number;
  initialStenosisPct: number;
  /** Circumferential calcium arc in degrees (0..360; >=180° = severe Fujino calcium) */
  calcificationArcDeg: number;
  calcificationThicknessMm: number;
  calciumFractured: boolean;
  /** Acute luminal thrombus burden 0..1 (high in STEMI; risk for no-reflow on >15 ATM post-dil) */
  thrombusBurden: number;
  morphology: PlaqueMorphology;
  preDilated: boolean;
  stented: boolean;
  stentExpansionPct: number; // 0..105% of reference lumen
  stentMalappositionMm: number;
  postDilated: boolean;
  sideBranchNodeId?: string;
  sideBranchJailed?: boolean;
}

export interface CardiacCArmAngles {
  /** Positive = LAO, Negative = RAO (-60..+60 deg) */
  laoRaoDeg: number;
  /** Positive = CRAN, Negative = CAUD (-40..+45 deg) */
  cranCaudDeg: number;
  /** Detector Field of View in cm (12..25 cm) */
  fovCm: number;
  panX: number;
  panY: number;
  /** Lead collimation shutter closure 0..0.38 */
  collimationX: number;
  collimationY: number;
  viewName?: string;
}

export interface WorkingViewPreset {
  id: string;
  label: string;
  shortLabel: string;
  laoRaoDeg: number;
  cranCaudDeg: number;
  targetNote: string;
  /** Relative patient skin dose multiplier (e.g. Spider = 3.2x) */
  doseMultiplier: number;
}

export type CardiacFluoroMode = 'fluoro' | 'cine' | 'roadmap';
export type AuxPanelMode = 'heart3d' | 'ivus' | 'oct' | 'stentboost';

export type PciDeviceId = 'guide' | 'wire' | 'balloon' | 'stent' | 'nc_balloon';

export interface PciDeviceCurvePoint {
  position: Vec3;
  nodeId: string;
  radiusMm: number;
  wallContact: number;
}

export interface PciDeviceState {
  id: PciDeviceId;
  name: string;
  shortName: string;
  modelName: string;
  outerDiameterMm: number;
  color: string;
  insertionMm: number;
  pathNodeIds: string[];
  tipPosition: Vec3;
  tipNodeId: string;
  tipSubT: number;
  curvePoints: PciDeviceCurvePoint[];
  torqueDeg: number;
  distalTorqueDeg: number;
  /** Single-source-of-truth 4D comoving lumen-clamped J-tip points (wire only) */
  jTipPoints?: Vec3[];
  jTipWallContact?: number;
  jTipDeflection?: number;
  inserted: boolean;
  tipForceN: number;
  buckling: boolean;
  /** Balloon / Stent sizing specs */
  nominalDiameterMm?: number;
  nominalAtm?: number;
  rbpAtm?: number;
  lengthMm?: number;
  /** Radiopaque proximal & distal marker band 3D positions (for StentBoost & fluoro) */
  markerProxPos?: Vec3;
  markerDistPos?: Vec3;
}

export interface IndeflatorState {
  connectedDevice: 'balloon' | 'stent' | 'nc_balloon' | null;
  pressureAtm: number; // 0..22 ATM
  targetAtm: number; // 0..22 ATM
  inflatedDiameterMm: number;
  /** Visible calcific hourglass dog-boning intensity 0..1 */
  dogBoning: number;
  inflationDurationSec: number;
  ruptured: boolean;
}

export type GuideSeatingStatus =
  | 'unengaged'
  | 'coaxial'
  | 'deep_seated'
  | 'damped'
  | 'ventricularized'
  | 'kicked_out';

export interface GuideSeatingState {
  status: GuideSeatingStatus;
  /** Active backup support in Newtons (EBU 3.5 ~1.05 N, JL4 ~0.62 N, JR4 ~0.42 N) */
  backupSupportN: number;
  /** Insertion depth past ostium in mm (0..14 mm; >7 mm triggers damping/ventricularization) */
  ostialDepthMm: number;
}

export interface DeployedStentState {
  present: boolean;
  modelName: string;
  centerArcMm: number;
  nodeIds: string[];
  nominalDiameterMm: number;
  lengthMm: number;
  currentDiameterMm: number;
  /** Minimum Stent Area / Reference expansion percentage (0..105%) */
  expansionPct: number;
  malappositionMm: number;
  calciumFractured: boolean;
  curvePoints: Vec3[];
}

export interface PciCoaxialState {
  activeDevice: PciDeviceId;
  devices: Record<PciDeviceId, PciDeviceState>;
  guideSeating: GuideSeatingState;
  indeflator: IndeflatorState;
  deployedStent: DeployedStentState | null;
  hapticForceN: number;
  maxWallStress: number;
  upcomingBifurcation: {
    parentName: string;
    selectedBranchName: string;
    alternativeBranchName: string;
    alignmentScore: number;
  } | null;
}

export interface WallBulgeContact {
  position: Vec3;
  normal: Vec3;
  bulgeMm: number;
  radiusOfInfluenceMm: number;
  strain: number;
  nodeId: string;
  deviceId: PciDeviceId;
}

export interface CardiacKinematicsState {
  /** Normalized cardiac cycle phase 0..1 (0..0.34 systole, 0.34..1.0 diastole) */
  cardiacPhase: number;
  /** Normalized respiratory phase 0..1 (~0.25 Hz diaphragm sweep) */
  respPhase: number;
  breathHoldActive: boolean;
  heartRateBpm: number;
  /** Instantaneous diastolic coronary flow factor (peaks ~1.85 in diastole for LCA) */
  coronaryFlowFactor: number;
  /** Live 4D beating + deformed LPS positions aligned with graph.orderedNodeIds (N * 3) */
  livePositions: Float32Array;
  /** Live luminal radii in mm (accounting for stenosis, stent expansion, vasospasm) (N) */
  liveRadii: Float32Array;
  /** Normalized endothelial wall strain 0..1 (N) */
  wallStrain: Float32Array;
  wallContacts: WallBulgeContact[];
  maxExcursionMm: number;
  maxWallBulgeMm: number;
}

export type TimiGrade = 0 | 1 | 2 | 3;

export interface MacLabHemodynamics {
  heartRateBpm: number;
  systolicAo: number;
  diastolicAo: number;
  meanAo: number;
  systolicPd: number;
  diastolicPd: number;
  meanPd: number;
  spo2: number;
  /** Lead II / precordial ST-segment elevation in mm (0 normal, +2..+5 mm acute STEMI) */
  stElevationMm: number;
  rhythm: 'sinus' | 'stemi_sinus' | 'pvcs' | 'bradycardia' | 'av_pause';
  pressureStatus: 'normal' | 'damped' | 'ventricularized';
  /** Live resting Pd/Pa across the pressure wire */
  pdPaResting: number;
  /** Instantaneous Wave-Free Ratio (iFR, <= 0.89 ischemic) */
  ifrValue: number;
  /** Fractional Flow Reserve under hyperemia (FFR, <= 0.80 ischemic) */
  ffrValue: number;
  /** True when wire pressure sensor is distal to lesion & equalized */
  pressureWireDistal: boolean;
  wireEqualized: boolean;
  /** Remaining IC/IV Adenosine hyperemia seconds (0 = resting) */
  hyperemiaActiveSec: number;
  /** True during diastolic wave-free period (tau in [0.505, 0.994]) for Mac-Lab shading */
  wfpActive: boolean;
  timiGrade: TimiGrade;
  mbgGrade: TimiGrade;
  ctfcFrames: number;
  /** Rolling 200-sample strip chart buffers (~4 seconds @ 50 Hz) for live Mac-Lab rendering */
  stripSamples: number;
  ecgStrip: Float32Array;
  aoStrip: Float32Array;
  pdStrip: Float32Array;
  wfpStrip: Uint8Array;
  stripHead: number;
  stripTimeSec: number;
}

export interface CoronaryContrastState {
  injecting: boolean;
  rateMlPerSec: number; // 2..6 mL/s
  nodeConcentration: Record<string, number>;
  nodeFlowFactor: Record<string, number>;
  myocardialBlush: number; // 0..1
  /** ECG-gated Dynamic Coronary Roadmap arterial mask (nodeId -> 0..1) */
  roadmapConcentrations: Record<string, number>;
  roadmapCaptured: boolean;
  cineElapsedSec: number;
  cineActive: boolean;
  /** Brief contrast blood-clearance flush window for crystal-clear OCT imaging */
  octFlushActiveSec: number;
  /** Aortic cusp contrast reflux intensity 0..1 */
  aorticReflux: number;
}

export interface CoronaryComplicationsState {
  vasospasm: {
    active: boolean;
    severity: number; // 0..0.62
    segmentName: string;
    affectedNodeIds: string[];
    ntgActiveSec: number;
    ntgDosesMcg: number;
  };
  noReflow: {
    active: boolean;
    severity: number; // 0..0.85
    adenosineActiveSec: number;
  };
  perforation: {
    active: boolean;
    sealed: boolean;
    ellisGrade: 0 | 2 | 3;
    position: Vec3 | null;
    nodeId: string | null;
    segmentName: string;
    extravasationMl: number;
    plumeIntensity: number;
    tamponadeProgress: number; // 0..1
    hypotensionDeltaMmHg: number;
  };
  ischemia: {
    active: boolean;
    balloonIschemiaSec: number;
    stSurgeMm: number;
  };
  ostialDissection: boolean;
}

export interface ThoracicSkinDoseState {
  cols: number;
  rows: number;
  gridMgy: Float32Array;
  peakSkinDoseMgy: number;
  hotspotLaoRaoDeg: number;
  hotspotCranCaudDeg: number;
  alaraAdvice: string | null;
}

export interface CardiacWarning {
  id: string;
  timestampSec: number;
  severity: 'info' | 'warning' | 'critical';
  code: string;
  message: string;
}

export interface CardiacProctorStep {
  id: string;
  title: string;
  detail: string;
  completed: boolean;
  active: boolean;
}

export interface CardiacProcedureMetrics {
  procedureElapsedSec: number;
  fluoroTimeSec: number;
  cineTimeSec: number;
  cineRunsCount: number;
  dapMgyCm2: number;
  contrastUsedMl: number;
  peakForceN: number;
  complicationEvents: number;
  timiGrade: TimiGrade;
  mbgGrade: TimiGrade;
  finalStenosisPct: number;
  finalStentExpansionPct: number;
  finalFfr: number;
  finalIfr: number;
  physiologyAssessed: boolean;
  intravascularImagingUsed: boolean;
  stentBoostUsed: boolean;
  /** For physiology-deferral borderline case: operator chose optimal medical therapy */
  deferredPciAppropriately: boolean;
  finalCinePerformed: boolean;
  warnings: CardiacWarning[];
  proctorSteps: CardiacProctorStep[];
  overallScore: number; // 0..100
}

export interface CardiacCase {
  id: string;
  title: string;
  shortTitle: string;
  clinicalSyndrome:
    | 'STEMI'
    | 'NSTE-ACS'
    | 'Stable Angina'
    | 'Bifurcation PCI'
    | 'Physiology Deferral'
    | 'CTO PCI'
    | 'Bypass Graft PCI'
    | 'Aneurysm / Diagnostic'
    | 'Upcoming Rehearsal';
  urgencyTag: 'EMERGENT' | 'ELECTIVE' | 'COMPLEX' | 'PHYSIOLOGY';
  patientAge: number;
  patientSex: 'M' | 'F';
  presentation: string;
  ecgSummary: string;
  baselineStElevationMm: number;
  troponinLabel: string;
  lvefPct: number;
  accessRoute: 'Right Radial (6F)' | 'Right Femoral (6F)';
  recommendedGuide: '6F EBU 3.5' | '6F JL4' | '6F JR4' | '6F AL1' | '6F LIMA';
  recommendedStentLabel: string;
  targetVesselLabel: string;
  /** True when physiology (FFR > 0.80 / iFR > 0.89) favors medical therapy deferral over stenting */
  shouldDeferPci?: boolean;
  defaultView: CardiacCArmAngles;
  graph: CoronaryGraph;
  initialLesion: CoronaryLesionState;
  preOpHighlights: string[];
  provenance?: DatasetProvenance;
  patientProfile?: PatientClinicalProfile;
  lesionAnnotation?: LesionClinicalAnnotation;
  calloutPins?: AnatomicalCalloutPin[];
  isUpcomingCase?: boolean;
  referenceAngioImageUrl?: string;
  /** Optional bundled real human 3D Cardiac CTA volume (.nii.gz) for live 3-plane MPR */
  ctMprUrl?: string;
  ctMprLabel?: string;
  hasRealCtMpr?: boolean;
  /** Optional real AI-segmented 96x96x72 multi-class mask (.seg.gz) aligned with ctMprUrl */
  ctSegMaskUrl?: string;
  /** Optional real CT-extracted 3D cardiac & great-vessel meshes (.json.gz) */
  ctAnatomyMeshUrl?: string;
  /** Inline real anatomy meshes/mask/MPR bytes produced by Cloud/Local Auto-Segmentation */
  inlineAnatomyMeshes?: RealAnatomyMeshes;
  inlineSegMask?: Uint8Array;
  inlineMprNiiGzBytes?: Uint8Array;
  segStats?: CloudSegStats;
}

/** Portable versioned schema for localStorage ("corovist_upcoming_cases_v1") & .corovist.json export */
export interface CoroVistCasePackageV1 {
  schemaVersion: 'corovist.case.v1';
  exportedAtIso: string;
  cardiacCase: CardiacCase;
}

export interface CardiacSimulationState {
  caseId: string;
  running: boolean;
  fluoroPedalDown: boolean;
  fluoroMode: CardiacFluoroMode;
  auxPanelMode: AuxPanelMode;
  proctorEnabled: boolean;
  examMode: boolean;
  autopilotActive: boolean;
  autopilotPhase: string;
  /** Toggle 4D SCCT segment labels & anatomical callout pins (default true in Practice, false in Exam) */
  showAnnotations?: boolean;
  cArm: CardiacCArmAngles;
  coaxial: PciCoaxialState;
  lesion: CoronaryLesionState;
  kinematics: CardiacKinematicsState;
  hemo: MacLabHemodynamics;
  contrast: CoronaryContrastState;
  complications: CoronaryComplicationsState;
  skinDose: ThoracicSkinDoseState;
  metrics: CardiacProcedureMetrics;
  /** Selected pullback position 0..1 along lesion window for IVUS / OCT cross-section */
  imagingPullbackFrac: number;
}

export interface CardiacInputs {
  advanceSpeedMmPerSec: number; // -25..+25
  torqueDeltaDeg: number;
  fluoroPedalDown: boolean;
  injectingContrast: boolean;
  cineRequested: boolean;
  targetPressureAtm: number | null;
}

export interface CardiacTimelineSample {
  tSec: number;
  tipForceN: number;
  pressureAtm: number;
  meanAo: number;
  pdPa: number;
  stElevationMm: number;
  eventCode?: string;
}

export interface CardiacProcedureReport {
  timeline: CardiacTimelineSample[];
  baselineCineDataUrl?: string;
  finalCineDataUrl?: string;
  stentBoostDataUrl?: string;
  examModeUsed: boolean;
  startedAtIso: string;
}
