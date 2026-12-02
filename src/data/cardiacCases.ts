import realLibraryRaw from './realCoronaryLibrary.json';
import {
  autoGenerateCalloutPins,
  computeContrastBudgetMl,
  computeFujinoScore,
  computeJCtoScore,
  computeQcaLandingMetrics,
  computeSyntaxIScore,
  deriveAccAhaClass,
  estimateBaselinePhysiology,
  formatScctLabel,
  pickOptimalWorkingView,
  SCCT_SEGMENT_CATALOG,
} from './scctSegments';
import type {
  AnatomyTemplateId,
  CardiacCase,
  CoronaryDominance,
  CoronaryGraph,
  CoronaryLesionState,
  CoronaryNode,
  CoronaryTerritory,
  CoronaryZone,
  DatasetProvenance,
  LesionClinicalAnnotation,
  MedinaClass,
  PatientClinicalProfile,
  ScctSegmentNumber,
  Vec3,
  WorkingViewPreset,
} from '../types/coronary';

// ============================================================================
// Standard Coronary Cath-Lab C-Arm Working View Presets
// Positive laoRaoDeg = LAO, Negative = RAO
// Positive cranCaudDeg = CRAN, Negative = CAUD
// ============================================================================
export const CARDIAC_WORKING_VIEWS: WorkingViewPreset[] = [
  {
    id: 'spider',
    label: 'Spider (LAO 45° CAUD 30°)',
    shortLabel: 'Spider',
    laoRaoDeg: 45,
    cranCaudDeg: -30,
    targetNote: 'Unfolds LMCA bifurcation & proximal LAD / LCx ostia',
    doseMultiplier: 3.2,
  },
  {
    id: 'rao_cran',
    label: 'RAO 30° CRAN 25°',
    shortLabel: 'RAO Cran',
    laoRaoDeg: -30,
    cranCaudDeg: 25,
    targetNote: 'Elongates mid-LAD, diagonal branches & septal perforators',
    doseMultiplier: 1.5,
  },
  {
    id: 'lao_cran',
    label: 'LAO 40° CRAN 25°',
    shortLabel: 'LAO Cran',
    laoRaoDeg: 40,
    cranCaudDeg: 25,
    targetNote: 'Separates mid-LAD from D1/D2 & opens distal RCA crux',
    doseMultiplier: 2.1,
  },
  {
    id: 'rao_caud',
    label: 'RAO 30° CAUD 20°',
    shortLabel: 'RAO Caud',
    laoRaoDeg: -30,
    cranCaudDeg: -20,
    targetNote: 'Unfolds LCx & obtuse marginals (lowest thoracic skin dose)',
    doseMultiplier: 1.4,
  },
  {
    id: 'lao_rca',
    label: 'LAO 45° Straight',
    shortLabel: 'LAO RCA',
    laoRaoDeg: 45,
    cranCaudDeg: 0,
    targetNote: 'Classic open C-loop of proximal-to-distal RCA',
    doseMultiplier: 1.6,
  },
  {
    id: 'ap_cran',
    label: 'AP CRAN 35°',
    shortLabel: 'AP Cran',
    laoRaoDeg: 0,
    cranCaudDeg: 35,
    targetNote: 'Proximal-to-mid LAD axis & bifurcation carina separation',
    doseMultiplier: 1.7,
  },
];

// ============================================================================
// Real Human Coronary Library Typing & Hydration Helpers
// ============================================================================
export type RealLibraryTreeKey =
  | 'icx_1'
  | 'icx_3'
  | 'icx_16'
  | 'icx_25'
  | 'icx_56'
  | 'icx_7'
  | 'icx_326'
  | 'icx_668'
  | 'icx_312'
  | 'icx_43'
  | 'vmr_0066'
  | 'vmr_0076'
  | 'vmr_0074';

// Compact tuple from scripts/extract_real_coronary_cases.py:
// [id, parentId, x, y, z, radiusMm, territory, zone, scctSegment (0 if aorta), scctAbbr]
type CompactNodeTuple = [
  string,
  string | null,
  number,
  number,
  number,
  number,
  CoronaryTerritory,
  CoronaryZone,
  number,
  string,
];

interface CompactRealTree {
  key: RealLibraryTreeKey;
  source: 'IMAGECAS_X_REAL_CTA' | 'VMR_REAL_CTA';
  subjectId: string;
  dominance: CoronaryDominance;
  rootNodeId: string;
  aorticRootNodeId: string;
  lmcaOstiumId: string;
  rcaOstiumId: string;
  svgOstiumId?: string;
  nodes: CompactNodeTuple[];
}

interface CompactRealLibrary {
  version: string;
  trees: Record<RealLibraryTreeKey, CompactRealTree>;
}

const REAL_LIBRARY = realLibraryRaw as unknown as CompactRealLibrary;

export interface AnatomyTemplateDescriptor {
  id: AnatomyTemplateId;
  treeKey: RealLibraryTreeKey;
  label: string;
  shortLabel: string;
  dominance: CoronaryDominance;
  sourceLabel: string;
  description: string;
}

export const ANATOMY_TEMPLATES: AnatomyTemplateDescriptor[] = [
  {
    id: 'right_dom',
    treeKey: 'icx_1',
    label: 'Right-Dominant Human CCTA (ImageCAS-X #1)',
    shortLabel: 'Right-Dom',
    dominance: 'right',
    sourceLabel: 'ImageCAS-X v3 · CC BY 4.0',
    description: 'Classic right-dominant anatomy with rich LAD/D1/D2, LCx/OM1/OM2, and dominant RCA-PDA.',
  },
  {
    id: 'left_dom',
    treeKey: 'icx_312',
    label: 'Left-Dominant Human CCTA (ImageCAS-X #312)',
    shortLabel: 'Left-Dom',
    dominance: 'left',
    sourceLabel: 'ImageCAS-X v3 · CC BY 4.0',
    description: '19-branch dominant LCx giving rise to L-PDA (Seg 15) & L-PLB (Seg 18) with small RCA.',
  },
  {
    id: 'co_dom',
    treeKey: 'icx_43',
    label: 'Co-Dominant + LM Trifurcation (ImageCAS-X #43)',
    shortLabel: 'Co-Dom',
    dominance: 'co_dominant',
    sourceLabel: 'ImageCAS-X v3 · CC BY 4.0',
    description: 'Balanced dual posterior supply (R-PDA + L-PDA) with LM trifurcation Ramus Intermedius (Seg 17).',
  },
  {
    id: 'shepherds_crook',
    treeKey: 'icx_7',
    label: "Shepherd's Crook High-Takeoff RCA (ImageCAS-X #7)",
    shortLabel: "Shepherd's Crook",
    dominance: 'right',
    sourceLabel: 'ImageCAS-X v3 · CC BY 4.0',
    description: 'Superior +4.9 mm ascending proximal RCA takeoff challenging standard JR4 guide backup.',
  },
  {
    id: 'lm_trifurcation',
    treeKey: 'icx_668',
    label: 'Left-Dom LM Trifurcation (ImageCAS-X #668)',
    shortLabel: 'LM Trifurcation',
    dominance: 'left',
    sourceLabel: 'ImageCAS-X v3 · CC BY 4.0',
    description: 'Left-dominant LM trifurcation into LAD, Ramus Intermedius (Seg 17), and dominant LCx.',
  },
  {
    id: 'post_cabg',
    treeKey: 'vmr_0076',
    label: 'Post-CABG SVG + Patent LIMA (VMR 0076)',
    shortLabel: 'Post-CABG',
    dominance: 'right',
    sourceLabel: 'SimVascular VMR · Open License',
    description: '72F post-bypass anatomy with aorto-coronary SVG conduit (4.6 mm Ø) and patent LIMA-to-LAD.',
  },
  {
    id: 'normal_full_aorta',
    treeKey: 'vmr_0066',
    label: 'Normal Full-Aorta 24-Branch CT (VMR 0066)',
    shortLabel: 'Full Normal CT',
    dominance: 'right',
    sourceLabel: 'SimVascular VMR · Open License',
    description: '63F healthy complete aortic root and 24-branch coronary tree ideal for physiology training.',
  },
];

