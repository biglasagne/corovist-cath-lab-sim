import type {
  CardiacCase,
  CoronaryGraph,
  CoronaryLesionState,
  CoronaryNode,
  CoronaryTerritory,
  CoronaryZone,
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
// Vector & Catmull-Rom Geometry Helpers (DICOM LPS mm, origin = Aortic Annulus)
// ============================================================================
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

function vSub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function vDist(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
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
  const proj = dx * LV_AXIS.x + dy * LV_AXIS.y + dz * LV_AXIS.z;
  return clamp(proj / LV_LENGTH_MM, 0, 1);
}

function evalCatmullRom(p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3, t: number): Vec3 {
  const t2 = t * t;
  const t3 = t2 * t;
  return {
    x:
      0.5 *
      (2 * p1.x +
        (-p0.x + p2.x) * t +
        (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
        (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
    y:
      0.5 *
      (2 * p1.y +
        (-p0.y + p2.y) * t +
        (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
        (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
    z:
      0.5 *
      (2 * p1.z +
        (-p0.z + p2.z) * t +
        (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * t2 +
        (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * t3),
  };
}

interface SampledPoint {
  pos: Vec3;
  t: number; // 0..1 normalized arc progress along branch
}

function sampleSmoothSpline(controlPoints: Vec3[], stepMm: number): SampledPoint[] {
  if (controlPoints.length < 2) {
    return controlPoints.map((pos) => ({ pos: { ...pos }, t: 0 }));
  }

  // Dense oversampling first so arc-length parameterization is uniform
  const dense: Vec3[] = [];
  const nSeg = controlPoints.length - 1;
  const subPerSeg = 14;
  for (let i = 0; i < nSeg; i++) {
    const p0 = controlPoints[Math.max(0, i - 1)];
    const p1 = controlPoints[i];
    const p2 = controlPoints[i + 1];
    const p3 = controlPoints[Math.min(controlPoints.length - 1, i + 2)];
    for (let s = 0; s < subPerSeg; s++) {
      dense.push(evalCatmullRom(p0, p1, p2, p3, s / subPerSeg));
    }
  }
  dense.push({ ...controlPoints[controlPoints.length - 1] });

  // Cumulative arc length along dense polyline
  const cumLen: number[] = [0];
  for (let i = 1; i < dense.length; i++) {
    cumLen.push(cumLen[i - 1] + vDist(dense[i - 1], dense[i]));
  }
  const totalLen = cumLen[cumLen.length - 1];
  if (totalLen < 1e-4) {
    return [{ pos: { ...controlPoints[0] }, t: 0 }];
  }

  const numSteps = Math.max(2, Math.round(totalLen / stepMm));
  const out: SampledPoint[] = [];
  let cursor = 0;
  for (let k = 0; k <= numSteps; k++) {
    const targetS = (k / numSteps) * totalLen;
    while (cursor < cumLen.length - 2 && cumLen[cursor + 1] < targetS) {
      cursor++;
    }
    const segLen = Math.max(1e-6, cumLen[cursor + 1] - cumLen[cursor]);
    const alpha = clamp((targetS - cumLen[cursor]) / segLen, 0, 1);
    const a = dense[cursor];
    const b = dense[cursor + 1];
    out.push({
      pos: {
        x: a.x + (b.x - a.x) * alpha,
        y: a.y + (b.y - a.y) * alpha,
        z: a.z + (b.z - a.z) * alpha,
      },
      t: k / numSteps,
    });
  }
  return out;
}

interface BranchSpec {
  prefix: string;
  parentId: string | null;
  controlPoints: Vec3[];
  stepMm: number;
  startRadiusMm: number;
  endRadiusMm: number;
  territory: CoronaryTerritory;
  zoneFn: (t: number, idx: number) => CoronaryZone;
  segmentNameFn: (t: number, idx: number) => string;
  contractilityFn: (t: number, pos: Vec3) => number;
  skipFirst?: boolean;
}

function addBranch(
  nodes: Record<string, CoronaryNode>,
  spec: BranchSpec
): string[] {
  const samples = sampleSmoothSpline(spec.controlPoints, spec.stepMm);
  const startIdx = spec.skipFirst ? 1 : 0;
  const createdIds: string[] = [];
  let prevId = spec.parentId;

  for (let i = startIdx; i < samples.length; i++) {
    const pt = samples[i];
    const localIdx = i - startIdx;
    const id = `${spec.prefix}_${localIdx}`;
    const radius = spec.startRadiusMm + (spec.endRadiusMm - spec.startRadiusMm) * pt.t;

    const parentNode = prevId ? nodes[prevId] : null;
    const arcLengthFromRoot = parentNode
      ? parentNode.arcLengthFromRoot + vDist(parentNode.position, pt.pos)
      : 0;

    const node: CoronaryNode = {
      id,
      position: pt.pos,
      radius,
      parentId: prevId,
      childrenIds: [],
      territory: spec.territory,
      zone: spec.zoneFn(pt.t, localIdx),
      segmentName: spec.segmentNameFn(pt.t, localIdx),
      arcLengthFromRoot,
      curvature: 0,
      isTargetTerritory: false,
      contractility: clamp(spec.contractilityFn(pt.t, pt.pos), 0.12, 1.0),
      apexFrac: computeApexFrac(pt.pos, spec.territory),
    };

    nodes[id] = node;
    if (parentNode) {
      parentNode.childrenIds.push(id);
    }
    createdIds.push(id);
    prevId = id;
  }

  return createdIds;
}

function pickClosestNodeId(nodes: Record<string, CoronaryNode>, ids: string[], target: Vec3): string {
  let bestId = ids[0];
  let bestD = Infinity;
  for (let i = 0; i < ids.length; i++) {
    const d = vDist(nodes[ids[i]].position, target);
    if (d < bestD) {
      bestD = d;
      bestId = ids[i];
    }
  }
  return bestId;
}

function finalizeCurvatureAndOrder(
  nodes: Record<string, CoronaryNode>,
  rootNodeId: string
): string[] {
  // BFS ordering from rootNodeId
  const ordered: string[] = [];
  const queue: string[] = [rootNodeId];
  let head = 0;
  while (head < queue.length) {
    const id = queue[head++];
    ordered.push(id);
    const children = nodes[id].childrenIds;
    for (let i = 0; i < children.length; i++) {
      queue.push(children[i]);
    }
  }

  // Recompute exact arc lengths in BFS order and Menger curvature (1/mm)
  nodes[rootNodeId].arcLengthFromRoot = 0;
  for (let i = 0; i < ordered.length; i++) {
    const id = ordered[i];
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

  return ordered;
}

// ============================================================================
// 4D Epicardial Coronary Atlas Builder (~325 nodes, ~2.3 mm Catmull-Rom spacing)
// ============================================================================
export function buildCoronaryGraph(
  targetSystem: 'LCA' | 'RCA',
  variant: 'standard' | 'bifurcation' | 'stemi_anterior' | 'stemi_inferior' = 'standard'
): CoronaryGraph {
  const nodes: Record<string, CoronaryNode> = {};

  const isStemiAnt = variant === 'stemi_anterior';
  const isStemiInf = variant === 'stemi_inferior';
  const isBif = variant === 'bifurcation';

  // 1. Ascending Aorta -> Sinotubular Junction -> Sinus of Valsalva Hub
  const aortaIds = addBranch(nodes, {
    prefix: 'ao',
    parentId: null,
    controlPoints: [
      { x: 6.5, y: 2.5, z: 66.0 },
      { x: 5.5, y: 1.0, z: 50.0 },
      { x: 3.0, y: 0.0, z: 34.0 },
      { x: 0.8, y: 0.0, z: 22.5 },
      { x: 0.0, y: 0.0, z: 14.5 },
    ],
    stepMm: 2.8,
    startRadiusMm: 14.5,
    endRadiusMm: 16.2,
    territory: 'AORTA',
    zoneFn: () => 'aorta_root',
    segmentNameFn: (t) => (t > 0.72 ? 'Sinus of Valsalva' : 'Ascending Aorta'),
    contractilityFn: () => 0.25,
    skipFirst: false,
  });

  const rootNodeId = aortaIds[0];
  // Guide catheter starts in mid-ascending aorta just above STJ (~32 mm above sinus)
  const aorticRootNodeId = pickClosestNodeId(nodes, aortaIds, { x: 3.0, y: 0.0, z: 34.0 });
  const sinusHubId = aortaIds[aortaIds.length - 1];

  // Short aortic valve annulus anchor stub (visual reference at origin (0,0,0))
  addBranch(nodes, {
    prefix: 'ao_annulus',
    parentId: sinusHubId,
    controlPoints: [
      { x: 0.0, y: 0.0, z: 14.5 },
      { x: 0.0, y: 0.0, z: 7.0 },
      { x: 0.0, y: 0.0, z: 0.0 },
    ],
    stepMm: 3.6,
    startRadiusMm: 15.2,
    endRadiusMm: 12.5,
    territory: 'AORTA',
    zoneFn: () => 'aorta_root',
    segmentNameFn: () => 'Aortic Valve Annulus',
    contractilityFn: () => 0.25,
    skipFirst: true,
  });

  // 2. Left Sinus of Valsalva Funnel -> LMCA Ostium (3:00 clock-face, +14.2, +6.5, +14.0)
  const lSinusIds = addBranch(nodes, {
    prefix: 'lsinus',
    parentId: sinusHubId,
    controlPoints: [
      { x: 0.0, y: 0.0, z: 14.5 },
      { x: 5.5, y: 2.5, z: 14.4 },
      { x: 10.6, y: 5.0, z: 14.2 },
      { x: 14.2, y: 6.5, z: 14.0 },
    ],
    stepMm: 2.8,
    startRadiusMm: 12.0,
    endRadiusMm: 2.55,
    territory: 'AORTA',
    zoneFn: (t) => (t > 0.85 ? 'ostium' : 'aorta_root'),
    segmentNameFn: (t) => (t > 0.85 ? 'LMCA Ostium' : 'Left Coronary Sinus'),
    contractilityFn: () => 0.45,
    skipFirst: true,
  });
  const lSinusExitId = lSinusIds[lSinusIds.length - 1];

  // 3. LMCA Trunk (4.5 -> 4.3 mm diameter, ~12 mm)
  const lmcaIds = addBranch(nodes, {
    prefix: 'lmca',
    parentId: lSinusExitId,
    controlPoints: [
      { x: 14.2, y: 6.5, z: 14.0 },
      { x: 18.0, y: 5.4, z: 12.2 },
      { x: 21.5, y: 3.8, z: 10.3 },
      { x: 24.2, y: 2.0, z: 8.5 },
    ],
    stepMm: 2.1,
    startRadiusMm: 2.25,
    endRadiusMm: 2.15,
    territory: 'LMCA',
    zoneFn: (_t, idx) => (idx === 0 ? 'ostium' : 'lmca'),
    segmentNameFn: (_t, idx) => (idx === 0 ? 'LMCA Ostium' : 'Left Main (LMCA)'),
    contractilityFn: () => 0.65,
    skipFirst: true,
  });
  const lmcaOstiumId = lmcaIds[0];
  const lmCarinaId = lmcaIds[lmcaIds.length - 1];

  // 4. LAD Main Trunk (Prox -> Mid -> Dist + apical wrap-around, ~118 mm, Finet 3.5 -> 1.45 mm)
  const ladIds = addBranch(nodes, {
    prefix: 'lad',
    parentId: lmCarinaId,
    controlPoints: [
      { x: 24.2, y: 2.0, z: 8.5 },
      { x: 26.2, y: -7.0, z: 2.5 },
      { x: 27.8, y: -16.8, z: -6.0 }, // S1 landmark
      { x: 30.0, y: -24.5, z: -14.8 }, // D1 bifurcation carina
      { x: 33.2, y: -31.2, z: -25.2 }, // S2 landmark
      { x: 36.6, y: -36.0, z: -36.5 }, // D2 takeoff
      { x: 39.4, y: -39.2, z: -47.2 }, // S3 landmark
      { x: 42.0, y: -40.5, z: -57.8 },
      { x: 43.2, y: -38.8, z: -66.5 },
      { x: 41.2, y: -32.2, z: -71.2 }, // apical wrap-around
    ],
    stepMm: 2.4,
    startRadiusMm: 1.74,
    endRadiusMm: 0.72,
    territory: 'LAD',
    zoneFn: (t) => (t < 0.25 ? 'lad_prox' : t < 0.62 ? 'lad_mid' : 'lad_dist'),
    segmentNameFn: (t) =>
      t < 0.25 ? 'Proximal LAD' : t < 0.62 ? 'Mid LAD' : 'Distal LAD',
    contractilityFn: (t) => {
      if (!isStemiAnt) return 1.0;
      // Acute anterior STEMI causes akinesia/severe hypokinesia distal to prox LAD culprit
      return t < 0.14 ? 0.72 : 0.28;
    },
    skipFirst: true,
  });

  // Key LAD branch takeoff anchors
  const s1AnchorId = pickClosestNodeId(nodes, ladIds, { x: 27.8, y: -16.8, z: -6.0 });
  const d1AnchorId = pickClosestNodeId(nodes, ladIds, { x: 30.0, y: -24.5, z: -14.8 });
  const s2AnchorId = pickClosestNodeId(nodes, ladIds, { x: 33.2, y: -31.2, z: -25.2 });
  const d2AnchorId = pickClosestNodeId(nodes, ladIds, { x: 36.6, y: -36.0, z: -36.5 });
  const s3AnchorId = pickClosestNodeId(nodes, ladIds, { x: 39.4, y: -39.2, z: -47.2 });

  // 4a. First Diagonal (D1) — ~52 deg anterolateral takeoff (larger in Medina 1,1,1 bifurcation)
  addBranch(nodes, {
    prefix: 'd1',
    parentId: d1AnchorId,
    controlPoints: [
      nodes[d1AnchorId].position,
      { x: 38.8, y: -22.2, z: -20.5 },
      { x: 48.5, y: -17.8, z: -29.8 },
      { x: 55.2, y: -13.2, z: -41.2 },
      { x: 57.6, y: -10.4, z: -52.0 },
    ],
    stepMm: 2.5,
    startRadiusMm: isBif ? 1.18 : 1.1,
    endRadiusMm: isBif ? 0.68 : 0.62,
    territory: 'LAD',
    zoneFn: () => 'diagonal',
    segmentNameFn: () => 'First Diagonal (D1)',
    contractilityFn: () => (isStemiAnt ? 0.34 : 1.0),
    skipFirst: true,
  });

  // 4b. Second Diagonal (D2)
  addBranch(nodes, {
    prefix: 'd2',
    parentId: d2AnchorId,
    controlPoints: [
      nodes[d2AnchorId].position,
      { x: 44.8, y: -32.6, z: -43.5 },
      { x: 52.0, y: -27.5, z: -52.2 },
      { x: 55.4, y: -22.8, z: -59.8 },
    ],
    stepMm: 2.5,
    startRadiusMm: 0.9,
    endRadiusMm: 0.54,
    territory: 'LAD',
    zoneFn: () => 'diagonal',
    segmentNameFn: () => 'Second Diagonal (D2)',
    contractilityFn: () => (isStemiAnt ? 0.3 : 1.0),
    skipFirst: true,
  });

  // 4c. Septal Perforators (S1, S2, S3) — perpendicular posterior-inferior plunge into septum
  addBranch(nodes, {
    prefix: 's1',
    parentId: s1AnchorId,
    controlPoints: [
      nodes[s1AnchorId].position,
      { x: 24.0, y: -8.5, z: -13.5 },
      { x: 20.5, y: 1.5, z: -21.5 },
      { x: 18.2, y: 9.0, z: -27.5 },
    ],
    stepMm: 2.6,
    startRadiusMm: 0.74,
    endRadiusMm: 0.42,
    territory: 'LAD',
    zoneFn: () => 'septal',
    segmentNameFn: () => 'First Septal (S1)',
    contractilityFn: () => (isStemiAnt ? 0.42 : 0.95),
    skipFirst: true,
  });

  addBranch(nodes, {
    prefix: 's2',
    parentId: s2AnchorId,
    controlPoints: [
      nodes[s2AnchorId].position,
      { x: 29.0, y: -22.2, z: -31.8 },
      { x: 25.4, y: -13.8, z: -38.5 },
    ],
    stepMm: 2.6,
    startRadiusMm: 0.66,
    endRadiusMm: 0.4,
    territory: 'LAD',
    zoneFn: () => 'septal',
    segmentNameFn: () => 'Second Septal (S2)',
    contractilityFn: () => (isStemiAnt ? 0.32 : 0.95),
    skipFirst: true,
  });

  addBranch(nodes, {
    prefix: 's3',
    parentId: s3AnchorId,
    controlPoints: [
      nodes[s3AnchorId].position,
      { x: 35.0, y: -30.8, z: -52.5 },
      { x: 31.6, y: -24.5, z: -57.2 },
    ],
    stepMm: 2.6,
    startRadiusMm: 0.58,
    endRadiusMm: 0.36,
    territory: 'LAD',
    zoneFn: () => 'septal',
    segmentNameFn: () => 'Third Septal (S3)',
    contractilityFn: () => (isStemiAnt ? 0.28 : 0.95),
    skipFirst: true,
  });

  // 5. Left Circumflex (LCx) in Left AV Groove (~66 mm, Finet 3.16 -> 1.44 mm)
  const lcxIds = addBranch(nodes, {
    prefix: 'lcx',
    parentId: lmCarinaId,
    controlPoints: [
      { x: 24.2, y: 2.0, z: 8.5 },
      { x: 32.2, y: 10.8, z: 3.4 },
      { x: 40.4, y: 18.8, z: -4.6 }, // OM1 takeoff
      { x: 44.0, y: 27.2, z: -16.2 }, // OM2 takeoff
      { x: 40.4, y: 33.4, z: -29.2 },
      { x: 32.0, y: 35.8, z: -39.4 },
    ],
    stepMm: 2.4,
    startRadiusMm: 1.58,
    endRadiusMm: 0.72,
    territory: 'LCx',
    zoneFn: () => 'lcx',
    segmentNameFn: (t) => (t < 0.38 ? 'Proximal LCx' : t < 0.72 ? 'Mid LCx' : 'Distal LCx'),
    contractilityFn: () => 1.0,
    skipFirst: true,
  });

  const om1AnchorId = pickClosestNodeId(nodes, lcxIds, { x: 40.4, y: 18.8, z: -4.6 });
  const om2AnchorId = pickClosestNodeId(nodes, lcxIds, { x: 44.0, y: 27.2, z: -16.2 });

  // 5a. First Obtuse Marginal (OM1)
  addBranch(nodes, {
    prefix: 'om1',
    parentId: om1AnchorId,
    controlPoints: [
      nodes[om1AnchorId].position,
      { x: 50.2, y: 14.4, z: -14.8 },
      { x: 56.2, y: 6.8, z: -28.0 },
      { x: 57.2, y: -3.4, z: -42.8 },
      { x: 53.8, y: -13.8, z: -55.2 },
    ],
    stepMm: 2.5,
    startRadiusMm: 1.16,
    endRadiusMm: 0.64,
    territory: 'LCx',
    zoneFn: () => 'om',
    segmentNameFn: () => 'First Obtuse Marginal (OM1)',
    contractilityFn: () => 1.0,
    skipFirst: true,
  });

  // 5b. Second Obtuse Marginal (OM2)
  addBranch(nodes, {
    prefix: 'om2',
    parentId: om2AnchorId,
    controlPoints: [
      nodes[om2AnchorId].position,
      { x: 51.4, y: 23.8, z: -27.5 },
      { x: 53.4, y: 16.4, z: -40.5 },
      { x: 49.8, y: 8.0, z: -50.8 },
    ],
    stepMm: 2.5,
    startRadiusMm: 0.94,
    endRadiusMm: 0.54,
    territory: 'LCx',
    zoneFn: () => 'om',
    segmentNameFn: () => 'Second Obtuse Marginal (OM2)',
    contractilityFn: () => 1.0,
    skipFirst: true,
  });

  // 6. Right Sinus of Valsalva Funnel -> RCA Ostium (10:00 clock-face, -11.5, -12.8, +15.0)
  const rSinusIds = addBranch(nodes, {
    prefix: 'rsinus',
    parentId: sinusHubId,
    controlPoints: [
      { x: 0.0, y: 0.0, z: 14.5 },
      { x: -4.4, y: -5.0, z: 14.7 },
      { x: -8.6, y: -9.6, z: 14.9 },
      { x: -11.5, y: -12.8, z: 15.0 },
    ],
    stepMm: 2.8,
    startRadiusMm: 12.0,
    endRadiusMm: 2.25,
    territory: 'AORTA',
    zoneFn: (t) => (t > 0.85 ? 'ostium' : 'aorta_root'),
    segmentNameFn: (t) => (t > 0.85 ? 'RCA Ostium' : 'Right Coronary Sinus'),
    contractilityFn: () => 0.48,
    skipFirst: true,
  });
  const rSinusExitId = rSinusIds[rSinusIds.length - 1];

  // 7. Right Coronary Artery (RCA) — Classic sweeping right AV groove C-loop (~132 mm)
  const rcaIds = addBranch(nodes, {
    prefix: 'rca',
    parentId: rSinusExitId,
    controlPoints: [
      { x: -11.5, y: -12.8, z: 15.0 },
      { x: -22.2, y: -19.4, z: 12.2 }, // Conus takeoff
      { x: -32.4, y: -21.4, z: 4.2 }, // Upper C-loop bend
      { x: -37.8, y: -19.2, z: -11.2 }, // Mid RCA
      { x: -39.2, y: -13.8, z: -27.5 }, // Mid-distal RCA
      { x: -36.4, y: -6.2, z: -41.4 }, // Acute margin (AM1 takeoff)
      { x: -27.2, y: 4.8, z: -49.4 }, // Inferior AV groove
      { x: -14.2, y: 16.4, z: -51.4 },
      { x: -2.0, y: 23.4, z: -49.5 }, // Crux cordis (PDA / PLV bifurcation)
    ],
    stepMm: 2.4,
    startRadiusMm: 1.8,
    endRadiusMm: 1.12,
    territory: 'RCA',
    zoneFn: (t, idx) =>
      idx === 0 ? 'ostium' : t < 0.28 ? 'rca_prox' : t < 0.65 ? 'rca_mid' : 'rca_dist',
    segmentNameFn: (t, idx) =>
      idx === 0
        ? 'RCA Ostium'
        : t < 0.28
        ? 'Proximal RCA'
        : t < 0.65
        ? 'Mid RCA'
        : 'Distal RCA',
    contractilityFn: (t) => {
      if (!isStemiInf) return 1.0;
      // Inferior STEMI: regional hypokinesia distal to mid-RCA culprit
      return t < 0.34 ? 0.86 : 0.42;
    },
    skipFirst: true,
  });

  const rcaOstiumId = rcaIds[0];
  const conusAnchorId = pickClosestNodeId(nodes, rcaIds, { x: -22.2, y: -19.4, z: 12.2 });
  const am1AnchorId = pickClosestNodeId(nodes, rcaIds, { x: -36.4, y: -6.2, z: -41.4 });
  const cruxId = rcaIds[rcaIds.length - 1];

  // 7a. Conus Branch
  addBranch(nodes, {
    prefix: 'conus',
    parentId: conusAnchorId,
    controlPoints: [
      nodes[conusAnchorId].position,
      { x: -17.4, y: -28.4, z: 10.4 },
      { x: -9.0, y: -33.2, z: 6.4 },
    ],
    stepMm: 2.6,
    startRadiusMm: 0.7,
    endRadiusMm: 0.42,
    territory: 'RCA',
    zoneFn: () => 'rca_prox',
    segmentNameFn: () => 'Conus Branch',
    contractilityFn: () => 0.95,
    skipFirst: true,
  });

  // 7b. Acute Marginal (AM1)
  addBranch(nodes, {
    prefix: 'am1',
    parentId: am1AnchorId,
    controlPoints: [
      nodes[am1AnchorId].position,
      { x: -28.0, y: -19.4, z: -44.8 },
      { x: -16.0, y: -30.2, z: -48.8 },
      { x: -4.2, y: -36.8, z: -52.8 },
    ],
    stepMm: 2.6,
    startRadiusMm: 0.92,
    endRadiusMm: 0.52,
    territory: 'RCA',
    zoneFn: () => 'rca_mid',
    segmentNameFn: () => 'Acute Marginal (AM1)',
    contractilityFn: () => (isStemiInf ? 0.5 : 1.0),
    skipFirst: true,
  });

  // 7c. Posterior Descending Artery (PDA)
  addBranch(nodes, {
    prefix: 'pda',
    parentId: cruxId,
    controlPoints: [
      nodes[cruxId].position,
      { x: 8.5, y: 11.4, z: -54.5 },
      { x: 20.0, y: -2.4, z: -59.5 },
      { x: 30.8, y: -16.2, z: -64.4 },
    ],
    stepMm: 2.5,
    startRadiusMm: 1.02,
    endRadiusMm: 0.58,
    territory: 'RCA',
    zoneFn: () => 'pda_plv',
    segmentNameFn: () => 'Posterior Descending (PDA)',
    contractilityFn: () => (isStemiInf ? 0.36 : 1.0),
    skipFirst: true,
  });

  // 7d. Posterolateral Ventricular Branch (PLV)
  addBranch(nodes, {
    prefix: 'plv',
    parentId: cruxId,
    controlPoints: [
      nodes[cruxId].position,
      { x: 10.4, y: 28.4, z: -46.0 },
      { x: 22.8, y: 29.4, z: -42.5 },
      { x: 33.4, y: 26.0, z: -40.5 },
    ],
    stepMm: 2.5,
    startRadiusMm: 0.95,
    endRadiusMm: 0.55,
    territory: 'RCA',
    zoneFn: () => 'pda_plv',
    segmentNameFn: () => 'Posterolateral (PLV)',
    contractilityFn: () => (isStemiInf ? 0.38 : 1.0),
    skipFirst: true,
  });

  const targetTerritory: CoronaryTerritory = targetSystem === 'RCA' ? 'RCA' : 'LAD';
  const orderedNodeIds = finalizeCurvatureAndOrder(nodes, rootNodeId);

  for (let i = 0; i < orderedNodeIds.length; i++) {
    const node = nodes[orderedNodeIds[i]];
    node.isTargetTerritory =
      targetSystem === 'RCA'
        ? node.territory === 'RCA'
        : node.territory === 'LAD' || node.territory === 'LMCA';
  }

  return {
    rootNodeId,
    targetOstiumNodeId: targetSystem === 'RCA' ? rcaOstiumId : lmcaOstiumId,
    aorticRootNodeId,
    targetSystem,
    nodes,
    orderedNodeIds,
    targetTerritory,
  };
}

// ============================================================================
// Lesion Construction Helpers
// ============================================================================
function findVesselChainIds(graph: CoronaryGraph, prefix: string): string[] {
  const chain: string[] = [];
  for (let i = 0; i < graph.orderedNodeIds.length; i++) {
    const id = graph.orderedNodeIds[i];
    if (id.startsWith(`${prefix}_`)) {
      chain.push(id);
    }
  }
  chain.sort((a, b) => graph.nodes[a].arcLengthFromRoot - graph.nodes[b].arcLengthFromRoot);
  return chain;
}

function buildLesionOnChain(
  graph: CoronaryGraph,
  chainPrefix: string,
  chainFraction: number,
  params: Omit<CoronaryLesionState, 'anchorNodeId' | 'coveredNodeIds' | 'centerArcMm'>
): CoronaryLesionState {
  const chain = findVesselChainIds(graph, chainPrefix);
  const anchorIdx = clamp(Math.round(chain.length * chainFraction), 2, Math.max(2, chain.length - 3));
  const anchorNodeId = chain[anchorIdx];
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

// ============================================================================
// Five Benchmark ACC/SCAI Fellowship Clinical Cases
// ============================================================================
let cachedCases: CardiacCase[] | null = null;

export function getCardiacCases(): CardiacCase[] {
  if (cachedCases) return cachedCases;

  // Case 1: Anterior STEMI — Proximal LAD 100% Occlusion (TIMI 0)
  const gStemiLad = buildCoronaryGraph('LCA', 'stemi_anterior');
  const lesionStemiLad = buildLesionOnChain(gStemiLad, 'lad', 0.21, {
    lengthMm: 18,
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
  });

  // Case 2: Stable Angina — Mid-LAD 86% Severe Calcific Stenosis (Fujino Score 4)
  const gCalcLad = buildCoronaryGraph('LCA', 'standard');
  const lesionCalcLad = buildLesionOnChain(gCalcLad, 'lad', 0.44, {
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

  // Case 3: Inferior STEMI — Mid-RCA 98% Culprit Lesion (TIMI 1, high-motion C-loop)
  const gStemiRca = buildCoronaryGraph('RCA', 'stemi_inferior');
  const lesionStemiRca = buildLesionOnChain(gStemiRca, 'rca', 0.45, {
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

  // Case 4: Medina 1,1,1 LAD / D1 Bifurcation
  const gBif = buildCoronaryGraph('LCA', 'bifurcation');
  const d1Chain = findVesselChainIds(gBif, 'd1');
  const d1ParentId = gBif.nodes[d1Chain[0]].parentId ?? 'lad_12';
  const ladBifChain = findVesselChainIds(gBif, 'lad');
  const d1AnchorIndex = Math.max(0, ladBifChain.indexOf(d1ParentId));
  const bifFraction = d1AnchorIndex / Math.max(1, ladBifChain.length);
  const lesionBif = buildLesionOnChain(gBif, 'lad', bifFraction, {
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
    sideBranchNodeId: d1Chain[0],
    sideBranchJailed: false,
  });

  // Case 5: Borderline 58% LCx / OM1 — Physiology Deferral Case (FFR ~0.86 / iFR ~0.94)
  const gLcx = buildCoronaryGraph('LCA', 'standard');
  gLcx.targetTerritory = 'LCx';
  for (let i = 0; i < gLcx.orderedNodeIds.length; i++) {
    const node = gLcx.nodes[gLcx.orderedNodeIds[i]];
    node.isTargetTerritory = node.territory === 'LCx' || node.territory === 'LMCA';
  }
  const lesionLcx = buildLesionOnChain(gLcx, 'lcx', 0.48, {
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
        '58M with 90 min crushing retrosternal chest pain, diaphoresis, and acute anterior ST elevation. Emergent primary PCI activated (Door-to-Balloon target <90 min).',
      ecgSummary: 'ST ↑ +3.5 mm in V1–V4 · Sinus Tachycardia 92 bpm',
      baselineStElevationMm: 3.5,
      troponinLabel: 'hs-TnI 4,820 ng/L ↑↑',
      lvefPct: 40,
      accessRoute: 'Right Radial (6F)',
      recommendedGuide: '6F EBU 3.5',
      recommendedStentLabel: '3.5×22 mm DES',
      targetVesselLabel: 'Proximal LAD',
      shouldDeferPci: false,
      defaultView: {
        laoRaoDeg: -30,
        cranCaudDeg: 25,
        fovCm: 18,
        panX: 0,
        panY: 0,
        collimationX: 0.06,
        collimationY: 0.06,
        viewName: 'RAO Cran',
      },
      graph: gStemiLad,
      initialLesion: lesionStemiLad,
      preOpHighlights: [
        'TIMI 0 total thrombotic cutoff just distal to S1 (heavy thrombus burden 0.92)',
        'Avoid aggressive >15 ATM post-dilatation to prevent microvascular no-reflow',
        'If slow-flow / no-reflow occurs, rescue promptly with IC Adenosine 200 mcg',
      ],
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
        '71M with CCS Class III exertional angina and large anterior reversible ischemia on stress SPECT. Heavy concentric 270° calcium arc in mid-LAD.',
      ecgSummary: 'Normal Sinus Rhythm 70 bpm · No resting ST elevation',
      baselineStElevationMm: 0,
      troponinLabel: 'hs-TnI 11 ng/L (Normal)',
      lvefPct: 58,
      accessRoute: 'Right Radial (6F)',
      recommendedGuide: '6F EBU 3.5',
      recommendedStentLabel: '3.0×22 mm DES',
      targetVesselLabel: 'Mid LAD',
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
      graph: gCalcLad,
      initialLesion: lesionCalcLad,
      preOpHighlights: [
        'Fujino Score 4 calcium: 270° arc, 0.85 mm thickness — verify on IVUS or flushed OCT',
        'Semi-compliant balloon dog-bones at calcific waist; fracture with 3.0 mm NC balloon at 16–18 ATM',
        'Confirm StentBoost symmetry & MSA ≥85% post-NC to avoid stent under-expansion',
      ],
    },
    {
      id: 'stemi_rca_mid',
      title: 'Inferior STEMI — Mid-RCA 98% Culprit Lesion',
      shortTitle: 'Inferior STEMI (Mid RCA)',
      clinicalSyndrome: 'STEMI',
      urgencyTag: 'EMERGENT',
      patientAge: 64,
      patientSex: 'F',
      presentation:
        '64F with acute inferior STEMI, nausea, and mild sinus bradycardia. High-amplitude (~11 mm) mid-RCA C-loop cardiac swing requires careful coaxial JR4 engagement.',
      ecgSummary: 'ST ↑ +2.8 mm in II, III, aVF · Sinus Bradycardia 58 bpm',
      baselineStElevationMm: 2.8,
      troponinLabel: 'hs-TnI 3,150 ng/L ↑↑',
      lvefPct: 48,
      accessRoute: 'Right Radial (6F)',
      recommendedGuide: '6F JR4',
      recommendedStentLabel: '3.5×18 mm DES',
      targetVesselLabel: 'Mid RCA',
      shouldDeferPci: false,
      defaultView: {
        laoRaoDeg: 45,
        cranCaudDeg: 0,
        fovCm: 18,
        panX: 0,
        panY: 0,
        collimationX: 0.06,
        collimationY: 0.06,
        viewName: 'LAO RCA',
      },
      graph: gStemiRca,
      initialLesion: lesionStemiRca,
      preOpHighlights: [
        'Watch live Ao waveform: deep-seating 6F JR4 causes immediate ostial ventricularization',
        'High-motion RCA C-loop (~11 mm TAPSE swing); engage Breath-Hold for precise stent placement',
        'Limit continuous balloon inflation (<18 s) to prevent Bezold-Jarisch bradycardia',
      ],
    },
    {
      id: 'bifurcation_lad_d1',
      title: 'Medina 1,1,1 LAD / D1 Bifurcation',
      shortTitle: 'LAD / D1 Bifurcation (1,1,1)',
      clinicalSyndrome: 'Bifurcation PCI',
      urgencyTag: 'COMPLEX',
      patientAge: 67,
      patientSex: 'M',
      presentation:
        '67M with progressive CCS III angina and true Medina 1,1,1 bifurcation stenosis at the LAD / large 2.3 mm D1 carina with eccentric fibro-lipid plaque.',
      ecgSummary: 'Sinus Rhythm 74 bpm · Anterior T-wave flattening V2–V5',
      baselineStElevationMm: 0,
      troponinLabel: 'hs-TnI 24 ng/L (Mildly elevated)',
      lvefPct: 55,
      accessRoute: 'Right Radial (6F)',
      recommendedGuide: '6F EBU 3.5',
      recommendedStentLabel: '3.0×24 mm DES',
      targetVesselLabel: 'LAD / D1 Bifurcation',
      shouldDeferPci: false,
      defaultView: {
        laoRaoDeg: -30,
        cranCaudDeg: 25,
        fovCm: 17,
        panX: 0,
        panY: 0,
        collimationX: 0.06,
        collimationY: 0.06,
        viewName: 'RAO Cran',
      },
      graph: gBif,
      initialLesion: lesionBif,
      preOpHighlights: [
        'Large D1 branch (2.35 mm Ø) at 52° carina — monitor side-branch flow after main-vessel stenting',
        'Use RAO Cranial / Spider views to separate the LAD-D1 ostium cleanly',
        'Perform proximal optimization (POT) with NC balloon for flush proximal strut apposition',
      ],
    },
    {
      id: 'borderline_lcx_ffr',
      title: 'Borderline 58% LCx / OM1 — Physiology Deferral Case',
      shortTitle: 'Borderline LCx (FFR/iFR Defer)',
      clinicalSyndrome: 'Physiology Deferral',
      urgencyTag: 'PHYSIOLOGY',
      patientAge: 62,
      patientSex: 'F',
      presentation:
        '62F with atypical chest pain and angiographically equivocal 58% mid-LCx / OM1 stenosis. Perform wire-based iFR and hyperemic FFR before deciding on PCI vs medical deferral.',
      ecgSummary: 'Normal Sinus Rhythm 68 bpm · Normal ST-T segments',
      baselineStElevationMm: 0,
      troponinLabel: 'hs-TnI 6 ng/L (Normal)',
      lvefPct: 62,
      accessRoute: 'Right Radial (6F)',
      recommendedGuide: '6F JL4',
      recommendedStentLabel: 'Defer PCI (OMT if FFR > 0.80)',
      targetVesselLabel: 'Mid LCx / OM1',
      shouldDeferPci: true,
      defaultView: {
        laoRaoDeg: -30,
        cranCaudDeg: -20,
        fovCm: 18,
        panX: 0,
        panY: 0,
        collimationX: 0.06,
        collimationY: 0.06,
        viewName: 'RAO Caud',
      },
      graph: gLcx,
      initialLesion: lesionLcx,
      preOpHighlights: [
        'Visual angiogram looks ~58% narrowed — avoid the oculostenotic reflex!',
        'Equalize pressure wire at LMCA ostium, cross LCx, measure resting iFR (~0.94) & Adenosine FFR (~0.86)',
        'Per DEFER / FAME / DEFINE-FLAIR: FFR > 0.80 & iFR > 0.89 favors Optimal Medical Therapy deferral',
      ],
    },
  ];

  return cachedCases;
}
