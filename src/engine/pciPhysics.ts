// ============================================================================
// CoroVIST — 4D Comoving Endoluminal PCI Physics, Indeflator (0-22 ATM),
// Fujino Calcific Dog-Boning & Fracture, Guide Seating / Kick-Out,
// High-Stakes Complications & Rescue, and 5-Case Clinical Autopilot
// ============================================================================

import type {
  CardiacCase,
  CardiacInputs,
  CardiacKinematicsState,
  CardiacProcedureMetrics,
  CardiacProctorStep,
  CardiacSimulationState,
  CardiacWarning,
  CoronaryComplicationsState,
  CoronaryGraph,
  CoronaryLesionState,
  CoronaryNode,
  DeployedStentState,
  GuideSeatingStatus,
  PciCoaxialState,
  PciDeviceCurvePoint,
  PciDeviceId,
  PciDeviceState,
  Vec3,
  WallBulgeContact,
} from '../types/coronary';
import { stepCardiacKinematics } from './cardiacKinematics';
import { accumulateThoracicSkinDose } from './thoracicSkinDose';
import {
  captureDynamicRoadmapMask,
  clamp,
  computeOptimalCoronaryTorque,
  getBaselinePatientVitals,
  getGraphNodeIndexMap,
  getLiveNodePosition,
  getLiveNodeRadius,
  getPathFromRoot,
  normalizeAngleDeg,
  selectCoronaryBifurcationChild,
  shortestAngleDeltaDeg,
  stepMacLabHemodynamics,
  vec3Add,
  vec3Cross,
  vec3Dist,
  vec3Dot,
  vec3Len,
  vec3Lerp,
  vec3Norm,
  vec3Scale,
  vec3Sub,
} from './coronaryHemodynamics';

// Zero-escape safety clamp radius (strictly stricter than the 0.18 mm QA bound!)
export const WIRE_CLAMP_MARGIN_MM = 0.21;
const J_TIP_SAMPLES = 10;
const J_TIP_LENGTH_MM = 3.2;

export interface CardiacScoreCategory {
  label: string;
  value: string;
  benchmark: string;
  passed: boolean;
  score: number;
  maxScore: number;
}

export interface CardiacScoreResult {
  overallScore: number;
  grade: 'A+' | 'A' | 'B' | 'C' | 'D';
  outcomeLabel: string;
  outcomePassed: boolean;
  summary: string;
  categories: CardiacScoreCategory[];
}

// ----------------------------------------------------------------------------
// Directional Holzapfel Bulge Evaluation (Matches Kinematics & Renderer Law)
// ----------------------------------------------------------------------------

export function evaluateDirectionalBulgeMm(
  pointPos: Vec3,
  radialUnitDir: Vec3,
  wallContacts: WallBulgeContact[],
): number {
  let total = 0;
  for (let i = 0; i < wallContacts.length; i++) {
    const c = wallContacts[i];
    if (c.bulgeMm <= 1e-5 || c.radiusOfInfluenceMm <= 1e-5) continue;
    const d = vec3Dist(pointPos, c.position);
    if (d >= c.radiusOfInfluenceMm) continue;
    const u = clamp(1 - d / c.radiusOfInfluenceMm, 0, 1);
    const smooth = u * u * (3 - 2 * u);
    const align = Math.max(0, vec3Dot(radialUnitDir, c.normal));
    if (align <= 1e-5) continue;
    total += c.bulgeMm * smooth * smooth * Math.pow(align, 1.25);
  }
  return total;
}

// ----------------------------------------------------------------------------
// Balloon Compliance & Stent Sizing Helpers
// ----------------------------------------------------------------------------

function parseStentSpecs(
  label: string,
  refDiameterMm: number,
): { diameterMm: number; lengthMm: number } {
  const safeRvd = Number.isFinite(refDiameterMm) ? refDiameterMm : 3.0;
  const m = label.match(/(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)/i);
  if (m) {
    const parsedD = parseFloat(m[1]);
    const parsedL = parseFloat(m[2]);
    return {
      diameterMm: clamp(Number.isFinite(parsedD) ? parsedD : safeRvd, 2.0, 5.0),
      lengthMm: clamp(Number.isFinite(parsedL) ? parsedL : 22, 10, 38),
    };
  }
  return {
    diameterMm: clamp(Math.round(safeRvd * 4) / 4, 2.0, 5.0),
    lengthMm: 22,
  };
}

export function computeFreeBalloonDiameterMm(
  device: PciDeviceState,
  pressureAtm: number,
): number {
  const safeP = Number.isFinite(pressureAtm) ? pressureAtm : 0;
  if (safeP <= 0.5) return device.outerDiameterMm;
  const dNom = clamp(
    Number.isFinite(device.nominalDiameterMm) ? (device.nominalDiameterMm as number) : 3.0,
    1.5,
    6.0,
  );
  const pNom = device.nominalAtm ?? 12;
  const gamma =
    device.id === 'balloon'
      ? 0.017
      : device.id === 'stent'
        ? 0.011
        : 0.0045; // NC Balloon non-compliant slope
  const raw =
    dNom *
    (1 +
      gamma * (safeP - pNom) -
      0.18 * Math.exp(-Math.max(0, safeP - 1.5) / 2.4));
  const ramp = clamp((safeP - 0.5) / 2.0, 0, 1);
  return Math.max(
    device.outerDiameterMm,
    device.outerDiameterMm + (raw - device.outerDiameterMm) * ramp,
  );
}

function getGuideBackupSupportN(modelName: string): number {
  if (modelName.includes('AL1') || modelName.includes('AL')) return 1.15;
  if (modelName.includes('EBU')) return 1.05;
  if (modelName.includes('LIMA')) return 0.72;
  if (modelName.includes('JL')) return 0.62;
  return 0.42; // JR4
}

function classifyGuideSeating(
  ostialDepthMm: number,
  kickedOut = false,
): GuideSeatingStatus {
  if (kickedOut) return 'kicked_out';
  if (ostialDepthMm < -1.0) return 'unengaged';
  if (ostialDepthMm <= 6.5) return 'coaxial';
  if (ostialDepthMm <= 9.5) return 'damped';
  return 'ventricularized';
}

export function getGuideInsertionBounds(graph: CoronaryGraph): {
  ostiumArcMm: number;
  minArcMm: number;
  coaxialArcMm: number;
  maxArcMm: number;
} {
  const ostiumNode: CoronaryNode =
    graph.nodes[graph.targetOstiumNodeId] ?? graph.nodes[graph.rootNodeId];
  const ostiumArcMm = Number.isFinite(ostiumNode.arcLengthFromRoot)
    ? ostiumNode.arcLengthFromRoot
    : 0;
  return {
    ostiumArcMm,
    minArcMm: Math.max(0, ostiumArcMm - 14.0),
    coaxialArcMm: ostiumArcMm + 2.0,
    maxArcMm: ostiumArcMm + 12.2,
  };
}

// ----------------------------------------------------------------------------
// Initial PCI Coaxial Stack Constructor
// ----------------------------------------------------------------------------

function buildExtendedTargetPath(graph: CoronaryGraph, anchorNodeId: string): string[] {
  const base = getPathFromRoot(graph, anchorNodeId);
  if (base.length === 0) return [graph.rootNodeId];
  const ext = [...base];
  let curr: CoronaryNode | undefined = graph.nodes[ext[ext.length - 1]];
  let guard = 0;
  while (curr && curr.childrenIds.length > 0 && guard < 80) {
    guard++;
    // Pick largest-radius continuation child (main epicardial trunk)
    let bestChildId: string = curr.childrenIds[0];
    let bestRadius = -1;
    for (let i = 0; i < curr.childrenIds.length; i++) {
      const cid = curr.childrenIds[i];
      const cn: CoronaryNode | undefined = graph.nodes[cid];
      if (cn && cn.radius > bestRadius) {
        bestRadius = cn.radius;
        bestChildId = cid;
      }
    }
    ext.push(bestChildId);
    curr = graph.nodes[bestChildId];
  }
  return ext;
}

export function createInitialPciCoaxial(
  graph: CoronaryGraph,
  cardiacCase: CardiacCase,
): PciCoaxialState {
  const targetPath = buildExtendedTargetPath(graph, cardiacCase.initialLesion.anchorNodeId);
  const ostiumNode: CoronaryNode =
    graph.nodes[graph.targetOstiumNodeId] ?? graph.nodes[graph.rootNodeId];
  const guideBounds = getGuideInsertionBounds(graph);
  const ostiumArcMm = guideBounds.ostiumArcMm;
  const lesionStartArc =
    cardiacCase.initialLesion.centerArcMm - cardiacCase.initialLesion.lengthMm * 0.5;
  const maxTargetArc =
    graph.nodes[targetPath[targetPath.length - 1]]?.arcLengthFromRoot ?? ostiumArcMm + 40;

  // Coaxial guide engagement seated smoothly ~2.0 mm inside the coronary ostium with full
  // proximal shaft filling the real VMR aortic arch + ascending aorta — zero kink, zero premature damping!
  const guideInsertMm = clamp(
    guideBounds.coaxialArcMm,
    guideBounds.minArcMm,
    Math.max(ostiumArcMm + 1.2, maxTargetArc - 6),
  );
  // Workhorse 0.014" wire starts cleanly 0.5-4.0 mm past the coaxial guide tip, proximal to lesion
  const wireInsertMm = clamp(
    Math.min(ostiumArcMm + 6.0, lesionStartArc - 3.0),
    guideInsertMm + 0.5,
    Math.max(guideInsertMm + 0.5, Math.min(maxTargetArc - 4, lesionStartArc - 1.5)),
  );

  // Prefix path covering up to ~18 mm past ostium for guide seating depth
  const guidePath: string[] = [];
  for (let i = 0; i < targetPath.length; i++) {
    guidePath.push(targetPath[i]);
    const n: CoronaryNode | undefined = graph.nodes[targetPath[i]];
    if (n && n.arcLengthFromRoot >= ostiumArcMm + 18) break;
  }
  if (guidePath.length < 2 && targetPath.length >= 2) {
    guidePath.push(targetPath[1]);
  }

  // Initial wire path reaches past initial wire insertion
  const wirePath: string[] = [];
  for (let i = 0; i < targetPath.length; i++) {
    wirePath.push(targetPath[i]);
    const n: CoronaryNode | undefined = graph.nodes[targetPath[i]];
    if (n && n.arcLengthFromRoot >= wireInsertMm + 4) break;
  }
  if (wirePath.length < 2 && targetPath.length >= 2) {
    wirePath.push(targetPath[1]);
  }

  const safeRvd = clamp(
    Number.isFinite(cardiacCase.initialLesion.referenceDiameterMm)
      ? cardiacCase.initialLesion.referenceDiameterMm
      : 3.0,
    2.0,
    5.0,
  );
  const stentSpecs = parseStentSpecs(cardiacCase.recommendedStentLabel, safeRvd);
  const preDilNomMm =
    safeRvd >= 2.75 && safeRvd <= 3.55
      ? 2.5
      : clamp(Math.round(safeRvd * 0.8 * 4) / 4, 2.0, 4.0);
  const preDilLabel = `${preDilNomMm.toFixed(2).replace(/\.00$/, '.0').replace(/(\.\d)0$/, '$1')}`;
  const ncNomMm = clamp(Math.round(safeRvd * 4) / 4, 2.0, 5.0);
  const ncLabel = `${ncNomMm.toFixed(2).replace(/\.00$/, '.0').replace(/(\.\d)0$/, '$1')}`;
  const stentDiamLabel = `${stentSpecs.diameterMm.toFixed(2).replace(/\.00$/, '.0').replace(/(\.\d)0$/, '$1')}`;

  const zeroPos: Vec3 = {
    x: ostiumNode.position.x,
    y: ostiumNode.position.y,
    z: ostiumNode.position.z,
  };

  const makeDevice = (
    partial: Omit<
      PciDeviceState,
      'tipPosition' | 'tipNodeId' | 'tipSubT' | 'curvePoints' | 'torqueDeg' | 'distalTorqueDeg' | 'tipForceN' | 'buckling'
    >,
  ): PciDeviceState => ({
    ...partial,
    tipPosition: { ...zeroPos },
    tipNodeId: graph.targetOstiumNodeId,
    tipSubT: 0,
    curvePoints: [],
    torqueDeg: 0,
    distalTorqueDeg: 0,
    tipForceN: 0,
    buckling: false,
  });

  const devices: Record<PciDeviceId, PciDeviceState> = {
    guide: makeDevice({
      id: 'guide',
      name: `${cardiacCase.recommendedGuide} Guide`,
      shortName: '6F Guide',
      modelName: cardiacCase.recommendedGuide,
      outerDiameterMm: 2.0,
      color: '#93c5fd',
      insertionMm: guideInsertMm,
      pathNodeIds: guidePath,
      inserted: true,
    }),
    wire: makeDevice({
      id: 'wire',
      name: '0.014″ Workhorse Wire',
      shortName: '0.014″ Wire',
      modelName: 'Asahi Sion Blue 0.014″',
      outerDiameterMm: 0.36,
      color: '#facc15',
      insertionMm: wireInsertMm,
      pathNodeIds: wirePath,
      inserted: true,
      jTipPoints: [],
      jTipWallContact: 0,
      jTipDeflection: 0,
    }),
    balloon: makeDevice({
      id: 'balloon',
      name: `${preDilLabel}×15 mm Pre-Dil Balloon`,
      shortName: 'Pre-Dil',
      modelName: `Emerge ${preDilLabel}×15 mm SC`,
      outerDiameterMm: 0.85,
      color: '#38bdf8',
      insertionMm: guideInsertMm,
      pathNodeIds: [...wirePath],
      inserted: false,
      nominalDiameterMm: preDilNomMm,
      nominalAtm: 10,
      rbpAtm: 16,
      lengthMm: 15,
    }),
    stent: makeDevice({
      id: 'stent',
      name: `${stentDiamLabel}×${stentSpecs.lengthMm} mm DES`,
      shortName: 'DES Stent',
      modelName: `Xience Skypoint ${cardiacCase.recommendedStentLabel}`,
      outerDiameterMm: 1.05,
      color: '#34d399',
      insertionMm: guideInsertMm,
      pathNodeIds: [...wirePath],
      inserted: false,
      nominalDiameterMm: stentSpecs.diameterMm,
      nominalAtm: 12,
      rbpAtm: 18,
      lengthMm: stentSpecs.lengthMm,
    }),
    nc_balloon: makeDevice({
      id: 'nc_balloon',
      name: `${ncLabel}×15 mm NC Balloon`,
      shortName: 'NC Balloon',
      modelName: `NC Quantum ${ncLabel}×15 mm`,
      outerDiameterMm: 0.95,
      color: '#f59e0b',
      insertionMm: guideInsertMm,
      pathNodeIds: [...wirePath],
      inserted: false,
      nominalDiameterMm: ncNomMm,
      nominalAtm: 12,
      rbpAtm: 20,
      lengthMm: 15,
    }),
  };

  return {
    activeDevice: 'wire',
    devices,
    guideSeating: {
      status: 'coaxial',
      backupSupportN: getGuideBackupSupportN(cardiacCase.recommendedGuide),
      ostialDepthMm: Number((guideInsertMm - ostiumArcMm).toFixed(2)),
    },
    indeflator: {
      connectedDevice: null,
      pressureAtm: 0,
      targetAtm: 0,
      inflatedDiameterMm: 0.85,
      dogBoning: 0,
      inflationDurationSec: 0,
      ruptured: false,
    },
    deployedStent: null,
    hapticForceN: 0,
    maxWallStress: 0,
    upcomingBifurcation: null,
  };
}

