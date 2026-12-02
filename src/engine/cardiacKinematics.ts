import type {
  CardiacKinematicsState,
  CoronaryComplicationsState,
  CoronaryGraph,
  CoronaryLesionState,
  CoronaryNode,
  CoronaryTerritory,
  MacLabHemodynamics,
  Vec3,
  WallBulgeContact,
} from '../types/coronary';

// ============================================================================
// 4D Beating-Heart + Respiratory Kinematics Engine
// Calibrated to Shechter (2004/2006), Achenbach (2000), Notomi (2005) & Kim (2010):
//   Peak-to-peak 3D excursions (72 bpm, normal EF):
//     RCA C-loop ~9–13 mm > LCx ~6–10 mm > LAD ~5–8.5 mm > LMCA ~2–3.5 mm
//   Diaphragmatic respiration: 0.25 Hz (~7.5 mm S-I), strictly frozen on Breath-Hold.
// ============================================================================

const LV_BASE: Vec3 = { x: 5, y: 2, z: -12 };
const LV_AXIS_RAW: Vec3 = { x: 0.48, y: -0.53, z: -0.7 };
const LV_AXIS_LEN = Math.hypot(LV_AXIS_RAW.x, LV_AXIS_RAW.y, LV_AXIS_RAW.z);
const AX = LV_AXIS_RAW.x / LV_AXIS_LEN;
const AY = LV_AXIS_RAW.y / LV_AXIS_LEN;
const AZ = LV_AXIS_RAW.z / LV_AXIS_LEN;
const RESP_FREQ_HZ = 0.25;

// Precomputed cycle means for Kim (2010) coronary flow normalization
const LCA_DRIVE_MEAN_MMHG = 44.8;
const RCA_DRIVE_MEAN_MMHG = 78.6;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Normalized systolic myocardial contraction envelope s_cont(phi) in [0, 1]:
 *   phi = 0.00 -> end-diastole (0)
 *   phi = 0.34 -> peak end-systole (1.0)
 *   phi in [0.34, 1.0) -> brisk early diastolic recoil + small atrial kick at 0.92
 */
function evalContractionEnvelope(phi: number): number {
  const p = ((phi % 1) + 1) % 1;
  if (p < 0.34) {
    const s = Math.sin((Math.PI * p) / 0.68);
    return s * s;
  }
  const d = p - 0.34;
  const c = Math.cos((Math.PI * d) / 1.32);
  const recoil = Math.exp(-6.2 * d) * c * c;
  const atrial = 0.075 * Math.exp(-Math.pow((p - 0.92) / 0.045, 2));
  return clamp(recoil + atrial, 0, 1);
}

/**
 * Kim et al. (2010) normalized instantaneous coronary flow factor:
 *   LCA: strong diastolic predominance (~0.18 systole -> ~1.85 early-mid diastole)
 *   RCA: balanced twin-hump (~0.85 systole -> ~1.22 diastole)
 */
function evalCoronaryFlowFactor(phi: number, targetSystem: 'LCA' | 'RCA'): number {
  const tau = ((phi % 1) + 1) % 1;

  // Aortic pressure P_Ao(tau) (128/78 mmHg with sharp dicrotic notch at 0.34)
  let pAo: number;
  if (tau < 0.34) {
    const s = Math.sin((Math.PI * tau) / 0.34);
    pAo = 78 + 46 * Math.pow(Math.max(0, s), 0.85) + 18 * Math.pow(tau / 0.34, 2);
  } else {
    const d = (tau - 0.34) / 0.66;
    pAo = 78 + 18 * Math.exp(-2.8 * d) + 7.5 * Math.exp(-Math.pow((d - 0.08) / 0.055, 2));
  }

  // LV intraventricular pressure P_LV(tau) (126 / 6-10 mmHg)
  let pLv: number;
  if (tau < 0.36) {
    const s = Math.sin((Math.PI * tau) / 0.36);
    pLv = 10 + 116 * Math.pow(Math.max(0, s), 1.15);
  } else {
    const d = (tau - 0.36) / 0.64;
    pLv = 6 + 4 * d + 3.5 * Math.exp(-Math.pow((tau - 0.94) / 0.045, 2));
  }

  if (targetSystem === 'LCA') {
    const pIm = 0.92 * pLv;
    const drive = Math.max(7.5, pAo - pIm);
    return clamp(drive / LCA_DRIVE_MEAN_MMHG, 0.14, 2.05);
  }

  const pImRv = 0.22 * pLv;
  const driveRv = Math.max(14, pAo - pImRv);
  return clamp(driveRv / RCA_DRIVE_MEAN_MMHG, 0.55, 1.45);
}

interface TerritoryKinematicsParams {
  alphaRad: number;
  avDescentMm: number;
  twistScale: number;
}

