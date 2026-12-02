import type {
  AccAhaLesionClass,
  AnatomicalCalloutPin,
  CardiacCArmAngles,
  CoronaryDominance,
  CoronaryGraph,
  CoronaryLesionState,
  CoronaryTerritory,
  CoronaryZone,
  JCtoBreakdown,
  LesionClinicalAnnotation,
  MedinaClass,
  QcaLandingMetrics,
  ScctSegmentNumber,
  SyntaxScoreBreakdown,
} from '../types/coronary';

// ============================================================================
// Canonical SCCT 18-Segment (Leipsic et al., JCCT 2014) <-> SYNTAX I (Sianos
// et al., EuroIntervention 2005) Catalog, ARCADE 25-Segment Aliases &
// Deterministic Clinical Scoring Calculators
// ============================================================================

export interface ScctSegmentMeta {
  segment: ScctSegmentNumber;
  abbr: string;
  name: string;
  syntaxSegmentId: string;
  territory: CoronaryTerritory;
  zone: CoronaryZone;
  targetSystem: 'LCA' | 'RCA';
  rightDomWeight: number;
  leftDomWeight: number;
  coDomWeight: number;
  isAortoOstial: boolean;
  recommendedViewId: string;
  boundaryRule: string;
}

export const SCCT_SEGMENT_CATALOG: Record<ScctSegmentNumber, ScctSegmentMeta> = {
  1: {
    segment: 1,
    abbr: 'pRCA',
    name: 'Proximal RCA',
    syntaxSegmentId: '1',
    territory: 'RCA',
    zone: 'rca_prox',
    targetSystem: 'RCA',
    rightDomWeight: 1.0,
    leftDomWeight: 0.0,
    coDomWeight: 1.0,
    isAortoOstial: true,
    recommendedViewId: 'lao_rca',
    boundaryRule: 'RCA ostium to half distance to acute margin',
  },
  2: {
    segment: 2,
    abbr: 'mRCA',
    name: 'Mid RCA',
    syntaxSegmentId: '2',
    territory: 'RCA',
    zone: 'rca_mid',
    targetSystem: 'RCA',
    rightDomWeight: 1.0,
    leftDomWeight: 0.0,
    coDomWeight: 1.0,
    isAortoOstial: false,
    recommendedViewId: 'lao_rca',
    boundaryRule: 'End of pRCA to acute margin bend',
  },
  3: {
    segment: 3,
    abbr: 'dRCA',
    name: 'Distal RCA',
    syntaxSegmentId: '3',
    territory: 'RCA',
    zone: 'rca_dist',
    targetSystem: 'RCA',
    rightDomWeight: 1.0,
    leftDomWeight: 0.0,
    coDomWeight: 1.0,
    isAortoOstial: false,
    recommendedViewId: 'lao_cran',
    boundaryRule: 'Acute margin bend to crux cordis',
  },
  4: {
    segment: 4,
    abbr: 'R-PDA',
    name: 'Right Posterior Descending',
    syntaxSegmentId: '4',
    territory: 'RCA',
    zone: 'pda_plv',
    targetSystem: 'RCA',
    rightDomWeight: 1.0,
    leftDomWeight: 0.0,
    coDomWeight: 1.0,
    isAortoOstial: false,
    recommendedViewId: 'lao_cran',
    boundaryRule: 'Posterior interventricular groove from RCA (R/Co-dom)',
  },
  5: {
    segment: 5,
    abbr: 'LM',
    name: 'Left Main Coronary Artery',
    syntaxSegmentId: '5',
    territory: 'LMCA',
    zone: 'lmca',
    targetSystem: 'LCA',
    rightDomWeight: 5.0,
    leftDomWeight: 6.0,
    coDomWeight: 5.5,
    isAortoOstial: true,
    recommendedViewId: 'spider',
    boundaryRule: 'Left sinus ostium to LAD/LCx bifurcation',
  },
  6: {
    segment: 6,
    abbr: 'pLAD',
    name: 'Proximal LAD',
    syntaxSegmentId: '6',
    territory: 'LAD',
    zone: 'lad_prox',
    targetSystem: 'LCA',
    rightDomWeight: 3.5,
    leftDomWeight: 3.5,
    coDomWeight: 3.5,
    isAortoOstial: false,
    recommendedViewId: 'rao_cran',
    boundaryRule: 'End of LM to 1st major diagonal or septal',
  },
  7: {
    segment: 7,
    abbr: 'mLAD',
    name: 'Mid LAD',
    syntaxSegmentId: '7',
    territory: 'LAD',
    zone: 'lad_mid',
    targetSystem: 'LCA',
    rightDomWeight: 2.5,
    leftDomWeight: 2.5,
    coDomWeight: 2.5,
    isAortoOstial: false,
    recommendedViewId: 'rao_cran',
    boundaryRule: 'End of pLAD to half distance to cardiac apex',
  },
  8: {
    segment: 8,
    abbr: 'dLAD',
    name: 'Distal / Apical LAD',
    syntaxSegmentId: '8',
    territory: 'LAD',
    zone: 'lad_dist',
    targetSystem: 'LCA',
    rightDomWeight: 1.0,
    leftDomWeight: 1.0,
    coDomWeight: 1.0,
    isAortoOstial: false,
    recommendedViewId: 'ap_cran',
    boundaryRule: 'End of mLAD to cardiac apex / wrap-around',
  },
  9: {
    segment: 9,
    abbr: 'D1',
    name: 'First Diagonal Branch',
    syntaxSegmentId: '9',
    territory: 'LAD',
    zone: 'diagonal',
    targetSystem: 'LCA',
    rightDomWeight: 1.0,
    leftDomWeight: 1.0,
    coDomWeight: 1.0,
    isAortoOstial: false,
    recommendedViewId: 'lao_cran',
    boundaryRule: '1st major anterolateral diagonal off LAD',
  },
  10: {
    segment: 10,
    abbr: 'D2',
    name: 'Second Diagonal Branch',
    syntaxSegmentId: '10',
    territory: 'LAD',
    zone: 'diagonal',
    targetSystem: 'LCA',
    rightDomWeight: 0.5,
    leftDomWeight: 0.5,
    coDomWeight: 0.5,
    isAortoOstial: false,
    recommendedViewId: 'lao_cran',
    boundaryRule: '2nd major diagonal off LAD',
  },
  11: {
    segment: 11,
    abbr: 'pLCx',
    name: 'Proximal Left Circumflex',
    syntaxSegmentId: '11',
    territory: 'LCx',
    zone: 'lcx',
    targetSystem: 'LCA',
    rightDomWeight: 1.5,
    leftDomWeight: 2.5,
    coDomWeight: 2.0,
    isAortoOstial: false,
    recommendedViewId: 'rao_caud',
    boundaryRule: 'LM bifurcation to 1st obtuse marginal',
  },
  12: {
    segment: 12,
    abbr: 'OM1',
    name: 'First Obtuse Marginal',
    syntaxSegmentId: '12a',
    territory: 'LCx',
    zone: 'om',
    targetSystem: 'LCA',
    rightDomWeight: 1.0,
    leftDomWeight: 1.0,
    coDomWeight: 1.0,
    isAortoOstial: false,
    recommendedViewId: 'rao_caud',
    boundaryRule: '1st major lateral obtuse marginal off LCx',
  },
  13: {
    segment: 13,
    abbr: 'dLCx',
    name: 'Mid / Distal LCx',
    syntaxSegmentId: '13',
    territory: 'LCx',
    zone: 'lcx',
    targetSystem: 'LCA',
    rightDomWeight: 0.5,
    leftDomWeight: 1.5,
    coDomWeight: 1.0,
    isAortoOstial: false,
    recommendedViewId: 'rao_caud',
    boundaryRule: 'Distal to OM1 along left AV groove',
  },
  14: {
    segment: 14,
    abbr: 'OM2',
    name: 'Second Obtuse Marginal',
    syntaxSegmentId: '12b',
    territory: 'LCx',
    zone: 'om',
    targetSystem: 'LCA',
    rightDomWeight: 1.0,
    leftDomWeight: 1.0,
    coDomWeight: 1.0,
    isAortoOstial: false,
    recommendedViewId: 'rao_caud',
    boundaryRule: '2nd major obtuse marginal off LCx',
  },
  15: {
    segment: 15,
    abbr: 'L-PDA',
    name: 'Left Posterior Descending',
    syntaxSegmentId: '15',
    territory: 'LCx',
    zone: 'pda_plv',
    targetSystem: 'LCA',
    rightDomWeight: 0.0,
    leftDomWeight: 1.0,
    coDomWeight: 0.5,
    isAortoOstial: false,
    recommendedViewId: 'rao_caud',
    boundaryRule: 'Posterior IV groove from LCx (Left-dom / Co-dom)',
  },
  16: {
    segment: 16,
    abbr: 'R-PLB',
    name: 'Right Posterolateral Branch',
    syntaxSegmentId: '16',
    territory: 'RCA',
    zone: 'pda_plv',
    targetSystem: 'RCA',
    rightDomWeight: 0.5,
    leftDomWeight: 0.0,
    coDomWeight: 0.5,
    isAortoOstial: false,
    recommendedViewId: 'lao_cran',
    boundaryRule: 'Posterolateral LV branch off distal RCA',
  },
  17: {
    segment: 17,
    abbr: 'RI',
    name: 'Ramus Intermedius',
    syntaxSegmentId: '12',
    territory: 'LAD',
    zone: 'diagonal',
    targetSystem: 'LCA',
    rightDomWeight: 1.0,
    leftDomWeight: 1.0,
    coDomWeight: 1.0,
    isAortoOstial: false,
    recommendedViewId: 'spider',
    boundaryRule: 'LM trifurcation branch coursing between LAD & LCx',
  },
  18: {
    segment: 18,
    abbr: 'L-PLB',
    name: 'Left Posterolateral Branch',
    syntaxSegmentId: '14',
    territory: 'LCx',
    zone: 'om',
    targetSystem: 'LCA',
    rightDomWeight: 0.5,
    leftDomWeight: 1.0,
    coDomWeight: 0.5,
    isAortoOstial: false,
    recommendedViewId: 'rao_caud',
    boundaryRule: 'Posterolateral branch off distal LCx',
  },
};