// ----------------------------------------------------------------------------
// 4D Comoving Zero-Escape Centerline Sampling & Projection Engine
// ----------------------------------------------------------------------------

interface LivePathSample {
  pos: Vec3;
  radius: number;
  tangent: Vec3;
  uAxis: Vec3;
  vAxis: Vec3;
  nodeId: string;
  subT: number;
  curvature: number;
  bendOutDir: Vec3;
}

interface LivePolyline {
  nodeIds: string[];
  arcs: number[];
  positions: Vec3[];
  radii: number[];
  curvatures: number[];
}

function buildLivePolyline(
  graph: CoronaryGraph,
  pathNodeIds: string[],
  livePositions: Float32Array | null,
  liveRadii: Float32Array | null,
): LivePolyline {
  const validIds: string[] = [];
  for (let i = 0; i < pathNodeIds.length; i++) {
    if (graph.nodes[pathNodeIds[i]]) validIds.push(pathNodeIds[i]);
  }
  if (validIds.length === 0) validIds.push(graph.rootNodeId);

  const arcs: number[] = [];
  const positions: Vec3[] = [];
  const radii: number[] = [];
  const curvatures: number[] = [];

  for (let i = 0; i < validIds.length; i++) {
    const id = validIds[i];
    const node: CoronaryNode = graph.nodes[id];
    const rawArc = Number.isFinite(node.arcLengthFromRoot) ? node.arcLengthFromRoot : 0;
    const prevArc = i > 0 ? arcs[i - 1] : -1;
    arcs.push(i > 0 && rawArc < prevArc ? prevArc + 0.01 : rawArc);
    const p = getLiveNodePosition(graph, id, livePositions);
    positions.push({
      x: Number.isFinite(p.x) ? p.x : 0,
      y: Number.isFinite(p.y) ? p.y : 0,
      z: Number.isFinite(p.z) ? p.z : 0,
    });
    const r = getLiveNodeRadius(graph, id, liveRadii);
    radii.push(Number.isFinite(r) ? Math.max(0.18, r) : 1.0);
    curvatures.push(Number.isFinite(node.curvature) ? clamp(node.curvature, 0, 0.8) : 0);
  }
  return { nodeIds: validIds, arcs, positions, radii, curvatures };
}

function sampleLivePolyline(poly: LivePolyline, arcMm: number): LivePathSample {
  const n = poly.nodeIds.length;
  if (n === 1) {
    return {
      pos: { ...poly.positions[0] },
      radius: poly.radii[0],
      tangent: { x: 0, y: 0, z: -1 },
      uAxis: { x: 1, y: 0, z: 0 },
      vAxis: { x: 0, y: 1, z: 0 },
      nodeId: poly.nodeIds[0],
      subT: 0,
      curvature: poly.curvatures[0],
      bendOutDir: { x: 1, y: 0, z: 0 },
    };
  }

  let idx = 0;
  let subT = 0;
  if (arcMm <= poly.arcs[0]) {
    idx = 0;
    subT = 0;
  } else if (arcMm >= poly.arcs[n - 1]) {
    idx = n - 2;
    subT = 1;
  } else {
    for (let i = 0; i < n - 1; i++) {
      if (arcMm <= poly.arcs[i + 1]) {
        idx = i;
        const span = Math.max(1e-5, poly.arcs[i + 1] - poly.arcs[i]);
        subT = clamp((arcMm - poly.arcs[i]) / span, 0, 1);
        break;
      }
    }
  }

  const p0 = poly.positions[idx];
  const p1 = poly.positions[idx + 1];
  const pos = vec3Lerp(p0, p1, subT);
  const radius = poly.radii[idx] + (poly.radii[idx + 1] - poly.radii[idx]) * subT;
  const curvature =
    poly.curvatures[idx] + (poly.curvatures[idx + 1] - poly.curvatures[idx]) * subT;
  const tangent = vec3Norm(vec3Sub(p1, p0));

  const refUp: Vec3 =
    Math.abs(tangent.z) < 0.85 ? { x: 0, y: 0, z: 1 } : { x: 1, y: 0, z: 0 };
  const uAxis = vec3Norm(vec3Cross(refUp, tangent));
  const vAxis = vec3Norm(vec3Cross(tangent, uAxis));

  // Estimate outer-curve direction from adjacent segments
  let bendOutDir = uAxis;
  if (idx > 0 && idx + 1 < n) {
    const tPrev = vec3Norm(vec3Sub(poly.positions[idx], poly.positions[idx - 1]));
    const dT = vec3Sub(tPrev, tangent);
    const perpDt = vec3Sub(dT, vec3Scale(tangent, vec3Dot(dT, tangent)));
    if (vec3Len(perpDt) > 1e-4) {
      bendOutDir = vec3Norm(perpDt);
    }
  }

  return {
    pos,
    radius,
    tangent,
    uAxis,
    vAxis,
    nodeId: subT < 0.5 ? poly.nodeIds[idx] : poly.nodeIds[idx + 1],
    subT,
    curvature,
    bendOutDir,
  };
}

function extendPathForJTip(
  graph: CoronaryGraph,
  basePath: string[],
  distalTorqueDeg: number,
  livePositions: Float32Array | null,
  minEndArcMm: number,
): string[] {
  const path = [...basePath];
  let guard = 0;
  while (guard < 12) {
    guard++;
    const lastId = path[path.length - 1];
    const lastNode: CoronaryNode | undefined = graph.nodes[lastId];
    if (!lastNode) break;
    if (lastNode.arcLengthFromRoot >= minEndArcMm) break;
    if (lastNode.childrenIds.length === 0) break;
    if (lastNode.childrenIds.length === 1) {
      path.push(lastNode.childrenIds[0]);
    } else {
      const sel = selectCoronaryBifurcationChild(
        graph,
        lastId,
        distalTorqueDeg,
        livePositions,
      );
      if (path.includes(sel.selectedId)) break;
      path.push(sel.selectedId);
    }
  }
  return path;
}

/**
 * Projects ALL 5 PCI devices, the 10-point C1 curved wire J-tip, twin Pt-Ir marker bands,
 * and deployed stent struts strictly onto the instantaneous 4D beating `livePositions` &
 * `liveRadii` while guaranteeing ZERO wall escape (`radialDist <= r_live + dirBulge - 0.21 mm`).
 * Also emits Holzapfel WallBulgeContacts & smooth viscoelastic arterial lateral shifts.
 */