// LV axis constants for consistent apexFrac & 4D kinematics
const LV_BASE: Vec3 = { x: 5, y: 2, z: -12 };
const LV_AXIS_RAW: Vec3 = { x: 0.48, y: -0.53, z: -0.7 };
const LV_AXIS_LEN = Math.hypot(LV_AXIS_RAW.x, LV_AXIS_RAW.y, LV_AXIS_RAW.z);
const LV_AXIS: Vec3 = {
  x: LV_AXIS_RAW.x / LV_AXIS_LEN,
  y: LV_AXIS_RAW.y / LV_AXIS_LEN,
  z: LV_AXIS_RAW.z / LV_AXIS_LEN,
};
const LV_LENGTH_MM = 80;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function vDist(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function vSub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function vCross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function computeApexFrac(pos: Vec3, territory: CoronaryTerritory): number {
  if (territory === 'AORTA') return 0;
  const dx = pos.x - LV_BASE.x;
  const dy = pos.y - LV_BASE.y;
  const dz = pos.z - LV_BASE.z;
  return clamp((dx * LV_AXIS.x + dy * LV_AXIS.y + dz * LV_AXIS.z) / LV_LENGTH_MM, 0, 1);
}

function deriveSegmentName(
  id: string,
  zone: CoronaryZone,
  scctNum: number,
  abbr: string,
  treeKey: RealLibraryTreeKey
): string {
  if (zone === 'aorta_root') {
    if (id.startsWith('lsinus')) return 'Left Coronary Sinus';
    if (id.startsWith('rsinus')) return 'Right Coronary Sinus';
    if (id.startsWith('svg_ao')) return 'SVG Aortic Anastomosis';
    if (id.startsWith('ao_ann')) return 'Aortic Valve Annulus';
    return 'Ascending Aorta';
  }
  if (abbr === 'SVG') {
    if (zone === 'ostium') return 'SVG Aortic Ostium';
    if (zone === 'rca_prox') return 'Proximal SVG Graft';
    if (zone === 'rca_mid') return 'Mid SVG Graft Body';
    return 'Distal SVG Anastomosis';
  }
  if (abbr === 'LIMA') return 'Patent LIMA-to-LAD Graft';
  if (zone === 'ostium') {
    if (id === 'lmca_0') return 'LMCA Ostium';
    if (id === 'rca_0') return 'RCA Ostium';
    return `${abbr} Ostium`;
  }
  if (treeKey === 'vmr_0074') {
    if (zone === 'lad_prox' || zone === 'lmca') return 'Giant LM/pLAD Aneurysm';
    if (zone === 'rca_prox') return 'Giant Proximal RCA Aneurysm';
  }
  if (scctNum >= 1 && scctNum <= 18) {
    return SCCT_SEGMENT_CATALOG[scctNum as ScctSegmentNumber].name;
  }
  return abbr || 'Coronary Segment';
}

/**
 * Corrects partial-volume CCTA luminal shrinkage on main epicardial trunks while faithfully
 * preserving real relative taper, focal CAD dips, SVG caliber, and Kawasaki giant aneurysms.
 */
function calibrateEpicardialRadius(
  rawR: number,
  territory: CoronaryTerritory,
  zone: CoronaryZone,
  treeKey: RealLibraryTreeKey
): number {
  if (territory === 'AORTA') return rawR;
  if (treeKey === 'vmr_0074' && rawR > 2.6) {
    // Preserve genuine 13.8 - 20.2 mm Ø giant Kawasaki coronary aneurysms verbatim
    return rawR;
  }
  if (treeKey === 'vmr_0076' && rawR > 1.8) {
    // Preserve genuine 4.6 - 6.0 mm Ø SVG graft caliber verbatim
    return rawR;
  }
  if (zone === 'ostium' && territory === 'LMCA') return Math.max(2.05, rawR * 1.18);
  if (zone === 'lmca') return Math.max(1.95, rawR * 1.16);
  if (zone === 'ostium' && territory === 'RCA') return Math.max(1.65, rawR * 1.15);
  if (zone === 'lad_prox' || zone === 'rca_prox') return Math.max(1.42, rawR * 1.18);
  if (zone === 'lad_mid' || zone === 'rca_mid' || zone === 'lcx') return Math.max(1.18, rawR * 1.16);
  if (zone === 'lad_dist' || zone === 'rca_dist') return Math.max(0.86, rawR * 1.1);
  if (zone === 'diagonal' || zone === 'om' || zone === 'pda_plv') return Math.max(0.74, rawR * 1.08);
  return Math.max(0.58, rawR);
}

export interface BuildRealTreeOptions {
  targetTerritory?: CoronaryTerritory;
  targetOstiumOverride?: string;
  stemiAkinesia?: 'anterior' | 'inferior' | 'none';
  anatomyTemplateId?: AnatomyTemplateId;
}

export function buildGraphFromRealTree(
  treeKey: RealLibraryTreeKey,
  targetSystem: 'LCA' | 'RCA',
  options: BuildRealTreeOptions = {}
): CoronaryGraph {
  const rawTree = REAL_LIBRARY.trees[treeKey];
  if (!rawTree) {
    throw new Error(`Unknown real coronary tree key: ${treeKey}`);
  }

  const targetTerritory: CoronaryTerritory =
    options.targetTerritory ?? (targetSystem === 'RCA' ? 'RCA' : 'LAD');
  const akinesia = options.stemiAkinesia ?? 'none';

  const nodes: Record<string, CoronaryNode> = {};
  for (let i = 0; i < rawTree.nodes.length; i++) {
    const [id, parentId, x, y, z, rawR, territory, zone, scctRaw, abbr] = rawTree.nodes[i];
    const pos: Vec3 = { x, y, z };
    const radius = Number(calibrateEpicardialRadius(rawR, territory, zone, treeKey).toFixed(2));
    const apexFrac = computeApexFrac(pos, territory);

    let contractility = 1.0;
    if (territory === 'AORTA') contractility = 0.25;
    else if (territory === 'LMCA') contractility = 0.65;
    else if (akinesia === 'anterior' && territory === 'LAD' && zone !== 'lad_prox') {
      contractility = 0.28;
    } else if (akinesia === 'anterior' && territory === 'LAD' && zone === 'lad_prox') {
      contractility = 0.65;
    } else if (akinesia === 'inferior' && territory === 'RCA' && zone !== 'rca_prox' && zone !== 'ostium') {
      contractility = 0.4;
    }

    const isTargetTerritory =
      targetTerritory === 'RCA'
        ? territory === 'RCA'
        : targetTerritory === 'LCx'
        ? territory === 'LCx' || territory === 'LMCA'
        : territory === 'LAD' || territory === 'LMCA';

    const scctSegment =
      scctRaw >= 1 && scctRaw <= 18 ? (scctRaw as ScctSegmentNumber) : undefined;

    nodes[id] = {
      id,
      position: pos,
      radius,
      parentId,
      childrenIds: [],
      territory,
      zone,
      segmentName: deriveSegmentName(id, zone, scctRaw, abbr, treeKey),
      arcLengthFromRoot: 0,
      curvature: 0,
      isTargetTerritory,
      contractility,
      apexFrac,
      scctSegment,
      scctAbbr: abbr || undefined,
    };
  }

  // Link parent -> children
  for (const id of Object.keys(nodes)) {
    const pid = nodes[id].parentId;
    if (pid && nodes[pid]) {
      nodes[pid].childrenIds.push(id);
    }
  }

  // BFS topological order from rootNodeId
  const orderedNodeIds: string[] = [];
  const queue: string[] = [rawTree.rootNodeId];
  let head = 0;
  while (head < queue.length) {
    const id = queue[head++];
    orderedNodeIds.push(id);
    const ch = nodes[id].childrenIds;
    for (let i = 0; i < ch.length; i++) {
      queue.push(ch[i]);
    }
  }

  // Compute exact arc lengths & Menger curvature (1/mm)
  nodes[rawTree.rootNodeId].arcLengthFromRoot = 0;
  for (let i = 0; i < orderedNodeIds.length; i++) {
    const id = orderedNodeIds[i];
    const node = nodes[id];
    const parent = node.parentId ? nodes[node.parentId] : null;
    if (parent) {
      node.arcLengthFromRoot = parent.arcLengthFromRoot + vDist(parent.position, node.position);
    }
    const child = node.childrenIds.length > 0 ? nodes[node.childrenIds[0]] : null;
    if (parent && child) {
      const v1 = vSub(node.position, parent.position);
      const v2 = vSub(child.position, node.position);
      const v3 = vSub(child.position, parent.position);
      const cross = vCross(v1, v2);
      const crossMag = Math.hypot(cross.x, cross.y, cross.z);
      const denom =
        Math.hypot(v1.x, v1.y, v1.z) *
        Math.hypot(v2.x, v2.y, v2.z) *
        Math.hypot(v3.x, v3.y, v3.z);
      node.curvature = denom > 1e-6 ? clamp((2 * crossMag) / denom, 0, 0.45) : 0;
    } else {
      node.curvature = 0;
    }
  }

  const targetOstiumNodeId =
    options.targetOstiumOverride && nodes[options.targetOstiumOverride]
      ? options.targetOstiumOverride
      : targetSystem === 'RCA'
      ? rawTree.rcaOstiumId
      : rawTree.lmcaOstiumId;

  return {
    rootNodeId: rawTree.rootNodeId,
    targetOstiumNodeId,
    aorticRootNodeId: rawTree.aorticRootNodeId,
    targetSystem,
    nodes,
    orderedNodeIds,
    targetTerritory,
    dominance: rawTree.dominance,
    anatomyTemplateId: options.anatomyTemplateId,
  };
}

/** Backward-compatible v1 graph builder — now powered by audited real human CCTA trees! */
export function buildCoronaryGraph(
  targetSystem: 'LCA' | 'RCA',
  variant: 'standard' | 'bifurcation' | 'stemi_anterior' | 'stemi_inferior' = 'standard'
): CoronaryGraph {
  if (targetSystem === 'RCA') {
    return buildGraphFromRealTree(
      variant === 'stemi_inferior' ? 'icx_25' : 'icx_1',
      'RCA',
      {
        stemiAkinesia: variant === 'stemi_inferior' ? 'inferior' : 'none',
        anatomyTemplateId: 'right_dom',
      }
    );
  }
  if (variant === 'bifurcation') {
    return buildGraphFromRealTree('icx_16', 'LCA', { anatomyTemplateId: 'right_dom' });
  }
  if (variant === 'stemi_anterior') {
    return buildGraphFromRealTree('icx_1', 'LCA', {
      stemiAkinesia: 'anterior',
      anatomyTemplateId: 'right_dom',
    });
  }
  return buildGraphFromRealTree('icx_3', 'LCA', { anatomyTemplateId: 'right_dom' });
}

// ============================================================================
// Lesion & Clinical Dossier Hydration Helpers
// ============================================================================
function getVesselChain(graph: CoronaryGraph, prefix: string): string[] {
  const chain: string[] = [];
  for (let i = 0; i < graph.orderedNodeIds.length; i++) {
    const id = graph.orderedNodeIds[i];
    const node = graph.nodes[id];
    if (id.startsWith(`${prefix}_`) && node.zone !== 'aorta_root') {
      chain.push(id);
    }
  }
  chain.sort((a, b) => graph.nodes[a].arcLengthFromRoot - graph.nodes[b].arcLengthFromRoot);
  return chain;
}

/**
 * Picks a lesion anchor along a main vessel chain at a specific millimeter distance past
 * `graph.targetOstiumNodeId` (ensuring neutral 0° wire tracking reaches across the lesion
 * with ample distal runway for pressure-wire Pd / TIMI 3 assessment).
 */
function buildLesionAtRelArc(
  graph: CoronaryGraph,
  chainPrefix: string,
  targetRelArcMm: number,
  params: Omit<CoronaryLesionState, 'anchorNodeId' | 'coveredNodeIds' | 'centerArcMm'>,
  explicitAnchorId?: string
): CoronaryLesionState {
  const chain = getVesselChain(graph, chainPrefix);
  const ostArc = graph.nodes[graph.targetOstiumNodeId]?.arcLengthFromRoot ?? 0;

  let anchorNodeId = explicitAnchorId && graph.nodes[explicitAnchorId] ? explicitAnchorId : chain[0];
  if (!explicitAnchorId) {
    let bestDiff = Infinity;
    // Keep at least 2 nodes from start and 6 nodes from distal tip so wire always clears lesion
    const minIdx = Math.min(2, Math.max(0, chain.length - 1));
    const maxIdx = Math.max(minIdx, chain.length - 7);
    for (let i = minIdx; i <= maxIdx; i++) {
      const rel = graph.nodes[chain[i]].arcLengthFromRoot - ostArc;
      const diff = Math.abs(rel - targetRelArcMm);
      if (diff < bestDiff) {
        bestDiff = diff;
        anchorNodeId = chain[i];
      }
    }
  }

  const centerArcMm = graph.nodes[anchorNodeId].arcLengthFromRoot;
  const halfLen = params.lengthMm * 0.5;
  const coveredNodeIds = chain.filter(
    (id) => Math.abs(graph.nodes[id].arcLengthFromRoot - centerArcMm) <= halfLen
  );
  if (!coveredNodeIds.includes(anchorNodeId)) {
    coveredNodeIds.push(anchorNodeId);
  }
  coveredNodeIds.sort((a, b) => graph.nodes[a].arcLengthFromRoot - graph.nodes[b].arcLengthFromRoot);

  return {
    ...params,
    anchorNodeId,
    coveredNodeIds,
    centerArcMm,
  };
}

interface AnnotationBuildSpec {
  scctSegment: ScctSegmentNumber;
  dominance: CoronaryDominance;
  medinaClass?: MedinaClass;
  bifurcationAngleDeg?: number;
  trifurcationSegments?: 0 | 1 | 2 | 3 | 4;
  severeTortuosity?: boolean;
  isCto?: boolean;
  isDegeneratedSvg?: boolean;
  ctoBluntStump?: boolean;
  ctoBridgingCollaterals?: boolean;
  additionalLesions?: Array<{ scctSegment: ScctSegmentNumber; stenosisPct: number; calcific?: boolean }>;
}

function buildLesionAnnotation(
  graph: CoronaryGraph,
  lesion: CoronaryLesionState,
  spec: AnnotationBuildSpec
): LesionClinicalAnnotation {
  const meta = SCCT_SEGMENT_CATALOG[spec.scctSegment];
  const fujino = computeFujinoScore(
    lesion.calcificationArcDeg,
    lesion.calcificationThicknessMm,
    lesion.lengthMm
  );
  const jCto = spec.isCto
    ? computeJCtoScore({
        bluntStump: Boolean(spec.ctoBluntStump),
        calcification: lesion.calcificationArcDeg >= 120,
        bendGe45Deg: Boolean(spec.severeTortuosity),
        lengthGe15Mm: lesion.lengthMm >= 15,
      })
    : undefined;

  const syntax = computeSyntaxIScore({
    scctSegment: spec.scctSegment,
    dominance: spec.dominance,
    stenosisPct: lesion.initialStenosisPct,
    lengthMm: lesion.lengthMm,
    calcificationArcDeg: lesion.calcificationArcDeg,
    thrombusBurden: lesion.thrombusBurden,
    medinaClass: spec.medinaClass,
    bifurcationAngleDeg: spec.bifurcationAngleDeg,
    trifurcationSegments: spec.trifurcationSegments,
    isAortoOstial: meta.isAortoOstial,
    severeTortuosity: spec.severeTortuosity,
    isCto: spec.isCto,
    ctoAgeGt3Mo: spec.isCto,
    ctoBluntStump: spec.ctoBluntStump,
    ctoBridgingCollaterals: spec.ctoBridgingCollaterals,
    ctoSideBranchAtOcclusion: Boolean(lesion.sideBranchNodeId),
    additionalLesions: spec.additionalLesions,
  });

  const accAhaClass = deriveAccAhaClass({
    lengthMm: lesion.lengthMm,
    stenosisPct: lesion.initialStenosisPct,
    calcificationArcDeg: lesion.calcificationArcDeg,
    thrombusBurden: lesion.thrombusBurden,
    medinaClass: spec.medinaClass,
    isAortoOstial: meta.isAortoOstial,
    severeTortuosity: spec.severeTortuosity,
    isCto: spec.isCto,
    isDegeneratedSvg: spec.isDegeneratedSvg,
  });

  const qca = computeQcaLandingMetrics(graph, lesion);
  const phys = estimateBaselinePhysiology(
    lesion.initialStenosisPct,
    lesion.lengthMm,
    lesion.referenceDiameterMm
  );

  return {
    scctSegment: spec.scctSegment,
    scctLabel: formatScctLabel(spec.scctSegment),
    syntaxSegmentId: meta.syntaxSegmentId,
    accAhaClass,
    medinaClass: spec.medinaClass,
    bifurcationAngleDeg: spec.bifurcationAngleDeg,
    fujinoCalciumScore: fujino,
    jCto,
    syntax,
    qca,
    baselineExpectedIfr: phys.expectedIfr,
    baselineExpectedFfr: phys.expectedFfr,
  };
}

function makeIcxProvenance(subjectId: string, nodeCount: number, summary: string): DatasetProvenance {
  return {
    sourceKind: 'IMAGECAS_X_REAL_CTA',
    isRealHumanAnatomy: true,
    repositoryLabel: 'ImageCAS-X v3 (DTU / Rigshospitalet)',
    sourceSubjectId: subjectId,
    licenseLabel: 'CC BY 4.0',
    attributionUrl: 'https://doi.org/10.5281/zenodo.23894668',
    geometrySummary: `Real human CCTA · ${nodeCount} nodes · ${summary}`,
  };
}

function makeVmrProvenance(subjectId: string, nodeCount: number, summary: string): DatasetProvenance {
  return {
    sourceKind: 'VMR_REAL_CTA',
    isRealHumanAnatomy: true,
    repositoryLabel: 'SimVascular VMR (Stanford / NIH)',
    sourceSubjectId: subjectId,
    licenseLabel: 'VMR Open Research License',
    attributionUrl: 'https://www.vascularmodel.com/',
    geometrySummary: `Real human CT · ${nodeCount} nodes · ${summary}`,
  };
}

function makePatientProfile(
  caseCode: string,
  dominance: CoronaryDominance,
  hr: number,
  bpSys: number,
  bpDia: number,
  egfr: number,
  operatorNotes: string
): PatientClinicalProfile {
  return {
    caseCode,
    dominance,
    baselineHrBpm: hr,
    baselineBpSys: bpSys,
    baselineBpDia: bpDia,
    egfrMlMin: egfr,
    contrastBudgetMl: computeContrastBudgetMl(egfr),
    operatorNotes,
  };
}

// ============================================================================
// 12 Curated, Fully Annotated, Real-Human-Data Clinical Cases
// First 5 preserve canonical case IDs for seamless engine & test compatibility;
// Cases 6–12 add Left-Dom LM Trifurcation, Co-Dom Multi-Vessel, RCA CTO,
// Shepherd's Crook RCA, Post-CABG SVG/LIMA, Kawasaki Giant Aneurysm & Normal CT.
// ============================================================================
let cachedCases: CardiacCase[] | null = null;

export function getCardiacCases(): CardiacCase[] {
  if (cachedCases) return cachedCases;

  // --------------------------------------------------------------------------
  // 1. stemi_lad_prox — ImageCAS-X #1 (R-Dom CAD · Anterior STEMI Prox-LAD Seg 6)
  // --------------------------------------------------------------------------
  const g1 = buildGraphFromRealTree('icx_1', 'LCA', {
    targetTerritory: 'LAD',
    stemiAkinesia: 'anterior',
    anatomyTemplateId: 'right_dom',
  });
  const l1 = buildLesionAtRelArc(
    g1,
    'lad',
    18,
    {
      lengthMm: 16,
      referenceDiameterMm: 3.45,
      percentDiameterStenosis: 100,
      initialStenosisPct: 100,
      calcificationArcDeg: 45,
      calcificationThicknessMm: 0.35,
      calciumFractured: false,
      thrombusBurden: 0.92,
      morphology: 'thrombotic_soft',
      preDilated: false,
      stented: false,
      stentExpansionPct: 0,
      stentMalappositionMm: 0,
      postDilated: false,
    },
    g1.nodes['lad_1'] ? 'lad_1' : undefined
  );
  const ann1 = buildLesionAnnotation(g1, l1, { scctSegment: 6, dominance: 'right' });
  const pins1 = autoGenerateCalloutPins(g1, l1, ann1, [
    {
      id: 'pin_d1_origin',
      nodeId: g1.nodes['d1_0'] ? 'd1_0' : l1.anchorNodeId,
      kind: 'side_branch',
      shortLabel: 'D1 Origin',
      detail: 'Large anterolateral First Diagonal (Seg 9) arising adjacent to proximal LAD culprit.',
      severity: 'info',
    },
  ]);

  // --------------------------------------------------------------------------
  // 1b. cta-cardio-real-lad — Real Full-Thorax 3D Cardiac CTA (3D Slicer BSD + ICX #16)
  // --------------------------------------------------------------------------
  const gCtaReal = buildGraphFromRealTree('icx_16', 'LCA', {
    targetTerritory: 'LAD',
    anatomyTemplateId: 'right_dom',
  });
  const lCtaReal = buildLesionAtRelArc(gCtaReal, 'lad', 42, {
    lengthMm: 20,
    referenceDiameterMm: 3.25,
    percentDiameterStenosis: 84,
    initialStenosisPct: 84,
    calcificationArcDeg: 165,
    calcificationThicknessMm: 0.62,
    calciumFractured: false,
    thrombusBurden: 0.24,
    morphology: 'fibro_lipid',
    preDilated: false,
    stented: false,
    stentExpansionPct: 0,
    stentMalappositionMm: 0,
    postDilated: false,
  });
  const annCtaReal = buildLesionAnnotation(gCtaReal, lCtaReal, {
    scctSegment: 7,
    dominance: 'right',
  });
  const pinsCtaReal = autoGenerateCalloutPins(gCtaReal, lCtaReal, annCtaReal);

  // --------------------------------------------------------------------------
  // 2. calcific_lad_mid — ImageCAS-X #3 (R-Dom CAD · Calcific Mid-LAD Seg 7, Fujino 4)
  // --------------------------------------------------------------------------
  const g2 = buildGraphFromRealTree('icx_3', 'LCA', {
    targetTerritory: 'LAD',
    anatomyTemplateId: 'right_dom',
  });
  const l2 = buildLesionAtRelArc(g2, 'lad', 44, {
    lengthMm: 18,
    referenceDiameterMm: 3.0,
    percentDiameterStenosis: 86,
    initialStenosisPct: 86,
    calcificationArcDeg: 270,
    calcificationThicknessMm: 0.85,
    calciumFractured: false,
    thrombusBurden: 0.08,
    morphology: 'calcific_nodule',
    preDilated: false,
    stented: false,
    stentExpansionPct: 0,
    stentMalappositionMm: 0,
    postDilated: false,
  });
  const ann2 = buildLesionAnnotation(g2, l2, { scctSegment: 7, dominance: 'right' });
  const pins2 = autoGenerateCalloutPins(g2, l2, ann2);

  // --------------------------------------------------------------------------
  // 3. stemi_rca_mid — ImageCAS-X #25 (R-Dom CAD + LM Trifurcation · Inferior STEMI Mid-RCA Seg 2)
  // --------------------------------------------------------------------------
  const g3 = buildGraphFromRealTree('icx_25', 'RCA', {
    targetTerritory: 'RCA',
    stemiAkinesia: 'inferior',
    anatomyTemplateId: 'right_dom',
  });
  const l3 = buildLesionAtRelArc(g3, 'rca', 38, {
    lengthMm: 16,
    referenceDiameterMm: 3.45,
    percentDiameterStenosis: 98,
    initialStenosisPct: 98,
    calcificationArcDeg: 65,
    calcificationThicknessMm: 0.42,
    calciumFractured: false,
    thrombusBurden: 0.85,
    morphology: 'thrombotic_soft',
    preDilated: false,
    stented: false,
    stentExpansionPct: 0,
    stentMalappositionMm: 0,
    postDilated: false,
  });
  const ann3 = buildLesionAnnotation(g3, l3, { scctSegment: 2, dominance: 'right' });
  const pins3 = autoGenerateCalloutPins(g3, l3, ann3);

  // --------------------------------------------------------------------------
  // 4. bifurcation_lad_d1 — ImageCAS-X #16 (R-Dom CAD · Medina 1,1,1 Wrap-Around LAD/D1)
  // --------------------------------------------------------------------------
  const g4 = buildGraphFromRealTree('icx_16', 'LCA', {
    targetTerritory: 'LAD',
    anatomyTemplateId: 'right_dom',
  });
  const d1Node4 = g4.nodes['d1_0'];
  const bifAnchor4 = d1Node4?.parentId ?? undefined;
  const l4 = buildLesionAtRelArc(
    g4,
    'lad',
    35,
    {
      lengthMm: 20,
      referenceDiameterMm: 3.15,
      percentDiameterStenosis: 82,
      initialStenosisPct: 82,
      calcificationArcDeg: 110,
      calcificationThicknessMm: 0.55,
      calciumFractured: false,
      thrombusBurden: 0.15,
      morphology: 'fibro_lipid',
      preDilated: false,
      stented: false,
      stentExpansionPct: 0,
      stentMalappositionMm: 0,
      postDilated: false,
      sideBranchNodeId: d1Node4?.id,
      sideBranchJailed: false,
    },
    bifAnchor4
  );
  const ann4 = buildLesionAnnotation(g4, l4, {
    scctSegment: 6,
    dominance: 'right',
    medinaClass: '1,1,1',
    bifurcationAngleDeg: 54,
  });
  const pins4 = autoGenerateCalloutPins(g4, l4, ann4);

  // --------------------------------------------------------------------------
  // 5. borderline_lcx_ffr — ImageCAS-X #326 (Left-Dom CAD · Borderline 58% Left-Dom LCx/OM1 Deferral)
  // --------------------------------------------------------------------------
  const g5 = buildGraphFromRealTree('icx_326', 'LCA', {
    targetTerritory: 'LCx',
    anatomyTemplateId: 'left_dom',
  });
  const l5 = buildLesionAtRelArc(g5, 'lcx', 42, {
    lengthMm: 14,
    referenceDiameterMm: 2.85,
    percentDiameterStenosis: 58,
    initialStenosisPct: 58,
    calcificationArcDeg: 75,
    calcificationThicknessMm: 0.4,
    calciumFractured: false,
    thrombusBurden: 0.02,
    morphology: 'borderline_fibrous',
    preDilated: false,
    stented: false,
    stentExpansionPct: 0,
    stentMalappositionMm: 0,
    postDilated: false,
  });
  const ann5 = buildLesionAnnotation(g5, l5, { scctSegment: 11, dominance: 'left' });
  const pins5 = autoGenerateCalloutPins(g5, l5, ann5);

  // --------------------------------------------------------------------------
  // 6. left-dom-lm-trifurcation — ImageCAS-X #668 (Left-Dom CAD + LM Trifurcation · Distal LM/pLAD)
  // --------------------------------------------------------------------------
  const g6 = buildGraphFromRealTree('icx_668', 'LCA', {
    targetTerritory: 'LAD',
    anatomyTemplateId: 'lm_trifurcation',
  });
  const imNode6 = g6.nodes['im_0'];
  const l6 = buildLesionAtRelArc(g6, 'lad', 28, {
    lengthMm: 18,
    referenceDiameterMm: 3.35,
    percentDiameterStenosis: 88,
    initialStenosisPct: 88,
    calcificationArcDeg: 145,
    calcificationThicknessMm: 0.62,
    calciumFractured: false,
    thrombusBurden: 0.14,
    morphology: 'fibro_lipid',
    preDilated: false,
    stented: false,
    stentExpansionPct: 0,
    stentMalappositionMm: 0,
    postDilated: false,
    sideBranchNodeId: imNode6?.id,
    sideBranchJailed: false,
  });
  const ann6 = buildLesionAnnotation(g6, l6, {
    scctSegment: 5,
    dominance: 'left',
    medinaClass: '1,1,0',
    bifurcationAngleDeg: 62,
    trifurcationSegments: 2,
    additionalLesions: [{ scctSegment: 11, stenosisPct: 65 }],
  });
  const pins6 = autoGenerateCalloutPins(g6, l6, ann6, [
    {
      id: 'pin_ramus_trif',
      nodeId: imNode6 ? imNode6.id : l6.anchorNodeId,
      kind: 'carina_shift',
      shortLabel: 'LM Trif (RI)',
      detail: 'Left-dominant LM trifurcation into LAD, Ramus Intermedius (Seg 17), and dominant LCx.',
      severity: 'hazard',
    },
  ]);

  // --------------------------------------------------------------------------
  // 7. codom-multivessel-lad — ImageCAS-X #43 (Co-Dom CAD + LM Trifurcation · Mid-LAD Seg 7)
  // --------------------------------------------------------------------------
  const g7 = buildGraphFromRealTree('icx_43', 'LCA', {
    targetTerritory: 'LAD',
    anatomyTemplateId: 'co_dom',
  });
  const l7 = buildLesionAtRelArc(g7, 'lad', 40, {
    lengthMm: 22,
    referenceDiameterMm: 3.1,
    percentDiameterStenosis: 84,
    initialStenosisPct: 84,
    calcificationArcDeg: 210,
    calcificationThicknessMm: 0.72,
    calciumFractured: false,
    thrombusBurden: 0.08,
    morphology: 'calcific_nodule',
    preDilated: false,
    stented: false,
    stentExpansionPct: 0,
    stentMalappositionMm: 0,
    postDilated: false,
  });
  const ann7 = buildLesionAnnotation(g7, l7, {
    scctSegment: 7,
    dominance: 'co_dominant',
    additionalLesions: [
      { scctSegment: 12, stenosisPct: 70 },
      { scctSegment: 2, stenosisPct: 65 },
    ],
  });
  const pins7 = autoGenerateCalloutPins(g7, l7, ann7);

  // --------------------------------------------------------------------------
  // 8. calcific-rca-cto — ImageCAS-X #56 (R-Dom CAD · Calcific Mid-RCA CTO Seg 2, J-CTO 3)
  // --------------------------------------------------------------------------
  const g8 = buildGraphFromRealTree('icx_56', 'RCA', {
    targetTerritory: 'RCA',
    anatomyTemplateId: 'right_dom',
  });
  const l8 = buildLesionAtRelArc(g8, 'rca', 42, {
    lengthMm: 22,
    referenceDiameterMm: 3.25,
    percentDiameterStenosis: 100,
    initialStenosisPct: 100,
    calcificationArcDeg: 240,
    calcificationThicknessMm: 0.78,
    calciumFractured: false,
    thrombusBurden: 0.12,
    morphology: 'calcific_nodule',
    preDilated: false,
    stented: false,
    stentExpansionPct: 0,
    stentMalappositionMm: 0,
    postDilated: false,
  });
  const ann8 = buildLesionAnnotation(g8, l8, {
    scctSegment: 2,
    dominance: 'right',
    isCto: true,
    ctoBluntStump: true,
    ctoBridgingCollaterals: true,
  });
  const pins8 = autoGenerateCalloutPins(g8, l8, ann8, [
    {
      id: 'pin_cto_cap',
      nodeId: l8.coveredNodeIds[0] ?? l8.anchorNodeId,
      kind: 'collateral_channel',
      shortLabel: 'CTO Blunt Cap',
      detail: 'J-CTO 3/5 calcific mid-RCA chronic total occlusion (>20 mm, blunt proximal cap).',
      severity: 'hazard',
    },
  ]);

  // --------------------------------------------------------------------------
  // 9. shepherds-crook-rca — ImageCAS-X #7 (R-Dom · Shepherd's Crook High-Takeoff Prox-RCA)
  // --------------------------------------------------------------------------
  const g9 = buildGraphFromRealTree('icx_7', 'RCA', {
    targetTerritory: 'RCA',
    anatomyTemplateId: 'shepherds_crook',
  });
  const l9 = buildLesionAtRelArc(g9, 'rca', 26, {
    lengthMm: 16,
    referenceDiameterMm: 3.3,
    percentDiameterStenosis: 82,
    initialStenosisPct: 82,
    calcificationArcDeg: 135,
    calcificationThicknessMm: 0.58,
    calciumFractured: false,
    thrombusBurden: 0.1,
    morphology: 'fibro_lipid',
    preDilated: false,
    stented: false,
    stentExpansionPct: 0,
    stentMalappositionMm: 0,
    postDilated: false,
  });
  const ann9 = buildLesionAnnotation(g9, l9, {
    scctSegment: 1,
    dominance: 'right',
    severeTortuosity: true,
  });
  const pins9 = autoGenerateCalloutPins(g9, l9, ann9, [
    {
      id: 'pin_shepherd_bend',
      nodeId: g9.nodes['rca_3'] ? 'rca_3' : g9.targetOstiumNodeId,
      kind: 'shepherds_crook',
      shortLabel: "Shepherd's Crook",
      detail: '+4.9 mm superior proximal RCA arch creates steep upward takeoff — 6F AL1 improves coaxial backup.',
      severity: 'caution',
    },
  ]);

  // --------------------------------------------------------------------------
  // 10. post-cabg-svg-pci — VMR 0076_H_CORO_CAD (72F Post-CABG · Degenerated SVG Graft PCI)
  // --------------------------------------------------------------------------
  const g10 = buildGraphFromRealTree('vmr_0076', 'RCA', {
    targetTerritory: 'RCA',
    targetOstiumOverride: 'svg_0',
    anatomyTemplateId: 'post_cabg',
  });
  const l10 = buildLesionAtRelArc(g10, 'svg', 42, {
    lengthMm: 18,
    referenceDiameterMm: 3.8,
    percentDiameterStenosis: 84,
    initialStenosisPct: 84,
    calcificationArcDeg: 85,
    calcificationThicknessMm: 0.45,
    calciumFractured: false,
    thrombusBurden: 0.74,
    morphology: 'thrombotic_soft',
    preDilated: false,
    stented: false,
    stentExpansionPct: 0,
    stentMalappositionMm: 0,
    postDilated: false,
  });
  const ann10 = buildLesionAnnotation(g10, l10, {
    scctSegment: 2,
    dominance: 'right',
    isDegeneratedSvg: true,
  });
  const pins10 = autoGenerateCalloutPins(g10, l10, ann10, [
    {
      id: 'pin_lima_patent',
      nodeId: g10.nodes['lima_20'] ? 'lima_20' : g10.nodes['lmca_0'].id,
      kind: 'collateral_channel',
      shortLabel: 'Patent LIMA-LAD',
      detail: 'Real 2.3 mm Ø LIMA bypass graft supplying distal LAD (patent on pre-op CT).',
      severity: 'info',
    },
  ]);

  // --------------------------------------------------------------------------
  // 11. kawasaki-giant-aneurysm — VMR 0074_H_CORO_KD (59M Kawasaki · Giant 20.2 mm Ø Aneurysm)
  // --------------------------------------------------------------------------
  const g11 = buildGraphFromRealTree('vmr_0074', 'LCA', {
    targetTerritory: 'LAD',
    anatomyTemplateId: 'right_dom',
  });
  const l11 = buildLesionAtRelArc(g11, 'lad', 44, {
    lengthMm: 16,
    referenceDiameterMm: 3.25,
    percentDiameterStenosis: 78,
    initialStenosisPct: 78,
    calcificationArcDeg: 195,
    calcificationThicknessMm: 0.7,
    calciumFractured: false,
    thrombusBurden: 0.25,
    morphology: 'calcific_nodule',
    preDilated: false,
    stented: false,
    stentExpansionPct: 0,
    stentMalappositionMm: 0,
    postDilated: false,
  });
  const ann11 = buildLesionAnnotation(g11, l11, { scctSegment: 7, dominance: 'right' });
  const pins11 = autoGenerateCalloutPins(g11, l11, ann11, [
    {
      id: 'pin_giant_aneurysm',
      nodeId: g11.nodes['lad_2'] ? 'lad_2' : g11.targetOstiumNodeId,
      kind: 'tortuous_bend',
      shortLabel: '20.2mm Aneurysm',
      detail: 'Real adult Kawasaki giant proximal LAD aneurysm (20.2 mm Ø) + giant RCA aneurysm (13.8 mm Ø). Confirm landing zones carefully via IVUS.',
      severity: 'hazard',
    },
  ]);

  // --------------------------------------------------------------------------
  // 12. vmr-normal-physiology — VMR 0066_H_CORO_H (63F Healthy Full Aorta + 24 Branches)
  // --------------------------------------------------------------------------
  const g12 = buildGraphFromRealTree('vmr_0066', 'LCA', {
    targetTerritory: 'LAD',
    anatomyTemplateId: 'normal_full_aorta',
  });
  const l12 = buildLesionAtRelArc(g12, 'lad', 46, {
    lengthMm: 14,
    referenceDiameterMm: 3.05,
    percentDiameterStenosis: 54,
    initialStenosisPct: 54,
    calcificationArcDeg: 40,
    calcificationThicknessMm: 0.3,
    calciumFractured: false,
    thrombusBurden: 0.02,
    morphology: 'borderline_fibrous',
    preDilated: false,
    stented: false,
    stentExpansionPct: 0,
    stentMalappositionMm: 0,
    postDilated: false,
  });
  const ann12 = buildLesionAnnotation(g12, l12, { scctSegment: 7, dominance: 'right' });
  const pins12 = autoGenerateCalloutPins(g12, l12, ann12);

  cachedCases = [
    {
      id: 'stemi_lad_prox',
      title: 'Anterior STEMI — Proximal LAD 100% Occlusion',
      shortTitle: 'Anterior STEMI (Prox LAD)',
      clinicalSyndrome: 'STEMI',
      urgencyTag: 'EMERGENT',
      patientAge: 58,
      patientSex: 'M',
      presentation:
        '58M with 90 min crushing retrosternal chest pain, diaphoresis, and acute anterior ST elevation on real human ImageCAS-X #1 CCTA anatomy. Emergent primary PCI activated.',
      ecgSummary: 'ST ↑ +3.5 mm in V1–V4 · Sinus Tachycardia 92 bpm',
      baselineStElevationMm: 3.5,
      troponinLabel: 'hs-TnI 4,820 ng/L ↑↑',
      lvefPct: 40,
      accessRoute: 'Right Radial (6F)',
      recommendedGuide: '6F EBU 3.5',
      recommendedStentLabel: '3.5×22 mm DES',
      targetVesselLabel: 'Proximal LAD (Seg 6)',
      shouldDeferPci: false,
      defaultView: pickOptimalWorkingView(6),
      graph: g1,
      initialLesion: l1,
      preOpHighlights: [
        'TIMI 0 total thrombotic cutoff in Prox LAD (Seg 6, heavy thrombus burden 0.92)',
        'Avoid aggressive >15 ATM post-dilatation to prevent microvascular no-reflow',
        'If slow-flow / no-reflow occurs, rescue promptly with IC Adenosine 200 mcg',
      ],
      provenance: makeIcxProvenance('ImageCAS-X #1', g1.orderedNodeIds.length, 'R-Dom · 18 branches'),
      patientProfile: makePatientProfile('ICX-001', 'right', 92, 118, 72, 68, 'Primary PCI: gentle predil + direct/low-baro DES; keep contrast <204 mL.'),
      lesionAnnotation: ann1,
      calloutPins: pins1,
      ctAnatomyMeshUrl: './ct-volumes/cta_cardio_meshes.json.gz',
    },
    {
      id: 'cta-cardio-real-lad',
      title: 'Real 3D Cardiac CTA — Severe Prox-Mid LAD (3D Slicer Full-Thorax CT)',
      shortTitle: 'Real 3D Cardiac CTA · LAD',
      clinicalSyndrome: 'NSTE-ACS',
      urgencyTag: 'COMPLEX',
      patientAge: 65,
      patientSex: 'M',
      presentation:
        '65M with NSTE-ACS and paired genuine full-thorax contrast-enhanced 3D Cardiac CTA (3D Slicer CTA-cardio · 512×512×321 4-chamber heart, Mercedes-Benz aortic valve & coronary ostia) for live 3-plane MPR pre-op planning.',
      ecgSummary: 'Sinus Rhythm 74 bpm · Anterior ST-T depression V2–V4',
      baselineStElevationMm: 0,
      troponinLabel: 'hs-TnI 410 ng/L ↑',
      lvefPct: 54,
      accessRoute: 'Right Radial (6F)',
      recommendedGuide: '6F EBU 3.5',
      recommendedStentLabel: '3.25×24 mm DES',
      targetVesselLabel: 'Prox-Mid LAD (Seg 7 · Real 3D CT)',
      shouldDeferPci: false,
      defaultView: pickOptimalWorkingView(7),
      graph: gCtaReal,
      initialLesion: lCtaReal,
      preOpHighlights: [
        'Inspect live Axial / Coronal / Sagittal 3D Cardiac CTA MPR slices (aortic valve, LV & ribs)',
        'Severe 84% Prox-Mid LAD fibrocalcific stenosis (165° calcium, 20 mm length, RVD 3.25 mm)',
        'Use 6F EBU 3.5 coaxial arch support, confirm IVUS/OCT apposition & keep contrast <192 mL',
      ],
      provenance: {
        sourceKind: 'IMAGECAS_X_REAL_CTA',
        isRealHumanAnatomy: true,
        repositoryLabel: '3D Slicer Real Cardiac CTA + ImageCAS-X',
        sourceSubjectId: 'CTA-cardio + ICX #16',
        licenseLabel: 'BSD + CC BY 4.0',
        attributionUrl: 'https://github.com/Slicer/SlicerTestingData',
        geometrySummary: `Real 3D Cardiac CTA MPR + ${gCtaReal.orderedNodeIds.length}-node coronary tree`,
      },
      patientProfile: makePatientProfile(
        'CTA-001',
        'right',
        74,
        132,
        78,
        64,
        'Review paired 3-plane real 3D Cardiac CTA MPR before wiring; target 3.25×24 mm DES.'
      ),
      lesionAnnotation: annCtaReal,
      calloutPins: pinsCtaReal,
      ctMprUrl: './ct-volumes/cta_cardio_real.nii.gz',
      ctMprLabel: 'Real Full-Thorax Cardiac CTA (3D Slicer · BSD)',
      hasRealCtMpr: true,
      ctSegMaskUrl: './ct-volumes/cta_cardio_real.seg.gz',
      ctAnatomyMeshUrl: './ct-volumes/cta_cardio_meshes.json.gz',
    },
    {
      id: 'calcific_lad_mid',
      title: 'Stable Angina — Mid-LAD 86% Severe Calcific Stenosis',
      shortTitle: 'Calcific Mid-LAD (270° Ca²⁺)',
      clinicalSyndrome: 'Stable Angina',
      urgencyTag: 'ELECTIVE',
      patientAge: 71,
      patientSex: 'M',
      presentation:
        '71M with CCS Class III exertional angina and anterior stress ischemia on real ImageCAS-X #3 CCTA anatomy. Heavy concentric 270° calcium ring (Fujino 4/4) in Mid-LAD (Seg 7).',
      ecgSummary: 'Normal Sinus Rhythm 70 bpm · No resting ST elevation',
      baselineStElevationMm: 0,
      troponinLabel: 'hs-TnI 11 ng/L (Normal)',
      lvefPct: 58,
      accessRoute: 'Right Radial (6F)',
      recommendedGuide: '6F EBU 3.5',
      recommendedStentLabel: '3.0×22 mm DES',
      targetVesselLabel: 'Mid LAD (Seg 7)',
      shouldDeferPci: false,
      defaultView: {
        laoRaoDeg: 40,
        cranCaudDeg: 25,
        fovCm: 18,
        panX: 0,
        panY: 0,
        collimationX: 0.06,
        collimationY: 0.06,
        viewName: 'LAO Cran',
      },
      graph: g2,
      initialLesion: l2,
      preOpHighlights: [
        'Fujino Score 4/4 calcium: 270° arc, 0.85 mm thickness — verify on IVUS or flushed OCT',
        'Semi-compliant balloon dog-bones at waist; crack ring with 3.0 mm NC balloon at 16–18 ATM',
        'Confirm StentBoost symmetry & MSA ≥85% post-NC to eliminate malapposition',
      ],
      provenance: makeIcxProvenance('ImageCAS-X #3', g2.orderedNodeIds.length, 'R-Dom · D1/D2/OM1/OM2'),
      patientProfile: makePatientProfile('ICX-003', 'right', 70, 134, 78, 54, 'CKD stage 3a (eGFR 54): strict 162 mL contrast ceiling; IVUS/OCT calcium modification.'),
      lesionAnnotation: ann2,
      calloutPins: pins2,
    },
    {
      id: 'stemi_rca_mid',
      title: 'Inferior STEMI — Dominant Mid-RCA 98% Culprit Lesion',
      shortTitle: 'Inferior STEMI (Mid RCA)',
      clinicalSyndrome: 'STEMI',
      urgencyTag: 'EMERGENT',
      patientAge: 64,
      patientSex: 'F',
      presentation:
        '64F with acute inferior STEMI and sinus bradycardia on real ImageCAS-X #25 CCTA anatomy (huge dominant RCA with real subtotal throat + LM trifurcation Ramus Intermedius).',
      ecgSummary: 'ST ↑ +2.8 mm in II, III, aVF · Sinus Bradycardia 58 bpm',
      baselineStElevationMm: 2.8,
      troponinLabel: 'hs-TnI 3,150 ng/L ↑↑',
      lvefPct: 48,
      accessRoute: 'Right Radial (6F)',
      recommendedGuide: '6F JR4',
      recommendedStentLabel: '3.5×20 mm DES',
      targetVesselLabel: 'Mid RCA (Seg 2)',
      shouldDeferPci: false,
      defaultView: pickOptimalWorkingView(2),
      graph: g3,
      initialLesion: l3,
      preOpHighlights: [
        'Watch live Ao waveform: deep-seating 6F JR4 causes immediate ostial ventricularization',
        'High-motion RCA C-loop (~11 mm TAPSE swing); engage Breath-Hold for stent positioning',
        'Keep continuous balloon inflation <18 s to prevent Bezold-Jarisch bradycardia',
      ],
      provenance: makeIcxProvenance('ImageCAS-X #25', g3.orderedNodeIds.length, 'R-Dom + LM Trifurcation IM'),
      patientProfile: makePatientProfile('ICX-025', 'right', 58, 102, 64, 62, 'Watch JR4 ostial damping & vagal bradycardia; have IV Atropine ready.'),
      lesionAnnotation: ann3,
      calloutPins: pins3,
    },
    {
      id: 'bifurcation_lad_d1',
      title: 'Medina 1,1,1 Wrap-Around LAD / D1 Bifurcation',
      shortTitle: 'LAD / D1 Bifurcation (1,1,1)',
      clinicalSyndrome: 'Bifurcation PCI',
      urgencyTag: 'COMPLEX',
      patientAge: 67,
      patientSex: 'M',
      presentation:
        '67M with progressive CCS III angina on real ImageCAS-X #16 CCTA anatomy: long wrap-around LAD with true Medina 1,1,1 bifurcation involving a large First Diagonal (Seg 9).',
      ecgSummary: 'Sinus Rhythm 74 bpm · Anterior T-wave flattening V2–V5',
      baselineStElevationMm: 0,
      troponinLabel: 'hs-TnI 24 ng/L (Mildly elevated)',
      lvefPct: 55,
      accessRoute: 'Right Radial (6F)',
      recommendedGuide: '6F EBU 3.5',
      recommendedStentLabel: '3.0×24 mm DES',
      targetVesselLabel: 'LAD / D1 Bifurcation (Seg 6/9)',
      shouldDeferPci: false,
      defaultView: { ...pickOptimalWorkingView(6), fovCm: 17 },
      graph: g4,
      initialLesion: l4,
      preOpHighlights: [
        'True Medina 1,1,1 carina with 54° D1 takeoff — monitor side-branch flow after DES deployment',
        'Use RAO Cranial / Spider views to open the proximal LAD–D1 ostial bifurcation',
        'Perform proximal optimization (POT) with NC balloon for flush proximal strut apposition',
      ],
      provenance: makeIcxProvenance('ImageCAS-X #16', g4.orderedNodeIds.length, 'R-Dom · Long wrap-around LAD'),
      patientProfile: makePatientProfile('ICX-016', 'right', 74, 130, 76, 58, 'Provisional bifurcation strategy: size DES to distal LAD, POT proximally.'),
      lesionAnnotation: ann4,
      calloutPins: pins4,
    },
    {
      id: 'borderline_lcx_ffr',
      title: 'Left-Dominant Borderline 58% LCx / OM1 — Physiology Deferral',
      shortTitle: 'Left-Dom Borderline LCx (Defer)',
      clinicalSyndrome: 'Physiology Deferral',
      urgencyTag: 'PHYSIOLOGY',
      patientAge: 62,
      patientSex: 'F',
      presentation:
        '62F with atypical chest pain on real left-dominant ImageCAS-X #326 CCTA anatomy (LCx gives off L-PDA Seg 15 & L-PLB Seg 18). Angiographically equivocal 58% proximal LCx stenosis.',
      ecgSummary: 'Normal Sinus Rhythm 68 bpm · Normal ST-T segments',
      baselineStElevationMm: 0,
      troponinLabel: 'hs-TnI 6 ng/L (Normal)',
      lvefPct: 62,
      accessRoute: 'Right Radial (6F)',
      recommendedGuide: '6F JL4',
      recommendedStentLabel: 'Defer PCI (OMT if FFR > 0.80)',
      targetVesselLabel: 'Left-Dom Prox LCx (Seg 11)',
      shouldDeferPci: true,
      defaultView: pickOptimalWorkingView(11),
      graph: g5,
      initialLesion: l5,
      preOpHighlights: [
        'Left-dominant circulation (LCx supplies L-PDA Seg 15) — avoid oculostenotic stenting!',
        'Equalize pressure wire at LMCA ostium, measure resting iFR (~0.94) & Adenosine FFR (~0.86)',
        'Per DEFER / FAME / DEFINE-FLAIR: FFR > 0.80 & iFR > 0.89 favors Optimal Medical Therapy',
      ],
      provenance: makeIcxProvenance('ImageCAS-X #326', g5.orderedNodeIds.length, 'Left-Dom · L-PDA & L-PLB'),
      patientProfile: makePatientProfile('ICX-326', 'left', 68, 124, 74, 76, 'Physiology-first evaluation before committing stent to dominant LCx.'),
      lesionAnnotation: ann5,
      calloutPins: pins5,
    },
    {
      id: 'left-dom-lm-trifurcation',
      title: 'Left-Dominant Distal LM Trifurcation / Prox-LAD 88% PCI',
      shortTitle: 'Left-Dom LM Trifurcation (Seg 5)',
      clinicalSyndrome: 'Bifurcation PCI',
      urgencyTag: 'COMPLEX',
      patientAge: 69,
      patientSex: 'M',
      presentation:
        '69M with NSTE-ACS on real left-dominant ImageCAS-X #668 CCTA anatomy featuring an LM trifurcation (LAD, Ramus Intermedius Seg 17, dominant LCx) and critical 88% distal LM/pLAD lesion.',
      ecgSummary: 'ST ↓ -1.5 mm V4–V6, ST ↑ aVR · Sinus Rhythm 82 bpm',
      baselineStElevationMm: 0,
      troponinLabel: 'hs-TnI 245 ng/L ↑',
      lvefPct: 50,
      accessRoute: 'Right Radial (6F)',
      recommendedGuide: '6F EBU 3.5',
      recommendedStentLabel: '3.5×22 mm DES',
      targetVesselLabel: 'Distal LM / Prox LAD (Seg 5–6)',
      shouldDeferPci: false,
      defaultView: pickOptimalWorkingView(5),
      graph: g6,
      initialLesion: l6,
      preOpHighlights: [
        'Left-dominant LM carries SYNTAX weight 6.0 (entire LV myocardium depends on LMCA!)',
        'Use Spider (LAO 45° CAUD 30°) view to unfold LM → LAD / RI / LCx trifurcation cleanly',
        'Verify full proximal LM stent apposition with IVUS/OCT + NC POT (MSA target ≥8.0 mm²)',
      ],
      provenance: makeIcxProvenance('ImageCAS-X #668', g6.orderedNodeIds.length, 'Left-Dom + LM Trifurcation IM'),
      patientProfile: makePatientProfile('ICX-668', 'left', 82, 126, 74, 52, 'High-risk left-dominant LM trifurcation; maintain short inflations & verify IVUS MSA.'),
      lesionAnnotation: ann6,
      calloutPins: pins6,
    },
    {
      id: 'codom-multivessel-lad',
      title: 'Co-Dominant Multi-Vessel Calcific Mid-LAD 84% PCI',
      shortTitle: 'Co-Dom Multi-Vessel LAD (Seg 7)',
      clinicalSyndrome: 'Stable Angina',
      urgencyTag: 'COMPLEX',
      patientAge: 74,
      patientSex: 'M',
      presentation:
        '74M with diabetic multi-vessel CAD on real co-dominant ImageCAS-X #43 CCTA anatomy (both R-PDA Seg 4 & L-PDA Seg 15 + Ramus Intermedius Seg 17) with long 22 mm calcific Mid-LAD plaque.',
      ecgSummary: 'Sinus Rhythm 72 bpm · Minor inferolateral ST-T changes',
      baselineStElevationMm: 0,
      troponinLabel: 'hs-TnI 18 ng/L (Normal)',
      lvefPct: 54,
      accessRoute: 'Right Radial (6F)',
      recommendedGuide: '6F EBU 3.5',
      recommendedStentLabel: '3.0×28 mm DES',
      targetVesselLabel: 'Mid LAD (Seg 7 · Co-Dom)',
      shouldDeferPci: false,
      defaultView: pickOptimalWorkingView(7),
      graph: g7,
      initialLesion: l7,
      preOpHighlights: [
        'Balanced co-dominant circulation supplying both R-PDA (Seg 4) and L-PDA (Seg 15)',
        '210° Fujino 4/4 calcific long lesion (22 mm) — fracture calcium with high-pressure NC balloon',
        'Diabetic CKD (eGFR 46 → 138 mL max contrast): rely on Dynamic Coronary Roadmap to save dye',
      ],
      provenance: makeIcxProvenance('ImageCAS-X #43', g7.orderedNodeIds.length, 'Co-Dom · R-PDA + L-PDA + IM'),
      patientProfile: makePatientProfile('ICX-043', 'co_dominant', 72, 142, 80, 46, 'Low eGFR (46 mL/min): ultra-low-contrast PCI (<138 mL) with IVUS guidance.'),
      lesionAnnotation: ann7,
      calloutPins: pins7,
    },
    {
      id: 'calcific-rca-cto',
      title: 'Chronic Total Occlusion — Calcific Mid-RCA (J-CTO 3)',
      shortTitle: 'Calcific Mid-RCA CTO (J-CTO 3)',
      clinicalSyndrome: 'CTO PCI',
      urgencyTag: 'COMPLEX',
      patientAge: 68,
      patientSex: 'M',
      presentation:
        '68M with refractory CCS III angina despite maximal anti-anginals on real ImageCAS-X #56 CCTA anatomy: heavily calcified 22 mm Mid-RCA CTO (Seg 2, J-CTO 3/5, blunt proximal cap).',
      ecgSummary: 'Sinus Rhythm 66 bpm · Inferior Q-waves without acute ST ↑',
      baselineStElevationMm: 0,
      troponinLabel: 'hs-TnI 14 ng/L (Normal)',
      lvefPct: 52,
      accessRoute: 'Right Femoral (6F)',
      recommendedGuide: '6F AL1',
      recommendedStentLabel: '3.25×28 mm DES',
      targetVesselLabel: 'Mid RCA CTO (Seg 2)',
      shouldDeferPci: false,
      defaultView: pickOptimalWorkingView(2),
      graph: g8,
      initialLesion: l8,
      preOpHighlights: [
        'J-CTO 3/5 (Very Hard): blunt proximal cap, 240° calcium, 22 mm occlusion length',
        '6F AL1 provides superior backup support during antegrade wire crossing & NC modification',
        'Monitor Peak Skin Dose carefully — rotate off steep LAO angles to stay <2,000 mGy ALARA',
      ],
      provenance: makeIcxProvenance('ImageCAS-X #56', g8.orderedNodeIds.length, 'R-Dom · Subtotal/CTO RCA'),
      patientProfile: makePatientProfile('ICX-056', 'right', 66, 136, 78, 56, 'CTO rehearsal: antegrade wire escalation + 18 ATM NC crack + strict ALARA angle rotation.'),
      lesionAnnotation: ann8,
      calloutPins: pins8,
    },
    {
      id: 'shepherds-crook-rca',
      title: "Shepherd's Crook High-Takeoff Proximal RCA 82% PCI",
      shortTitle: "Shepherd's Crook RCA (Seg 1)",
      clinicalSyndrome: 'Stable Angina',
      urgencyTag: 'COMPLEX',
      patientAge: 63,
      patientSex: 'M',
      presentation:
        "63M with positive inferior exercise stress test on real ImageCAS-X #7 CCTA anatomy displaying a classic +4.9 mm superior Shepherd's Crook proximal RCA arch (Seg 1).",
      ecgSummary: 'Sinus Rhythm 70 bpm · Normal resting ECG',
      baselineStElevationMm: 0,
      troponinLabel: 'hs-TnI 9 ng/L (Normal)',
      lvefPct: 60,
      accessRoute: 'Right Radial (6F)',
      recommendedGuide: '6F AL1',
      recommendedStentLabel: '3.25×20 mm DES',
      targetVesselLabel: "Proximal RCA (Seg 1 · Crook)",
      shouldDeferPci: false,
      defaultView: pickOptimalWorkingView(1),
      graph: g9,
      initialLesion: l9,
      preOpHighlights: [
        "Steep +4.9 mm ascending Shepherd's Crook ostium causes JR4 guide kick-out under load",
        '6F AL1 offers coaxial engagement across the upward arch — watch Ao line for ostial damping',
        'Use LAO 45° straight projection with Breath-Hold to track stent cleanly around proximal bend',
      ],
      provenance: makeIcxProvenance('ImageCAS-X #7', g9.orderedNodeIds.length, "R-Dom · Shepherd's Crook +4.9 mm"),
      patientProfile: makePatientProfile('ICX-007', 'right', 70, 128, 76, 74, 'High-takeoff RCA arch: avoid aggressive deep seating; coaxial AL1 alignment.'),
      lesionAnnotation: ann9,
      calloutPins: pins9,
    },
    {
      id: 'post-cabg-svg-pci',
      title: 'Post-CABG — Degenerated Aorto-Coronary SVG Graft 84% PCI',
      shortTitle: 'Post-CABG SVG Graft PCI',
      clinicalSyndrome: 'Bypass Graft PCI',
      urgencyTag: 'COMPLEX',
      patientAge: 72,
      patientSex: 'F',
      presentation:
        '72F 11 years post-CABG presenting with NSTE-ACS on real Stanford VMR 0076_H_CORO_CAD CT anatomy: patent LIMA-to-LAD conduit with friable 84% degenerated mid-SVG body lesion.',
      ecgSummary: 'Sinus Rhythm 78 bpm · Inferolateral ST depression -1.0 mm',
      baselineStElevationMm: 0,
      troponinLabel: 'hs-TnI 610 ng/L ↑',
      lvefPct: 48,
      accessRoute: 'Right Femoral (6F)',
      recommendedGuide: '6F JR4',
      recommendedStentLabel: '3.75×22 mm DES',
      targetVesselLabel: 'Mid SVG Bypass Graft',
      shouldDeferPci: false,
      defaultView: pickOptimalWorkingView(2),
      graph: g10,
      initialLesion: l10,
      preOpHighlights: [
        'Real 4.6 mm Ø aorto-coronary SVG conduit + real 2.3 mm Ø patent LIMA-to-LAD graft',
        'Degenerated SVG carries high friable thrombus burden (0.74) — gentle direct stenting preferred',
        'Keep IC Adenosine / Nitroprusside ready to rescue distal micro-embolization no-reflow',
      ],
      provenance: makeVmrProvenance('VMR 0076_H_CORO_CAD', g10.orderedNodeIds.length, '72F Post-CABG · SVG + LIMA'),
      patientProfile: makePatientProfile('VMR-0076', 'right', 78, 132, 74, 49, 'Degenerated SVG body PCI: avoid oversizing or high-pressure post-dil (>14 ATM).'),
      lesionAnnotation: ann10,
      calloutPins: pins10,
      ctMprUrl: './ct-volumes/vmr_0076_cabg_cta.nii.gz',
      ctMprLabel: 'Real 72F Post-CABG Sub-mm Cardiac CTA (VMR 0076)',
      hasRealCtMpr: true,
      ctSegMaskUrl: './ct-volumes/vmr_0076_cabg_cta.seg.gz',
      ctAnatomyMeshUrl: './ct-volumes/vmr_0076_meshes.json.gz',
    },
    {
      id: 'kawasaki-giant-aneurysm',
      title: 'Adult Kawasaki Disease — Giant 20.2 mm Coronary Aneurysm & Stenosis',
      shortTitle: 'Kawasaki Giant Aneurysm (20mm)',
      clinicalSyndrome: 'Aneurysm / Diagnostic',
      urgencyTag: 'COMPLEX',
      patientAge: 59,
      patientSex: 'M',
      presentation:
        '59M with adult sequelae of Kawasaki disease on real Stanford VMR 0074_H_CORO_KD CT anatomy featuring giant proximal LAD (20.2 mm Ø) & RCA (13.8 mm Ø) aneurysms with calcific outflow stenosis.',
      ecgSummary: 'Sinus Rhythm 68 bpm · Left axis deviation, anterior T inversion',
      baselineStElevationMm: 0,
      troponinLabel: 'hs-TnI 32 ng/L (Mildly elevated)',
      lvefPct: 54,
      accessRoute: 'Right Radial (6F)',
      recommendedGuide: '6F EBU 3.5',
      recommendedStentLabel: '3.25×20 mm DES',
      targetVesselLabel: 'Mid LAD (Post-Aneurysmal Seg 7)',
      shouldDeferPci: false,
      defaultView: pickOptimalWorkingView(7),
      graph: g11,
      initialLesion: l11,
      preOpHighlights: [
        'Genuine giant aneurysms (20.2 mm Ø prox LAD, 13.8 mm Ø prox RCA) — dramatic flow stasis',
        'Use IVUS to measure true healthy distal landing zone caliber beyond the calcific aneurysm rim',
        'Avoid landing stent edge inside aneurysmal sac to prevent massive stent malapposition',
      ],
      provenance: makeVmrProvenance('VMR 0074_H_CORO_KD', g11.orderedNodeIds.length, '59M Kawasaki · 13.8–20.2 mm Ø aneurysms'),
      patientProfile: makePatientProfile('VMR-0074', 'right', 68, 128, 76, 66, 'IVUS-guided landing zone mapping essential across giant ectatic proximal LAD.'),
      lesionAnnotation: ann11,
      calloutPins: pins11,
    },
    {
      id: 'vmr-normal-physiology',
      title: 'Full-Aorta 24-Branch CT — Borderline 54% Mid-LAD Physiology Training',
      shortTitle: 'Normal 24-Br CT (Physiology)',
      clinicalSyndrome: 'Physiology Deferral',
      urgencyTag: 'PHYSIOLOGY',
      patientAge: 63,
      patientSex: 'F',
      presentation:
        '63F healthy full-aorta & 24-branch real Stanford VMR 0066_H_CORO_H CT anatomy configured with a mild 54% Mid-LAD (Seg 7) plaque for diagnostic angiography & iFR/FFR deferral mastery.',
      ecgSummary: 'Normal Sinus Rhythm 66 bpm · Normal ECG',
      baselineStElevationMm: 0,
      troponinLabel: 'hs-TnI 5 ng/L (Normal)',
      lvefPct: 64,
      accessRoute: 'Right Radial (6F)',
      recommendedGuide: '6F JL4',
      recommendedStentLabel: 'Defer PCI (OMT if FFR > 0.80)',
      targetVesselLabel: 'Mid LAD (Seg 7 · VMR 0066)',
      shouldDeferPci: true,
      defaultView: pickOptimalWorkingView(7),
      graph: g12,
      initialLesion: l12,
      preOpHighlights: [
        'Complete 24-branch real human CT coronary anatomy for diagnostic view & wire-handling mastery',
        'Confirm negative resting iFR (>0.94) and hyperemic Adenosine FFR (>0.86) across 54% lesion',
        'Select Optimal Medical Therapy Deferral rather than unnecessary stent implantation',
      ],
      provenance: makeVmrProvenance('VMR 0066_H_CORO_H', g12.orderedNodeIds.length, '63F Healthy · 24 branches'),
      patientProfile: makePatientProfile('VMR-0066', 'right', 66, 122, 74, 82, 'Diagnostic & physiology training case: verify iFR/FFR > 0.80 and defer stenting.'),
      lesionAnnotation: ann12,
      calloutPins: pins12,
      ctMprUrl: './ct-volumes/vmr_0066_coro_cta.nii.gz',
      ctMprLabel: 'Real 63F Full-Aorta Sub-mm Coronary CTA (VMR 0066)',
      hasRealCtMpr: true,
      ctSegMaskUrl: './ct-volumes/vmr_0066_coro_cta.seg.gz',
      ctAnatomyMeshUrl: './ct-volumes/vmr_0066_meshes.json.gz',
    },
  ];

  // Guarantee every single built-in real human case carries a genuine CT-extracted 3D cardiac/great-vessel mesh
  for (let i = 0; i < cachedCases.length; i++) {
    if (!cachedCases[i].ctAnatomyMeshUrl) {
      cachedCases[i].ctAnatomyMeshUrl = './ct-volumes/cta_cardio_meshes.json.gz';
    }
  }

  return cachedCases;
}