export const SCCT_SEGMENTS_LIST: ScctSegmentMeta[] = (
  Object.keys(SCCT_SEGMENT_CATALOG)
    .map((k) => Number(k) as ScctSegmentNumber)
    .sort((a, b) => a - b)
    .map((seg) => SCCT_SEGMENT_CATALOG[seg])
);

/** ARCADE 25-segment SYNTAX string code -> Canonical SCCT 1..18 segment map */
export const ARCADE_SYNTAX_TO_SCCT: Record<string, ScctSegmentNumber> = {
  '1': 1,
  '2': 2,
  '3': 3,
  '4': 4,
  '4a': 4,
  '4b': 16,
  '5': 5,
  '6': 6,
  '7': 7,
  '8': 8,
  '9': 9,
  '9a': 9,
  '10': 10,
  '10a': 10,
  '11': 11,
  '12': 17,
  '12a': 12,
  '12b': 14,
  '13': 13,
  '14': 18,
  '14a': 18,
  '14b': 18,
  '15': 15,
  '16': 16,
  '16a': 16,
  '16b': 16,
  '16c': 16,
};

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export function getScctSegmentWeight(
  segment: ScctSegmentNumber,
  dominance: CoronaryDominance
): number {
  const meta = SCCT_SEGMENT_CATALOG[segment];
  if (dominance === 'left') return meta.leftDomWeight;
  if (dominance === 'co_dominant') return meta.coDomWeight;
  return meta.rightDomWeight;
}