export function projectDevicesOntoLiveKinematics(
  coaxial: PciCoaxialState,
  graph: CoronaryGraph,
  kinematics: CardiacKinematicsState,
  _activeWallContacts: WallBulgeContact[],
  emitContacts: boolean,
): {
  coaxial: PciCoaxialState;
  detectedContacts: WallBulgeContact[];
  lateralDispMm: Float32Array;
} {
  const livePositions = kinematics.livePositions;
  const liveRadii = kinematics.liveRadii;
  const detectedContacts: WallBulgeContact[] = [];
  const nextDevices: Record<PciDeviceId, PciDeviceState> = { ...coaxial.devices };

  const deviceOrder: PciDeviceId[] = ['guide', 'wire', 'balloon', 'stent', 'nc_balloon'];
  let maxWallStress = 0;

  for (let dIdx = 0; dIdx < deviceOrder.length; dIdx++) {
    const id = deviceOrder[dIdx];
    const dev = coaxial.devices[id];
    const poly = buildLivePolyline(graph, dev.pathNodeIds, livePositions, liveRadii);
    const startArc = poly.arcs[0];
    const endArc = clamp(dev.insertionMm, startArc, poly.arcs[poly.arcs.length - 1]);

    // Capstan cumulative bending along shaft -> realistic torsional lag on wire
    let cumBendRad = 0;
    for (let i = 1; i < poly.positions.length - 1; i++) {
      if (poly.arcs[i] > endArc) break;
      const t0 = vec3Norm(vec3Sub(poly.positions[i], poly.positions[i - 1]));
      const t1 = vec3Norm(vec3Sub(poly.positions[i + 1], poly.positions[i]));
      cumBendRad += Math.acos(clamp(vec3Dot(t0, t1), -1, 1));
    }
    const distalTorqueDeg =
      id === 'wire'
        ? normalizeAngleDeg(
            dev.torqueDeg - clamp(cumBendRad * 6.5, 0, 24) * Math.sin((dev.torqueDeg * Math.PI) / 180),
          )
        : dev.torqueDeg;

    const sampleSpacingMm = id === 'wire' ? 2.0 : 2.2;
    const totalLen = Math.max(0.5, endArc - startArc);
    const numSamples = clamp(Math.ceil(totalLen / sampleSpacingMm) + 1, 8, 160);
    const curvePoints: PciDeviceCurvePoint[] = [];

    const clampMargin =
      id === 'wire'
        ? WIRE_CLAMP_MARGIN_MM
        : Math.max(0.20, Math.min(dev.outerDiameterMm * 0.42, 0.45));

    const samples: LivePathSample[] = [];
    const positions: Vec3[] = [];
    const contactRatios: number[] = [];

    for (let s = 0; s < numSamples; s++) {
      const frac = numSamples > 1 ? s / (numSamples - 1) : 1;
      const arc = startArc + totalLen * frac;
      const samp = sampleLivePolyline(poly, arc);
      samples.push(samp);

      // Smooth outer-curve catheter bias inside coronaries (avoid inflection flips in wide aorta!)
      const desiredOffsetMag =
        samp.radius >= 4.5
          ? 0
          : id === 'guide'
            ? samp.curvature * 1.1
            : id === 'wire'
              ? samp.curvature * 1.8
              : samp.curvature * 1.0;

      const radialDir = samp.bendOutDir;
      const maxAllowed = Math.max(0, samp.radius - clampMargin);
      const actualMag = Math.min(desiredOffsetMag, maxAllowed * 0.8);
      positions.push(vec3Add(samp.pos, vec3Scale(radialDir, actualMag)));

      const contactRatio =
        maxAllowed > 0.05 ? clamp(desiredOffsetMag / Math.max(0.12, maxAllowed), 0, 1) : 0;
      contactRatios.push(contactRatio);
    }

    // Elastic catheter bending-stiffness smoothing pass (eliminates sharp arch/ostial/SVG kinks
    // while strictly re-enforcing lumen containment at every single sample point!)
    const smoothPasses = id === 'guide' ? 6 : 2;
    const smoothAlpha = id === 'guide' ? 0.48 : 0.28;
    for (let pass = 0; pass < smoothPasses; pass++) {
      const nextPos: Vec3[] = [positions[0]];
      for (let s = 1; s < numSamples - 1; s++) {
        const samp = samples[s];
        const avg: Vec3 = {
          x: 0.5 * (positions[s - 1].x + positions[s + 1].x),
          y: 0.5 * (positions[s - 1].y + positions[s + 1].y),
          z: 0.5 * (positions[s - 1].z + positions[s + 1].z),
        };
        const cand = vec3Lerp(positions[s], avg, smoothAlpha);
        const maxAllowed = Math.max(0, samp.radius - clampMargin);

        if (samp.radius >= 3.0) {
          // Wide aortic arch / Sinus of Valsalva / giant aneurysm: spherical containment inside wall
          const d = vec3Sub(cand, samp.pos);
          const dLen = vec3Len(d);
          nextPos.push(
            dLen > maxAllowed && dLen > 1e-6
              ? vec3Add(samp.pos, vec3Scale(d, maxAllowed / dLen))
              : cand,
          );
        } else {
          // Coronary vessel: strict perpendicular containment at samp.pos -> ZERO wall escape!
          const d = vec3Sub(cand, samp.pos);
          const perp = vec3Sub(d, vec3Scale(samp.tangent, vec3Dot(d, samp.tangent)));
          const pLen = vec3Len(perp);
          const clampedPerp =
            pLen > maxAllowed && pLen > 1e-6
              ? vec3Scale(perp, maxAllowed / pLen)
              : perp;
          nextPos.push(vec3Add(samp.pos, clampedPerp));
        }
      }
      nextPos.push(positions[numSamples - 1]);
      for (let s = 1; s < numSamples - 1; s++) {
        positions[s] = nextPos[s];
      }
    }

    for (let s = 0; s < numSamples; s++) {
      const samp = samples[s];
      const pos = positions[s];
      const contactRatio = contactRatios[s];
      if (contactRatio > maxWallStress) maxWallStress = contactRatio;

      curvePoints.push({
        position: pos,
        nodeId: samp.nodeId,
        radiusMm: samp.radius,
        wallContact: contactRatio,
      });

      // Emit compliant arterial wall tenting along high-curvature shaft contact (wire/guide)
      if (
        emitContacts &&
        dev.inserted &&
        (id === 'wire' || id === 'guide') &&
        s > numSamples * 0.55 &&
        contactRatio > 0.52 &&
        samp.radius > 0.45 &&
        samp.radius < 4.5
      ) {
        const radialDir = samp.bendOutDir;
        const bulgeMm = clamp(
          (contactRatio - 0.45) * 0.48 + dev.tipForceN * 0.16,
          0.08,
          0.55,
        );
        detectedContacts.push({
          position: vec3Add(samp.pos, vec3Scale(radialDir, samp.radius)),
          normal: radialDir,
          bulgeMm,
          radiusOfInfluenceMm: 5.5,
          strain: clamp(bulgeMm / 0.72, 0, 1),
          nodeId: samp.nodeId,
          deviceId: id,
        });
      }
    }

    const tipSamp = sampleLivePolyline(poly, endArc);
    const tipPt = curvePoints[curvePoints.length - 1];
    const updatedDev: PciDeviceState = {
      ...dev,
      insertionMm: endArc,
      tipPosition: tipPt ? { ...tipPt.position } : { ...tipSamp.pos },
      tipNodeId: tipSamp.nodeId,
      tipSubT: tipSamp.subT,
      curvePoints,
      distalTorqueDeg,
    };

    // Twin radiopaque Pt-Ir marker band 3D coordinates (for StentBoost & fluoro)
    if (dev.lengthMm && (id === 'balloon' || id === 'stent' || id === 'nc_balloon')) {
      const distMarkerArc = Math.max(startArc, endArc - 1.5);
      const proxMarkerArc = Math.max(startArc, endArc - dev.lengthMm + 1.5);
      updatedDev.markerDistPos = sampleLivePolyline(poly, distMarkerArc).pos;
      updatedDev.markerProxPos = sampleLivePolyline(poly, proxMarkerArc).pos;
    }

    // Single-source-of-truth 10-point C1 continuous curved 3D wire J-tip (ZERO WALL ESCAPE!)
    if (id === 'wire') {
      const jPath = extendPathForJTip(
        graph,
        dev.pathNodeIds,
        distalTorqueDeg,
        livePositions,
        endArc + J_TIP_LENGTH_MM + 3.0,
      );
      const jPoly = buildLivePolyline(graph, jPath, livePositions, liveRadii);
      const maxPathArc = jPoly.arcs[jPoly.arcs.length - 1];
      const availLen = Math.max(0.4, Math.min(J_TIP_LENGTH_MM, maxPathArc - endArc));

      const jRad = (distalTorqueDeg * Math.PI) / 180;
      const tipOffsetFromCenter = vec3Sub(updatedDev.tipPosition, tipSamp.pos);

      const jTipPoints: Vec3[] = [];
      let peakWallContact = 0;
      let peakDeflection = 0;
      let bestContact: WallBulgeContact | null = null;

      for (let k = 0; k < J_TIP_SAMPLES; k++) {
        const frac = k / (J_TIP_SAMPLES - 1);
        if (k === 0) {
          jTipPoints.push({ ...updatedDev.tipPosition });
          continue;
        }
        const sArc = Math.min(maxPathArc, endArc + availLen * frac);
        const sLocal = sampleLivePolyline(jPoly, sArc);

        // Local Bishop J-tip hook vector oriented by distalTorqueDeg
        const jDir = vec3Norm(
          vec3Add(
            vec3Scale(sLocal.uAxis, Math.cos(jRad)),
            vec3Scale(sLocal.vAxis, Math.sin(jRad)),
          ),
        );

        // Smooth C1 ramp starting tangent to shaft (zero derivative discontinuity at k = 0!)
        // and curving into an authentic ~1.8 mm shaped J-hook
        const blendShaft = Math.pow(1 - frac, 2);
        const hookAmp = 1.85 * Math.pow(frac, 1.35) * (1.0 - 0.16 * frac * frac);
        const rawOffset = vec3Add(
          vec3Scale(tipOffsetFromCenter, blendShaft),
          vec3Scale(jDir, hookAmp),
        );

        // Project strictly perpendicular to instantaneous vessel segment tangent
        const perp = vec3Sub(
          rawOffset,
          vec3Scale(sLocal.tangent, vec3Dot(rawOffset, sLocal.tangent)),
        );
        const perpLen = vec3Len(perp);
        const radialDir = perpLen > 1e-6 ? vec3Scale(perp, 1 / perpLen) : jDir;

        // HARD ZERO-ESCAPE LUMEN CONTAINMENT CLAMP!
        // Strictly inside live inner radius (without needing +dirBulge) so BOTH 2D fluoro
        // and 3D tenting meshes guarantee zero wall escape across all 360° & 4D motion!
        const maxAllowedR = Math.max(0, sLocal.radius - WIRE_CLAMP_MARGIN_MM);
        let finalOffset = perp;
        if (perpLen > maxAllowedR) {
          const excess = perpLen - maxAllowedR;
          finalOffset = vec3Scale(radialDir, maxAllowedR);
          const contactScore = clamp(excess / 1.15, 0, 1);
          const deflectScore = clamp(excess / Math.max(0.25, perpLen), 0, 1);
          if (contactScore > peakWallContact) {
            peakWallContact = contactScore;
            peakDeflection = deflectScore;
            if (emitContacts && dev.inserted && sLocal.radius > 0.35) {
              const bulgeMm = clamp(
                0.18 + contactScore * 0.38 + dev.tipForceN * 0.25,
                0.15,
                0.72,
              );
              bestContact = {
                position: vec3Add(sLocal.pos, vec3Scale(radialDir, sLocal.radius)),
                normal: radialDir,
                bulgeMm,
                radiusOfInfluenceMm: 6.0,
                strain: clamp(bulgeMm / 0.72, 0, 1),
                nodeId: sLocal.nodeId,
                deviceId: 'wire',
              };
            }
          }
        }

        jTipPoints.push(vec3Add(sLocal.pos, finalOffset));
      }

      if (bestContact) {
        detectedContacts.push(bestContact);
      }
      if (peakWallContact > maxWallStress) maxWallStress = peakWallContact;

      updatedDev.jTipPoints = jTipPoints;
      updatedDev.jTipWallContact = Number(peakWallContact.toFixed(3));
      updatedDev.jTipDeflection = Number(peakDeflection.toFixed(3));
    }

    nextDevices[id] = updatedDev;
  }

  // Keep only top 4 strongest well-spaced contacts so Holzapfel bulge stays crisp & fast
  detectedContacts.sort((a, b) => b.bulgeMm - a.bulgeMm);
  const prunedContacts: WallBulgeContact[] = [];
  for (let i = 0; i < detectedContacts.length && prunedContacts.length < 4; i++) {
    const cand = detectedContacts[i];
    const tooClose = prunedContacts.some((e) => vec3Dist(e.position, cand.position) < 3.0);
    if (!tooClose) prunedContacts.push(cand);
  }

  // Compute smooth viscoelastic whole-vessel lateral shift along nodes near contacts
  const nodeCount = graph.orderedNodeIds.length;
  const lateralDispMm = new Float32Array(nodeCount * 3);
  if (emitContacts && prunedContacts.length > 0) {
    const idxMap = getGraphNodeIndexMap(graph);
    for (let cIdx = 0; cIdx < prunedContacts.length; cIdx++) {
      const c = prunedContacts[cIdx];
      const shiftMag = clamp(c.bulgeMm * 0.58, 0, 0.48);
      for (let i = 0; i < nodeCount; i++) {
        const nid = graph.orderedNodeIds[i];
        const nodePos = getLiveNodePosition(graph, nid, livePositions);
        const dist = vec3Dist(nodePos, c.position);
        if (dist >= 14.0) continue;
        const w = clamp(1 - dist / 14.0, 0, 1);
        const smooth = w * w * (3 - 2 * w);
        const o = (idxMap.get(nid) ?? i) * 3;
        lateralDispMm[o] += c.normal.x * shiftMag * smooth;
        lateralDispMm[o + 1] += c.normal.y * shiftMag * smooth;
        lateralDispMm[o + 2] += c.normal.z * shiftMag * smooth;
      }
    }
  }

  // Re-project deployed stent struts onto the live 4D beating artery!
  let nextDeployedStent: DeployedStentState | null = coaxial.deployedStent;
  if (nextDeployedStent && nextDeployedStent.present && nextDeployedStent.nodeIds.length > 0) {
    const stentPts: Vec3[] = [];
    for (let i = 0; i < nextDeployedStent.nodeIds.length; i++) {
      stentPts.push(
        getLiveNodePosition(graph, nextDeployedStent.nodeIds[i], livePositions),
      );
    }
    nextDeployedStent = {
      ...nextDeployedStent,
      curvePoints: stentPts,
    };
  }

  // Detect upcoming coronary bifurcation within 18 mm ahead of wire tip
  const wire = nextDevices.wire;
  let upcomingBifurcation: PciCoaxialState['upcomingBifurcation'] = null;
  if (wire.inserted) {
    let currId: string | null = wire.tipNodeId;
    let walkedMm = 0;
    let guard = 0;
    while (currId && walkedMm <= 18 && guard < 16) {
      guard++;
      const currNode: CoronaryNode | undefined = graph.nodes[currId];
      if (!currNode) break;
      if (currNode.childrenIds.length >= 2) {
        const sel = selectCoronaryBifurcationChild(
          graph,
          currNode.id,
          wire.distalTorqueDeg,
          livePositions,
        );
        const selNode: CoronaryNode | undefined = graph.nodes[sel.selectedId];
        const altNode: CoronaryNode | undefined = graph.nodes[sel.alternativeId];
        upcomingBifurcation = {
          parentName: currNode.segmentName,
          selectedBranchName: selNode?.segmentName ?? sel.selectedId,
          alternativeBranchName: altNode?.segmentName ?? sel.alternativeId,
          alignmentScore: Number(sel.alignmentScore.toFixed(2)),
        };
        break;
      }
      if (currNode.childrenIds.length === 1) {
        const nextId: string = currNode.childrenIds[0];
        const nextNode: CoronaryNode | undefined = graph.nodes[nextId];
        if (!nextNode) break;
        walkedMm += Math.max(0.5, nextNode.arcLengthFromRoot - currNode.arcLengthFromRoot);
        currId = nextId;
      } else {
        break;
      }
    }
  }

  return {
    coaxial: {
      ...coaxial,
      devices: nextDevices,
      deployedStent: nextDeployedStent,
      maxWallStress: Number(maxWallStress.toFixed(3)),
      upcomingBifurcation,
    },
    detectedContacts: prunedContacts,
    lateralDispMm,
  };
}

// ----------------------------------------------------------------------------
// Public User / UI Action Mutators
// ----------------------------------------------------------------------------

function appendWarningDeduplicated(
  warnings: CardiacWarning[],
  elapsedSec: number,
  ev: Omit<CardiacWarning, 'id' | 'timestampSec'>,
): CardiacWarning[] {
  const recentSame = warnings.find(
    (w) => w.code === ev.code && elapsedSec - w.timestampSec < 6.0,
  );
  if (recentSame) return warnings;
  const next: CardiacWarning = {
    ...ev,
    id: `${ev.code}_${Math.round(elapsedSec * 10)}_${warnings.length}`,
    timestampSec: Number(elapsedSec.toFixed(1)),
  };
  return [next, ...warnings].slice(0, 32);
}

export function setActivePciDevice(
  state: CardiacSimulationState,
  deviceId: PciDeviceId,
): CardiacSimulationState {
  const devices = { ...state.coaxial.devices };
  const target = devices[deviceId];
  let indef = state.coaxial.indeflator;

  // Switching to balloon / stent / NC balloon auto-loads it coaxially onto the wire at guide tip!
  if (deviceId === 'balloon' || deviceId === 'stent' || deviceId === 'nc_balloon') {
    if (!target.inserted) {
      const wire = devices.wire;
      const guide = devices.guide;
      devices[deviceId] = {
        ...target,
        inserted: true,
        insertionMm: Math.min(guide.insertionMm, wire.insertionMm),
        pathNodeIds: [...wire.pathNodeIds],
      };
    }
    if (indef.pressureAtm < 0.5) {
      indef = {
        ...indef,
        connectedDevice: deviceId,
        targetAtm: 0,
        inflatedDiameterMm: devices[deviceId].outerDiameterMm,
        dogBoning: 0,
        ruptured: false,
      };
    }
  }

  return {
    ...state,
    coaxial: {
      ...state.coaxial,
      activeDevice: deviceId,
      devices,
      indeflator: indef,
    },
  };
}

export function rotateActivePciTorque(
  state: CardiacSimulationState,
  graph: CoronaryGraph,
  deltaDeg: number,
): CardiacSimulationState {
  const activeId = state.coaxial.activeDevice;
  const dev = state.coaxial.devices[activeId];
  const nextTorque = normalizeAngleDeg(dev.torqueDeg + deltaDeg);
  const nextCoaxial: PciCoaxialState = {
    ...state.coaxial,
    devices: {
      ...state.coaxial.devices,
      [activeId]: {
        ...dev,
        torqueDeg: nextTorque,
      },
    },
  };
  const proj = projectDevicesOntoLiveKinematics(
    nextCoaxial,
    graph,
    state.kinematics,
    state.kinematics.wallContacts,
    false,
  );
  return {
    ...state,
    coaxial: proj.coaxial,
  };
}

export function setIndeflatorTargetAtm(
  state: CardiacSimulationState,
  targetAtm: number,
): CardiacSimulationState {
  const clamped = clamp(targetAtm, 0, 22);
  let connected = state.coaxial.indeflator.connectedDevice;
  const active = state.coaxial.activeDevice;
  if (!connected && (active === 'balloon' || active === 'stent' || active === 'nc_balloon')) {
    connected = active;
  }
  return {
    ...state,
    coaxial: {
      ...state.coaxial,
      indeflator: {
        ...state.coaxial.indeflator,
        connectedDevice: connected,
        targetAtm: clamped,
      },
    },
  };
}

export function administerCoronaryDrug(
  state: CardiacSimulationState,
  drug: 'ntg' | 'adenosine',
): {
  state: CardiacSimulationState;
  event: Omit<CardiacWarning, 'id' | 'timestampSec'>;
} {
  if (drug === 'ntg') {
    const event: Omit<CardiacWarning, 'id' | 'timestampSec'> = {
      severity: 'info',
      code: 'IC_NTG',
      message: 'IC Nitroglycerin 200 mcg given — vasodilating epicardial spasm.',
    };
    const nextComps: CoronaryComplicationsState = {
      ...state.complications,
      vasospasm: {
        ...state.complications.vasospasm,
        ntgActiveSec: 8.5,
        ntgDosesMcg: state.complications.vasospasm.ntgDosesMcg + 200,
      },
    };
    return {
      event,
      state: {
        ...state,
        complications: nextComps,
        metrics: {
          ...state.metrics,
          warnings: appendWarningDeduplicated(
            state.metrics.warnings,
            state.metrics.procedureElapsedSec,
            event,
          ),
        },
      },
    };
  }

  // IC Adenosine: activates maximal hyperemia (FFR) AND microvascular rescue (No-Reflow)
  const event: Omit<CardiacWarning, 'id' | 'timestampSec'> = {
    severity: 'info',
    code: 'IC_ADENOSINE',
    message: state.complications.noReflow.active
      ? 'IC Adenosine 200 mcg given — reversing microvascular no-reflow.'
      : 'IC Adenosine 200 mcg given — maximal hyperemia active for live FFR.',
  };
  const nextComps: CoronaryComplicationsState = {
    ...state.complications,
    noReflow: {
      ...state.complications.noReflow,
      adenosineActiveSec: 10.5,
    },
  };
  const physMeasured = state.metrics.physiologyAssessed || state.hemo.pressureWireDistal;
  return {
    event,
    state: {
      ...state,
      hemo: {
        ...state.hemo,
        hyperemiaActiveSec: 12.0,
      },
      complications: nextComps,
      metrics: {
        ...state.metrics,
        physiologyAssessed: physMeasured,
        finalFfr: state.hemo.ffrValue,
        finalIfr: state.hemo.ifrValue,
        warnings: appendWarningDeduplicated(
          state.metrics.warnings,
          state.metrics.procedureElapsedSec,
          event,
        ),
      },
    },
  };
}

export function equalizePressureWire(
  state: CardiacSimulationState,
): CardiacSimulationState {
  const ev: Omit<CardiacWarning, 'id' | 'timestampSec'> = {
    severity: 'info',
    code: 'WIRE_EQUALIZED',
    message: state.hemo.pressureWireDistal
      ? `Pressure wire equalized — live iFR ${state.hemo.ifrValue.toFixed(2)}, Pd/Pa ${state.hemo.pdPaResting.toFixed(2)}.`
      : 'Pressure wire equalized (Pd = Ao at ostium). Advance wire distal to measure iFR/FFR.',
  };
  return {
    ...state,
    hemo: {
      ...state.hemo,
      wireEqualized: true,
    },
    metrics: {
      ...state.metrics,
      physiologyAssessed: state.metrics.physiologyAssessed || state.hemo.pressureWireDistal,
      finalIfr: state.hemo.ifrValue,
      finalFfr: state.hemo.ffrValue,
      warnings: appendWarningDeduplicated(
        state.metrics.warnings,
        state.metrics.procedureElapsedSec,
        ev,
      ),
    },
  };
}

