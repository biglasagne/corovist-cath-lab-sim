// ============================================================================
// CoroVIST — Diastolic-Dominant Coronary Hemodynamics (Kim 2010),
// Young-Tsai Nonlinear Stenosis (FFR / iFR / Pd/Pa), Ostial Damping /
// Ventricularization, Live 50 Hz Mac-Lab Strips & Pulsatile Contrast Transport
// ============================================================================

import type {
  CardiacCase,
  CardiacInputs,
  CardiacKinematicsState,
  CoronaryComplicationsState,
  CoronaryContrastState,
  CoronaryGraph,
  CoronaryLesionState,
  CoronaryNode,
  MacLabHemodynamics,
  PciCoaxialState,
  TimiGrade,
  Vec3,
} from '../types/coronary';

// ----------------------------------------------------------------------------
// Shared Math, Vector3 & Coronary Graph Helpers
// ----------------------------------------------------------------------------

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function normalizeAngleDeg(deg: number): number {
  const m = deg % 360;
  return m < 0 ? m + 360 : m;
}

export function shortestAngleDeltaDeg(fromDeg: number, toDeg: number): number {
  let d = normalizeAngleDeg(toDeg) - normalizeAngleDeg(fromDeg);
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  return d;
}

export function vec3Add(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function vec3Sub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function vec3Scale(a: Vec3, s: number): Vec3 {
  return { x: a.x * s, y: a.y * s, z: a.z * s };
}

export function vec3Dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function vec3Cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

export function vec3Len(a: Vec3): number {
  return Math.hypot(a.x, a.y, a.z);
}

export function vec3Dist(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

export function vec3Norm(a: Vec3): Vec3 {
  const len = Math.hypot(a.x, a.y, a.z);
  if (len < 1e-8) return { x: 0, y: 0, z: 1 };
  return { x: a.x / len, y: a.y / len, z: a.z / len };
}

export function vec3Lerp(a: Vec3, b: Vec3, t: number): Vec3 {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
  };
}

const nodeIndexCache = new WeakMap<CoronaryGraph, Map<string, number>>();
const bfsOrderCache = new WeakMap<CoronaryGraph, string[]>();

export function getGraphNodeIndexMap(graph: CoronaryGraph): Map<string, number> {
  let map = nodeIndexCache.get(graph);
  if (!map) {
    map = new Map<string, number>();
    for (let i = 0; i < graph.orderedNodeIds.length; i++) {
      map.set(graph.orderedNodeIds[i], i);
    }
    nodeIndexCache.set(graph, map);
  }
  return map;
}

export function getGraphBfsOrder(graph: CoronaryGraph): string[] {
  let cached = bfsOrderCache.get(graph);
  if (cached) return cached;
  const order: string[] = [];
  const visited = new Set<string>();
  const queue: string[] = [graph.rootNodeId];
  visited.add(graph.rootNodeId);
  let head = 0;
  while (head < queue.length) {
    const id = queue[head++];
    const node: CoronaryNode | undefined = graph.nodes[id];
    if (!node) continue;
    order.push(id);
    for (let i = 0; i < node.childrenIds.length; i++) {
      const cid = node.childrenIds[i];
      if (!visited.has(cid) && graph.nodes[cid]) {
        visited.add(cid);
        queue.push(cid);
      }
    }
  }
  for (let i = 0; i < graph.orderedNodeIds.length; i++) {
    const id = graph.orderedNodeIds[i];
    if (!visited.has(id) && graph.nodes[id]) {
      visited.add(id);
      order.push(id);
    }
  }
  bfsOrderCache.set(graph, order);
  return order;
}

export function getLiveNodePosition(
  graph: CoronaryGraph,
  nodeId: string,
  livePositions?: Float32Array | null,
): Vec3 {
  const node: CoronaryNode | undefined = graph.nodes[nodeId];
  if (!node) return { x: 0, y: 0, z: 0 };
  if (livePositions && livePositions.length >= graph.orderedNodeIds.length * 3) {
    const idx = getGraphNodeIndexMap(graph).get(nodeId);
    if (idx !== undefined) {
      const o = idx * 3;
      return {
        x: livePositions[o],
        y: livePositions[o + 1],
        z: livePositions[o + 2],
      };
    }
  }
  return { x: node.position.x, y: node.position.y, z: node.position.z };
}

export function getLiveNodeRadius(
  graph: CoronaryGraph,
  nodeId: string,
  liveRadii?: Float32Array | null,
): number {
  const node: CoronaryNode | undefined = graph.nodes[nodeId];
  if (!node) return 1.0;
  if (liveRadii && liveRadii.length >= graph.orderedNodeIds.length) {
    const idx = getGraphNodeIndexMap(graph).get(nodeId);
    if (idx !== undefined) {
      return Math.max(0.18, liveRadii[idx]);
    }
  }
  return Math.max(0.18, node.radius);
}

export function getPathFromRoot(graph: CoronaryGraph, targetNodeId: string): string[] {
  const path: string[] = [];
  const visited = new Set<string>();
  let curr: string | null = targetNodeId;
  while (curr && !visited.has(curr)) {
    const node: CoronaryNode | undefined = graph.nodes[curr];
    if (!node) break;
    visited.add(curr);
    path.push(curr);
    curr = node.parentId;
  }
  path.reverse();
  return path;
}

export function getGraphDescendants(graph: CoronaryGraph, startNodeId: string): string[] {
  const out: string[] = [];
  if (!graph.nodes[startNodeId]) return out;
  const visited = new Set<string>([startNodeId]);
  const queue: string[] = [startNodeId];
  let head = 0;
  while (head < queue.length) {
    const id = queue[head++];
    out.push(id);
    const node: CoronaryNode | undefined = graph.nodes[id];
    if (!node) continue;
    for (let i = 0; i < node.childrenIds.length; i++) {
      const cid = node.childrenIds[i];
      if (!visited.has(cid) && graph.nodes[cid]) {
        visited.add(cid);
        queue.push(cid);
      }
    }
  }
  return out;
}

export function getVesselOrthonormalFrame(
  graph: CoronaryGraph,
  nodeId: string,
  livePositions?: Float32Array | null,
): { tangent: Vec3; uAxis: Vec3; vAxis: Vec3 } {
  const node: CoronaryNode | undefined = graph.nodes[nodeId];
  let tangent: Vec3 = { x: 0, y: 0, z: -1 };
  if (node) {
    const pCurr = getLiveNodePosition(graph, nodeId, livePositions);
    if (node.parentId && graph.nodes[node.parentId]) {
      const pPrev = getLiveNodePosition(graph, node.parentId, livePositions);
      tangent = vec3Norm(vec3Sub(pCurr, pPrev));
    } else if (node.childrenIds.length > 0 && graph.nodes[node.childrenIds[0]]) {
      const pNext = getLiveNodePosition(graph, node.childrenIds[0], livePositions);
      tangent = vec3Norm(vec3Sub(pNext, pCurr));
    }
  }
  const refUp: Vec3 =
    Math.abs(tangent.z) < 0.85 ? { x: 0, y: 0, z: 1 } : { x: 1, y: 0, z: 0 };
  const uAxis = vec3Norm(vec3Cross(refUp, tangent));
  const vAxis = vec3Norm(vec3Cross(tangent, uAxis));
  return { tangent, uAxis, vAxis };
}

function childBranchWeightVector(
  graph: CoronaryGraph,
  parentPos: Vec3,
  tangent: Vec3,
  childId: string,
  livePositions?: Float32Array | null,
): { weightVec: Vec3; straightBonus: number } {
  const cNode: CoronaryNode | undefined = graph.nodes[childId];
  let lookId = childId;
  if (cNode && cNode.childrenIds.length > 0 && graph.nodes[cNode.childrenIds[0]]) {
    lookId = cNode.childrenIds[0];
  }
  const cPos = getLiveNodePosition(graph, lookId, livePositions);
  const rawDir = vec3Norm(vec3Sub(cPos, parentPos));
  const perp = vec3Sub(rawDir, vec3Scale(tangent, vec3Dot(rawDir, tangent)));
  const perpLen = vec3Len(perp);
  // Smooth C-infinity soft normalization (zero discontinuous jump as heartbeat bends vessel!)
  const softScale = 1 / Math.hypot(perpLen, 0.14);
  const weightVec = vec3Scale(perp, softScale);
  const weightMag = vec3Len(weightVec);
  const straightBonus = 0.16 * (1 - weightMag);
  return { weightVec, straightBonus };
}

function isMainTrunkZone(zone: CoronaryNode['zone']): boolean {
  return (
    zone === 'lmca' ||
    zone === 'lad_prox' ||
    zone === 'lad_mid' ||
    zone === 'lad_dist' ||
    zone === 'lcx' ||
    zone === 'rca_prox' ||
    zone === 'rca_mid' ||
    zone === 'rca_dist'
  );
}

function pickPrimaryContinuationChildId(
  graph: CoronaryGraph,
  parent: CoronaryNode,
): string {
  let bestId = parent.childrenIds[0];
  let bestRank = -Infinity;
  for (let i = 0; i < parent.childrenIds.length; i++) {
    const cid = parent.childrenIds[i];
    const cn: CoronaryNode | undefined = graph.nodes[cid];
    if (!cn) continue;
    const rank =
      (cn.isTargetTerritory ? 100 : 0) +
      (isMainTrunkZone(cn.zone) ? 24 : 0) +
      cn.radius * 6;
    if (rank > bestRank) {
      bestRank = rank;
      bestId = cid;
    }
  }
  return bestId;
}

function getBifurcationAlignedAxes(
  graph: CoronaryGraph,
  parentNodeId: string,
  livePositions?: Float32Array | null,
): {
  tangent: Vec3;
  uAxis: Vec3;
  vAxis: Vec3;
  mainChildId: string;
} {
  const base = getVesselOrthonormalFrame(graph, parentNodeId, livePositions);
  const parent: CoronaryNode | undefined = graph.nodes[parentNodeId];
  if (!parent || parent.childrenIds.length < 2) {
    return { ...base, mainChildId: parent?.childrenIds[0] ?? parentNodeId };
  }

  const pPos = getLiveNodePosition(graph, parentNodeId, livePositions);
  const mainChildId = pickPrimaryContinuationChildId(graph, parent);
  const mainW = childBranchWeightVector(
    graph,
    pPos,
    base.tangent,
    mainChildId,
    livePositions,
  ).weightVec;

  let avgSideW: Vec3 = { x: 0, y: 0, z: 0 };
  let sideCount = 0;
  for (let i = 0; i < parent.childrenIds.length; i++) {
    const cid = parent.childrenIds[i];
    if (cid === mainChildId) continue;
    const w = childBranchWeightVector(graph, pPos, base.tangent, cid, livePositions).weightVec;
    avgSideW = vec3Add(avgSideW, w);
    sideCount++;
  }
  if (sideCount > 0) {
    avgSideW = vec3Scale(avgSideW, 1 / sideCount);
  }

  // Align 0° (neutral torque) with the main target-trunk continuation side so
  // neutral advancement glides straight down Mid-LAD / Mid-RCA / Mid-LCx, while
  // deliberate A/D torque (~120°-240°) cleanly steers into side branches (D1, OM1, S1)!
  const mainPref = vec3Sub(mainW, avgSideW);
  const perpPref = vec3Sub(
    mainPref,
    vec3Scale(base.tangent, vec3Dot(mainPref, base.tangent)),
  );
  if (vec3Len(perpPref) > 1e-4) {
    const uAxis = vec3Norm(perpPref);
    const vAxis = vec3Norm(vec3Cross(base.tangent, uAxis));
    return { tangent: base.tangent, uAxis, vAxis, mainChildId };
  }
  return { ...base, mainChildId };
}

export function selectCoronaryBifurcationChild(
  graph: CoronaryGraph,
  parentNodeId: string,
  torqueDeg: number,
  livePositions?: Float32Array | null,
): {
  selectedId: string;
  alternativeId: string;
  alignmentScore: number;
} {
  const parent: CoronaryNode | undefined = graph.nodes[parentNodeId];
  if (!parent || parent.childrenIds.length === 0) {
    return { selectedId: parentNodeId, alternativeId: parentNodeId, alignmentScore: 1 };
  }
  if (parent.childrenIds.length === 1) {
    return {
      selectedId: parent.childrenIds[0],
      alternativeId: parent.childrenIds[0],
      alignmentScore: 1,
    };
  }

  const { tangent, uAxis, vAxis, mainChildId } = getBifurcationAlignedAxes(
    graph,
    parentNodeId,
    livePositions,
  );
  const rad = (normalizeAngleDeg(torqueDeg) * Math.PI) / 180;
  const jDir: Vec3 = vec3Add(vec3Scale(uAxis, Math.cos(rad)), vec3Scale(vAxis, Math.sin(rad)));
  const pPos = getLiveNodePosition(graph, parentNodeId, livePositions);

  const entries: Array<{ id: string; rawDot: number; score: number; isMain: boolean }> = [];
  for (let i = 0; i < parent.childrenIds.length; i++) {
    const cid = parent.childrenIds[i];
    const { weightVec, straightBonus } = childBranchWeightVector(
      graph,
      pPos,
      tangent,
      cid,
      livePositions,
    );
    const rawDot = vec3Dot(jDir, weightVec);
    const isMain = cid === mainChildId;
    entries.push({
      id: cid,
      rawDot,
      score: rawDot + straightBonus,
      isMain,
    });
  }

  const mainEntry = entries.find((e) => e.isMain) ?? entries[0];
  const sideEntries = entries
    .filter((e) => e.id !== mainEntry.id)
    .sort((a, b) => b.score - a.score);
  const bestSide = sideEntries[0] ?? mainEntry;

  // Main target-trunk natural continuation bias:
  // Require deliberate side-branch J-tip torque (rawDot > +0.42 AND outscoring main trunk)
  // before peeling off into a side branch; otherwise smoothly continue down main trunk!
  const deliberateSideSteer =
    bestSide.id !== mainEntry.id &&
    bestSide.rawDot > 0.42 &&
    bestSide.score > mainEntry.score + 0.16;

  const chosen = deliberateSideSteer ? bestSide : mainEntry;
  const alt = deliberateSideSteer ? mainEntry : bestSide;
  const alignmentScore = clamp(
    deliberateSideSteer
      ? 0.5 + 0.5 * bestSide.rawDot
      : 0.58 + 0.42 * clamp(1 - Math.max(0, bestSide.rawDot), 0, 1),
    0,
    1,
  );
  return {
    selectedId: chosen.id,
    alternativeId: alt.id,
    alignmentScore,
  };
}

export function computeOptimalCoronaryTorque(
  graph: CoronaryGraph,
  parentNodeId: string,
  desiredChildId: string,
  livePositions?: Float32Array | null,
): number {
  const parent: CoronaryNode | undefined = graph.nodes[parentNodeId];
  const { tangent, uAxis, vAxis } = getBifurcationAlignedAxes(
    graph,
    parentNodeId,
    livePositions,
  );
  const pPos = getLiveNodePosition(graph, parentNodeId, livePositions);

  const desiredW = childBranchWeightVector(
    graph,
    pPos,
    tangent,
    desiredChildId,
    livePositions,
  ).weightVec;

  let avgOtherW: Vec3 = { x: 0, y: 0, z: 0 };
  let otherCount = 0;
  if (parent && parent.childrenIds.length >= 2) {
    for (let i = 0; i < parent.childrenIds.length; i++) {
      const cid = parent.childrenIds[i];
      if (cid === desiredChildId) continue;
      const w = childBranchWeightVector(graph, pPos, tangent, cid, livePositions).weightVec;
      avgOtherW = vec3Add(avgOtherW, w);
      otherCount++;
    }
    if (otherCount > 0) {
      avgOtherW = vec3Scale(avgOtherW, 1 / otherCount);
    }
  }

  // Analytical maximum-margin J-tip direction in the fork-aligned frame
  const diffVec = vec3Sub(desiredW, avgOtherW);
  const u = vec3Dot(diffVec, uAxis);
  const v = vec3Dot(diffVec, vAxis);
  if (Math.hypot(u, v) < 1e-5) return 0;
  return normalizeAngleDeg((Math.atan2(v, u) * 180) / Math.PI);
}

// ----------------------------------------------------------------------------
// Kim (2010) Diastolic-Dominant Flow & Analytical Ao / LVP Waveforms
// ----------------------------------------------------------------------------

const MMHG_TO_PA = 133.322368;
const BLOOD_VISCOSITY_PAS = 3.5e-3;
const BLOOD_DENSITY_KGM3 = 1060.0;
const EXIT_LOSS_KT = 1.05;
const VENOUS_PRESSURE_MMHG = 8.0;
const COLLATERAL_WEDGE_MMHG = 15.0;

export const WFP_START_TAU = 0.505;
export const WFP_END_TAU = 0.994;
export const MACLAB_STRIP_SAMPLES = 200;
export const MACLAB_SAMPLE_HZ = 50;

export function getBaselinePatientVitals(cardiacCase: CardiacCase): {
  hrBpm: number;
  sysMmHg: number;
  diaMmHg: number;
  meanMmHg: number;
  contrastBudgetMl: number;
} {
  const isInferiorStemi =
    cardiacCase.id === 'stemi_rca_mid' || cardiacCase.id === 'inferior-stemi-rca';
  const isAnteriorStemi =
    cardiacCase.id === 'stemi_lad_prox' || cardiacCase.id === 'stemi-lad';
  const prof = cardiacCase.patientProfile;

  const hrBpm = clamp(
    prof && Number.isFinite(prof.baselineHrBpm)
      ? prof.baselineHrBpm
      : isInferiorStemi
        ? 58
        : isAnteriorStemi
          ? 92
          : 72,
    42,
    135,
  );
  const sysMmHg = clamp(
    prof && Number.isFinite(prof.baselineBpSys)
      ? prof.baselineBpSys
      : isInferiorStemi
        ? 106
        : isAnteriorStemi
          ? 118
          : 126,
    78,
    195,
  );
  const diaMmHg = clamp(
    prof && Number.isFinite(prof.baselineBpDia)
      ? prof.baselineBpDia
      : isInferiorStemi
        ? 66
        : isAnteriorStemi
          ? 73
          : 78,
    42,
    118,
  );
  const meanMmHg = Math.round(diaMmHg + (sysMmHg - diaMmHg) / 3);
  const contrastBudgetMl =
    prof && Number.isFinite(prof.contrastBudgetMl) && prof.contrastBudgetMl > 0
      ? Math.round(prof.contrastBudgetMl)
      : prof && Number.isFinite(prof.egfrMlMin) && prof.egfrMlMin > 0
        ? Math.round(prof.egfrMlMin * 3)
        : 150;

  return { hrBpm, sysMmHg, diaMmHg, meanMmHg, contrastBudgetMl };
}

export function evaluateAorticPressure(
  tauRaw: number,
  mapScale = 1.0,
  sysBase = 126.0,
  diaBase = 78.0,
): number {
  const tau = ((tauRaw % 1) + 1) % 1;
  const pulse = Math.max(20.0, sysBase - diaBase);
  let ao: number;
  if (tau < 0.34) {
    const s = tau / 0.34;
    ao =
      diaBase +
      (pulse - 4.0) * Math.pow(Math.sin(Math.PI * s), 0.85) +
      pulse * 0.3125 * s * s;
  } else {
    const d = (tau - 0.34) / 0.66;
    const notchBump = pulse * 0.15625 * Math.exp(-Math.pow((d - 0.08) / 0.055, 2));
    ao = diaBase + pulse * 0.354 * Math.exp(-2.85 * d) + notchBump;
  }
  return Math.max(24.0, ao * mapScale);
}

export function evaluateLvPressure(tauRaw: number, mapScale = 1.0): number {
  const tau = ((tauRaw % 1) + 1) % 1;
  let lvp: number;
  if (tau < 0.36) {
    const s = tau / 0.36;
    lvp = 10.0 + 116.0 * Math.pow(Math.sin(Math.PI * s), 1.15);
  } else {
    const d = (tau - 0.36) / 0.64;
    const atrialKick = 3.8 * Math.exp(-Math.pow((tau - 0.94) / 0.045, 2));
    lvp = 6.0 + 4.0 * d + atrialKick;
  }
  return Math.max(4.0, lvp * mapScale);
}

/**
 * Unnormalized instantaneous Kim (2010) coronary driving pressure (mmHg).
 * LCA undergoes strong LV intramyocardial compression (P_im = 0.95 * LVP + systolic squeeze),
 * producing ~82% diastolic / ~18% systolic flow.
 * RCA undergoes mild RV compression (P_im = 0.24 * LVP), producing ~61% diastolic / ~39% systolic flow.
 */
function rawKimDrivingPressure(tauRaw: number, system: 'LCA' | 'RCA'): number {
  const tau = ((tauRaw % 1) + 1) % 1;
  const pAo = evaluateAorticPressure(tau, 1.0);
  const pLv = evaluateLvPressure(tau, 1.0);
  if (system === 'LCA') {
    const sysSqueeze = tau < 0.34 ? 14.0 * Math.sin((Math.PI * tau) / 0.34) : 0.0;
    const pIm = 0.94 * pLv + sysSqueeze;
    return Math.max(8.0, pAo - pIm);
  }
  // RCA: mild RV compression -> ~61% diastolic / ~39% systolic flow
  const pImRv = 0.16 * pLv;
  const sysBoost = tau < 0.34 ? 12.0 * Math.sin((Math.PI * tau) / 0.34) : 0.0;
  return Math.max(12.0, pAo - pImRv + sysBoost);
}

function computeCycleMeans(system: 'LCA' | 'RCA'): {
  meanDrive: number;
  diastolicFraction: number;
  wfpFlowRatio: number;
} {
  const N = 200;
  let sumAll = 0;
  let sumDia = 0;
  let sumWfp = 0;
  let countWfp = 0;
  for (let i = 0; i < N; i++) {
    const tau = (i + 0.5) / N;
    const d = rawKimDrivingPressure(tau, system);
    sumAll += d;
    if (tau >= 0.34) sumDia += d;
    if (tau >= WFP_START_TAU && tau <= WFP_END_TAU) {
      sumWfp += d;
      countWfp++;
    }
  }
  const meanDrive = sumAll / N;
  const meanWfp = countWfp > 0 ? sumWfp / countWfp : meanDrive;
  return {
    meanDrive,
    diastolicFraction: sumDia / sumAll,
    wfpFlowRatio: meanWfp / meanDrive,
  };
}

const KIM_STATS_LCA = computeCycleMeans('LCA');
const KIM_STATS_RCA = computeCycleMeans('RCA');

export function computeCycleDiastolicFlowFraction(system: 'LCA' | 'RCA'): number {
  return system === 'LCA' ? KIM_STATS_LCA.diastolicFraction : KIM_STATS_RCA.diastolicFraction;
}

export function evaluateKimFlowFactor(tauRaw: number, system: 'LCA' | 'RCA'): number {
  const stats = system === 'LCA' ? KIM_STATS_LCA : KIM_STATS_RCA;
  return rawKimDrivingPressure(tauRaw, system) / stats.meanDrive;
}

// ----------------------------------------------------------------------------
// Young-Tsai (1973) Nonlinear Stenosis Hemodynamics -> Pd/Pa, iFR & FFR
// ----------------------------------------------------------------------------

/**
 * Maps visual angiographic diameter stenosis (0..100%) to circular hydraulic
 * stenosis fraction (0..1) accounting for eccentric crescentic plaque geometry
 * (Nallamothu 2013; calibrated so 58% borderline -> ~0.605 hydraulic [iFR 0.94, FFR 0.86],
 * 86% calcific LAD -> ~0.73 hydraulic [iFR 0.76, FFR 0.63], 100% STEMI -> 1.00).
 */
export function angiographicToHydraulicStenosis(dsPct: number): number {
  const d = clamp(dsPct, 0, 100);
  const knots: Array<[number, number]> = [
    [0, 0.0],
    [15, 0.15],
    [30, 0.30],
    [45, 0.46],
    [58, 0.602],
    [70, 0.665],
    [82, 0.712],
    [86, 0.730],
    [92, 0.795],
    [96, 0.875],
    [98, 0.935],
    [100, 1.0],
  ];
  for (let i = 0; i < knots.length - 1; i++) {
    const [x0, y0] = knots[i];
    const [x1, y1] = knots[i + 1];
    if (d <= x1) {
      const t = (d - x0) / Math.max(1e-6, x1 - x0);
      return y0 + (y1 - y0) * t;
    }
  }
  return 1.0;
}

export interface YoungTsaiResult {
  pdPaResting: number;
  ifrValue: number;
  ffrValue: number;
  qRestMlMin: number;
  qHypMlMin: number;
  cfr: number;
  timiGrade: TimiGrade;
  mbgGrade: TimiGrade;
  ctfcFrames: number;
  rvPaSPerM3: number;
  ksPaS2PerM6: number;
  flowRatioResting: number;
}

export function computeYoungTsaiPhysiology(
  lesion: CoronaryLesionState,
  system: 'LCA' | 'RCA',
  meanAoMmHg: number,
  complications: CoronaryComplicationsState,
  balloonOccluding = false,
): YoungTsaiResult {
  const pa = Math.max(45, meanAoMmHg);
  const spasmExtraPct = complications.vasospasm.active
    ? complications.vasospasm.severity * 42.0
    : 0.0;
  const effectiveDsPct = balloonOccluding
    ? 100.0
    : clamp(lesion.percentDiameterStenosis + spasmExtraPct, 0, 100);

  const microMult = complications.noReflow.active
    ? 1.0 + 7.5 * clamp(complications.noReflow.severity, 0, 1)
    : 1.0;

  if (effectiveDsPct >= 99.4) {
    const wedgeRatio = clamp(COLLATERAL_WEDGE_MMHG / pa, 0.12, 0.25);
    return {
      pdPaResting: Number(wedgeRatio.toFixed(2)),
      ifrValue: Number(clamp(wedgeRatio + 0.02, 0.14, 0.28).toFixed(2)),
      ffrValue: Number(wedgeRatio.toFixed(2)),
      qRestMlMin: 0,
      qHypMlMin: 0,
      cfr: 0,
      timiGrade: 0,
      mbgGrade: 0,
      ctfcFrames: 100,
      rvPaSPerM3: 1e14,
      ksPaS2PerM6: 1e20,
      flowRatioResting: 0,
    };
  }

  const sHyd = angiographicToHydraulicStenosis(effectiveDsPct);
  const d0M = clamp(lesion.referenceDiameterMm, 2.0, 5.2) * 1e-3;
  const a0 = (Math.PI / 4) * d0M * d0M;
  const dsM = Math.max(0.05e-3, d0M * (1 - sHyd));
  const aS = (Math.PI / 4) * dsM * dsM;
  const lEffM = 0.25 * clamp(lesion.lengthMm, 8, 32) * 1e-3;

  const rv = (8 * Math.PI * BLOOD_VISCOSITY_PAS * lEffM) / (aS * aS);
  const invDiff = Math.max(0, 1 / aS - 1 / a0);
  const ks = 0.5 * BLOOD_DENSITY_KGM3 * EXIT_LOSS_KT * invDiff * invDiff;

  // Territory baseline resting flow (scaled gently by vessel RVD^2)
  const baseRestMlMin =
    (system === 'RCA' ? 38.0 : 32.0) * Math.pow(lesion.referenceDiameterMm / 3.0, 1.45);
  const qRest0 = (baseRestMlMin * 1e-6) / 60.0;
  const qHyp0 = qRest0 * 4.0; // Normal CFR = 4.0 under Adenosine

  const dPAvailPa = Math.max(20, pa - VENOUS_PRESSURE_MMHG) * MMHG_TO_PA;
  const rMuHyp = (dPAvailPa / Math.max(1e-9, qHyp0)) * microMult;

  // Solve ks * Q^2 + (rv + rMuHyp) * Q - dPAvail = 0
  let qHyp: number;
  const b = rv + rMuHyp;
  if (ks < 1e6) {
    qHyp = dPAvailPa / Math.max(1, b);
  } else {
    const disc = b * b + 4 * ks * dPAvailPa;
    qHyp = (-b + Math.sqrt(Math.max(0, disc))) / (2 * ks);
  }

  // Coronary autoregulation holds Q_rest constant until R_mu hits its vasodilatory floor
  const qRestTarget = qRest0 / Math.pow(microMult, 0.85);
  const qRest = Math.min(qRestTarget, qHyp);

  const dpRestMmHg = (rv * qRest + ks * qRest * qRest) / MMHG_TO_PA;
  const dpHypMmHg = (rv * qHyp + ks * qHyp * qHyp) / MMHG_TO_PA;

  // Wave-Free Period (tau in [0.505, 0.994]): resting diastolic flow surges ~1.72x mean resting
  // (slightly damped when autoregulation is exhausted)
  const wfpSurge = system === 'LCA' ? 1.72 : 1.48;
  const qWfp = Math.min(qRest * wfpSurge, qHyp * 1.12);
  const paWfp = pa * 0.915; // Diastolic mean Ao during WFP
  const dpWfpMmHg = (rv * qWfp + ks * qWfp * qWfp) / MMHG_TO_PA;

  const pdRest = Math.max(COLLATERAL_WEDGE_MMHG, pa - dpRestMmHg);
  const pdHyp = Math.max(COLLATERAL_WEDGE_MMHG, pa - dpHypMmHg);
  const pdWfp = Math.max(COLLATERAL_WEDGE_MMHG, paWfp - dpWfpMmHg);

  // Subtle residual stent-edge gradient if stented but under-expanded / malapposed
  let stentPenalty = 0;
  if (lesion.stented && lesion.stentExpansionPct < 90) {
    stentPenalty = clamp((90 - lesion.stentExpansionPct) * 0.0022, 0, 0.06);
  }

  const pdPaResting = clamp(pdRest / pa - stentPenalty * 0.4, 0.16, 1.0);
  const ifrValue = clamp(pdWfp / paWfp - stentPenalty * 0.65, 0.16, 1.0);
  const ffrValue = clamp(pdHyp / pa - stentPenalty, 0.16, 1.0);

  const flowRatioResting = clamp(qRest / Math.max(1e-9, qRest0), 0, 1);

  // TIMI 0-3 & Corrected TIMI Frame Count (CTFC, Gibson 1996)
  let timiGrade: TimiGrade;
  let ctfcFrames: number;
  if (effectiveDsPct >= 97.2 || flowRatioResting < 0.14) {
    timiGrade = 1;
    ctfcFrames = 85;
  } else if (
    complications.noReflow.active &&
    complications.noReflow.severity > 0.35
  ) {
    timiGrade = complications.noReflow.severity > 0.55 ? 1 : 2;
    ctfcFrames = Math.round(52 + complications.noReflow.severity * 40);
  } else if (flowRatioResting < 0.68 || effectiveDsPct >= 91 || (complications.vasospasm.active && complications.vasospasm.severity > 0.32)) {
    timiGrade = 2;
    ctfcFrames = Math.round(42 + (1 - flowRatioResting) * 28);
  } else {
    timiGrade = 3;
    const baseCtfc = system === 'LCA' ? 21 : 20;
    ctfcFrames = Math.round(baseCtfc + (1 - ffrValue) * 14);
  }

  let mbgGrade: TimiGrade = timiGrade;
  if (complications.noReflow.active && complications.noReflow.severity > 0.25) {
    mbgGrade = complications.noReflow.severity > 0.55 ? 0 : 1;
  }

  return {
    pdPaResting: Number(pdPaResting.toFixed(2)),
    ifrValue: Number(ifrValue.toFixed(2)),
    ffrValue: Number(ffrValue.toFixed(2)),
    qRestMlMin: (qRest * 60) / 1e-6,
    qHypMlMin: (qHyp * 60) / 1e-6,
    cfr: qRest > 1e-12 ? qHyp / qRest : 0,
    timiGrade,
    mbgGrade,
    ctfcFrames,
    rvPaSPerM3: rv,
    ksPaS2PerM6: ks,
    flowRatioResting,
  };
}

// ----------------------------------------------------------------------------
// Lead II ECG Synthesis (P-QRS-T + STEMI ST-Elevation + PVCs + Adenosine Pause)
// ----------------------------------------------------------------------------

function gauss(x: number, mu: number, sigma: number): number {
  const z = (x - mu) / sigma;
  return Math.exp(-0.5 * z * z);
}

export function synthesizeLead2EcgMv(
  tauRaw: number,
  stElevationMm: number,
  rhythm: MacLabHemodynamics['rhythm'],
  beatIndex: number,
): number {
  const tau = ((tauRaw % 1) + 1) % 1;

  // Brief 1-beat Adenosine AV nodal block (P wave with dropped QRS)
  if (rhythm === 'av_pause' && beatIndex % 2 === 1) {
    return 0.14 * gauss(tau, 0.87, 0.028);
  }

  let mv = 0;
  // P-wave (atrial depolarization just before QRS)
  mv += 0.15 * gauss(tau, 0.88, 0.026);
  // Q-wave
  mv -= 0.16 * gauss(tau, 0.006, 0.008);
  // Sharp R-wave
  mv += 1.18 * gauss(tau, 0.026, 0.011);
  // S-wave
  mv -= 0.26 * gauss(tau, 0.052, 0.012);

  // ST-segment J-point elevation (tombstone convexity in acute STEMI / ischemia)
  if (stElevationMm > 0.05) {
    const stMv = clamp(stElevationMm, 0, 6.0) * 0.16;
    const stEnv =
      gauss(tau, 0.135, 0.058) + 0.45 * gauss(tau, 0.085, 0.028);
    mv += stMv * stEnv;
  }

  // T-wave
  mv += 0.30 * gauss(tau, 0.255, 0.048);

  // Ischemic PVC (wide premature ventricular complex on every 3rd beat)
  if (rhythm === 'pvcs' && beatIndex % 3 === 2) {
    mv += 1.05 * gauss(tau, 0.54, 0.024) - 0.85 * gauss(tau, 0.60, 0.030);
  }

  return mv;
}

// ----------------------------------------------------------------------------
// Initial State Constructors
// ----------------------------------------------------------------------------

export function createInitialMacLabHemo(cardiacCase: CardiacCase): MacLabHemodynamics {
  const emptyComps: CoronaryComplicationsState = {
    vasospasm: {
      active: false,
      severity: 0,
      segmentName: '',
      affectedNodeIds: [],
      ntgActiveSec: 0,
      ntgDosesMcg: 0,
    },
    noReflow: { active: false, severity: 0, adenosineActiveSec: 0 },
    perforation: {
      active: false,
      sealed: false,
      ellisGrade: 0,
      position: null,
      nodeId: null,
      segmentName: '',
      extravasationMl: 0,
      plumeIntensity: 0,
      tamponadeProgress: 0,
      hypotensionDeltaMmHg: 0,
    },
    ischemia: { active: false, balloonIschemiaSec: 0, stSurgeMm: 0 },
    ostialDissection: false,
  };

  const isInferiorStemi =
    cardiacCase.id === 'stemi_rca_mid' || cardiacCase.id === 'inferior-stemi-rca';
  const isAnteriorStemi =
    cardiacCase.id === 'stemi_lad_prox' || cardiacCase.id === 'stemi-lad';
  const vitals = getBaselinePatientVitals(cardiacCase);
  const baseHr = vitals.hrBpm;
  const meanAo = vitals.meanMmHg;

  const yt = computeYoungTsaiPhysiology(
    cardiacCase.initialLesion,
    cardiacCase.graph.targetSystem,
    meanAo,
    emptyComps,
    false,
  );

  const ecgStrip = new Float32Array(MACLAB_STRIP_SAMPLES);
  const aoStrip = new Float32Array(MACLAB_STRIP_SAMPLES);
  const pdStrip = new Float32Array(MACLAB_STRIP_SAMPLES);
  const wfpStrip = new Uint8Array(MACLAB_STRIP_SAMPLES);

  const stInit = cardiacCase.baselineStElevationMm;
  const initRhythm: MacLabHemodynamics['rhythm'] =
    baseHr < 60
      ? 'bradycardia'
      : stInit >= 1.5
        ? 'stemi_sinus'
        : 'sinus';

  const cycleSec = 60 / baseHr;
  for (let i = 0; i < MACLAB_STRIP_SAMPLES; i++) {
    const t = i / MACLAB_SAMPLE_HZ;
    const tau = (t % cycleSec) / cycleSec;
    const beatIdx = Math.floor(t / cycleSec);
    const ao = evaluateAorticPressure(tau, 1.0, vitals.sysMmHg, vitals.diaMmHg);
    ecgStrip[i] = synthesizeLead2EcgMv(tau, stInit, initRhythm, beatIdx);
    aoStrip[i] = ao;
    pdStrip[i] = ao; // Wire starts proximal in guide before crossing lesion
    wfpStrip[i] = tau >= WFP_START_TAU && tau <= WFP_END_TAU ? 1 : 0;
  }

  return {
    heartRateBpm: baseHr,
    systolicAo: Math.round(vitals.sysMmHg),
    diastolicAo: Math.round(vitals.diaMmHg),
    meanAo,
    systolicPd: Math.round(vitals.sysMmHg),
    diastolicPd: Math.round(vitals.diaMmHg),
    meanPd: meanAo,
    spo2: isAnteriorStemi ? 96 : isInferiorStemi ? 97 : 99,
    stElevationMm: stInit,
    rhythm: initRhythm,
    pressureStatus: 'normal',
    pdPaResting: yt.pdPaResting,
    ifrValue: yt.ifrValue,
    ffrValue: yt.ffrValue,
    pressureWireDistal: false,
    wireEqualized: false,
    hyperemiaActiveSec: 0,
    wfpActive: false,
    timiGrade: yt.timiGrade,
    mbgGrade: yt.mbgGrade,
    ctfcFrames: yt.ctfcFrames,
    stripSamples: MACLAB_STRIP_SAMPLES,
    ecgStrip,
    aoStrip,
    pdStrip,
    wfpStrip,
    stripHead: MACLAB_STRIP_SAMPLES - 1,
    stripTimeSec: MACLAB_STRIP_SAMPLES / MACLAB_SAMPLE_HZ,
  };
}

export function createInitialContrastState(graph: CoronaryGraph): CoronaryContrastState {
  const nodeConcentration: Record<string, number> = Object.create(null);
  const nodeFlowFactor: Record<string, number> = Object.create(null);
  const roadmapConcentrations: Record<string, number> = Object.create(null);
  for (let i = 0; i < graph.orderedNodeIds.length; i++) {
    const id = graph.orderedNodeIds[i];
    nodeConcentration[id] = 0;
    nodeFlowFactor[id] = 1.0;
    roadmapConcentrations[id] = 0;
  }
  return {
    injecting: false,
    rateMlPerSec: 3.8,
    nodeConcentration,
    nodeFlowFactor,
    myocardialBlush: 0,
    roadmapConcentrations,
    roadmapCaptured: false,
    cineElapsedSec: 0,
    cineActive: false,
    octFlushActiveSec: 0,
    aorticReflux: 0,
  };
}

export function captureDynamicRoadmapMask(
  contrast: CoronaryContrastState,
  graph: CoronaryGraph,
): CoronaryContrastState {
  const mask: Record<string, number> = Object.create(null);
  let maxLive = 0;
  for (let i = 0; i < graph.orderedNodeIds.length; i++) {
    const id = graph.orderedNodeIds[i];
    const c = contrast.nodeConcentration[id] ?? 0;
    if (c > maxLive) maxLive = c;
  }

  if (maxLive >= 0.22) {
    for (let i = 0; i < graph.orderedNodeIds.length; i++) {
      const id = graph.orderedNodeIds[i];
      const live = contrast.nodeConcentration[id] ?? 0;
      const prev = contrast.roadmapConcentrations[id] ?? 0;
      mask[id] = Math.max(prev, clamp(live / Math.max(0.45, maxLive), 0, 1));
    }
  } else {
    // Graceful seed of patent pre-occlusion tree if operator activates Roadmap before first injection
    for (let i = 0; i < graph.orderedNodeIds.length; i++) {
      const id = graph.orderedNodeIds[i];
      const f = contrast.nodeFlowFactor[id] ?? 0;
      mask[id] = f > 0.12 ? clamp(0.45 + 0.45 * f, 0, 0.92) : 0.08;
    }
  }

  return {
    ...contrast,
    roadmapConcentrations: mask,
    roadmapCaptured: true,
  };
}

// ----------------------------------------------------------------------------
// Per-Node Flow Factor & Pulsatile Contrast Advection
// ----------------------------------------------------------------------------

export function computeCoronaryNodeFlowFactors(
  graph: CoronaryGraph,
  lesion: CoronaryLesionState,
  coaxial: PciCoaxialState,
  complications: CoronaryComplicationsState,
  yt: YoungTsaiResult,
): Record<string, number> {
  const flow: Record<string, number> = Object.create(null);
  const lesionDesc = new Set<string>(getGraphDescendants(graph, lesion.anchorNodeId));
  const jailedDesc =
    lesion.sideBranchJailed && lesion.sideBranchNodeId
      ? new Set<string>(getGraphDescendants(graph, lesion.sideBranchNodeId))
      : null;
  const spasmSet = complications.vasospasm.active
    ? new Set<string>(complications.vasospasm.affectedNodeIds)
    : null;

  const balloonOccluding = coaxial.indeflator.pressureAtm >= 2.5;
  const guideStatus = coaxial.guideSeating.status;
  const ostialChoke =
    guideStatus === 'ventricularized'
      ? 0.45
      : guideStatus === 'damped'
        ? 0.72
        : 1.0;

  const distalBaseFlow = balloonOccluding
    ? 0.02
    : yt.timiGrade === 0
      ? 0.0
      : yt.timiGrade === 1
        ? 0.11
        : yt.timiGrade === 2
          ? 0.46
          : clamp(0.84 + 0.16 * yt.flowRatioResting, 0.82, 1.0);

  const noReflowScale = complications.noReflow.active
    ? clamp(1.0 - 0.82 * complications.noReflow.severity, 0.12, 1.0)
    : 1.0;

  const ids = graph.orderedNodeIds;
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    const node: CoronaryNode = graph.nodes[id];
    if (node.zone === 'aorta_root') {
      flow[id] = 1.0;
      continue;
    }
    let f = ostialChoke;
    if (lesionDesc.has(id)) {
      if (id === lesion.anchorNodeId && yt.timiGrade === 0 && !balloonOccluding) {
        f = 0.08; // Meniscus penetration right at thrombotic cutoff
      } else {
        f *= distalBaseFlow * noReflowScale;
      }
    } else if (node.isTargetTerritory) {
      f *= 0.88 + 0.12 * noReflowScale;
    }
    if (jailedDesc && jailedDesc.has(id)) {
      f *= 0.14;
    }
    if (spasmSet && spasmSet.has(id)) {
      f *= clamp(1.0 - 0.62 * complications.vasospasm.severity, 0.25, 1.0);
    }
    flow[id] = clamp(f, 0, 1);
  }
  return flow;
}