export function formatScctLabel(segment: ScctSegmentNumber): string {
  const meta = SCCT_SEGMENT_CATALOG[segment];
  return `Seg ${meta.segment} · ${meta.abbr}`;
}

// ============================================================================
// 1. Dynamic Renal Contrast Budget (3x eGFR Mehran CI-AKI Rule)
// ============================================================================
export function computeContrastBudgetMl(egfrMlMin: number): number {
  const safeEgfr = Number.isFinite(egfrMlMin) ? egfrMlMin : 65;
  return Math.round(clamp(safeEgfr * 3, 60, 300));
}

// ============================================================================
// 2. Fujino OCT Calcium Score (0..4, EuroIntervention 2018 "Rule of 5s")
// ============================================================================
export function computeFujinoScore(
  calcificationArcDeg: number,
  calcificationThicknessMm: number,
  calciumLengthMm: number
): 0 | 1 | 2 | 3 | 4 {
  let score = 0;
  if (calcificationArcDeg > 180) score += 2;
  if (calcificationThicknessMm > 0.5) score += 1;
  if (calciumLengthMm > 5 && calcificationArcDeg > 45) score += 1;
  return clamp(score, 0, 4) as 0 | 1 | 2 | 3 | 4;
}

// ============================================================================
// 3. J-CTO Score (0..5, Morino et al., JACC Cardiovasc Interv 2011)
// ============================================================================
export interface JCtoInput {
  bluntStump: boolean;
  calcification: boolean;
  bendGe45Deg: boolean;
  lengthGe15Mm: boolean;
  priorFailedAttempt?: boolean;
}