export function deferPciWithOmt(
  state: CardiacSimulationState,
): CardiacSimulationState {
  const nonIschemic =
    !state.lesion.stented &&
    (state.hemo.ffrValue > 0.80 || state.hemo.ifrValue > 0.89);

  const ev: Omit<CardiacWarning, 'id' | 'timestampSec'> = nonIschemic
    ? {
        severity: 'info',
        code: 'PCI_DEFERRED_OMT',
        message: `PCI deferred for Optimal Medical Therapy (FFR ${state.hemo.ffrValue.toFixed(2)} > 0.80, iFR ${state.hemo.ifrValue.toFixed(2)} > 0.89).`,
      }
    : {
        severity: 'warning',
        code: 'DEFER_NOT_INDICATED',
        message: 'Deferral is contraindicated for hemodynamically significant or occluded lesions (FFR <= 0.80).',
      };

  return {
    ...state,
    metrics: {
      ...state.metrics,
      physiologyAssessed: true,
      deferredPciAppropriately: nonIschemic,
      finalFfr: state.hemo.ffrValue,
      finalIfr: state.hemo.ifrValue,
      warnings: appendWarningDeduplicated(
        state.metrics.warnings,
        state.metrics.procedureElapsedSec,
        ev,
      ),
    },
  };
}

export function triggerCardiacComplicationDrill(
  state: CardiacSimulationState,
  kind: 'damping' | 'vasospasm' | 'no_reflow' | 'perforation',
): CardiacSimulationState {
  if (kind === 'damping') {
    const guide = state.coaxial.devices.guide;
    const ostialDelta = Math.max(0, 10.4 - state.coaxial.guideSeating.ostialDepthMm);
    const ev: Omit<CardiacWarning, 'id' | 'timestampSec'> = {
      severity: 'critical',
      code: 'OSTIAL_VENTRICULARIZATION',
      message: 'VENTRICULARIZED Ao WAVEFORM — Deep-seated guide! Pull 6F Guide back 3–4 mm immediately.',
    };
    return {
      ...state,
      coaxial: {
        ...state.coaxial,
        activeDevice: 'guide',
        devices: {
          ...state.coaxial.devices,
          guide: {
            ...guide,
            insertionMm: guide.insertionMm + ostialDelta,
          },
        },
        guideSeating: {
          ...state.coaxial.guideSeating,
          status: 'ventricularized',
          ostialDepthMm: 10.4,
        },
      },
      hemo: {
        ...state.hemo,
        pressureStatus: 'ventricularized',
        systolicAo: 96,
        diastolicAo: 18,
        meanAo: 44,
      },
      metrics: {
        ...state.metrics,
        warnings: appendWarningDeduplicated(
          state.metrics.warnings,
          state.metrics.procedureElapsedSec,
          ev,
        ),
      },
    };
  }

  if (kind === 'vasospasm') {
    const affected =
      state.lesion.coveredNodeIds.length > 0
        ? state.lesion.coveredNodeIds
        : [state.lesion.anchorNodeId];
    const ev: Omit<CardiacWarning, 'id' | 'timestampSec'> = {
      severity: 'warning',
      code: 'CORONARY_VASOSPASM',
      message: 'CORONARY VASOSPASM — Severe luminal constriction. Administer IC Nitroglycerin (N)!',
    };
    return {
      ...state,
      complications: {
        ...state.complications,
        vasospasm: {
          ...state.complications.vasospasm,
          active: true,
          severity: 0.54,
          segmentName: 'Target Epicardial Segment',
          affectedNodeIds: affected,
          ntgActiveSec: 0,
        },
      },
      metrics: {
        ...state.metrics,
        warnings: appendWarningDeduplicated(
          state.metrics.warnings,
          state.metrics.procedureElapsedSec,
          ev,
        ),
      },
    };
  }

  if (kind === 'no_reflow') {
    const ev: Omit<CardiacWarning, 'id' | 'timestampSec'> = {
      severity: 'critical',
      code: 'STEMI_NO_REFLOW',
      message: 'ACUTE NO-REFLOW (TIMI 1) — Microvascular obstruction! Administer IC Adenosine (F)!',
    };
    return {
      ...state,
      complications: {
        ...state.complications,
        noReflow: {
          active: true,
          severity: 0.78,
          adenosineActiveSec: 0,
        },
      },
      metrics: {
        ...state.metrics,
        warnings: appendWarningDeduplicated(
          state.metrics.warnings,
          state.metrics.procedureElapsedSec,
          ev,
        ),
      },
    };
  }

  // Ellis III Coronary Perforation + Tamponade
  const anchorPos =
    state.coaxial.devices.wire.tipPosition ?? { x: 0, y: 0, z: 0 };
  const ev: Omit<CardiacWarning, 'id' | 'timestampSec'> = {
    severity: 'critical',
    code: 'ELLIS_III_PERFORATION',
    message: 'ELLIS III CORONARY PERFORATION — Inflate Balloon across rent at 4–6 ATM to tamponade!',
  };
  return {
    ...state,
    complications: {
      ...state.complications,
      perforation: {
        active: true,
        sealed: false,
        ellisGrade: 3,
        position: { ...anchorPos },
        nodeId: state.lesion.anchorNodeId,
        segmentName: 'Culprit Lesion Segment',
        extravasationMl: 18,
        plumeIntensity: 1.0,
        tamponadeProgress: 0,
        hypotensionDeltaMmHg: 20,
      },
    },
    metrics: {
      ...state.metrics,
      warnings: appendWarningDeduplicated(
        state.metrics.warnings,
        state.metrics.procedureElapsedSec,
        ev,
      ),
    },
  };
}

export function captureCardiacRoadmap(
  state: CardiacSimulationState,
  graph: CoronaryGraph,
): CardiacSimulationState {
  return {
    ...state,
    contrast: captureDynamicRoadmapMask(state.contrast, graph),
  };
}

export function triggerOctContrastFlush(
  state: CardiacSimulationState,
): CardiacSimulationState {
  return {
    ...state,
    contrast: {
      ...state.contrast,
      octFlushActiveSec: 3.5,
    },
  };
}

// ----------------------------------------------------------------------------
// Proctor 5-Step Curriculum & ACC/SCAI Proficiency Score (Single Source of Truth)
// ----------------------------------------------------------------------------

export function buildCardiacProctorSteps(
  state: CardiacSimulationState,
  cardiacCase: CardiacCase,
): CardiacProctorStep[] {
  const s1Done =
    state.metrics.cineRunsCount >= 1 &&
    state.coaxial.guideSeating.status === 'coaxial';
  const s2Done =
    state.hemo.pressureWireDistal &&
    (cardiacCase.shouldDeferPci
      ? state.metrics.physiologyAssessed
      : true);
  const s3Done = cardiacCase.shouldDeferPci
    ? state.metrics.deferredPciAppropriately
    : state.lesion.stented;
  const s4Done = cardiacCase.shouldDeferPci
    ? state.metrics.deferredPciAppropriately
    : state.lesion.stented &&
      state.lesion.stentExpansionPct >= 88 &&
      (state.lesion.calcificationArcDeg < 180 || state.lesion.calciumFractured);
  const s5Done = state.metrics.finalCinePerformed && s4Done;

  const raw: Array<{ id: string; title: string; detail: string; done: boolean }> =
    cardiacCase.shouldDeferPci
      ? [
          {
            id: 'engage_cine',
            title: 'Engage & Cine',
            detail: `Confirm coaxial ${cardiacCase.recommendedGuide} engagement & record baseline cine (X).`,
            done: s1Done,
          },
          {
            id: 'wire_phys',
            title: 'Wire & Measure FFR',
            detail: 'Advance 0.014″ wire distal to lesion, Equalize (E), and administer IC Adenosine (F).',
            done: s2Done,
          },
          {
            id: 'defer_omt',
            title: 'Clinical Decision',
            detail: 'FFR > 0.80 / iFR > 0.89 — select Defer PCI (OMT) rather than unnecessary stenting.',
            done: s3Done,
          },
          {
            id: 'verify_safe',
            title: 'Verify Physiology',
            detail: 'Confirm stable hemodynamics and zero vessel trauma.',
            done: s4Done,
          },
          {
            id: 'final_cine',
            title: 'Final Cine',
            detail: 'Perform final documentation cine (X) and finish case.',
            done: s5Done,
          },
        ]
      : [
          {
            id: 'engage_cine',
            title: 'Engage & Cine',
            detail: `Verify coaxial ${cardiacCase.recommendedGuide} & record baseline angiogram (X).`,
            done: s1Done,
          },
          {
            id: 'wire_cross',
            title: 'Wire Across Lesion',
            detail: `Steer 0.014″ wire (W/A/D) across ${cardiacCase.targetVesselLabel} lesion to distal landing zone.`,
            done: s2Done,
          },
          {
            id: 'predil_stent',
            title: 'Pre-Dil & Deploy DES',
            detail: `Pre-dilate (3) then position ${cardiacCase.recommendedStentLabel} (4) and inflate to 12 ATM.`,
            done: s3Done,
          },
          {
            id: 'optimize',
            title:
              state.lesion.calcificationArcDeg >= 180
                ? 'NC Calcium Fracture'
                : 'Optimize & Verify',
            detail:
              state.lesion.calcificationArcDeg >= 180
                ? 'Inflate NC Balloon (5) >= 15.5 ATM to crack 270° calcium & expand stent >= 95%.'
                : 'Verify stent expansion >= 90% on StentBoost/IVUS and TIMI 3 flow.',
            done: s4Done,
          },
          {
            id: 'final_cine',
            title: 'Final Cine',
            detail: 'Confirm TIMI 3 reperfusion & ST resolution on final cine (X).',
            done: s5Done,
          },
        ];

  let foundActive = false;
  return raw.map((step) => {
    const active = !step.done && !foundActive;
    if (active) foundActive = true;
    return {
      id: step.id,
      title: step.title,
      detail: step.detail,
      completed: step.done,
      active,
    };
  });
}

export function computeCardiacScoreInternal(
  state: CardiacSimulationState,
  cardiacCase: CardiacCase,
): CardiacScoreResult {
  const isDeferCase = Boolean(cardiacCase.shouldDeferPci);
  const categories: CardiacScoreCategory[] = [];

  // 1. Reperfusion / Clinical Decision (25 pts)
  let repScore = 0;
  let repValue = `TIMI ${state.hemo.timiGrade}`;
  let repBench = isDeferCase ? 'Defer PCI (OMT)' : 'TIMI 3 + DES';
  let repPassed = false;
  if (isDeferCase) {
    if (state.metrics.deferredPciAppropriately && !state.lesion.stented) {
      repScore = 25;
      repValue = 'OMT Deferred';
      repPassed = true;
    } else if (state.lesion.stented) {
      repScore = 8;
      repValue = 'Unnecessary DES';
      repPassed = false;
    } else {
      repScore = 10;
      repValue = 'Pending Decision';
      repPassed = false;
    }
  } else {
    if (state.hemo.timiGrade === 3 && state.lesion.stented) {
      repScore = 25;
      repPassed = true;
    } else if (state.hemo.timiGrade === 3) {
      repScore = 16;
    } else if (state.hemo.timiGrade === 2) {
      repScore = 11;
    } else {
      repScore = 3;
    }
  }
  categories.push({
    label: isDeferCase ? 'Physiology Decision' : 'Reperfusion (TIMI)',
    value: repValue,
    benchmark: repBench,
    passed: repPassed,
    score: repScore,
    maxScore: 25,
  });

  // 2. Stent Expansion / Physiology Quality (20 pts)
  let optScore = 0;
  let optValue = '';
  let optBench = '';
  let optPassed = false;
  if (isDeferCase) {
    optBench = 'FFR > 0.80 measured';
    optValue = state.metrics.physiologyAssessed
      ? `FFR ${state.hemo.ffrValue.toFixed(2)} / iFR ${state.hemo.ifrValue.toFixed(2)}`
      : 'Not measured';
    if (state.metrics.physiologyAssessed && state.hemo.ffrValue > 0.80) {
      optScore = 20;
      optPassed = true;
    } else if (state.hemo.pressureWireDistal) {
      optScore = 10;
    }
  } else {
    const needsCalcCrack = cardiacCase.initialLesion.calcificationArcDeg >= 180;
    optBench = needsCalcCrack ? 'MSA >= 90% & Crack' : 'MSA >= 88%, FFR >= 0.90';
    optValue = state.lesion.stented
      ? `MSA ${Math.round(state.lesion.stentExpansionPct)}% · FFR ${state.hemo.ffrValue.toFixed(2)}`
      : 'No DES deployed';
    if (state.lesion.stented) {
      if (
        state.lesion.stentExpansionPct >= 90 &&
        (!needsCalcCrack || state.lesion.calciumFractured) &&
        state.hemo.ffrValue >= 0.90
      ) {
        optScore = 20;
        optPassed = true;
      } else if (state.lesion.stentExpansionPct >= 85) {
        optScore = 15;
        optPassed = !needsCalcCrack;
      } else {
        optScore = 9;
      }
    }
  }
  categories.push({
    label: isDeferCase ? 'Physiology Assessment' : 'Stent & Physiology',
    value: optValue,
    benchmark: optBench,
    passed: optPassed,
    score: optScore,
    maxScore: 20,
  });

  // 3. Fluoro Time (12 pts)
  const fluSec = state.metrics.fluoroTimeSec;
  const fluPassed = fluSec <= 600;
  const fluScore = fluSec <= 300 ? 12 : fluSec <= 600 ? 10 : fluSec <= 900 ? 7 : 4;
  categories.push({
    label: 'Fluoroscopy Time',
    value: `${Math.floor(fluSec / 60)}m ${Math.round(fluSec % 60)}s`,
    benchmark: '< 10m 00s',
    passed: fluPassed,
    score: fluScore,
    maxScore: 12,
  });

  // 4. Radiation Dose DAP & ALARA PSD (12 pts)
  const dap = state.metrics.dapMgyCm2;
  const psd = state.skinDose.peakSkinDoseMgy;
  const dapPassed = dap < 50000 && psd < 2000;
  const dapScore =
    dap < 25000 && psd < 1000
      ? 12
      : dap < 50000 && psd < 2000
        ? 10
        : dap < 80000
          ? 7
          : 4;
  categories.push({
    label: 'ALARA Radiation (DAP)',
    value: `${Math.round(dap)} mGy·cm²`,
    benchmark: '< 50,000 (PSD < 2 Gy)',
    passed: dapPassed,
    score: dapScore,
    maxScore: 12,
  });

  // 5. Dynamic 3× eGFR CI-AKI Contrast Stewardship (10 pts)
  const cm = state.metrics.contrastUsedMl;
  const contrastBudgetMl = getBaselinePatientVitals(cardiacCase).contrastBudgetMl;
  const warn2xMl = contrastBudgetMl * 0.67;
  const cmPassed = cm <= contrastBudgetMl;
  const cmScore =
    cm <= warn2xMl
      ? 10
      : cm <= contrastBudgetMl
        ? 8
        : cm <= contrastBudgetMl * 1.25
          ? 4
          : 1;
  categories.push({
    label: 'Contrast (3× eGFR)',
    value: `${cm.toFixed(1)} / ${contrastBudgetMl} mL`,
    benchmark: `<= ${contrastBudgetMl} mL`,
    passed: cmPassed,
    score: cmScore,
    maxScore: 10,
  });

  // 6. Complication & Vessel Safety (13 pts)
  const unresolvedCrisis =
    state.hemo.pressureStatus !== 'normal' ||
    (state.complications.perforation.active && !state.complications.perforation.sealed) ||
    state.complications.noReflow.active ||
    state.complications.vasospasm.active ||
    state.complications.ostialDissection;
  const compCount = state.metrics.complicationEvents;
  let safeScore = 13;
  if (unresolvedCrisis) safeScore -= 9;
  safeScore -= Math.min(8, compCount * 3);
  if (state.metrics.peakForceN > 1.8) safeScore -= 2;
  safeScore = clamp(safeScore, 0, 13);
  const safePassed = !unresolvedCrisis && compCount === 0;
  categories.push({
    label: 'Vessel & Safety',
    value: unresolvedCrisis
      ? 'Active Crisis'
      : compCount === 0
        ? '0 events'
        : `${compCount} rescued`,
    benchmark: '0 unresolved events',
    passed: safePassed,
    score: safeScore,
    maxScore: 13,
  });

  // 7. Final Documentation Cine (8 pts)
  const finalCineOk = state.metrics.finalCinePerformed;
  categories.push({
    label: 'Final Confirmation Cine',
    value: finalCineOk ? 'Recorded' : 'Missing',
    benchmark: 'Final cine run',
    passed: finalCineOk,
    score: finalCineOk ? 8 : 0,
    maxScore: 8,
  });

  const overallScore = clamp(
    Math.round(categories.reduce((acc, c) => acc + c.score, 0)),
    0,
    100,
  );
  const grade: CardiacScoreResult['grade'] =
    overallScore >= 94
      ? 'A+'
      : overallScore >= 86
        ? 'A'
        : overallScore >= 75
          ? 'B'
          : overallScore >= 62
            ? 'C'
            : 'D';

  let outcomeLabel: string;
  let outcomePassed: boolean;
  if (isDeferCase) {
    outcomePassed = state.metrics.deferredPciAppropriately && !state.lesion.stented;
    outcomeLabel = outcomePassed
      ? `Appropriate OMT Deferral (FFR ${state.hemo.ffrValue.toFixed(2)})`
      : state.lesion.stented
        ? 'Oculostenotic Stenting (FFR > 0.80)'
        : 'Physiology Workup Incomplete';
  } else {
    outcomePassed = state.hemo.timiGrade === 3 && state.lesion.stented && !unresolvedCrisis;
    outcomeLabel = outcomePassed
      ? `TIMI 3 — Optimal DES Result (MSA ${Math.round(state.lesion.stentExpansionPct)}%)`
      : state.hemo.timiGrade === 3
        ? 'TIMI 3 Flow (Incomplete PCI)'
        : `TIMI ${state.hemo.timiGrade} — Suboptimal Reperfusion`;
  }

  const summary = outcomePassed
    ? `${outcomeLabel} · Score ${overallScore}/100 (${grade}) · Fluoro ${Math.round(fluSec)}s · Contrast ${cm.toFixed(1)} mL.`
    : `${outcomeLabel} · Score ${overallScore}/100 (${grade}). Review benchmark deficits below.`;

  return {
    overallScore,
    grade,
    outcomeLabel,
    outcomePassed,
    summary,
    categories,
  };
}