function getTerritoryParams(territory: CoronaryTerritory): TerritoryKinematicsParams {
  switch (territory) {
    case 'RCA':
      // TAPSE-driven largest cardiac excursion (~9–13 mm at mid-RCA C-loop)
      return { alphaRad: 0.11, avDescentMm: 10.2, twistScale: 0.72 };
    case 'LCx':
      // MAPSE-driven AV groove sweep (~6.5–9.8 mm)
      return { alphaRad: 0.102, avDescentMm: 7.7, twistScale: 0.85 };
    case 'LAD':
      // LV anterior wall contraction + apical twist (~5.2–8.4 mm on real human CCTA)
      return { alphaRad: 0.122, avDescentMm: 5.4, twistScale: 0.92 };
    case 'LMCA':
      // Tethered to aortic root (~2.4–3.2 mm excursion with contractility 0.65)
      return { alphaRad: 0.036, avDescentMm: 3.9, twistScale: 0.3 };
    case 'AORTA':
    default:
      return { alphaRad: 0.01, avDescentMm: 1.9, twistScale: 0.08 };
  }
}

/**
 * Computes live 4D positions, luminal radii, wall strain, and peak excursion
 * directly into freshly allocated typed arrays aligned with graph.orderedNodeIds.
 */
function evaluateKinematicsFrame(
  graph: CoronaryGraph,
  lesion: CoronaryLesionState,
  cardiacPhase: number,
  respPhase: number,
  breathHoldActive: boolean,
  heartRateBpm: number,
  complications: CoronaryComplicationsState | null,
  wallContacts: WallBulgeContact[],
  lateralDispMm: Float32Array | null
): CardiacKinematicsState {
  const ids = graph.orderedNodeIds;
  const n = ids.length;
  const livePositions = new Float32Array(n * 3);
  const liveRadii = new Float32Array(n);
  const wallStrain = new Float32Array(n);

  const sContBase = evalContractionEnvelope(cardiacPhase);
  const coronaryFlowFactor = evalCoronaryFlowFactor(cardiacPhase, graph.targetSystem);

  // Diaphragmatic respiration (0.25 Hz): frozen cleanly to 0 when breathHoldActive is true
  const sResp = breathHoldActive
    ? 0
    : Math.pow(0.5 * (1 - Math.cos(2 * Math.PI * respPhase)), 1.35);
  const respX = 0.5 * sResp;
  const respY = -2.0 * sResp;
  const respZ = -7.8 * sResp;

  // Ostial arc-length references so proximal coronary takeoff blends seamlessly from sinus
  const lmcaOstiumNode = graph.nodes['lmca_0'];
  const rcaOstiumNode = graph.nodes['rca_0'];
  const lmcaOstArc = lmcaOstiumNode ? lmcaOstiumNode.arcLengthFromRoot : 66;
  const rcaOstArc = rcaOstiumNode ? rcaOstiumNode.arcLengthFromRoot : 66;

  // Lookup sets for lesion & vasospasm
  const lesionNodeSet = new Set<string>(lesion.coveredNodeIds);
  const spasmActive = Boolean(complications?.vasospasm.active && complications.vasospasm.severity > 0);
  const spasmSeverity = spasmActive ? clamp(complications!.vasospasm.severity, 0, 0.72) : 0;
  const spasmNodeSet =
    spasmActive && complications!.vasospasm.affectedNodeIds.length > 0
      ? new Set<string>(complications!.vasospasm.affectedNodeIds)
      : null;

  // Acute balloon ischemia mildly stuns target territory contractility
  const ischemiaStun =
    complications?.ischemia.active
      ? clamp(1 - complications.ischemia.stSurgeMm * 0.08, 0.55, 1.0)
      : 1.0;

  // Subtle systolic arterial pressure compliance (+2.5% radius in systole)
  const systolicCompliance =
    1 + 0.025 * Math.sin(Math.PI * Math.min(1, cardiacPhase / 0.34));

  const lesionHalfLen = Math.max(2.0, lesion.lengthMm * 0.5);
  const dsFrac = clamp(lesion.percentDiameterStenosis / 100, 0, 0.99);

  let maxExcursionMm = 0;

  for (let i = 0; i < n; i++) {
    const id = ids[i];
    const node: CoronaryNode = graph.nodes[id];
    const x0 = node.position.x;
    const y0 = node.position.y;
    const z0 = node.position.z;

    // Aortic root height tethering (upper ascending aorta at z >= 44 stays anchored)
    const aortaTether =
      node.territory === 'AORTA' ? smoothstep(50, 18, z0) : 1.0;

    // Smooth ostial-to-epicardial blend over first 18 mm past ostium
    const params = getTerritoryParams(node.territory);
    let alphaRad = params.alphaRad;
    let avDescentMm = params.avDescentMm;
    let twistScale = params.twistScale;

    if (node.territory === 'RCA') {
      const distPastOst = Math.max(0, node.arcLengthFromRoot - rcaOstArc);
      const blend = smoothstep(0, 18, distPastOst);
      alphaRad = 0.025 + (params.alphaRad - 0.025) * blend;
      avDescentMm = 2.6 + (params.avDescentMm - 2.6) * blend;
      twistScale = 0.2 + (params.twistScale - 0.2) * blend;
    } else if (node.territory === 'LAD' || node.territory === 'LCx') {
      const distPastOst = Math.max(0, node.arcLengthFromRoot - lmcaOstArc);
      const blend = smoothstep(0, 14, distPastOst);
      alphaRad = 0.025 + (params.alphaRad - 0.025) * blend;
      avDescentMm = 2.6 + (params.avDescentMm - 2.6) * blend;
      twistScale = 0.25 + (params.twistScale - 0.25) * blend;
    }

    // Regional myocardial contractility (STEMI akinesia / stunning)
    const regionalFactor =
      node.contractility * (node.isTargetTerritory ? ischemiaStun : 1.0);
    const sCont = sContBase * regionalFactor * aortaTether;

    // Decompose node relative to LV base-to-apex long axis
    const relX = x0 - LV_BASE.x;
    const relY = y0 - LV_BASE.y;
    const relZ = z0 - LV_BASE.z;
    const projRaw = relX * AX + relY * AY + relZ * AZ;
    const zeta = node.apexFrac;

    // Perpendicular vector r_perp around long axis
    const rpx = relX - projRaw * AX;
    const rpy = relY - projRaw * AY;
    const rpz = relZ - projRaw * AZ;

    // 1. Radial epicardial inward contraction
    const radScale = 1 - alphaRad * sCont;
    const crx = rpx * radScale;
    const cry = rpy * radScale;
    const crz = rpz * radScale;

    // 2. Ventricular twist around LV long axis (-3.5 deg CW base -> +12.5 deg CCW apex)
    const twistDeg = (-3.5 + 16.0 * zeta) * twistScale * sCont;
    const twistRad = (twistDeg * Math.PI) / 180;
    const cosT = Math.cos(twistRad);
    const sinT = Math.sin(twistRad);

    // Rodrigues rotation of cr around unit vector A (cr is perpendicular to A, so dot(A, cr) = 0)
    const crossX = AY * crz - AZ * cry;
    const crossY = AZ * crx - AX * crz;
    const crossZ = AX * cry - AY * crx;

    const rotX = crx * cosT + crossX * sinT;
    const rotY = cry * cosT + crossY * sinT;
    const rotZ = crz * cosT + crossZ * sinT;

    // 3. Base-to-apex AV-plane longitudinal descent (MAPSE / TAPSE)
    const longShift = avDescentMm * (1 - zeta) * sCont;

    // 4. Diaphragmatic respiratory displacement (tapered gently on upper aorta)
    const respWeight = node.territory === 'AORTA' ? smoothstep(58, 22, z0) : 1.0;

    let lx = LV_BASE.x + projRaw * AX + rotX + longShift * AX + respX * respWeight;
    let ly = LV_BASE.y + projRaw * AY + rotY + longShift * AY + respY * respWeight;
    let lz = LV_BASE.z + projRaw * AZ + rotZ + longShift * AZ + respZ * respWeight;

    // 5. Optional lateral elastic vessel-shift overlay from catheter/guidewire stiffness
    if (lateralDispMm && lateralDispMm.length >= (i + 1) * 3) {
      const dxLat = lateralDispMm[i * 3];
      const dyLat = lateralDispMm[i * 3 + 1];
      const dzLat = lateralDispMm[i * 3 + 2];
      if (Number.isFinite(dxLat) && Number.isFinite(dyLat) && Number.isFinite(dzLat)) {
        lx += dxLat;
        ly += dyLat;
        lz += dzLat;
        const latMag = Math.hypot(dxLat, dyLat, dzLat);
        wallStrain[i] = clamp(latMag / 1.8, 0, 1);
      }
    }

    livePositions[i * 3] = lx;
    livePositions[i * 3 + 1] = ly;
    livePositions[i * 3 + 2] = lz;

    // Track peak cardiac-respiratory 3D excursion across coronary tree
    if (node.territory !== 'AORTA') {
      const exc = Math.hypot(lx - x0, ly - y0, lz - z0);
      if (exc > maxExcursionMm) {
        maxExcursionMm = exc;
      }
    }

    // 6. Live luminal radius (compliance + lesion stenosis/stent opening + vasospasm)
    let r = node.radius * systolicCompliance;

    if (lesionNodeSet.has(id)) {
      const u = clamp((node.arcLengthFromRoot - lesion.centerArcMm) / lesionHalfLen, -1, 1);
      const w = 0.5 * (1 + Math.cos(Math.PI * u));
      const stenosisR = Math.max(0.08, r * (1 - w * dsFrac));
      r = stenosisR;

      if (lesion.stented && lesion.stentExpansionPct > 0) {
        const expDiamFactor = Math.sqrt(clamp(lesion.stentExpansionPct / 100, 0.35, 1.1));
        const stentR = 0.5 * lesion.referenceDiameterMm * expDiamFactor;
        const blendedStentR = node.radius * (1 - w) + stentR * w;
        r = Math.max(r, blendedStentR);
      }
    }

    if (spasmActive) {
      const affected = spasmNodeSet ? spasmNodeSet.has(id) : node.isTargetTerritory;
      if (affected && node.territory !== 'AORTA') {
        r = Math.max(0.18, r * (1 - spasmSeverity));
      }
    }

    liveRadii[i] = r;
  }

  // 7. Apply active catheter/wire outward wall tenting & endothelial strain
  let maxWallBulgeMm = 0;
  if (wallContacts.length > 0) {
    for (let c = 0; c < wallContacts.length; c++) {
      const contact = wallContacts[c];
      if (!Number.isFinite(contact.bulgeMm) || contact.bulgeMm <= 1e-4) continue;
      if (contact.bulgeMm > maxWallBulgeMm) {
        maxWallBulgeMm = contact.bulgeMm;
      }

      const radiusInf = Math.max(2.5, contact.radiusOfInfluenceMm);
      const sigma2 = Math.pow(radiusInf * 0.52, 2);
      const cutoff2 = Math.pow(radiusInf * 2.2, 2);

      const nLen = Math.hypot(contact.normal.x, contact.normal.y, contact.normal.z);
      const nx = nLen > 1e-5 ? contact.normal.x / nLen : 0;
      const ny = nLen > 1e-5 ? contact.normal.y / nLen : 0;
      const nz = nLen > 1e-5 ? contact.normal.z / nLen : 1;

      for (let i = 0; i < n; i++) {
        const idx3 = i * 3;
        const dx = livePositions[idx3] - contact.position.x;
        const dy = livePositions[idx3 + 1] - contact.position.y;
        const dz = livePositions[idx3 + 2] - contact.position.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > cutoff2) continue;

        const w = Math.exp(-d2 / (2 * sigma2));
        const shift = contact.bulgeMm * w;
        livePositions[idx3] += nx * shift;
        livePositions[idx3 + 1] += ny * shift;
        livePositions[idx3 + 2] += nz * shift;

        const s = clamp(contact.strain * w, 0, 1);
        if (s > wallStrain[i]) {
          wallStrain[i] = s;
        }
      }
    }
  }

  return {
    cardiacPhase,
    respPhase,
    breathHoldActive,
    heartRateBpm,
    coronaryFlowFactor,
    livePositions,
    liveRadii,
    wallStrain,
    wallContacts,
    maxExcursionMm,
    maxWallBulgeMm,
  };
}