export function computeJCtoScore(input: JCtoInput): JCtoBreakdown {
  const priorFailedAttempt = Boolean(input.priorFailedAttempt);
  const totalScore =
    (input.bluntStump ? 1 : 0) +
    (input.calcification ? 1 : 0) +
    (input.bendGe45Deg ? 1 : 0) +
    (input.lengthGe15Mm ? 1 : 0) +
    (priorFailedAttempt ? 1 : 0);

  let difficulty: JCtoBreakdown['difficulty'] = 'Easy';
  if (totalScore >= 3) difficulty = 'Very Hard';
  else if (totalScore === 2) difficulty = 'Hard';
  else if (totalScore === 1) difficulty = 'Intermediate';

  return {
    totalScore,
    difficulty,
    bluntStump: input.bluntStump,
    calcification: input.calcification,
    bendGe45Deg: input.bendGe45Deg,
    lengthGe15Mm: input.lengthGe15Mm,
    priorFailedAttempt,
  };
}

// ============================================================================
// 4. SYNTAX I Lesion Score (Sianos et al., EuroIntervention 2005)
// ============================================================================
export interface SyntaxScoreInput {
  scctSegment: ScctSegmentNumber;
  dominance: CoronaryDominance;
  stenosisPct: number;
  lengthMm: number;
  calcificationArcDeg: number;
  thrombusBurden: number;
  medinaClass?: MedinaClass;
  bifurcationAngleDeg?: number;
  trifurcationSegments?: 0 | 1 | 2 | 3 | 4;
  isAortoOstial?: boolean;
  severeTortuosity?: boolean;
  isCto?: boolean;
  ctoAgeGt3Mo?: boolean;
  ctoBluntStump?: boolean;
  ctoBridgingCollaterals?: boolean;
  ctoSideBranchAtOcclusion?: boolean;
  /** Additional non-culprit diseased segments for multi-vessel SYNTAX cases */
  additionalLesions?: Array<{
    scctSegment: ScctSegmentNumber;
    stenosisPct: number;
    calcific?: boolean;
  }>;
}