// ----------------------------------------------------------------------------
// Main 4D Physics Stepper
// ----------------------------------------------------------------------------

function collectDeviceSegmentNodeIds(
  graph: CoronaryGraph,
  pathNodeIds: string[],
  insertionMm: number,
  lengthMm: number,
): string[] {
  const startArc = Math.max(0, insertionMm - lengthMm);
  const endArc = insertionMm;
  const segment: string[] = [];
  for (let i = 0; i < pathNodeIds.length; i++) {
    const nid = pathNodeIds[i];
    const node: CoronaryNode | undefined = graph.nodes[nid];
    if (!node) continue;
    if (node.arcLengthFromRoot >= startArc - 1.5 && node.arcLengthFromRoot <= endArc + 1.5) {
      segment.push(nid);
    }
  }
  if (segment.length >= 2) return segment;

  // Ensure at least the 2 nearest bracketing nodes along pathNodeIds around balloon center
  const centerArc = insertionMm - lengthMm * 0.5;
  let bestIdx = 0;
  let bestDiff = Infinity;
  for (let i = 0; i < pathNodeIds.length; i++) {
    const node: CoronaryNode | undefined = graph.nodes[pathNodeIds[i]];
    if (!node) continue;
    const d = Math.abs(node.arcLengthFromRoot - centerArc);
    if (d < bestDiff) {
      bestDiff = d;
      bestIdx = i;
    }
  }
  const out: string[] = [];
  if (bestIdx > 0) out.push(pathNodeIds[bestIdx - 1]);
  if (pathNodeIds[bestIdx]) out.push(pathNodeIds[bestIdx]);
  if (bestIdx + 1 < pathNodeIds.length) out.push(pathNodeIds[bestIdx + 1]);
  return out.length > 0 ? out : [graph.rootNodeId];
}

function computeBalloonLesionOverlap(
  graph: CoronaryGraph,
  dev: PciDeviceState,
  lesion: CoronaryLesionState,
  deployedStent: DeployedStentState | null,
): {
  segmentNodeIds: string[];
  overlapsLesion: boolean;
  overlapsStent: boolean;
} {
  const devLen = dev.lengthMm ?? 15;
  const devCenterArc = dev.insertionMm - devLen * 0.5;
  const segmentNodeIds = collectDeviceSegmentNodeIds(
    graph,
    dev.pathNodeIds,
    dev.insertionMm,
    devLen,
  );
  const lesionNodeSet = new Set<string>([lesion.anchorNodeId, ...lesion.coveredNodeIds]);
  let lesionOverlapCount = 0;
  for (let i = 0; i < segmentNodeIds.length; i++) {
    if (lesionNodeSet.has(segmentNodeIds[i])) lesionOverlapCount++;
  }
  const arcOverlap =
    Math.abs(devCenterArc - lesion.centerArcMm) <= lesion.lengthMm * 0.65 + devLen * 0.48;
  const overlapsLesion = lesionOverlapCount >= 1 && arcOverlap;

  let overlapsStent = false;
  if (deployedStent && deployedStent.present && deployedStent.nodeIds.length > 0) {
    const stentSet = new Set<string>(deployedStent.nodeIds);
    for (let i = 0; i < segmentNodeIds.length; i++) {
      if (stentSet.has(segmentNodeIds[i])) {
        overlapsStent = true;
        break;
      }
    }
  }
  return { segmentNodeIds, overlapsLesion, overlapsStent };
}