// ----------------------------------------------------------------------------
// Main Hemodynamics + Contrast Stepper
// ----------------------------------------------------------------------------

export function stepMacLabHemodynamics(
  prevHemo: MacLabHemodynamics,
  prevContrast: CoronaryContrastState,
  cardiacCase: CardiacCase,
  lesion: CoronaryLesionState,
  coaxial: PciCoaxialState,
  kinematics: CardiacKinematicsState,
  complications: CoronaryComplicationsState,
  inputs: CardiacInputs,
  dtSec: number,
): { hemo: MacLabHemodynamics; contrast: CoronaryContrastState; contrastAddedMl: number } {
  const dt = clamp(dtSec, 0.001, 0.1);
  const graph = cardiacCase.graph;
  const system = graph.targetSystem;

  // 1. Systemic BP & Heart Rate physiology driven by real patientProfile + dynamic events
  const vitals = getBaselinePatientVitals(cardiacCase);
  const ntgHypotension = complications.vasospasm.ntgActiveSec > 0 ? 8.5 : 0.0;
  const perfHypotension = complications.perforation.hypotensionDeltaMmHg;
  const dynScale = clamp(
    1.0 - (ntgHypotension + perfHypotension) / Math.max(70, vitals.meanMmHg),
    0.50,
    1.08,
  );
  const lvScale = clamp((vitals.sysMmHg / 126.0) * dynScale, 0.52, 1.35);

  const balloonOccluding =
    coaxial.indeflator.pressureAtm >= 2.5 && coaxial.indeflator.connectedDevice !== null;
  const rawMeanAo = Math.max(42.0, vitals.meanMmHg * dynScale);

  // 2. Young-Tsai FFR / iFR / Pd/Pa / TIMI
  const yt = computeYoungTsaiPhysiology(
    lesion,
    system,
    rawMeanAo,
    complications,
    balloonOccluding,
  );

  // 3. Pressure Wire Location & Hyperemia Timer (require actual topological crossing of culprit lesion!)
  const wire = coaxial.devices.wire;
  const wireCrossedTargetBranch = wire.pathNodeIds.includes(lesion.anchorNodeId);
  const pressureWireDistal =
    wire.inserted &&
    wireCrossedTargetBranch &&
    wire.insertionMm >= lesion.centerArcMm + lesion.lengthMm * 0.35;
  const hyperemiaActiveSec = Math.max(0, prevHemo.hyperemiaActiveSec - dt);

  // 4. ST-Segment Evolution (resolves smoothly after TIMI 3 reperfusion; surges on prolonged balloon occlusion / no-reflow)
  let targetStMm = 0.0;
  if (cardiacCase.baselineStElevationMm > 0.2) {
    if (yt.timiGrade === 3 && !complications.noReflow.active) {
      targetStMm = 0.25; // Clean ST resolution < 0.5 mm post-reperfusion!
    } else if (yt.timiGrade === 2) {
      targetStMm = cardiacCase.baselineStElevationMm * 0.55;
    } else {
      targetStMm = cardiacCase.baselineStElevationMm;
    }
  }
  if (complications.noReflow.active) {
    targetStMm = Math.max(targetStMm, 2.8 * complications.noReflow.severity);
  }
  targetStMm += complications.ischemia.stSurgeMm;
  const stLerpRate = targetStMm < prevHemo.stElevationMm ? 1.65 : 1.25;
  const stElevationMm = Number(
    clamp(
      prevHemo.stElevationMm + (targetStMm - prevHemo.stElevationMm) * Math.min(1, dt * stLerpRate),
      0,
      5.5,
    ).toFixed(2),
  );

  // 5. Heart Rate & Rhythm (anchored to patientProfile.baselineHrBpm, normalizing gently post-STEMI reperfusion)
  let targetHr = vitals.hrBpm;
  if (cardiacCase.baselineStElevationMm >= 1.5 && yt.timiGrade === 3) {
    // Reperfused STEMI settles calmly toward 68-78 bpm
    targetHr = vitals.hrBpm < 62 ? Math.min(68, vitals.hrBpm + 8) : Math.max(76, vitals.hrBpm - 10);
  }
  if (complications.perforation.active && !complications.perforation.sealed) {
    targetHr += Math.min(54, complications.perforation.hypotensionDeltaMmHg * 1.45);
  }
  if (complications.ischemia.active && system === 'RCA') {
    targetHr = Math.min(targetHr, 46); // Bezold-Jarisch reflex
  }
  if (hyperemiaActiveSec > 9.5) {
    targetHr = Math.max(48, targetHr - 14); // Brief Adenosine nodal slowing
  }
  const heartRateBpm = Number(
    clamp(prevHemo.heartRateBpm + (targetHr - prevHemo.heartRateBpm) * Math.min(1, dt * 1.6), 40, 145).toFixed(1),
  );

  let rhythm: MacLabHemodynamics['rhythm'] = 'sinus';
  if (hyperemiaActiveSec > 10.2) {
    rhythm = 'av_pause';
  } else if (complications.ischemia.active && system === 'LCA') {
    rhythm = 'pvcs';
  } else if (heartRateBpm < 56) {
    rhythm = 'bradycardia';
  } else if (stElevationMm >= 1.2) {
    rhythm = 'stemi_sinus';
  }

  // 6. Ostial Guide Pressure Status (Normal vs Damped vs Ventricularized)
  const guideStatus = coaxial.guideSeating.status;
  const pressureStatus: MacLabHemodynamics['pressureStatus'] =
    guideStatus === 'ventricularized'
      ? 'ventricularized'
      : guideStatus === 'damped'
        ? 'damped'
        : 'normal';

  const liveBaseSys = vitals.sysMmHg * dynScale;
  const liveBaseDia = vitals.diaMmHg * dynScale;

  const systolicAo =
    pressureStatus === 'ventricularized'
      ? Math.round(liveBaseSys * 0.76)
      : pressureStatus === 'damped'
        ? Math.round(liveBaseSys * 0.59)
        : Math.round(liveBaseSys);
  const diastolicAo =
    pressureStatus === 'ventricularized'
      ? Math.round(18 * dynScale)
      : pressureStatus === 'damped'
        ? Math.round(liveBaseDia * 0.72)
        : Math.round(liveBaseDia);
  const meanAo =
    pressureStatus === 'ventricularized'
      ? Math.round(diastolicAo + (systolicAo - diastolicAo) / 3)
      : pressureStatus === 'damped'
        ? Math.round(diastolicAo + (systolicAo - diastolicAo) / 3)
        : Math.round(rawMeanAo);

  // Active live Pd ratio depends on wire position & hyperemia state
  const activeRatio = !pressureWireDistal
    ? 1.0
    : hyperemiaActiveSec > 0.2
      ? yt.ffrValue
      : yt.pdPaResting;

  const meanPd = Math.round(Math.max(COLLATERAL_WEDGE_MMHG, rawMeanAo * activeRatio));
  const systolicPd = Math.round(Math.max(COLLATERAL_WEDGE_MMHG + 4, liveBaseSys * (0.45 + 0.55 * activeRatio)));
  const diastolicPd = Math.round(Math.max(COLLATERAL_WEDGE_MMHG, liveBaseDia * (pressureWireDistal ? (hyperemiaActiveSec > 0.2 ? yt.ffrValue : yt.ifrValue) : 1.0)));

  const spo2 = Math.round(
    clamp(
      99 -
        (complications.perforation.active && !complications.perforation.sealed ? 5 : 0) -
        (yt.timiGrade === 0 ? 3 : 0),
      88,
      100,
    ),
  );

  // 7. Advance 50 Hz Mac-Lab Rolling Strip Buffers
  const ecgStrip = new Float32Array(prevHemo.ecgStrip);
  const aoStrip = new Float32Array(prevHemo.aoStrip);
  const pdStrip = new Float32Array(prevHemo.pdStrip);
  const wfpStrip = new Uint8Array(prevHemo.wfpStrip);

  const prevTime = prevHemo.stripTimeSec;
  const nextTime = prevTime + dt;
  const prevTick = Math.floor(prevTime * MACLAB_SAMPLE_HZ);
  const nextTick = Math.floor(nextTime * MACLAB_SAMPLE_HZ);
  const ticksToEmit = Math.min(25, Math.max(0, nextTick - prevTick));

  let stripHead = prevHemo.stripHead;
  let dampState = aoStrip[stripHead] || 72;
  const cycleSec = 60 / Math.max(40, heartRateBpm);
  const sampleDt = 1 / MACLAB_SAMPLE_HZ;

  for (let k = 1; k <= ticksToEmit; k++) {
    const tSample = (prevTick + k) * sampleDt;
    const tau = (tSample % cycleSec) / cycleSec;
    const beatIndex = Math.floor(tSample / cycleSec);
    const trueAo = evaluateAorticPressure(tau, dynScale, vitals.sysMmHg, vitals.diaMmHg);
    const trueLvp = evaluateLvPressure(tau, lvScale);

    // First-order RC hydraulic low-pass filter for ostial pressure damping (tau_RC = 0.14 s)
    dampState += ((0.64 * trueAo - dampState) / 0.14) * sampleDt;

    let lineAo = trueAo;
    if (pressureStatus === 'damped') {
      lineAo = 0.14 * trueAo + 0.86 * dampState;
    } else if (pressureStatus === 'ventricularized') {
      lineAo = 0.62 * trueLvp + 0.16 * trueAo;
    }

    // Instantaneous Pd(tau) trace: tracks Ao proximally, displays exact diastolic WFP separation
    // at rest and whole-cycle hyperemic drop under Adenosine!
    let linePd: number;
    if (!pressureWireDistal) {
      const drift = prevHemo.wireEqualized ? 0 : 2.2;
      linePd = trueAo + drift;
    } else {
      const kimFlow = evaluateKimFlowFactor(tau, system);
      const qMean = hyperemiaActiveSec > 0.2 ? yt.qHypMlMin : yt.qRestMlMin;
      const qInstM3S = ((qMean * kimFlow) * 1e-6) / 60.0;
      const dpInstMmHg =
        (yt.rvPaSPerM3 * qInstM3S + yt.ksPaS2PerM6 * qInstM3S * qInstM3S) / MMHG_TO_PA;
      const rawPd = Math.max(COLLATERAL_WEDGE_MMHG, trueAo - dpInstMmHg);
      // Smoothly blend toward exact calibrated FFR/iFR ratio during diastole so trace matches readout
      const targetTracePd =
        trueAo *
        (hyperemiaActiveSec > 0.2
          ? yt.ffrValue
          : tau >= WFP_START_TAU && tau <= WFP_END_TAU
            ? yt.ifrValue
            : yt.pdPaResting);
      linePd = Math.max(COLLATERAL_WEDGE_MMHG, 0.55 * rawPd + 0.45 * targetTracePd);
    }

    stripHead = (stripHead + 1) % MACLAB_STRIP_SAMPLES;
    ecgStrip[stripHead] = synthesizeLead2EcgMv(tau, stElevationMm, rhythm, beatIndex);
    aoStrip[stripHead] = lineAo;
    pdStrip[stripHead] = linePd;
    wfpStrip[stripHead] = tau >= WFP_START_TAU && tau <= WFP_END_TAU ? 1 : 0;
  }

  const wfpActive =
    kinematics.cardiacPhase >= WFP_START_TAU && kinematics.cardiacPhase <= WFP_END_TAU;

  const hemo: MacLabHemodynamics = {
    heartRateBpm,
    systolicAo,
    diastolicAo,
    meanAo,
    systolicPd,
    diastolicPd,
    meanPd,
    spo2,
    stElevationMm,
    rhythm,
    pressureStatus,
    pdPaResting: yt.pdPaResting,
    ifrValue: yt.ifrValue,
    ffrValue: yt.ffrValue,
    pressureWireDistal,
    wireEqualized: prevHemo.wireEqualized,
    hyperemiaActiveSec,
    wfpActive,
    timiGrade: yt.timiGrade,
    mbgGrade: yt.mbgGrade,
    ctfcFrames: yt.ctfcFrames,
    stripSamples: MACLAB_STRIP_SAMPLES,
    ecgStrip,
    aoStrip,
    pdStrip,
    wfpStrip,
    stripHead,
    stripTimeSec: nextTime,
  };

  // 8. Pulsatile Coronary Contrast Transport & Washout
  const nodeFlowFactor = computeCoronaryNodeFlowFactors(
    graph,
    lesion,
    coaxial,
    complications,
    yt,
  );
  const cineActive = inputs.cineRequested && inputs.fluoroPedalDown;
  const injecting = inputs.injectingContrast || cineActive;
  const rateMlPerSec = cineActive ? 4.2 : 3.4;
  const contrastAddedMl = injecting ? rateMlPerSec * dt : 0;

  const guideTipId = coaxial.devices.guide.tipNodeId;
  const guideEngaged =
    guideStatus !== 'unengaged' && guideStatus !== 'kicked_out';
  const sourceNodeId =
    guideEngaged && graph.nodes[guideTipId] ? guideTipId : graph.targetOstiumNodeId;

  // Include short ostial cuff between targetOstiumNodeId and guideTipId so contrast
  // fills cleanly from the coronary ostium distally with zero dark gap at the ostium!
  const ostialCuffIds = new Set<string>([sourceNodeId, graph.targetOstiumNodeId]);
  let cuffCurr: string | null = sourceNodeId;
  let cuffGuard = 0;
  while (cuffCurr && cuffCurr !== graph.targetOstiumNodeId && cuffGuard < 8) {
    cuffGuard++;
    ostialCuffIds.add(cuffCurr);
    const parentNodeId: string | null = graph.nodes[cuffCurr]?.parentId ?? null;
    if (!parentNodeId || graph.nodes[parentNodeId]?.zone === 'aorta_root') break;
    cuffCurr = parentNodeId;
  }

  const nextConc: Record<string, number> = Object.create(null);
  const bfsIds = getGraphBfsOrder(graph);
  const pulsatileSpeed = 0.5 + 0.55 * clamp(kinematics.coronaryFlowFactor, 0.25, 2.0);
  const injectionBoost = injecting ? 1.45 : 0.0;
  const guideCoupling = guideEngaged ? 1.0 : 0.42;

  let distalConcSum = 0;
  let distalCount = 0;

  for (let i = 0; i < bfsIds.length; i++) {
    const id = bfsIds[i];
    const node: CoronaryNode = graph.nodes[id];
    const prevC = prevContrast.nodeConcentration[id] ?? 0;
    const f = nodeFlowFactor[id] ?? 0;

    if (ostialCuffIds.has(id) && injecting) {
      nextConc[id] = clamp(prevC + dt * 5.2 * guideCoupling, 0, 1);
      continue;
    }

    const parentId = node.parentId;
    const parentC = parentId ? (nextConc[parentId] ?? prevContrast.nodeConcentration[parentId] ?? 0) : 0;

    let c = prevC;
    if (parentId && node.zone !== 'aorta_root') {
      // Advect downstream proportional to local flow factor & cardiac diastolic surge
      const advRate = (2.4 + injectionBoost * 2.2) * (f * pulsatileSpeed);
      if (parentC > c) {
        c += (parentC - c) * Math.min(0.95, advRate * dt * 2.1);
      }
      // Natural pulsatile blood washout once injection stops (sluggish in TIMI 2 / no-reflow!)
      if (!injecting) {
        const washRate = 0.22 + 0.92 * f * pulsatileSpeed;
        c *= Math.exp(-washRate * dt);
      } else if (f < 0.04) {
        c *= Math.exp(-0.8 * dt);
      }
    } else if (node.zone === 'aorta_root') {
      // Retrograde contrast puff into aortic sinus of Valsalva
      if (injecting && (id === graph.aorticRootNodeId || node.childrenIds.includes(graph.targetOstiumNodeId))) {
        const refluxTarget = guideEngaged ? 0.34 : 0.78;
        c += (refluxTarget - c) * Math.min(1, dt * 4.0);
      } else {
        c *= Math.exp(-2.8 * dt);
      }
    }

    const clampedC = c < 0.004 ? 0 : clamp(c, 0, 1);
    nextConc[id] = clampedC;

    if (node.isTargetTerritory && node.childrenIds.length === 0) {
      distalConcSum += clampedC;
      distalCount++;
    }
  }

  const distalMean = distalCount > 0 ? distalConcSum / distalCount : 0;
  const targetBlush = distalMean * (yt.mbgGrade / 3.0) * 0.85;
  const myocardialBlush = clamp(
    prevContrast.myocardialBlush +
      (targetBlush - prevContrast.myocardialBlush) * Math.min(1, dt * (injecting ? 1.8 : 0.75)),
    0,
    1,
  );

  const targetReflux = injecting ? (guideEngaged ? 0.28 : 0.78) : 0;
  const aorticReflux = clamp(
    prevContrast.aorticReflux + (targetReflux - prevContrast.aorticReflux) * Math.min(1, dt * 4.5),
    0,
    1,
  );

  // Refresh OCT contrast flush automatically when injecting contrast
  const octFlushActiveSec = injecting
    ? Math.max(prevContrast.octFlushActiveSec, 2.2)
    : Math.max(0, prevContrast.octFlushActiveSec - dt);

  const contrast: CoronaryContrastState = {
    injecting,
    rateMlPerSec,
    nodeConcentration: nextConc,
    nodeFlowFactor,
    myocardialBlush,
    roadmapConcentrations: prevContrast.roadmapConcentrations,
    roadmapCaptured: prevContrast.roadmapCaptured,
    cineElapsedSec: cineActive ? prevContrast.cineElapsedSec + dt : 0,
    cineActive,
    octFlushActiveSec,
    aorticReflux,
  };

  return { hemo, contrast, contrastAddedMl };
}