export function computeSyntaxIScore(input: SyntaxScoreInput): SyntaxScoreBreakdown {
  const weight = Math.max(0.5, getScctSegmentWeight(input.scctSegment, input.dominance));
  const isTotalOcclusion = input.stenosisPct >= 99;
  const multiplier = isTotalOcclusion ? 5 : input.stenosisPct >= 50 ? 2 : 0;
  const baseSegmentScore = Number((weight * multiplier).toFixed(1));

  const modifiers: Array<{ label: string; points: number }> = [];

  if (isTotalOcclusion && input.isCto) {
    if (input.ctoAgeGt3Mo) modifiers.push({ label: 'CTO duration >3 mo', points: 1 });
    if (input.ctoBluntStump) modifiers.push({ label: 'CTO blunt stump', points: 1 });
    if (input.ctoBridgingCollaterals) {
      modifiers.push({ label: 'Bridging collaterals', points: 1 });
    }
    if (input.ctoSideBranchAtOcclusion) {
      modifiers.push({ label: 'Side branch at occlusion', points: 1 });
    }
  }

  if (input.medinaClass) {
    const isTypeAC =
      input.medinaClass === '1,0,0' ||
      input.medinaClass === '0,1,0' ||
      input.medinaClass === '1,1,0';
    modifiers.push({
      label: `Bifurcation Medina ${input.medinaClass}`,
      points: isTypeAC ? 1 : 2,
    });
    if (typeof input.bifurcationAngleDeg === 'number' && input.bifurcationAngleDeg < 70) {
      modifiers.push({
        label: `Bifurcation angle <70° (${Math.round(input.bifurcationAngleDeg)}°)`,
        points: 1,
      });
    }
  }

  if (input.trifurcationSegments && input.trifurcationSegments > 0) {
    const trifPts = 2 + input.trifurcationSegments; // 1->3, 2->4, 3->5, 4->6
    modifiers.push({
      label: `LM Trifurcation (${input.trifurcationSegments} diseased segs)`,
      points: trifPts,
    });
  }

  const meta = SCCT_SEGMENT_CATALOG[input.scctSegment];
  if (input.isAortoOstial ?? meta.isAortoOstial) {
    modifiers.push({ label: 'Aorto-ostial lesion', points: 1 });
  }

  if (input.severeTortuosity) {
    modifiers.push({ label: 'Severe proximal tortuosity', points: 2 });
  }

  if (input.lengthMm > 20) {
    modifiers.push({ label: `Long lesion (>20 mm)`, points: 1 });
  }

  if (input.calcificationArcDeg >= 180) {
    modifiers.push({ label: `Heavy calcification (${Math.round(input.calcificationArcDeg)}°)`, points: 2 });
  }

  if (input.thrombusBurden >= 0.45) {
    modifiers.push({ label: 'Intraluminal thrombus', points: 1 });
  }

  if (input.additionalLesions) {
    for (const extra of input.additionalLesions) {
      if (extra.stenosisPct < 50) continue;
      const wExtra = getScctSegmentWeight(extra.scctSegment, input.dominance);
      const pts = Number((wExtra * (extra.stenosisPct >= 99 ? 5 : 2) + (extra.calcific ? 2 : 0)).toFixed(1));
      if (pts > 0) {
        modifiers.push({
          label: `Co-existing ${SCCT_SEGMENT_CATALOG[extra.scctSegment].abbr} (${extra.stenosisPct}%)`,
          points: pts,
        });
      }
    }
  }

  const modSum = modifiers.reduce((acc, m) => acc + m.points, 0);
  const totalScore = Number((baseSegmentScore + modSum).toFixed(1));

  let tier: SyntaxScoreBreakdown['tier'] = 'Low (≤22)';
  if (totalScore >= 33) tier = 'High (≥33)';
  else if (totalScore >= 23) tier = 'Intermediate (23–32)';

  return {
    totalScore,
    tier,
    baseSegmentScore,
    modifiers,
  };
}