export function stepCardiacSimulation(
  state: CardiacSimulationState,
  cardiacCase: CardiacCase,
  inputs: CardiacInputs,
  dtSec: number,
): CardiacSimulationState {
  const dt = clamp(dtSec, 0.001, 0.08);
  const graph = cardiacCase.graph;
  const newEvents: Array<Omit<CardiacWarning, 'id' | 'timestampSec'>> = [];
  let newComplicationCount = 0;

  let coaxial: PciCoaxialState = {
    ...state.coaxial,
    devices: { ...state.coaxial.devices },
    guideSeating: { ...state.coaxial.guideSeating },
    indeflator: { ...state.coaxial.indeflator },
  };
  let lesion: CoronaryLesionState = { ...state.lesion };
  let complications: CoronaryComplicationsState = {
    vasospasm: { ...state.complications.vasospasm },
    noReflow: { ...state.complications.noReflow },
    perforation: { ...state.complications.perforation },
    ischemia: { ...state.complications.ischemia },
    ostialDissection: state.complications.ostialDissection,
  };

  // 1. Apply Torque Input to Active Device
  const activeId = coaxial.activeDevice;
  if (Math.abs(inputs.torqueDeltaDeg) > 1e-4) {
    const dev = coaxial.devices[activeId];
    coaxial.devices[activeId] = {
      ...dev,
      torqueDeg: normalizeAngleDeg(dev.torqueDeg + inputs.torqueDeltaDeg),
    };
  }

  // 2. Apply Indeflator Target Pressure Input
  if (inputs.targetPressureAtm !== null && inputs.targetPressureAtm !== undefined) {
    const connected =
      coaxial.indeflator.connectedDevice ??
      (activeId === 'balloon' || activeId === 'stent' || activeId === 'nc_balloon'
        ? activeId
        : null);
    coaxial.indeflator.connectedDevice = connected;
    coaxial.indeflator.targetAtm = clamp(inputs.targetPressureAtm, 0, 22);
  }

  // 3. Advance / Retract Active Device with Coaxial Tracking, Branch Selection & Guide Backup Physics
  const ostiumNode: CoronaryNode =
    graph.nodes[graph.targetOstiumNodeId] ?? graph.nodes[graph.rootNodeId];
  const ostiumArcMm = ostiumNode.arcLengthFromRoot;

  let tipForceN = 0.05;
  let buckling = false;
  const activeDev = coaxial.devices[activeId];

  // Auto-load balloon/stent/NC onto wire if user drives it while not yet inserted
  if (
    !activeDev.inserted &&
    inputs.advanceSpeedMmPerSec > 0.5 &&
    (activeId === 'balloon' || activeId === 'stent' || activeId === 'nc_balloon')
  ) {
    coaxial.devices[activeId] = {
      ...activeDev,
      inserted: true,
      insertionMm: Math.min(coaxial.devices.guide.insertionMm, coaxial.devices.wire.insertionMm),
      pathNodeIds: [...coaxial.devices.wire.pathNodeIds],
    };
    if (coaxial.indeflator.pressureAtm < 0.5) {
      coaxial.indeflator.connectedDevice = activeId;
    }
  }

  const devNow = coaxial.devices[activeId];
  const inflatedAnchorLock =
    coaxial.indeflator.pressureAtm > 1.5 &&
    coaxial.indeflator.connectedDevice === activeId;

  if (Math.abs(inputs.advanceSpeedMmPerSec) > 0.05 && devNow.inserted) {
    if (inflatedAnchorLock) {
      tipForceN = 1.45;
      buckling = true;
      newEvents.push({
        severity: 'warning',
        code: 'BALLOON_INFLATED_LOCK',
        message: 'Deflate Indeflator to 0 ATM before moving the balloon or stent catheter!',
      });
    } else {
      const requestedDelta = clamp(inputs.advanceSpeedMmPerSec, -25, 25) * dt;
      let nextPath = [...devNow.pathNodeIds];
      let nextInsert = devNow.insertionMm + requestedDelta;

      if (activeId === 'guide') {
        const gBounds = getGuideInsertionBounds(graph);
        nextInsert = clamp(nextInsert, gBounds.minArcMm, gBounds.maxArcMm);
        const ostialDepth = nextInsert - gBounds.ostiumArcMm;
        const prevStatus = coaxial.guideSeating.status;
        const nextStatus = classifyGuideSeating(ostialDepth, false);
        coaxial.guideSeating = {
          ...coaxial.guideSeating,
          ostialDepthMm: Number(ostialDepth.toFixed(2)),
          status: nextStatus,
        };
        if (nextStatus === 'damped' && prevStatus === 'coaxial') {
          newEvents.push({
            severity: 'warning',
            code: 'OSTIAL_DAMPING',
            message: 'Pressure damping detected (Ao 74/56) — pull 6F Guide back 2 mm for coaxial seating.',
          });
        } else if (nextStatus === 'ventricularized' && prevStatus !== 'ventricularized') {
          newEvents.push({
            severity: 'critical',
            code: 'OSTIAL_VENTRICULARIZATION',
            message: 'VENTRICULARIZED Ao WAVEFORM (96/18) — Pull 6F Guide back immediately before injecting!',
          });
        } else if (
          nextStatus === 'coaxial' &&
          (prevStatus === 'damped' || prevStatus === 'ventricularized')
        ) {
          newEvents.push({
            severity: 'info',
            code: 'GUIDE_COAXIAL_RESTORED',
            message: 'Coaxial guide seating restored — normal Ao pressure & dicrotic notch returned.',
          });
        }
        tipForceN = ostialDepth > 7.5 ? 0.55 + (ostialDepth - 7.5) * 0.14 : 0.14;
      } else if (activeId === 'wire') {
        const minWireArc = Math.max(0, coaxial.devices.guide.insertionMm - 4);
        // Extend wire path dynamically across coronary bifurcations using live 3D J-tip torque!
        while (nextInsert > (graph.nodes[nextPath[nextPath.length - 1]]?.arcLengthFromRoot ?? 0) - 2) {
          const lastId = nextPath[nextPath.length - 1];
          const lastNode: CoronaryNode | undefined = graph.nodes[lastId];
          if (!lastNode || lastNode.childrenIds.length === 0) break;
          if (lastNode.childrenIds.length === 1) {
            nextPath.push(lastNode.childrenIds[0]);
          } else {
            const sel = selectCoronaryBifurcationChild(
              graph,
              lastId,
              devNow.distalTorqueDeg,
              state.kinematics.livePositions,
            );
            if (nextPath.includes(sel.selectedId)) break;
            nextPath.push(sel.selectedId);
          }
        }
        // Trim unused tail when retracting past bifurcations so operator can re-torque into a different branch!
        while (
          requestedDelta < 0 &&
          nextPath.length > 2 &&
          (graph.nodes[nextPath[nextPath.length - 2]]?.arcLengthFromRoot ?? 0) > nextInsert + 3.0
        ) {
          nextPath.pop();
        }
        const maxWireArc =
          (graph.nodes[nextPath[nextPath.length - 1]]?.arcLengthFromRoot ?? nextInsert) - 1.5;

        // Crossing resistance inside tight / calcific / totally occluded lesions
        const distToLesion = Math.abs(devNow.insertionMm - lesion.centerArcMm);
        const insideLesion = distToLesion <= lesion.lengthMm * 0.55;
        let resistance = 0.08 + (devNow.jTipWallContact ?? 0) * 0.25;
        if (insideLesion && requestedDelta > 0) {
          const stenFrac = lesion.percentDiameterStenosis / 100;
          const ctoCapBonus = cardiacCase.lesionAnnotation?.jCto ? 0.16 : 0;
          resistance += stenFrac * 0.42 + (lesion.calcificationArcDeg >= 180 ? 0.22 : 0) + ctoCapBonus;
          // Modulate advancement smoothly through tight/CTO cap without blocking clinical crossing
          const crossingSpeedFactor = clamp(1 - stenFrac * 0.42, 0.45, 1.0);
          nextInsert = devNow.insertionMm + requestedDelta * crossingSpeedFactor;
        }
        if (nextInsert > maxWireArc) {
          nextInsert = maxWireArc;
          resistance += 0.72;
          buckling = true;
        }
        nextInsert = clamp(nextInsert, minWireArc, Math.max(minWireArc, maxWireArc));
        tipForceN = resistance;
      } else {
        // Balloon, DES Stent, or NC Balloon tracking coaxially along the 0.014" wire
        const wire = coaxial.devices.wire;
        nextPath = [...wire.pathNodeIds];
        const minArc = Math.max(0, coaxial.devices.guide.insertionMm - 2);
        const maxWireRailArc = Math.max(minArc, wire.insertionMm - 3.5);

        const distToLesion = Math.abs(devNow.insertionMm - lesion.centerArcMm);
        const crossingLesion = distToLesion <= lesion.lengthMm * 0.6;
        let resistance = 0.14;
        if (crossingLesion && requestedDelta > 0 && lesion.percentDiameterStenosis > 65) {
          resistance +=
            (lesion.percentDiameterStenosis / 100) * 0.58 +
            (lesion.calcificationArcDeg >= 180 && !lesion.preDilated ? 0.55 : 0);
          // Guide kick-out physics (Ikari 2005) when pushing un-predilated stent forcefully against low-backup guide!
          if (
            activeId === 'stent' &&
            !lesion.preDilated &&
            lesion.calcificationArcDeg >= 180 &&
            resistance > coaxial.guideSeating.backupSupportN * 0.95 &&
            inputs.advanceSpeedMmPerSec > 16
          ) {
            coaxial.guideSeating.status = 'kicked_out';
            coaxial.guideSeating.ostialDepthMm = -2.2;
            coaxial.devices.guide = {
              ...coaxial.devices.guide,
              insertionMm: Math.max(0, ostiumArcMm - 2.2),
            };
            newEvents.push({
              severity: 'warning',
              code: 'GUIDE_KICK_OUT',
              message: `${coaxial.devices.guide.modelName} kicked out against calcific lesion! Pre-dilate first or re-engage guide.`,
            });
          }
        }
        if (nextInsert > maxWireRailArc && requestedDelta > 0) {
          nextInsert = maxWireRailArc;
          resistance += 0.55;
          buckling = true;
          newEvents.push({
            severity: 'warning',
            code: 'WIRE_RAIL_LIMIT',
            message: 'Advance 0.014″ wire farther distally before advancing balloon/stent.',
          });
        }
        nextInsert = clamp(nextInsert, minArc, maxWireRailArc);
        tipForceN = resistance;
      }

      coaxial.devices[activeId] = {
        ...devNow,
        insertionMm: nextInsert,
        pathNodeIds: nextPath,
        tipForceN: Number(tipForceN.toFixed(2)),
        buckling,
      };
    }
  } else {
    coaxial.devices[activeId] = {
      ...devNow,
      tipForceN: Number((devNow.tipForceN * Math.exp(-dt * 5)).toFixed(2)),
      buckling: false,
    };
  }

  // Keep non-active balloons/stents synced to wire path prefix if they are inserted
  const wireNow = coaxial.devices.wire;
  (['balloon', 'stent', 'nc_balloon'] as const).forEach((dId) => {
    const d = coaxial.devices[dId];
    if (d.inserted && dId !== activeId) {
      coaxial.devices[dId] = {
        ...d,
        pathNodeIds: [...wireNow.pathNodeIds],
        insertionMm: Math.min(d.insertionMm, Math.max(0, wireNow.insertionMm - 2.5)),
      };
    }
  });

  // 4. Indeflator Pressure Ramp, Balloon Compliance, Fujino Dog-Boning, Calcium Fracture & Stent Deployment
  const indef = coaxial.indeflator;
  const connId = indef.connectedDevice;
  const connDev = connId ? coaxial.devices[connId] : null;
  const rampRate = indef.targetAtm >= indef.pressureAtm ? 11.5 : 18.0;
  const deltaP = indef.targetAtm - indef.pressureAtm;
  const nextAtm =
    Math.abs(deltaP) <= rampRate * dt
      ? indef.targetAtm
      : indef.pressureAtm + Math.sign(deltaP) * rampRate * dt;
  indef.pressureAtm = Number(clamp(nextAtm, 0, 22).toFixed(2));

  if (connDev && connDev.inserted) {
    const freeDiamMm = computeFreeBalloonDiameterMm(connDev, indef.pressureAtm);
    const devLen = connDev.lengthMm ?? 15;
    const devCenterArc = connDev.insertionMm - devLen * 0.5;
    const overlap = computeBalloonLesionOverlap(
      graph,
      connDev,
      lesion,
      coaxial.deployedStent,
    );
    const acrossLesion = overlap.overlapsLesion;

    // Warn cleanly if operator attempts to deploy stent off-lesion (e.g. inside a side branch!)
    if (
      connDev.id === 'stent' &&
      indef.pressureAtm >= 9.0 &&
      !acrossLesion &&
      !lesion.stented
    ) {
      newEvents.push({
        severity: 'warning',
        code: 'STENT_OFF_LESION',
        message: 'Position stent across target lesion before inflating.',
      });
    }

    let dogBoning = 0;
    const severeUnfracturedCalcium =
      lesion.calcificationArcDeg >= 180 && !lesion.calciumFractured;
    const crackPressureAtm = 15.5;

    if (acrossLesion && indef.pressureAtm >= 3.0) {
      if (severeUnfracturedCalcium) {
        if (connDev.id === 'nc_balloon' && indef.pressureAtm >= crackPressureAtm) {
          // CALCIUM FRACTURE! Audible/visual snap -> dog-boning resolves immediately!
          lesion.calciumFractured = true;
          dogBoning = 0;
          newEvents.push({
            severity: 'info',
            code: 'CALCIUM_FRACTURED',
            message: `270° calcific ring fractured at ${indef.pressureAtm.toFixed(1)} ATM with NC Balloon — uniform full stent expansion achieved!`,
          });
        } else {
          // Visible Fujino hourglass calcific dog-boning!
          dogBoning = clamp(
            0.35 + (indef.pressureAtm / crackPressureAtm) * 0.45,
            0.35,
            0.84,
          );
          if (indef.pressureAtm >= 10 && connDev.id !== 'nc_balloon') {
            newEvents.push({
              severity: 'warning',
              code: 'CALCIFIC_DOG_BONING',
              message: 'Calcific hourglass dog-boning! Use NC Balloon >= 15.5 ATM to fracture 270° calcium.',
            });
          }
        }
      }

      // Apply therapeutic lumen / stent gain based on connected device
      if (connDev.id === 'balloon' && indef.pressureAtm >= 6.0) {
        lesion.preDilated = true;
        // Plain balloon (POBA) leaves ~32% elastic recoil (and calcific waist if uncracked)
        const targetSten =
          lesion.calcificationArcDeg >= 180 && !lesion.calciumFractured
            ? 46
            : Math.max(28, lesion.initialStenosisPct * 0.42);
        if (lesion.percentDiameterStenosis > targetSten) {
          lesion.percentDiameterStenosis = Number(
            Math.max(targetSten, lesion.percentDiameterStenosis - dt * 65).toFixed(1),
          );
        }
      } else if (connDev.id === 'stent' && indef.pressureAtm >= 9.0) {
        const alreadyStented = lesion.stented;
        lesion.stented = true;

        const targetExpPct =
          lesion.calcificationArcDeg >= 180 && !lesion.calciumFractured
            ? 74.0 // Classic calcific stent under-expansion (~74% MSA) until NC fracture!
            : clamp(
                88.0 + (indef.pressureAtm - 9.0) * 1.9,
                88.0,
                96.5,
              );

        const nextExp = Math.max(lesion.stentExpansionPct, targetExpPct);
        const nextMalapp =
          lesion.calcificationArcDeg >= 180 && !lesion.calciumFractured
            ? 0.34
            : clamp(0.11 - (nextExp - 86) * 0.009, 0.02, 0.14);

        lesion.stentExpansionPct = Number(nextExp.toFixed(1));
        lesion.stentMalappositionMm = Number(nextMalapp.toFixed(3));
        const targetResidualSten =
          lesion.calcificationArcDeg >= 180 && !lesion.calciumFractured
            ? 28.0
            : clamp(100 - nextExp, 5.0, 18.0);
        lesion.percentDiameterStenosis = Number(
          Math.min(lesion.percentDiameterStenosis, targetResidualSten).toFixed(1),
        );

        // Anchor deployed stent strictly onto the ACTUAL tracked path segment directly
        // beneath the stent delivery balloon (ZERO visual detachment from delivery balloon!)
        const stentNodeIds =
          alreadyStented && coaxial.deployedStent && coaxial.deployedStent.nodeIds.length >= 2
            ? coaxial.deployedStent.nodeIds
            : overlap.segmentNodeIds;
        const stentCurvePts: Vec3[] = stentNodeIds.map((nid) =>
          getLiveNodePosition(graph, nid, state.kinematics.livePositions),
        );
        coaxial.deployedStent = {
          present: true,
          modelName: connDev.modelName,
          centerArcMm: alreadyStented && coaxial.deployedStent ? coaxial.deployedStent.centerArcMm : devCenterArc,
          nodeIds: stentNodeIds,
          nominalDiameterMm: connDev.nominalDiameterMm ?? lesion.referenceDiameterMm,
          lengthMm: connDev.lengthMm ?? 22,
          currentDiameterMm: Number(
            ((connDev.nominalDiameterMm ?? lesion.referenceDiameterMm) * (nextExp / 100)).toFixed(2),
          ),
          expansionPct: lesion.stentExpansionPct,
          malappositionMm: lesion.stentMalappositionMm,
          calciumFractured: lesion.calciumFractured,
          curvePoints: stentCurvePts,
        };

        if (!alreadyStented) {
          newEvents.push({
            severity: 'info',
            code: 'DES_DEPLOYED',
            message:
              lesion.calcificationArcDeg >= 180 && !lesion.calciumFractured
                ? `DES deployed (under-expanded ${Math.round(nextExp)}% in 270° calcium) — perform NC post-dil >= 15.5 ATM!`
                : `DES deployed cleanly (${Math.round(nextExp)}% expansion) across ${cardiacCase.targetVesselLabel}.`,
          });
        }
      } else if (connDev.id === 'nc_balloon' && indef.pressureAtm >= 10.0) {
        lesion.postDilated = true;
        if (lesion.calciumFractured || lesion.calcificationArcDeg < 180) {
          const targetExp = clamp(
            94.0 + Math.max(0, indef.pressureAtm - 14.0) * 1.25,
            94.0,
            99.5,
          );
          if (lesion.stented) {
            lesion.stentExpansionPct = Number(
              Math.max(lesion.stentExpansionPct, targetExp).toFixed(1),
            );
            lesion.stentMalappositionMm = Number(
              Math.min(
                lesion.stentMalappositionMm || 0.34,
                clamp(0.035 - Math.max(0, indef.pressureAtm - 15.5) * 0.006, 0.015, 0.035),
              ).toFixed(3),
            );
            lesion.percentDiameterStenosis = Number(
              Math.min(lesion.percentDiameterStenosis, clamp(100 - lesion.stentExpansionPct, 4, 9)).toFixed(1),
            );
            if (coaxial.deployedStent) {
              coaxial.deployedStent = {
                ...coaxial.deployedStent,
                expansionPct: lesion.stentExpansionPct,
                malappositionMm: lesion.stentMalappositionMm,
                calciumFractured: lesion.calciumFractured,
                currentDiameterMm: Number(
                  (coaxial.deployedStent.nominalDiameterMm * (lesion.stentExpansionPct / 100)).toFixed(2),
                ),
              };
            }
          } else {
            // Pre-dil NC fracture before stenting
            lesion.preDilated = true;
            lesion.percentDiameterStenosis = Number(
              Math.min(lesion.percentDiameterStenosis, 34).toFixed(1),
            );
          }
        }
      }

      // STEMI No-Reflow Risk on Aggressive High-Pressure (>15.5 ATM) Thrombotic Post-Dil
      if (
        lesion.thrombusBurden >= 0.7 &&
        indef.pressureAtm > 15.5 &&
        !complications.noReflow.active &&
        complications.noReflow.adenosineActiveSec <= 0
      ) {
        complications.noReflow = {
          active: true,
          severity: 0.75,
          adenosineActiveSec: 0,
        };
        newComplicationCount++;
        newEvents.push({
          severity: 'critical',
          code: 'STEMI_NO_REFLOW',
          message: 'ACUTE NO-REFLOW (TIMI 1) after high-pressure thrombotic inflation! Administer IC Adenosine (F)!',
        });
      }

      // Ellis III Perforation Risk on Over-RBP (+2 ATM) or >1.32x RVD Oversizing
      const rbp = connDev.rbpAtm ?? 18;
      if (
        (indef.pressureAtm > rbp + 2.0 || freeDiamMm > lesion.referenceDiameterMm * 1.32) &&
        !complications.perforation.active &&
        !complications.perforation.sealed
      ) {
        indef.ruptured = indef.pressureAtm > rbp + 2.2;
        complications.perforation = {
          active: true,
          sealed: false,
          ellisGrade: 3,
          position: getLiveNodePosition(graph, lesion.anchorNodeId, state.kinematics.livePositions),
          nodeId: lesion.anchorNodeId,
          segmentName: graph.nodes[lesion.anchorNodeId]?.segmentName ?? 'Lesion Segment',
          extravasationMl: 12,
          plumeIntensity: 1.0,
          tamponadeProgress: 0,
          hypotensionDeltaMmHg: 14,
        };
        newComplicationCount++;
        newEvents.push({
          severity: 'critical',
          code: 'ELLIS_III_PERFORATION',
          message: 'ELLIS III CORONARY PERFORATION! Inflate balloon across rent at 4–6 ATM to tamponade!',
        });
      }
    }

    indef.inflatedDiameterMm = Number(freeDiamMm.toFixed(2));
    indef.dogBoning = Number(dogBoning.toFixed(2));

    // Prolonged Balloon Ischemia Timer (> 16 s continuous occlusion)
    if (indef.pressureAtm >= 3.0) {
      indef.inflationDurationSec = Number((indef.inflationDurationSec + dt).toFixed(2));
      if (indef.inflationDurationSec > 16.0) {
        complications.ischemia.active = true;
        complications.ischemia.balloonIschemiaSec += dt;
        complications.ischemia.stSurgeMm = Number(
          clamp(complications.ischemia.stSurgeMm + dt * 0.28, 0, 3.6).toFixed(2),
        );
        newEvents.push({
          severity: 'warning',
          code: 'PROLONGED_ISCHEMIA',
          message: 'Prolonged balloon occlusion (>16 s) causing ST elevation & arrhythmias — deflate to 0 ATM!',
        });
      }
    } else {
      indef.inflationDurationSec = 0;
      complications.ischemia.stSurgeMm = Number(
        Math.max(0, complications.ischemia.stSurgeMm - dt * 0.75).toFixed(2),
      );
      if (complications.ischemia.stSurgeMm <= 0.05) {
        complications.ischemia.active = false;
      }
    }
  } else {
    indef.inflatedDiameterMm = 0.85;
    indef.dogBoning = 0;
    indef.inflationDurationSec = 0;
  }

  // 5. Update Complication Recovery ODEs (Vasospasm/NTG, No-Reflow/Adenosine, Perforation/Tamponade)
  // 5a. Vasospasm + IC Nitroglycerin rescue
  if (complications.vasospasm.ntgActiveSec > 0) {
    complications.vasospasm.ntgActiveSec = Math.max(
      0,
      complications.vasospasm.ntgActiveSec - dt,
    );
    if (complications.vasospasm.active) {
      complications.vasospasm.severity = Math.max(
        0,
        complications.vasospasm.severity - dt * 0.16,
      );
      if (complications.vasospasm.severity <= 0.02) {
        complications.vasospasm.active = false;
        complications.vasospasm.severity = 0;
        newEvents.push({
          severity: 'info',
          code: 'VASOSPASM_RESOLVED',
          message: 'Coronary vasospasm fully resolved following IC Nitroglycerin.',
        });
      }
    }
  }

  // 5b. No-Reflow + IC Adenosine rescue
  if (complications.noReflow.adenosineActiveSec > 0) {
    complications.noReflow.adenosineActiveSec = Math.max(
      0,
      complications.noReflow.adenosineActiveSec - dt,
    );
    if (complications.noReflow.active) {
      complications.noReflow.severity = Math.max(
        0,
        complications.noReflow.severity - dt * 0.17,
      );
      if (complications.noReflow.severity <= 0.02) {
        complications.noReflow.active = false;
        complications.noReflow.severity = 0;
        newEvents.push({
          severity: 'info',
          code: 'NO_REFLOW_RESOLVED',
          message: 'Microvascular no-reflow reversed with IC Adenosine — TIMI 3 flow restored!',
        });
      }
    }
  }

  // 5c. Ellis III Perforation + Low-Pressure (3.5–7.5 ATM) Balloon Tamponade Rescue
  if (complications.perforation.active && !complications.perforation.sealed) {
    const perfNodeId = complications.perforation.nodeId ?? lesion.anchorNodeId;
    const perfArc = graph.nodes[perfNodeId]?.arcLengthFromRoot ?? lesion.centerArcMm;
    const perfPos = getLiveNodePosition(graph, perfNodeId, state.kinematics.livePositions);
    complications.perforation.position = perfPos;

    const tamponadeBalloonOk =
      connDev !== null &&
      connDev.inserted &&
      connDev.pathNodeIds.includes(perfNodeId) &&
      indef.pressureAtm >= 3.5 &&
      indef.pressureAtm <= 7.5 &&
      Math.abs(connDev.insertionMm - (connDev.lengthMm ?? 15) * 0.5 - perfArc) <= 18;

    if (tamponadeBalloonOk) {
      complications.perforation.plumeIntensity = 0.08;
      complications.perforation.tamponadeProgress = clamp(
        complications.perforation.tamponadeProgress + dt / 5.5,
        0,
        1,
      );
      complications.perforation.hypotensionDeltaMmHg = Math.max(
        0,
        complications.perforation.hypotensionDeltaMmHg - dt * 2.5,
      );
      if (complications.perforation.tamponadeProgress >= 1.0) {
        complications.perforation.sealed = true;
        complications.perforation.active = false;
        complications.perforation.plumeIntensity = 0;
        complications.perforation.hypotensionDeltaMmHg = 0;
        newEvents.push({
          severity: 'info',
          code: 'PERFORATION_SEALED',
          message: 'Ellis III perforation sealed via low-pressure balloon tamponade — hemodynamics stabilized!',
        });
      }
    } else {
      complications.perforation.plumeIntensity = 1.0;
      complications.perforation.extravasationMl = Number(
        (complications.perforation.extravasationMl + dt * 3.2).toFixed(1),
      );
      complications.perforation.hypotensionDeltaMmHg = Number(
        clamp(complications.perforation.hypotensionDeltaMmHg + dt * 2.0, 0, 46).toFixed(1),
      );
    }
  }

  // 5d. Ostial Dissection Warning if injecting vigorously while ventricularized
  if (
    coaxial.guideSeating.status === 'ventricularized' &&
    (inputs.injectingContrast || inputs.cineRequested)
  ) {
    newEvents.push({
      severity: 'critical',
      code: 'OSTIAL_INJECTION_TRAP',
      message: 'DANGER: Never inject contrast while ventricularized — risk of hydraulic ostial dissection!',
    });
  }

  coaxial.hapticForceN = Number(
    Math.max(
      coaxial.devices.wire.tipForceN,
      coaxial.devices[activeId].tipForceN,
    ).toFixed(2),
  );

  // 6. Pass A: Detect Holzapfel Wall Contacts & Elastic Lateral Arterial Shift
  const preProj = projectDevicesOntoLiveKinematics(
    coaxial,
    graph,
    state.kinematics,
    state.kinematics.wallContacts,
    true,
  );

  // 7. Pass B: Step 4D Beating + Respiratory + Deformed Coronary Kinematics
  const nextKinematics = stepCardiacKinematics(
    state.kinematics,
    graph,
    lesion,
    state.hemo,
    complications,
    preProj.detectedContacts,
    preProj.lateralDispMm,
    dt,
  );

  // 8. Pass C: Final Zero-Escape 4D Comoving Projection onto Updated Live Kinematics!
  const finalProj = projectDevicesOntoLiveKinematics(
    preProj.coaxial,
    graph,
    nextKinematics,
    nextKinematics.wallContacts,
    false,
  );
  coaxial = finalProj.coaxial;

  // 9. Step Mac-Lab Hemodynamics (Kim 2010 + Young-Tsai FFR/iFR + 50 Hz Strips) & Contrast Transport
  const hemoStep = stepMacLabHemodynamics(
    state.hemo,
    state.contrast,
    cardiacCase,
    lesion,
    coaxial,
    nextKinematics,
    complications,
    inputs,
    dt,
  );

  // 10. Accumulate Thoracic ALARA Skin Dose (PSD & DAP)
  const fluoroOn = inputs.fluoroPedalDown;
  const cineNow = inputs.cineRequested && inputs.fluoroPedalDown;
  const cineStartedThisStep = cineNow && !state.contrast.cineActive;
  const nextSkinDose = accumulateThoracicSkinDose(
    state.skinDose,
    state.cArm,
    dt,
    fluoroOn,
    cineNow,
  );

  // Angle & collimation adjusted DAP rate
  const openAreaFrac =
    clamp(1 - state.cArm.collimationX * 1.4, 0.35, 1) *
    clamp(1 - state.cArm.collimationY * 1.4, 0.35, 1);
  const angleMult =
    1 +
    Math.abs(state.cArm.laoRaoDeg) / 55 +
    Math.abs(state.cArm.cranCaudDeg) / 45;
  const dapRateMgyCm2PerSec = cineNow
    ? 68 * angleMult * openAreaFrac
    : fluoroOn
      ? 14 * angleMult * openAreaFrac
      : 0;

  // 11. Update Procedure Metrics, 3× eGFR CI-AKI Contrast Stewardship & Proctor Steps
  const elapsedSec = Number((state.metrics.procedureElapsedSec + dt).toFixed(2));
  const prevContrastMl = state.metrics.contrastUsedMl;
  const nextContrastMl = Number((prevContrastMl + hemoStep.contrastAddedMl).toFixed(2));
  const contrastBudgetMl = getBaselinePatientVitals(cardiacCase).contrastBudgetMl;
  const warn2xMl = contrastBudgetMl * 0.67;

  if (nextContrastMl > contrastBudgetMl && (prevContrastMl <= contrastBudgetMl || hemoStep.contrastAddedMl > 0)) {
    newEvents.push({
      severity: 'critical',
      code: 'CONTRAST_LIMIT_EXCEEDED',
      message: `Renal contrast limit exceeded (${nextContrastMl.toFixed(1)} / ${contrastBudgetMl} mL — >3× eGFR CI-AKI risk)!`,
    });
  } else if (nextContrastMl > warn2xMl && prevContrastMl <= warn2xMl) {
    newEvents.push({
      severity: 'warning',
      code: 'CONTRAST_2X_EGFR',
      message: `Approaching 3× eGFR contrast budget (${nextContrastMl.toFixed(1)} / ${contrastBudgetMl} mL — >2× eGFR). Minimize cine runs.`,
    });
  }

  let warnings = state.metrics.warnings;
  for (let i = 0; i < newEvents.length; i++) {
    warnings = appendWarningDeduplicated(warnings, elapsedSec, newEvents[i]);
  }

  const readyForFinalCine = cardiacCase.shouldDeferPci
    ? state.metrics.deferredPciAppropriately
    : lesion.stented &&
      lesion.stentExpansionPct >= 88 &&
      (lesion.calcificationArcDeg < 180 || lesion.calciumFractured);
  const finalCinePerformed =
    state.metrics.finalCinePerformed ||
    (readyForFinalCine && cineNow && hemoStep.contrast.cineElapsedSec >= 0.45);

  const interimMetrics: CardiacProcedureMetrics = {
    ...state.metrics,
    procedureElapsedSec: elapsedSec,
    fluoroTimeSec: Number((state.metrics.fluoroTimeSec + (fluoroOn ? dt : 0)).toFixed(2)),
    cineTimeSec: Number((state.metrics.cineTimeSec + (cineNow ? dt : 0)).toFixed(2)),
    cineRunsCount: state.metrics.cineRunsCount + (cineStartedThisStep ? 1 : 0),
    dapMgyCm2: Number((state.metrics.dapMgyCm2 + dapRateMgyCm2PerSec * dt).toFixed(1)),
    contrastUsedMl: nextContrastMl,
    peakForceN: Number(Math.max(state.metrics.peakForceN, coaxial.hapticForceN).toFixed(2)),
    complicationEvents: state.metrics.complicationEvents + newComplicationCount,
    timiGrade: hemoStep.hemo.timiGrade,
    mbgGrade: hemoStep.hemo.mbgGrade,
    finalStenosisPct: lesion.percentDiameterStenosis,
    finalStentExpansionPct: lesion.stentExpansionPct,
    finalFfr: hemoStep.hemo.ffrValue,
    finalIfr: hemoStep.hemo.ifrValue,
    finalCinePerformed,
    warnings,
  };

  const nextState: CardiacSimulationState = {
    ...state,
    fluoroPedalDown: fluoroOn,
    coaxial,
    lesion,
    kinematics: nextKinematics,
    hemo: hemoStep.hemo,
    contrast: hemoStep.contrast,
    complications,
    skinDose: nextSkinDose,
    metrics: interimMetrics,
  };

  const proctorSteps = buildCardiacProctorSteps(nextState, cardiacCase);
  const scoreRes = computeCardiacScoreInternal(nextState, cardiacCase);
  nextState.metrics = {
    ...interimMetrics,
    proctorSteps,
    overallScore: scoreRes.overallScore,
  };

  return nextState;
}