export function createInitialKinematics(
  graph: CoronaryGraph,
  lesion: CoronaryLesionState,
  heartRateBpm = 72
): CardiacKinematicsState {
  const hr = clamp(heartRateBpm, 35, 160);
  return evaluateKinematicsFrame(
    graph,
    lesion,
    0,
    0,
    false,
    hr,
    null,
    [],
    null
  );
}

export function stepCardiacKinematics(
  prev: CardiacKinematicsState,
  graph: CoronaryGraph,
  lesion: CoronaryLesionState,
  hemo: MacLabHemodynamics,
  complications: CoronaryComplicationsState,
  wallContacts: WallBulgeContact[],
  lateralDispMm: Float32Array | null,
  dtSec: number
): CardiacKinematicsState {
  const dt = Number.isFinite(dtSec) && dtSec > 0 ? Math.min(dtSec, 0.25) : 0;
  const hr =
    Number.isFinite(hemo.heartRateBpm) && hemo.heartRateBpm >= 30
      ? clamp(hemo.heartRateBpm, 30, 165)
      : prev.heartRateBpm;

  const beatHz = hr / 60;
  const nextCardiacPhase = (prev.cardiacPhase + beatHz * dt) % 1;
  const nextRespPhase = prev.breathHoldActive
    ? prev.respPhase
    : (prev.respPhase + RESP_FREQ_HZ * dt) % 1;

  return evaluateKinematicsFrame(
    graph,
    lesion,
    nextCardiacPhase,
    nextRespPhase,
    prev.breathHoldActive,
    hr,
    complications,
    wallContacts,
    lateralDispMm
  );
}