// ============================================================================
// 5. ACC/AHA Lesion Complexity Classification (A | B1 | B2 | C)
// ============================================================================
export interface AccAhaInput {
  lengthMm: number;
  stenosisPct: number;
  calcificationArcDeg: number;
  thrombusBurden: number;
  medinaClass?: MedinaClass;
  isAortoOstial?: boolean;
  severeTortuosity?: boolean;
  isCto?: boolean;
  isDegeneratedSvg?: boolean;
}

export function deriveAccAhaClass(input: AccAhaInput): AccAhaLesionClass {
  if (
    input.lengthMm > 20 ||
    input.isCto ||
    input.severeTortuosity ||
    input.isDegeneratedSvg ||
    (input.stenosisPct >= 99 && input.calcificationArcDeg >= 180)
  ) {
    return 'C';
  }

  let bFeatures = 0;
  if (input.lengthMm >= 10) bFeatures++;
  if (input.calcificationArcDeg >= 120) bFeatures++;
  if (input.thrombusBurden >= 0.4) bFeatures++;
  if (input.medinaClass) bFeatures++;
  if (input.isAortoOstial) bFeatures++;
  if (input.stenosisPct >= 95) bFeatures++;

  if (bFeatures >= 2) return 'B2';
  if (bFeatures === 1) return 'B1';
  return 'A';
}

// ============================================================================
// 6. Optimal Working View Selector per SCCT Segment
// ============================================================================
export function pickOptimalWorkingView(scctSegment: ScctSegmentNumber): CardiacCArmAngles {
  switch (scctSegment) {
    case 5:
    case 17:
      return {
        laoRaoDeg: 45,
        cranCaudDeg: -30,
        fovCm: 17,
        panX: 0,
        panY: 0,
        collimationX: 0.06,
        collimationY: 0.06,
        viewName: 'Spider',
      };
    case 6:
    case 7:
      return {
        laoRaoDeg: -30,
        cranCaudDeg: 25,
        fovCm: 18,
        panX: 0,
        panY: 0,
        collimationX: 0.06,
        collimationY: 0.06,
        viewName: 'RAO Cran',
      };
    case 8:
      return {
        laoRaoDeg: 0,
        cranCaudDeg: 35,
        fovCm: 18,
        panX: 0,
        panY: 0,
        collimationX: 0.06,
        collimationY: 0.06,
        viewName: 'AP Cran',
      };
    case 9:
    case 10:
    case 3:
    case 4:
    case 16:
      return {
        laoRaoDeg: 40,
        cranCaudDeg: 25,
        fovCm: 18,
        panX: 0,
        panY: 0,
        collimationX: 0.06,
        collimationY: 0.06,
        viewName: 'LAO Cran',
      };
    case 1:
    case 2:
      return {
        laoRaoDeg: 45,
        cranCaudDeg: 0,
        fovCm: 18,
        panX: 0,
        panY: 0,
        collimationX: 0.06,
        collimationY: 0.06,
        viewName: 'LAO RCA',
      };
    case 11:
    case 12:
    case 13:
    case 14:
    case 15:
    case 18:
    default:
      return {
        laoRaoDeg: -30,
        cranCaudDeg: -20,
        fovCm: 18,
        panX: 0,
        panY: 0,
        collimationX: 0.06,
        collimationY: 0.06,
        viewName: 'RAO Caud',
      };
  }
}

// ============================================================================
// 7. QCA Landing Zone & Stent Sizing Metrics + 4D Callout Pin Generator
// ============================================================================
const STANDARD_STENT_LENGTHS_MM = [12, 15, 18, 20, 22, 24, 28, 32, 38];

function snapStentLengthMm(rawMm: number): number {
  for (let i = 0; i < STANDARD_STENT_LENGTHS_MM.length; i++) {
    if (STANDARD_STENT_LENGTHS_MM[i] >= rawMm) {
      return STANDARD_STENT_LENGTHS_MM[i];
    }
  }
  return 38;
}