// ----------------------------------------------------------------------------
// Textbook Clinical Autopilot (Passes ALL 5 ACC/SCAI Cases with Score >= 92!)
// ----------------------------------------------------------------------------

function computeCenterErrorMm(dev: PciDeviceState, targetCenterArcMm: number): number {
  const len = dev.lengthMm ?? 15;
  const currentCenter = dev.insertionMm - len * 0.5;
  return targetCenterArcMm - currentCenter;
}

export function stepCardiacAutopilot(
  state: CardiacSimulationState,
  cardiacCase: CardiacCase,
  dtSec: number,
): {
  inputs: CardiacInputs;
  statePatch?: Partial<CardiacSimulationState>;
  phaseLabel: string;
  done: boolean;
} {
  const graph = cardiacCase.graph;
  const lesion = state.lesion;
  const coaxial = state.coaxial;
  const ostiumArcMm =
    graph.nodes[graph.targetOstiumNodeId]?.arcLengthFromRoot ?? 0;

  const baseInputs: CardiacInputs = {
    advanceSpeedMmPerSec: 0,
    torqueDeltaDeg: 0,
    fluoroPedalDown: true,
    injectingContrast: false,
    cineRequested: false,
    targetPressureAtm: null,
  };

  // --- Priority 0: Immediate Complication Safety Rescues ---
  if (
    coaxial.guideSeating.status === 'damped' ||
    coaxial.guideSeating.status === 'ventricularized'
  ) {
    if (coaxial.activeDevice !== 'guide') {
      return {
        inputs: baseInputs,
        statePatch: { coaxial: setActivePciDevice(state, 'guide').coaxial },
        phaseLabel: 'Safety: Selecting 6F Guide to relieve ostial damping',
        done: false,
      };
    }
    return {
      inputs: { ...baseInputs, advanceSpeedMmPerSec: -6.0 },
      phaseLabel: 'Safety: Retracting 6F Guide for coaxial seating',
      done: false,
    };
  }

  if (coaxial.guideSeating.status === 'unengaged' || coaxial.guideSeating.status === 'kicked_out') {
    if (coaxial.activeDevice !== 'guide') {
      return {
        inputs: baseInputs,
        statePatch: { coaxial: setActivePciDevice(state, 'guide').coaxial },
        phaseLabel: 'Re-engaging 6F Guide coaxially into ostium',
        done: false,
      };
    }
    return {
      inputs: { ...baseInputs, advanceSpeedMmPerSec: 6.0 },
      phaseLabel: 'Advancing 6F Guide to coaxial ostial seat',
      done: false,
    };
  }

  if (state.complications.vasospasm.active && state.complications.vasospasm.ntgActiveSec <= 0) {
    const res = administerCoronaryDrug(state, 'ntg');
    return {
      inputs: baseInputs,
      statePatch: {
        complications: res.state.complications,
        metrics: res.state.metrics,
      },
      phaseLabel: 'Safety: Administering IC Nitroglycerin for vasospasm',
      done: false,
    };
  }

  if (state.complications.noReflow.active && state.complications.noReflow.adenosineActiveSec <= 0) {
    const res = administerCoronaryDrug(state, 'adenosine');
    return {
      inputs: baseInputs,
      statePatch: {
        hemo: res.state.hemo,
        complications: res.state.complications,
        metrics: res.state.metrics,
      },
      phaseLabel: 'Safety: Administering IC Adenosine for no-reflow',
      done: false,
    };
  }

  if (state.complications.perforation.active && !state.complications.perforation.sealed) {
    const targetDev: PciDeviceId = coaxial.devices.balloon.inserted ? 'balloon' : 'nc_balloon';
    if (coaxial.activeDevice !== targetDev) {
      return {
        inputs: baseInputs,
        statePatch: { coaxial: setActivePciDevice(state, targetDev).coaxial },
        phaseLabel: 'Safety: Loading tamponade balloon for Ellis III perforation',
        done: false,
      };
    }
    const err = computeCenterErrorMm(coaxial.devices[targetDev], lesion.centerArcMm);
    if (Math.abs(err) > 2.5 && coaxial.indeflator.pressureAtm < 1.0) {
      return {
        inputs: { ...baseInputs, advanceSpeedMmPerSec: clamp(err * 3.5, -18, 18) },
        phaseLabel: 'Safety: Centering balloon across perforation rent',
        done: false,
      };
    }
    return {
      inputs: { ...baseInputs, targetPressureAtm: 5.0 },
      phaseLabel: `Safety: Balloon tamponade (${Math.round(state.complications.perforation.tamponadeProgress * 100)}%)`,
      done: false,
    };
  }

  // --- Phase 1: Baseline Diagnostic Cine & Dynamic Roadmap ---
  if (state.metrics.cineRunsCount < 1 || (state.contrast.cineActive && state.metrics.cineTimeSec < 1.2)) {
    const shouldCaptureMask = !state.contrast.roadmapCaptured && state.metrics.cineTimeSec >= 0.7;
    return {
      inputs: {
        ...baseInputs,
        cineRequested: true,
        injectingContrast: true,
      },
      statePatch: shouldCaptureMask
        ? { contrast: captureDynamicRoadmapMask(state.contrast, graph) }
        : undefined,
      phaseLabel: 'Phase 1: Baseline Diagnostic Cine & Roadmap',
      done: false,
    };
  }

  // --- Phase 2: Steer 0.014" Guidewire Across Culprit Lesion to Distal Landing Zone ---
  const targetPath = buildExtendedTargetPath(graph, lesion.anchorNodeId);
  const maxTargetArc =
    graph.nodes[targetPath[targetPath.length - 1]]?.arcLengthFromRoot ?? lesion.centerArcMm + 30;
  const desiredWireArc = Math.min(maxTargetArc - 5.0, lesion.centerArcMm + 30.0);
  const wire = coaxial.devices.wire;

  if (wire.insertionMm < desiredWireArc - 2.0 && !lesion.stented && !state.metrics.deferredPciAppropriately) {
    if (coaxial.activeDevice !== 'wire') {
      return {
        inputs: baseInputs,
        statePatch: { coaxial: setActivePciDevice(state, 'wire').coaxial },
        phaseLabel: 'Phase 2: Selecting 0.014″ Sion Blue Wire',
        done: false,
      };
    }

    // Check if wire drifted onto a non-target side branch -> retract back to branch point
    const lastId = wire.pathNodeIds[wire.pathNodeIds.length - 1];
    const onTargetPath = targetPath.includes(wire.tipNodeId) && targetPath.includes(lastId);
    if (!onTargetPath) {
      return {
        inputs: { ...baseInputs, advanceSpeedMmPerSec: -14.0 },
        phaseLabel: 'Phase 2: Repositioning wire back to main vessel trunk',
        done: false,
      };
    }

    // Align distal J-tip torque cleanly (compensating for Capstan torsional lag) before crossing any bifurcation
    let torqueDelta = 0;
    let torqueErrorDeg = 0;
    const tipIdxInTarget = targetPath.indexOf(wire.tipNodeId);
    if (tipIdxInTarget >= 0) {
      for (let i = tipIdxInTarget; i < Math.min(targetPath.length - 1, tipIdxInTarget + 10); i++) {
        const pid = targetPath[i];
        const pNode: CoronaryNode | undefined = graph.nodes[pid];
        if (pNode && pNode.childrenIds.length >= 2) {
          const desiredChildId = targetPath[i + 1];
          const optDeg = computeOptimalCoronaryTorque(
            graph,
            pid,
            desiredChildId,
            state.kinematics.livePositions,
          );
          const diff = shortestAngleDeltaDeg(wire.distalTorqueDeg, optDeg);
          torqueErrorDeg = Math.abs(diff);
          // Damped gain (0.55) prevents discrete overshoot across Capstan slope (1 + 0.42)
          torqueDelta = clamp(diff * 0.55, -260 * dtSec, 260 * dtSec);
          break;
        }
      }
    }

    return {
      inputs: {
        ...baseInputs,
        advanceSpeedMmPerSec: torqueErrorDeg > 18 ? 0 : torqueErrorDeg > 8 ? 8.0 : 20.0,
        torqueDeltaDeg: torqueDelta,
      },
      phaseLabel: `Phase 2: Wiring ${cardiacCase.targetVesselLabel} across lesion`,
      done: false,
    };
  }

  // --- Phase 3: Physiology Deferral Pathway (Borderline 58% LCx / OM1 Case) ---
  if (cardiacCase.shouldDeferPci) {
    if (!state.hemo.wireEqualized) {
      const eq = equalizePressureWire(state);
      return {
        inputs: baseInputs,
        statePatch: { hemo: eq.hemo, metrics: eq.metrics },
        phaseLabel: 'Phase 3: Equalizing pressure wire & measuring iFR',
        done: false,
      };
    }
    if (!state.metrics.physiologyAssessed || (state.hemo.hyperemiaActiveSec <= 0 && !state.metrics.deferredPciAppropriately)) {
      const ad = administerCoronaryDrug(state, 'adenosine');
      return {
        inputs: baseInputs,
        statePatch: {
          hemo: ad.state.hemo,
          complications: ad.state.complications,
          metrics: ad.state.metrics,
        },
        phaseLabel: 'Phase 3: IC Adenosine hyperemia — measuring FFR',
        done: false,
      };
    }
    if (!state.metrics.deferredPciAppropriately) {
      // Wait ~1.5 s so live Mac-Lab trace visibly displays hyperemic FFR ~0.86
      if (state.hemo.hyperemiaActiveSec > 10.4) {
        return {
          inputs: baseInputs,
          phaseLabel: `Phase 3: Confirming non-ischemic FFR ${state.hemo.ffrValue.toFixed(2)} (> 0.80)`,
          done: false,
        };
      }
      const def = deferPciWithOmt(state);
      return {
        inputs: baseInputs,
        statePatch: { metrics: def.metrics },
        phaseLabel: `Phase 3: Deferring PCI for OMT (FFR ${state.hemo.ffrValue.toFixed(2)} > 0.80)`,
        done: false,
      };
    }
    if (!state.metrics.finalCinePerformed) {
      return {
        inputs: { ...baseInputs, cineRequested: true, injectingContrast: true },
        phaseLabel: 'Phase 4: Final Documentation Cine',
        done: false,
      };
    }
    return {
      inputs: { ...baseInputs, fluoroPedalDown: false },
      phaseLabel: `Complete — Appropriate OMT Deferral (FFR ${state.hemo.ffrValue.toFixed(2)})`,
      done: true,
    };
  }

  // --- Phase 3b: Optional Baseline Physiology on Calcific Elective LAD before PCI ---
  if (
    cardiacCase.id === 'calcific_lad_mid' &&
    !state.metrics.physiologyAssessed &&
    !lesion.preDilated &&
    !lesion.stented
  ) {
    const eq = equalizePressureWire(state);
    const ad = administerCoronaryDrug(eq, 'adenosine');
    return {
      inputs: baseInputs,
      statePatch: {
        hemo: ad.state.hemo,
        complications: ad.state.complications,
        metrics: ad.state.metrics,
      },
      phaseLabel: `Phase 2: Confirmed ischemic FFR ${state.hemo.ffrValue.toFixed(2)} (<= 0.80) — proceeding to PCI`,
      done: false,
    };
  }

  // --- Phase 4: Pre-Dilatation Balloon (2.5×15 mm) ---
  const preDilAtm = lesion.thrombusBurden >= 0.7 ? 8.5 : 10.0;
  if (!lesion.preDilated && !lesion.stented) {
    if (coaxial.activeDevice !== 'balloon') {
      return {
        inputs: baseInputs,
        statePatch: { coaxial: setActivePciDevice(state, 'balloon').coaxial },
        phaseLabel: 'Phase 3: Loading 2.5×15 mm Pre-Dil Balloon',
        done: false,
      };
    }
    const err = computeCenterErrorMm(coaxial.devices.balloon, lesion.centerArcMm);
    if (Math.abs(err) > 1.8) {
      return {
        inputs: {
          ...baseInputs,
          advanceSpeedMmPerSec: clamp(err * 4.5, -20, 20),
          targetPressureAtm: 0,
        },
        phaseLabel: 'Phase 3: Advancing Pre-Dil Balloon across lesion',
        done: false,
      };
    }
    return {
      inputs: { ...baseInputs, targetPressureAtm: preDilAtm },
      phaseLabel: `Phase 3: Pre-Dilating lesion (${coaxial.indeflator.pressureAtm.toFixed(0)}/${preDilAtm} ATM)`,
      done: false,
    };
  }

  // Deflate & retract Pre-Dil Balloon cleanly before bringing in DES
  if (
    coaxial.activeDevice === 'balloon' &&
    (coaxial.indeflator.pressureAtm > 0.6 || coaxial.devices.balloon.insertionMm > ostiumArcMm + 9)
  ) {
    if (coaxial.indeflator.pressureAtm > 0.6) {
      return {
        inputs: { ...baseInputs, targetPressureAtm: 0 },
        phaseLabel: 'Phase 3: Deflating Pre-Dil Balloon',
        done: false,
      };
    }
    return {
      inputs: { ...baseInputs, advanceSpeedMmPerSec: -22.0, targetPressureAtm: 0 },
      phaseLabel: 'Phase 3: Retracting Pre-Dil Balloon',
      done: false,
    };
  }

  // --- Phase 5: Deploy Drug-Eluting Stent (DES) ---
  const desAtm = lesion.thrombusBurden >= 0.7 ? 11.5 : 12.0;
  if (!lesion.stented) {
    if (coaxial.activeDevice !== 'stent') {
      return {
        inputs: baseInputs,
        statePatch: { coaxial: setActivePciDevice(state, 'stent').coaxial },
        phaseLabel: `Phase 4: Loading ${cardiacCase.recommendedStentLabel}`,
        done: false,
      };
    }
    const err = computeCenterErrorMm(coaxial.devices.stent, lesion.centerArcMm);
    if (Math.abs(err) > 1.6) {
      return {
        inputs: {
          ...baseInputs,
          advanceSpeedMmPerSec: clamp(err * 4.5, -20, 20),
          targetPressureAtm: 0,
        },
        phaseLabel: 'Phase 4: Positioning DES across lesion',
        done: false,
      };
    }
    return {
      inputs: { ...baseInputs, targetPressureAtm: desAtm },
      phaseLabel: `Phase 4: Deploying DES (${coaxial.indeflator.pressureAtm.toFixed(0)}/${desAtm} ATM)`,
      done: false,
    };
  }

  // Hold DES briefly at nominal target so full deployment settles, then deflate & retract
  if (coaxial.activeDevice === 'stent') {
    if (coaxial.indeflator.pressureAtm < desAtm - 0.5 && coaxial.indeflator.targetAtm >= 9) {
      return {
        inputs: { ...baseInputs, targetPressureAtm: desAtm },
        phaseLabel: `Phase 4: Finishing DES expansion (${coaxial.indeflator.pressureAtm.toFixed(0)} ATM)`,
        done: false,
      };
    }
    if (coaxial.indeflator.pressureAtm > 0.6) {
      return {
        inputs: { ...baseInputs, targetPressureAtm: 0 },
        phaseLabel: 'Phase 4: Deflating DES delivery balloon',
        done: false,
      };
    }
    if (coaxial.devices.stent.insertionMm > ostiumArcMm + 9) {
      return {
        inputs: { ...baseInputs, advanceSpeedMmPerSec: -22.0, targetPressureAtm: 0 },
        phaseLabel: 'Phase 4: Retracting stent delivery catheter',
        done: false,
      };
    }
  }

  // --- Phase 6: NC Balloon High-Pressure Post-Dilatation (Calcium Fracture / Optimization) ---
  const needsNcPostDil =
    lesion.stentExpansionPct < 92 ||
    (lesion.calcificationArcDeg >= 180 && !lesion.calciumFractured);
  const ncTargetAtm = lesion.calcificationArcDeg >= 180 ? 17.0 : 14.0;

  if (needsNcPostDil) {
    if (coaxial.activeDevice !== 'nc_balloon') {
      return {
        inputs: baseInputs,
        statePatch: {
          coaxial: setActivePciDevice(state, 'nc_balloon').coaxial,
          auxPanelMode: 'stentboost',
          metrics: { ...state.metrics, stentBoostUsed: true },
        },
        phaseLabel: 'Phase 5: Loading NC Balloon for high-pressure optimization',
        done: false,
      };
    }
    const err = computeCenterErrorMm(coaxial.devices.nc_balloon, lesion.centerArcMm);
    if (Math.abs(err) > 1.6) {
      return {
        inputs: {
          ...baseInputs,
          advanceSpeedMmPerSec: clamp(err * 4.5, -20, 20),
          targetPressureAtm: 0,
        },
        phaseLabel: 'Phase 5: Centering NC Balloon inside stent',
        done: false,
      };
    }
    return {
      inputs: { ...baseInputs, targetPressureAtm: ncTargetAtm },
      phaseLabel:
        lesion.calcificationArcDeg >= 180
          ? `Phase 5: Cracking 270° calcium with NC Balloon (${coaxial.indeflator.pressureAtm.toFixed(0)}/${ncTargetAtm} ATM)`
          : `Phase 5: NC Post-Dilatation (${coaxial.indeflator.pressureAtm.toFixed(0)}/${ncTargetAtm} ATM)`,
      done: false,
    };
  }

  // Deflate & retract NC Balloon cleanly
  if (coaxial.activeDevice === 'nc_balloon') {
    if (coaxial.indeflator.pressureAtm > 0.6) {
      return {
        inputs: { ...baseInputs, targetPressureAtm: 0 },
        phaseLabel: 'Phase 5: Deflating NC Balloon',
        done: false,
      };
    }
    if (coaxial.devices.nc_balloon.insertionMm > ostiumArcMm + 9) {
      return {
        inputs: { ...baseInputs, advanceSpeedMmPerSec: -22.0, targetPressureAtm: 0 },
        phaseLabel: 'Phase 5: Retracting NC Balloon',
        done: false,
      };
    }
  }

  // --- Phase 7: Final Confirmation Cine (TIMI 3 & Optimal Expansion) ---
  if (!state.metrics.finalCinePerformed) {
    return {
      inputs: {
        ...baseInputs,
        cineRequested: true,
        injectingContrast: true,
        targetPressureAtm: 0,
      },
      phaseLabel: `Phase 6: Final Cine — TIMI ${state.hemo.timiGrade}, MSA ${Math.round(lesion.stentExpansionPct)}%`,
      done: false,
    };
  }

  return {
    inputs: { ...baseInputs, fluoroPedalDown: false, targetPressureAtm: 0 },
    phaseLabel: `PCI Complete — TIMI ${state.hemo.timiGrade} · MSA ${Math.round(lesion.stentExpansionPct)}% · FFR ${state.hemo.ffrValue.toFixed(2)}`,
    done: true,
  };
}