export function computeQcaLandingMetrics(
  graph: CoronaryGraph,
  lesion: CoronaryLesionState
): QcaLandingMetrics {
  const covered = lesion.coveredNodeIds.filter((id) => Boolean(graph.nodes[id]));
  const sorted = [...covered].sort(
    (a, b) => graph.nodes[a].arcLengthFromRoot - graph.nodes[b].arcLengthFromRoot
  );

  const firstCoveredId = sorted[0] ?? lesion.anchorNodeId;
  const lastCoveredId = sorted[sorted.length - 1] ?? lesion.anchorNodeId;

  // Walk 1-2 nodes proximal from lesion start for healthy proximal landing zone
  let proxNodeId = firstCoveredId;
  for (let step = 0; step < 2; step++) {
    const pId = graph.nodes[proxNodeId]?.parentId;
    if (!pId || !graph.nodes[pId] || graph.nodes[pId].zone === 'aorta_root') break;
    proxNodeId = pId;
  }

  // Walk 1-2 nodes distal from lesion end along primary trunk for healthy distal landing zone
  let distNodeId = lastCoveredId;
  for (let step = 0; step < 2; step++) {
    const children = graph.nodes[distNodeId]?.childrenIds ?? [];
    if (children.length === 0) break;
    let bestChild = children[0];
    let bestScore = -1;
    for (let c = 0; c < children.length; c++) {
      const ch = graph.nodes[children[c]];
      if (!ch) continue;
      const sc = ch.radius + (ch.isTargetTerritory ? 2.0 : 0);
      if (sc > bestScore) {
        bestScore = sc;
        bestChild = ch.id;
      }
    }
    distNodeId = bestChild;
  }

  const proxNode = graph.nodes[proxNodeId];
  const distNode = graph.nodes[distNodeId];
  const rvdBase = Math.max(1.8, lesion.referenceDiameterMm);

  const rvdProxMm = Number(
    clamp(
      proxNode ? Math.max(rvdBase * 0.92, Math.min(rvdBase * 1.18, proxNode.radius * 2)) : rvdBase * 1.05,
      1.8,
      5.5
    ).toFixed(2)
  );
  const rvdDistMm = Number(
    clamp(
      distNode ? Math.max(rvdBase * 0.78, Math.min(rvdBase * 1.02, distNode.radius * 2)) : rvdBase * 0.92,
      1.5,
      5.0
    ).toFixed(2)
  );
  const mldMm = Number(
    Math.max(0, rvdBase * (1 - clamp(lesion.initialStenosisPct, 0, 100) / 100)).toFixed(2)
  );
  const recommendedStentLengthMm = snapStentLengthMm(lesion.lengthMm + 4);

  // Estimate geometric foreshortening in the optimal working view (typically 3-9%)
  const anchorCurv = graph.nodes[lesion.anchorNodeId]?.curvature ?? 0.02;
  const optimalViewForeshorteningPct = Math.round(clamp(3 + anchorCurv * 65, 3, 12));

  return {
    rvdProxMm,
    rvdDistMm,
    mldMm,
    lesionLengthMm: Number(lesion.lengthMm.toFixed(1)),
    recommendedStentLengthMm,
    landingZoneProxNodeId: proxNodeId,
    landingZoneDistNodeId: distNodeId,
    optimalViewForeshorteningPct,
  };
}

export function autoGenerateCalloutPins(
  graph: CoronaryGraph,
  lesion: CoronaryLesionState,
  annotation: LesionClinicalAnnotation,
  extraPins?: AnatomicalCalloutPin[]
): AnatomicalCalloutPin[] {
  const pins: AnatomicalCalloutPin[] = [
    {
      id: 'pin_landing_prox',
      nodeId: annotation.qca.landingZoneProxNodeId,
      kind: 'landing_prox',
      shortLabel: `Prox LZ ${annotation.qca.rvdProxMm.toFixed(1)}mm`,
      detail: `Healthy proximal stent landing zone (QCA RVD ${annotation.qca.rvdProxMm.toFixed(2)} mm · Target DES length ${annotation.qca.recommendedStentLengthMm} mm).`,
      severity: 'info',
    },
    {
      id: 'pin_landing_dist',
      nodeId: annotation.qca.landingZoneDistNodeId,
      kind: 'landing_dist',
      shortLabel: `Dist LZ ${annotation.qca.rvdDistMm.toFixed(1)}mm`,
      detail: `Healthy distal landing zone (QCA RVD ${annotation.qca.rvdDistMm.toFixed(2)} mm · MLD ${annotation.qca.mldMm.toFixed(2)} mm).`,
      severity: 'info',
    },
  ];

  if (annotation.fujinoCalciumScore >= 3 || lesion.calcificationArcDeg >= 180) {
    pins.push({
      id: 'pin_calcium_ring',
      nodeId: lesion.anchorNodeId,
      kind: 'ostial_calcium',
      shortLabel: `Ca²⁺ ${Math.round(lesion.calcificationArcDeg)}° F${annotation.fujinoCalciumScore}`,
      detail: `Fujino ${annotation.fujinoCalciumScore}/4 heavy concentric calcification (${Math.round(lesion.calcificationArcDeg)}° arc, ${lesion.calcificationThicknessMm.toFixed(2)} mm thick). Crack with high-pressure NC balloon before/after DES.`,
      severity: 'hazard',
    });
  } else if (lesion.thrombusBurden >= 0.7) {
    pins.push({
      id: 'pin_thrombus_core',
      nodeId: lesion.anchorNodeId,
      kind: 'ostial_calcium',
      shortLabel: 'Heavy Thrombus',
      detail: `Acute thrombotic culprit (${annotation.scctLabel}). Avoid aggressive >15 ATM post-dilatation to prevent microvascular no-reflow.`,
      severity: 'hazard',
    });
  }

  if (lesion.sideBranchNodeId && graph.nodes[lesion.sideBranchNodeId]) {
    pins.push({
      id: 'pin_side_branch',
      nodeId: lesion.sideBranchNodeId,
      kind: annotation.medinaClass ? 'carina_shift' : 'side_branch',
      shortLabel: annotation.medinaClass ? `Medina ${annotation.medinaClass}` : 'Side Branch',
      detail: `Protected bifurcation side branch (${graph.nodes[lesion.sideBranchNodeId].segmentName}). Monitor carina shift during main-vessel stent deployment.`,
      severity: annotation.medinaClass ? 'caution' : 'info',
    });
  }

  if (extraPins && extraPins.length > 0) {
    for (const p of extraPins) {
      if (graph.nodes[p.nodeId] && !pins.some((existing) => existing.id === p.id)) {
        pins.push(p);
      }
    }
  }

  return pins.slice(0, 5);
}

/** Fast analytical expected iFR/FFR estimator for real-time Mode B builder & pre-op dossiers */
export function estimateBaselinePhysiology(
  stenosisPct: number,
  lengthMm: number,
  rvdMm: number
): { expectedIfr: number; expectedFfr: number } {
  const s = clamp(stenosisPct / 100, 0, 0.99);
  if (s >= 0.95) {
    return { expectedIfr: 0.22, expectedFfr: 0.18 };
  }
  // Calibrated directly to Young-Tsai table in RESEARCH_CARDIAC_PHYSICS.md Section 2.2
  const lengthFactor = clamp(lengthMm / 15, 0.65, 1.8);
  const rvdFactor = clamp(3.0 / Math.max(1.8, rvdMm), 0.75, 1.45);
  const severity = Math.pow(s / Math.max(0.08, 1 - s), 1.38) * 0.072 * lengthFactor * rvdFactor;

  const expectedFfr = Number(clamp(1.0 - severity * 1.15, 0.18, 0.99).toFixed(2));
  const expectedIfr = Number(clamp(1.0 - severity * 0.66, 0.22, 0.99).toFixed(2));
  return { expectedIfr, expectedFfr };
}
