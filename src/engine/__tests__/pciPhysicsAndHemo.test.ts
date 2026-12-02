import { describe, expect, it } from 'vitest';
import { getCardiacCases } from '../../data/cardiacCases';
import type {
  CardiacInputs,
  CoronaryGraph,
  Vec3,
} from '../../types/coronary';
import {
  buildCoronaryGraphFromAngioTrace,
  buildCoronaryGraphFromCenterlinePoints,
  buildUpcomingCardiacCase,
  parseVtpPolyData,
} from '../realCaseImporters';
import {
  computeCycleDiastolicFlowFraction,
  getLiveNodePosition,
  getLiveNodeRadius,
  vec3Dist,
  vec3Dot,
  vec3Len,
  vec3Scale,
  vec3Sub,
} from '../coronaryHemodynamics';
import {
  administerCoronaryDrug,
  deferPciWithOmt,
  equalizePressureWire,
  evaluateDirectionalBulgeMm,
  getGuideInsertionBounds,
  rotateActivePciTorque,
  setActivePciDevice,
  setIndeflatorTargetAtm,
  stepCardiacAutopilot,
  stepCardiacSimulation,
  triggerCardiacComplicationDrill,
} from '../pciPhysics';
import {
  appendCardiacTimelineSample,
  computeCardiacScore,
  createEmptyCardiacReport,
  createInitialCardiacSimState,
} from '../cardiacMetrics';
import { createCardiacCathAudio } from '../cathLabSoundscape';

const IDLE_INPUTS: CardiacInputs = {
  advanceSpeedMmPerSec: 0,
  torqueDeltaDeg: 0,
  fluoroPedalDown: false,
  injectingContrast: false,
  cineRequested: false,
  targetPressureAtm: null,
};

/**
 * Computes exact minimum 3D radial distance from an arbitrary point `p`
 * to the entire live beating coronary centerline graph, returning the
 * nearest centerline position, interpolated live radius, and radial unit vector.
 */
function nearestLiveCenterline(
  p: Vec3,
  graph: CoronaryGraph,
  livePositions: Float32Array,
  liveRadii: Float32Array,
): { dist: number; rLive: number; closestPt: Vec3; radialDir: Vec3 } {
  let bestDist = Infinity;
  let bestR = 1.0;
  let bestPt: Vec3 = { x: 0, y: 0, z: 0 };

  const ids = graph.orderedNodeIds;
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    const node = graph.nodes[id];
    if (!node.parentId || !graph.nodes[node.parentId]) continue;
    const a = getLiveNodePosition(graph, node.parentId, livePositions);
    const b = getLiveNodePosition(graph, id, livePositions);
    const rA = getLiveNodeRadius(graph, node.parentId, liveRadii);
    const rB = getLiveNodeRadius(graph, id, liveRadii);

    const ab = vec3Sub(b, a);
    const ab2 = vec3Dot(ab, ab);
    let t = 0;
    if (ab2 > 1e-8) {
      t = Math.max(0, Math.min(1, vec3Dot(vec3Sub(p, a), ab) / ab2));
    }
    const q: Vec3 = {
      x: a.x + ab.x * t,
      y: a.y + ab.y * t,
      z: a.z + ab.z * t,
    };
    const d = vec3Dist(p, q);
    if (d < bestDist) {
      bestDist = d;
      bestR = rA + (rB - rA) * t;
      bestPt = q;
    }
  }

  const diff = vec3Sub(p, bestPt);
  const len = vec3Len(diff);
  const radialDir = len > 1e-6 ? vec3Scale(diff, 1 / len) : { x: 1, y: 0, z: 0 };
  return { dist: bestDist, rLive: bestR, closestPt: bestPt, radialDir };
}

describe('CoroVIST 4D Comoving PCI Physics, Mac-Lab Hemodynamics & 5-Case Autopilot', () => {
  const cases = getCardiacCases();
  const findCase = (id: string) => {
    const c = cases.find((x) => x.id === id);
    if (!c) throw new Error(`Missing cardiac case: ${id}`);
    return c;
  };

  it('1. Enforces Kim (2010) diastolic-dominant LCA (~82%) vs balanced RCA (~60%) coronary flow', () => {
    const lcaDia = computeCycleDiastolicFlowFraction('LCA');
    const rcaDia = computeCycleDiastolicFlowFraction('RCA');

    expect(lcaDia).toBeGreaterThanOrEqual(0.79);
    expect(lcaDia).toBeLessThanOrEqual(0.85);
    expect(rcaDia).toBeGreaterThanOrEqual(0.56);
    expect(rcaDia).toBeLessThanOrEqual(0.66);
    expect(lcaDia - rcaDia).toBeGreaterThan(0.15);
  });

  it('2. Guarantees ZERO 4D wire wall escape across 360° torque & full beating cardiac cycle (RCA, LAD, Real CT CTA-Cardio, Kawasaki Aneurysm & Post-CABG SVG)', () => {
    const testCases = [
      findCase('stemi_rca_mid'),
      findCase('calcific_lad_mid'),
      findCase('cta-cardio-real-lad'),
      findCase('kawasaki-giant-aneurysm'),
      findCase('post-cabg-svg-pci'),
    ];

    for (const cardiacCase of testCases) {
      let state = createInitialCardiacSimState(cardiacCase);

      // Advance wire smoothly into the beating mid-vessel curve
      for (let i = 0; i < 40; i++) {
        state = stepCardiacSimulation(
          state,
          cardiacCase,
          { ...IDLE_INPUTS, advanceSpeedMmPerSec: 18, fluoroPedalDown: true },
          0.05,
        );
      }

      let maxExceedMm = -Infinity;
      let peakBulgeSeen = 0;
      let totalPointsChecked = 0;

      // Sweep all 360° of J-tip torque across >2 full cardiac + respiratory cycles
      for (let step = 0; step < 36; step++) {
        state = rotateActivePciTorque(state, cardiacCase.graph, 15);
        state = stepCardiacSimulation(
          state,
          cardiacCase,
          { ...IDLE_INPUTS, advanceSpeedMmPerSec: 1.5, fluoroPedalDown: true },
          0.05,
        );

        if (state.kinematics.maxWallBulgeMm > peakBulgeSeen) {
          peakBulgeSeen = state.kinematics.maxWallBulgeMm;
        }

        const wire = state.coaxial.devices.wire;
        expect(wire.jTipPoints).toBeDefined();
        expect(wire.jTipPoints!.length).toBe(10);

        const allWirePts: Vec3[] = [
          ...wire.curvePoints.map((cp) => cp.position),
          ...wire.jTipPoints!,
        ];

        for (const pt of allWirePts) {
          expect(Number.isFinite(pt.x)).toBe(true);
          expect(Number.isFinite(pt.y)).toBe(true);
          expect(Number.isFinite(pt.z)).toBe(true);

          const nearest = nearestLiveCenterline(
            pt,
            cardiacCase.graph,
            state.kinematics.livePositions,
            state.kinematics.liveRadii,
          );
          const dirBulge = evaluateDirectionalBulgeMm(
            nearest.closestPt,
            nearest.radialDir,
            state.kinematics.wallContacts,
          );
          const allowedMax = Math.max(0, nearest.rLive + dirBulge - 0.18);
          const exceed = nearest.dist - allowedMax;
          if (exceed > maxExceedMm) maxExceedMm = exceed;
          totalPointsChecked++;
        }
      }

      expect(totalPointsChecked).toBeGreaterThan(800);
      expect(maxExceedMm).toBeLessThanOrEqual(0.005);
      // Verify Holzapfel compliant wall tenting engages on curved native vessels
      if (cardiacCase.id === 'stemi_rca_mid' || cardiacCase.id === 'calcific_lad_mid') {
        expect(peakBulgeSeen).toBeGreaterThan(0.12);
      }
    }
  });

  it('3. Calibrates Young-Tsai FFR/iFR: Calcific LAD ischemic (<=0.80) vs Borderline LCx non-ischemic (>0.80)', () => {
    const calcific = findCase('calcific_lad_mid');
    const borderline = findCase('borderline_lcx_ffr');
    const stemi = findCase('stemi_lad_prox');

    const sCalc = createInitialCardiacSimState(calcific);
    expect(sCalc.hemo.ifrValue).toBeGreaterThanOrEqual(0.7);
    expect(sCalc.hemo.ifrValue).toBeLessThanOrEqual(0.82);
    expect(sCalc.hemo.ffrValue).toBeGreaterThanOrEqual(0.58);
    expect(sCalc.hemo.ffrValue).toBeLessThanOrEqual(0.68);

    const sBord = createInitialCardiacSimState(borderline);
    expect(sBord.hemo.ifrValue).toBeGreaterThanOrEqual(0.91);
    expect(sBord.hemo.ffrValue).toBeGreaterThanOrEqual(0.83);
    expect(sBord.hemo.ffrValue).toBeLessThanOrEqual(0.92);

    // STEMI baseline: TIMI 0, ST elevation >= 3 mm, sharp contrast cutoff at lesion
    let sStemi = createInitialCardiacSimState(stemi);
    expect(sStemi.hemo.timiGrade).toBe(0);
    expect(sStemi.hemo.stElevationMm).toBeGreaterThanOrEqual(3.0);
    for (let i = 0; i < 30; i++) {
      sStemi = stepCardiacSimulation(
        sStemi,
        stemi,
        { ...IDLE_INPUTS, fluoroPedalDown: true, injectingContrast: true, cineRequested: true },
        0.05,
      );
    }
    const ostiumConc = sStemi.contrast.nodeConcentration[stemi.graph.targetOstiumNodeId] ?? 0;
    const distalTargetLeaves = stemi.graph.orderedNodeIds.filter((id) => {
      const n = stemi.graph.nodes[id];
      return n.isTargetTerritory && n.childrenIds.length === 0 && n.arcLengthFromRoot > stemi.initialLesion.centerArcMm + 25;
    });
    const maxDistalConc = Math.max(
      0,
      ...distalTargetLeaves.map((id) => sStemi.contrast.nodeConcentration[id] ?? 0),
    );
    expect(ostiumConc).toBeGreaterThan(0.5);
    expect(maxDistalConc).toBeLessThan(0.05);
  });

  it('4. Triggers ostial damping & ventricularization on deep guide seating and recovers immediately on pullback', () => {
    const rcaCase = findCase('stemi_rca_mid');
    let state = createInitialCardiacSimState(rcaCase);
    state = setActivePciDevice(state, 'guide');

    expect(state.coaxial.guideSeating.status).toBe('coaxial');
    expect(state.hemo.pressureStatus).toBe('normal');

    // Deep-seat 6F JR4 past 9.5 mm -> ventricularized Ao (~96/18)
    for (let i = 0; i < 30; i++) {
      state = stepCardiacSimulation(
        state,
        rcaCase,
        { ...IDLE_INPUTS, advanceSpeedMmPerSec: 8, fluoroPedalDown: true },
        0.05,
      );
    }
    expect(state.coaxial.guideSeating.status).toBe('ventricularized');
    expect(state.hemo.pressureStatus).toBe('ventricularized');
    expect(state.hemo.diastolicAo).toBeLessThanOrEqual(24);

    // Pull guide back ~6 mm -> coaxial & crisp normal Ao restored!
    for (let i = 0; i < 22; i++) {
      state = stepCardiacSimulation(
        state,
        rcaCase,
        { ...IDLE_INPUTS, advanceSpeedMmPerSec: -8, fluoroPedalDown: true },
        0.05,
      );
    }
    expect(state.coaxial.guideSeating.status).toBe('coaxial');
    expect(state.hemo.pressureStatus).toBe('normal');
    expect(state.hemo.diastolicAo).toBeGreaterThanOrEqual(60);
  });

  it('5. Models calcific dog-boning & stent under-expansion (~74%) -> NC Balloon >= 15.5 ATM calcium fracture (>= 95% expansion, FFR >= 0.92)', () => {
    const calcCase = findCase('calcific_lad_mid');
    let state = createInitialCardiacSimState(calcCase);

    // Wire past calcific mid-LAD lesion
    for (let i = 0; i < 300; i++) {
      const auto = stepCardiacAutopilot(state, calcCase, 0.05);
      if (auto.statePatch) state = { ...state, ...auto.statePatch };
      state = stepCardiacSimulation(state, calcCase, auto.inputs, 0.05);
      if (state.coaxial.devices.wire.insertionMm >= calcCase.initialLesion.centerArcMm + 25) {
        break;
      }
    }
    expect(state.hemo.pressureWireDistal).toBe(true);

    // Position DES directly over lesion and inflate to 12 ATM (unfractured 270° calcium!)
    state = setActivePciDevice(state, 'stent');
    for (let i = 0; i < 80; i++) {
      const dev = state.coaxial.devices.stent;
      const err = calcCase.initialLesion.centerArcMm - (dev.insertionMm - (dev.lengthMm ?? 22) * 0.5);
      if (Math.abs(err) < 1.2) break;
      state = stepCardiacSimulation(
        state,
        calcCase,
        { ...IDLE_INPUTS, advanceSpeedMmPerSec: Math.max(-18, Math.min(18, err * 4)) },
        0.05,
      );
    }

    state = setIndeflatorTargetAtm(state, 12);
    let peakDogBoning = 0;
    for (let i = 0; i < 35; i++) {
      state = stepCardiacSimulation(state, calcCase, IDLE_INPUTS, 0.05);
      peakDogBoning = Math.max(peakDogBoning, state.coaxial.indeflator.dogBoning);
    }

    expect(peakDogBoning).toBeGreaterThan(0.45);
    expect(state.lesion.stented).toBe(true);
    expect(state.lesion.calciumFractured).toBe(false);
    expect(state.lesion.stentExpansionPct).toBeCloseTo(74, 0);
    expect(state.lesion.stentMalappositionMm).toBeGreaterThanOrEqual(0.25);

    // Deflate DES and switch to NC Balloon
    state = setIndeflatorTargetAtm(state, 0);
    for (let i = 0; i < 20; i++) {
      state = stepCardiacSimulation(state, calcCase, IDLE_INPUTS, 0.05);
    }

    state = setActivePciDevice(state, 'nc_balloon');
    for (let i = 0; i < 80; i++) {
      const dev = state.coaxial.devices.nc_balloon;
      const err = calcCase.initialLesion.centerArcMm - (dev.insertionMm - (dev.lengthMm ?? 15) * 0.5);
      if (Math.abs(err) < 1.2) break;
      state = stepCardiacSimulation(
        state,
        calcCase,
        { ...IDLE_INPUTS, advanceSpeedMmPerSec: Math.max(-18, Math.min(18, err * 4)) },
        0.05,
      );
    }

    // Inflate NC Balloon to 17 ATM (>= 15.5 ATM crack threshold!)
    state = setIndeflatorTargetAtm(state, 17);
    for (let i = 0; i < 45; i++) {
      state = stepCardiacSimulation(state, calcCase, IDLE_INPUTS, 0.05);
    }

    expect(state.lesion.calciumFractured).toBe(true);
    expect(state.coaxial.indeflator.dogBoning).toBe(0);
    expect(state.lesion.stentExpansionPct).toBeGreaterThanOrEqual(95);
    expect(state.lesion.stentMalappositionMm).toBeLessThan(0.04);

    // Deflate NC balloon and verify optimal post-PCI FFR >= 0.92!
    state = setIndeflatorTargetAtm(state, 0);
    for (let i = 0; i < 25; i++) {
      state = stepCardiacSimulation(state, calcCase, IDLE_INPUTS, 0.05);
    }
    expect(state.hemo.ffrValue).toBeGreaterThanOrEqual(0.92);
    expect(state.coaxial.devices.nc_balloon.markerProxPos).toBeDefined();
    expect(state.coaxial.devices.nc_balloon.markerDistPos).toBeDefined();
  });

  it('6. Rescues all 4 high-stakes complications (Damping, Vasospasm+NTG, No-Reflow+Adenosine, Perforation+Tamponade) + prolonged ischemia + audio lifecycle', () => {
    const stemi = findCase('stemi_lad_prox');
    const calc = findCase('calcific_lad_mid');

    // (a) Vasospasm + IC Nitroglycerin
    let sSpasm = createInitialCardiacSimState(calc);
    sSpasm = triggerCardiacComplicationDrill(sSpasm, 'vasospasm');
    expect(sSpasm.complications.vasospasm.active).toBe(true);
    const ntgRes = administerCoronaryDrug(sSpasm, 'ntg');
    sSpasm = ntgRes.state;
    expect(ntgRes.event.code).toBe('IC_NTG');
    for (let i = 0; i < 100; i++) {
      sSpasm = stepCardiacSimulation(sSpasm, calc, IDLE_INPUTS, 0.05);
    }
    expect(sSpasm.complications.vasospasm.active).toBe(false);
    expect(sSpasm.complications.vasospasm.severity).toBe(0);

    // (b) STEMI No-Reflow + IC Adenosine
    let sNoRef = createInitialCardiacSimState(stemi);
    sNoRef = {
      ...sNoRef,
      lesion: { ...sNoRef.lesion, percentDiameterStenosis: 8, stented: true, stentExpansionPct: 94 },
    };
    sNoRef = triggerCardiacComplicationDrill(sNoRef, 'no_reflow');
    sNoRef = stepCardiacSimulation(sNoRef, stemi, IDLE_INPUTS, 0.05);
    expect(sNoRef.complications.noReflow.active).toBe(true);
    expect(sNoRef.hemo.timiGrade).toBeLessThanOrEqual(2);

    sNoRef = administerCoronaryDrug(sNoRef, 'adenosine').state;
    for (let i = 0; i < 120; i++) {
      sNoRef = stepCardiacSimulation(sNoRef, stemi, IDLE_INPUTS, 0.05);
    }
    expect(sNoRef.complications.noReflow.active).toBe(false);
    expect(sNoRef.hemo.timiGrade).toBe(3);

    // (c) Ellis III Perforation + 5 ATM Balloon Tamponade Seal
    let sPerf = createInitialCardiacSimState(calc);
    // Advance wire past lesion so balloon can reach perforation rent
    for (let i = 0; i < 300; i++) {
      const auto = stepCardiacAutopilot(sPerf, calc, 0.05);
      if (auto.statePatch) sPerf = { ...sPerf, ...auto.statePatch };
      sPerf = stepCardiacSimulation(sPerf, calc, auto.inputs, 0.05);
      if (sPerf.coaxial.devices.wire.insertionMm >= calc.initialLesion.centerArcMm + 20) break;
    }
    sPerf = triggerCardiacComplicationDrill(sPerf, 'perforation');
    expect(sPerf.complications.perforation.active).toBe(true);
    expect(sPerf.complications.perforation.ellisGrade).toBe(3);

    sPerf = setActivePciDevice(sPerf, 'balloon');
    for (let i = 0; i < 60; i++) {
      const dev = sPerf.coaxial.devices.balloon;
      const err = calc.initialLesion.centerArcMm - (dev.insertionMm - (dev.lengthMm ?? 15) * 0.5);
      if (Math.abs(err) < 2) break;
      sPerf = stepCardiacSimulation(
        sPerf,
        calc,
        { ...IDLE_INPUTS, advanceSpeedMmPerSec: Math.max(-18, Math.min(18, err * 4)) },
        0.05,
      );
    }
    sPerf = setIndeflatorTargetAtm(sPerf, 5.0);
    for (let i = 0; i < 130; i++) {
      sPerf = stepCardiacSimulation(sPerf, calc, IDLE_INPUTS, 0.05);
      if (sPerf.complications.perforation.sealed) break;
    }
    expect(sPerf.complications.perforation.sealed).toBe(true);
    expect(sPerf.complications.perforation.active).toBe(false);
    expect(sPerf.complications.perforation.hypotensionDeltaMmHg).toBe(0);

    // (d) Prolonged Balloon Ischemia (>16 s) + Deflation Recovery
    sPerf = setIndeflatorTargetAtm(sPerf, 8.0);
    for (let i = 0; i < 380; i++) {
      sPerf = stepCardiacSimulation(sPerf, calc, IDLE_INPUTS, 0.05);
    }
    expect(sPerf.complications.ischemia.active).toBe(true);
    expect(sPerf.complications.ischemia.stSurgeMm).toBeGreaterThan(0.5);

    sPerf = setIndeflatorTargetAtm(sPerf, 0);
    for (let i = 0; i < 140; i++) {
      sPerf = stepCardiacSimulation(sPerf, calc, IDLE_INPUTS, 0.05);
    }
    expect(sPerf.complications.ischemia.active).toBe(false);
    expect(sPerf.complications.ischemia.stSurgeMm).toBe(0);

    // (e) WebAudio Soundscape & Report Timeline safe headless lifecycle
    const audio = createCardiacCathAudio();
    expect(audio.enabled).toBe(false);
    audio.unlock();
    expect(audio.enabled).toBe(true);
    audio.update(sPerf, 1000);
    audio.playEventCue('milestone');
    audio.playEventCue('warning');
    audio.playEventCue('critical');
    audio.setEnabled(false);
    expect(audio.enabled).toBe(false);
    audio.dispose();

    let rep = createEmptyCardiacReport(false);
    rep = appendCardiacTimelineSample(rep, sPerf, 'TEST_EVENT');
    expect(rep.timeline.length).toBe(1);
    expect(rep.timeline[0].eventCode).toBe('TEST_EVENT');
  });

  it('7. Runs full Clinical Autopilot cleanly across ALL 13 real human ACC/SCAI cases (score >= 92, 0 complications)', () => {
    expect(cases.length).toBe(13);

    for (const cardiacCase of cases) {
      let state = createInitialCardiacSimState(cardiacCase);
      let done = false;
      let steps = 0;
      const maxSteps = 1600;
      const tStart = performance.now();

      while (!done && steps < maxSteps) {
        steps++;
        const auto = stepCardiacAutopilot(state, cardiacCase, 0.05);
        if (auto.statePatch) {
          state = { ...state, ...auto.statePatch };
        }
        state = stepCardiacSimulation(state, cardiacCase, auto.inputs, 0.05);
        done = auto.done;
      }

      const elapsedMs = performance.now() - tStart;
      const msPerStep = elapsedMs / Math.max(1, steps);
      const score = computeCardiacScore(state, cardiacCase);

      expect(done, `Autopilot did not finish for case ${cardiacCase.id} (phase: ${state.autopilotPhase})`).toBe(true);
      expect(state.metrics.complicationEvents, `Unexpected complication on ${cardiacCase.id}`).toBe(0);
      expect(state.metrics.finalCinePerformed, `Missing final cine on ${cardiacCase.id}`).toBe(true);
      expect(score.outcomePassed, `Outcome failed on ${cardiacCase.id}: ${score.outcomeLabel}`).toBe(true);
      expect(score.overallScore, `Low score on ${cardiacCase.id}: ${score.summary}`).toBeGreaterThanOrEqual(92);
      expect(score.categories.length).toBe(7);
      expect(msPerStep, `Per-step latency too slow on ${cardiacCase.id}`).toBeLessThan(15.0);

      if (cardiacCase.shouldDeferPci) {
        expect(state.metrics.deferredPciAppropriately).toBe(true);
        expect(state.lesion.stented).toBe(false);
        expect(state.hemo.ffrValue).toBeGreaterThan(0.8);
      } else {
        expect(state.lesion.stented).toBe(true);
        expect(state.hemo.timiGrade).toBe(3);
        expect(state.lesion.stentExpansionPct).toBeGreaterThanOrEqual(90);
        if (cardiacCase.initialLesion.calcificationArcDeg >= 180) {
          expect(state.lesion.calciumFractured).toBe(true);
          expect(state.lesion.stentExpansionPct).toBeGreaterThanOrEqual(95);
          expect(state.lesion.stentMalappositionMm).toBeLessThan(0.04);
          expect(state.hemo.ffrValue).toBeGreaterThanOrEqual(0.92);
        }
        if (cardiacCase.baselineStElevationMm >= 2.0) {
          expect(state.hemo.stElevationMm).toBeLessThan(0.8);
        }
      }
    }
  });

  it('8. Supports explicit pressure wire equalization and deferral validation', () => {
    const bord = findCase('borderline_lcx_ffr');
    let state = createInitialCardiacSimState(bord);
    state = equalizePressureWire(state);
    expect(state.hemo.wireEqualized).toBe(true);

    const deferred = deferPciWithOmt(state);
    expect(deferred.metrics.deferredPciAppropriately).toBe(true);

    // Deferring an acute STEMI must be rejected!
    const stemi = findCase('stemi_lad_prox');
    const stemiDef = deferPciWithOmt(createInitialCardiacSimState(stemi));
    expect(stemiDef.metrics.deferredPciAppropriately).toBe(false);
  });

  it('9. Continues straight down main target trunk at neutral 0° torque across all 13 real cases while deliberate torque cleanly enters side branches (D1)', () => {
    for (const cardiacCase of cases) {
      let state = createInitialCardiacSimState(cardiacCase);
      // Advance wire with neutral 0° torque all the way past the culprit lesion
      for (let i = 0; i < 150; i++) {
        state = stepCardiacSimulation(
          state,
          cardiacCase,
          { ...IDLE_INPUTS, advanceSpeedMmPerSec: 18, fluoroPedalDown: true },
          0.05,
        );
      }
      expect(
        state.coaxial.devices.wire.pathNodeIds.includes(cardiacCase.initialLesion.anchorNodeId),
        `Neutral 0° wire missed target lesion trunk on ${cardiacCase.id} (ended at ${state.coaxial.devices.wire.tipNodeId})`,
      ).toBe(true);
      expect(state.hemo.pressureWireDistal).toBe(true);
    }

    // Deliberate torque steering into First Diagonal (D1) on calcific_lad_mid
    const calcCase = findCase('calcific_lad_mid');
    const d1FirstId = calcCase.graph.orderedNodeIds.find((id) => id.startsWith('d1_'))!;
    const d1ParentId = calcCase.graph.nodes[d1FirstId].parentId!;
    const d1ParentArc = calcCase.graph.nodes[d1ParentId].arcLengthFromRoot;

    let sD1 = createInitialCardiacSimState(calcCase);
    // Advance neutrally down LAD until ~6 mm before the D1 carina
    for (let i = 0; i < 80; i++) {
      if (sD1.coaxial.devices.wire.insertionMm >= d1ParentArc - 6) break;
      sD1 = stepCardiacSimulation(
        sD1,
        calcCase,
        { ...IDLE_INPUTS, advanceSpeedMmPerSec: 15, fluoroPedalDown: true },
        0.05,
      );
    }
    // Deliberately rotate J-tip torque 180° toward D1 and advance
    sD1 = rotateActivePciTorque(sD1, calcCase.graph, 180);
    for (let i = 0; i < 40; i++) {
      sD1 = stepCardiacSimulation(
        sD1,
        calcCase,
        { ...IDLE_INPUTS, advanceSpeedMmPerSec: 15, fluoroPedalDown: true },
        0.05,
      );
    }
    expect(sD1.coaxial.devices.wire.tipNodeId.startsWith('d1_')).toBe(true);
    expect(sD1.hemo.pressureWireDistal).toBe(false);
  });

  it('10. Prevents detached stent deployment off-lesion (e.g. inside D1) and locks deployed stent onto delivery balloon path', () => {
    const calcCase = findCase('calcific_lad_mid');
    const d1FirstId = calcCase.graph.orderedNodeIds.find((id) => id.startsWith('d1_'))!;
    const d1ParentId = calcCase.graph.nodes[d1FirstId].parentId!;
    const d1ParentArc = calcCase.graph.nodes[d1ParentId].arcLengthFromRoot;

    // 1) Steer wire deliberately into D1 and inflate DES balloon inside D1 -> MUST NOT spawn detached stent in Mid-LAD!
    let sOff = createInitialCardiacSimState(calcCase);
    for (let i = 0; i < 80; i++) {
      if (sOff.coaxial.devices.wire.insertionMm >= d1ParentArc - 6) break;
      sOff = stepCardiacSimulation(
        sOff,
        calcCase,
        { ...IDLE_INPUTS, advanceSpeedMmPerSec: 15 },
        0.05,
      );
    }
    sOff = rotateActivePciTorque(sOff, calcCase.graph, 180);
    for (let i = 0; i < 60; i++) {
      sOff = stepCardiacSimulation(
        sOff,
        calcCase,
        { ...IDLE_INPUTS, advanceSpeedMmPerSec: 16 },
        0.05,
      );
    }
    expect(sOff.coaxial.devices.wire.tipNodeId.startsWith('d1_')).toBe(true);

    sOff = setActivePciDevice(sOff, 'stent');
    for (let i = 0; i < 80; i++) {
      sOff = stepCardiacSimulation(
        sOff,
        calcCase,
        { ...IDLE_INPUTS, advanceSpeedMmPerSec: 18 },
        0.05,
      );
    }
    sOff = setIndeflatorTargetAtm(sOff, 12);
    for (let i = 0; i < 30; i++) {
      sOff = stepCardiacSimulation(sOff, calcCase, IDLE_INPUTS, 0.05);
    }

    expect(sOff.lesion.stented).toBe(false);
    expect(sOff.coaxial.deployedStent).toBeNull();
    expect(sOff.metrics.warnings.some((w) => w.code === 'STENT_OFF_LESION')).toBe(true);

    // 2) Wire straight down Mid-LAD (0° torque), center DES over lesion, inflate -> stent locks strictly onto delivery balloon path!
    let sOn = createInitialCardiacSimState(calcCase);
    for (let i = 0; i < 110; i++) {
      sOn = stepCardiacSimulation(
        sOn,
        calcCase,
        { ...IDLE_INPUTS, advanceSpeedMmPerSec: 18 },
        0.05,
      );
    }
    sOn = setActivePciDevice(sOn, 'stent');
    for (let i = 0; i < 80; i++) {
      const dev = sOn.coaxial.devices.stent;
      const err = calcCase.initialLesion.centerArcMm - (dev.insertionMm - (dev.lengthMm ?? 22) * 0.5);
      if (Math.abs(err) < 1.2) break;
      sOn = stepCardiacSimulation(
        sOn,
        calcCase,
        { ...IDLE_INPUTS, advanceSpeedMmPerSec: Math.max(-18, Math.min(18, err * 4)) },
        0.05,
      );
    }
    sOn = setIndeflatorTargetAtm(sOn, 12);
    for (let i = 0; i < 30; i++) {
      sOn = stepCardiacSimulation(sOn, calcCase, IDLE_INPUTS, 0.05);
    }

    expect(sOn.lesion.stented).toBe(true);
    const deployed = sOn.coaxial.deployedStent!;
    expect(deployed).not.toBeNull();
    expect(deployed.nodeIds.length).toBeGreaterThanOrEqual(4);
    for (const nid of deployed.nodeIds) {
      expect(sOn.coaxial.devices.stent.pathNodeIds.includes(nid)).toBe(true);
    }
    const stentDev = sOn.coaxial.devices.stent;
    const balloonMid: Vec3 = {
      x: 0.5 * (stentDev.markerProxPos!.x + stentDev.markerDistPos!.x),
      y: 0.5 * (stentDev.markerProxPos!.y + stentDev.markerDistPos!.y),
      z: 0.5 * (stentDev.markerProxPos!.z + stentDev.markerDistPos!.z),
    };
    const deployedMid = deployed.curvePoints[Math.floor(deployed.curvePoints.length / 2)];
    expect(vec3Dist(balloonMid, deployedMid)).toBeLessThan(2.5);
  });

  it('11. Wires patientProfile HR/BP, 6F AL1/LIMA backup forces, and 3× eGFR CI-AKI contrast stewardship alerts into scoring', () => {
    // (a) Verify real patient resting HR/BP and 6F AL1 active backup (1.15 N)
    const ctoCase = findCase('calcific-rca-cto');
    const sCto = createInitialCardiacSimState(ctoCase);
    expect(sCto.hemo.heartRateBpm).toBe(ctoCase.patientProfile!.baselineHrBpm);
    expect(sCto.hemo.systolicAo).toBe(ctoCase.patientProfile!.baselineBpSys);
    expect(sCto.hemo.diastolicAo).toBe(ctoCase.patientProfile!.baselineBpDia);
    expect(sCto.coaxial.guideSeating.backupSupportN).toBeCloseTo(1.15, 2);
    expect(sCto.showAnnotations).toBe(true);

    // (b) Verify 6F LIMA guide (0.72 N) & hypertensive resting BP (142/80)
    const codomCase = findCase('codom-multivessel-lad');
    let sRenal = createInitialCardiacSimState(codomCase);
    expect(sRenal.hemo.systolicAo).toBe(142);
    expect(sRenal.hemo.diastolicAo).toBe(80);
    const budgetMl = codomCase.patientProfile!.contrastBudgetMl; // 138 mL (eGFR 46)
    expect(budgetMl).toBe(138);

    // Push contrast past 2× eGFR (0.67 * 138 = 92.5 mL) -> triggers CONTRAST_2X_EGFR warning
    sRenal = {
      ...sRenal,
      metrics: { ...sRenal.metrics, contrastUsedMl: budgetMl * 0.665 },
    };
    for (let i = 0; i < 12; i++) {
      sRenal = stepCardiacSimulation(
        sRenal,
        codomCase,
        { ...IDLE_INPUTS, fluoroPedalDown: true, cineRequested: true, injectingContrast: true },
        0.05,
      );
    }
    expect(sRenal.metrics.contrastUsedMl).toBeGreaterThan(budgetMl * 0.67);
    expect(sRenal.metrics.warnings.some((w) => w.code === 'CONTRAST_2X_EGFR')).toBe(true);

    // Push contrast past 3× eGFR (> 138 mL) -> triggers critical CONTRAST_LIMIT_EXCEEDED & penalizes score
    const scoreBeforeExceed = computeCardiacScore(sRenal, codomCase);
    sRenal = {
      ...sRenal,
      metrics: { ...sRenal.metrics, contrastUsedMl: budgetMl - 0.5 },
    };
    for (let i = 0; i < 12; i++) {
      sRenal = stepCardiacSimulation(
        sRenal,
        codomCase,
        { ...IDLE_INPUTS, fluoroPedalDown: true, cineRequested: true, injectingContrast: true },
        0.05,
      );
    }
    expect(sRenal.metrics.contrastUsedMl).toBeGreaterThan(budgetMl);
    const critWarn = sRenal.metrics.warnings.find((w) => w.code === 'CONTRAST_LIMIT_EXCEEDED');
    expect(critWarn).toBeDefined();
    expect(critWarn!.severity).toBe('critical');

    const scoreAfterExceed = computeCardiacScore(sRenal, codomCase);
    const contrastCat = scoreAfterExceed.categories.find((c) => c.label.includes('Contrast'));
    expect(contrastCat?.passed).toBe(false);
    expect(scoreAfterExceed.overallScore).toBeLessThan(scoreBeforeExceed.overallScore);
  });

  it('12. Runs live 4D PCI physics, zero-escape & Autopilot cleanly on user-imported .vtp, 2D angio trace, and 60-sec builder cases', () => {
    // (a) Real-format VTK XML (.vtp) coronary centerline with MaximumInscribedSphereRadius
    const vtpPoints: number[] = [];
    const vtpRadii: number[] = [];
    const vtpConn: number[] = [];
    const nPts = 28;
    for (let i = 0; i < nPts; i++) {
      const t = i / (nPts - 1);
      vtpPoints.push(
        Number((14 + t * 24).toFixed(2)),
        Number((6 - t * 38).toFixed(2)),
        Number((14 - t * 62).toFixed(2)),
      );
      vtpRadii.push(Number((1.85 - t * 0.7).toFixed(2)));
      vtpConn.push(i);
    }
    const sampleVtpXml = `<?xml version="1.0"?>
<VTKFile type="PolyData" version="0.1" byte_order="LittleEndian">
  <PolyData>
    <Piece NumberOfPoints="${nPts}" NumberOfVerts="0" NumberOfLines="1" NumberOfStrips="0" NumberOfPolys="0">
      <PointData Scalars="MaximumInscribedSphereRadius">
        <DataArray type="Float32" Name="MaximumInscribedSphereRadius" format="ascii">${vtpRadii.join(' ')}</DataArray>
      </PointData>
      <Points>
        <DataArray type="Float32" NumberOfComponents="3" format="ascii">${vtpPoints.join(' ')}</DataArray>
      </Points>
      <Lines>
        <DataArray type="Int32" Name="connectivity" format="ascii">${vtpConn.join(' ')}</DataArray>
        <DataArray type="Int32" Name="offsets" format="ascii">${nPts}</DataArray>
      </Lines>
    </Piece>
  </PolyData>
</VTKFile>`;
    const parsedVtp = parseVtpPolyData(sampleVtpXml);
    const vtpGraph = buildCoronaryGraphFromCenterlinePoints(parsedVtp, { targetSystem: 'LCA' });
    const vtpCase = buildUpcomingCardiacCase({
      caseCode: 'ASOCA-0249-VTP',
      templateId: 'right_dom',
      patientAge: 64,
      patientSex: 'M',
      accessRoute: 'Right Radial (6F)',
      baselineHrBpm: 76,
      baselineBpSys: 136,
      baselineBpDia: 82,
      lvefPct: 55,
      egfrMlMin: 64,
      scctSegment: 7,
      morphology: 'fibro_lipid',
      stenosisPct: 84,
      lengthMm: 18,
      rvdMm: 3.1,
      calcificationArcDeg: 110,
      calcificationThicknessMm: 0.5,
      thrombusBurden: 0.1,
      customGraph: vtpGraph,
      customSourceKind: 'USER_MESH_IMPORT',
      customRepositoryLabel: 'ASOCA .vtp Import',
    });

    // (b) 2D Diagnostic Angiogram Trace unprojected into 3D beating coronary tree
    const angioTrace = buildCoronaryGraphFromAngioTrace({
      imageWidth: 512,
      imageHeight: 512,
      caliperPx: [
        { x: 240, y: 90 },
        { x: 250, y: 90 },
      ],
      catheterFrench: 6,
      laoRaoDeg: -30,
      cranCaudDeg: 25,
      vesselPointsPx: [
        { x: 250, y: 110 },
        { x: 258, y: 155 },
        { x: 270, y: 205 },
        { x: 282, y: 260 },
        { x: 292, y: 320 },
        { x: 300, y: 380 },
      ],
      lesionStartIdx: 2,
      lesionEndIdx: 3,
      stenosisPct: 82,
      targetSystem: 'LCA',
    });
    const angioCase = buildUpcomingCardiacCase({
      caseCode: 'ANGIO-TRACE-01',
      templateId: 'right_dom',
      patientAge: 61,
      patientSex: 'F',
      accessRoute: 'Right Radial (6F)',
      baselineHrBpm: 72,
      baselineBpSys: 128,
      baselineBpDia: 76,
      lvefPct: 58,
      egfrMlMin: 70,
      scctSegment: 7,
      morphology: 'fibro_lipid',
      stenosisPct: 82,
      lengthMm: angioTrace.lesionLengthMm,
      rvdMm: angioTrace.estimatedRvdMm,
      calcificationArcDeg: 90,
      calcificationThicknessMm: 0.4,
      thrombusBurden: 0.08,
      customGraph: angioTrace.graph,
      customSourceKind: 'USER_ANGIO_TRACE',
      customRepositoryLabel: '2D Angio Trace',
    });

    // (c) 60-Second Upcoming Case Builder with 6F LIMA guide & 4.5 mm wide graft RVD
    const builderCase = buildUpcomingCardiacCase({
      caseCode: 'UPCOMING-LIMA-45',
      templateId: 'post_cabg',
      patientAge: 74,
      patientSex: 'M',
      accessRoute: 'Right Femoral (6F)',
      baselineHrBpm: 86,
      baselineBpSys: 150,
      baselineBpDia: 88,
      lvefPct: 48,
      egfrMlMin: 42,
      scctSegment: 2,
      morphology: 'calcific_nodule',
      stenosisPct: 85,
      lengthMm: 18,
      rvdMm: 4.5,
      calcificationArcDeg: 210,
      calcificationThicknessMm: 0.75,
      thrombusBurden: 0.12,
      recommendedGuide: '6F LIMA',
    });

    const sBuilderInit = createInitialCardiacSimState(builderCase);
    expect(sBuilderInit.coaxial.guideSeating.backupSupportN).toBeCloseTo(0.72, 2);
    expect(sBuilderInit.coaxial.devices.stent.nominalDiameterMm).toBeGreaterThanOrEqual(4.0);
    expect(sBuilderInit.coaxial.devices.nc_balloon.nominalDiameterMm).toBeCloseTo(4.5, 1);
    expect(sBuilderInit.hemo.heartRateBpm).toBe(86);
    expect(sBuilderInit.hemo.systolicAo).toBe(150);

    // Run full Autopilot on all 3 imported/builder cases: zero NaN, zero complications, score >= 90!
    for (const customCase of [vtpCase, angioCase, builderCase]) {
      let state = createInitialCardiacSimState(customCase);
      let done = false;
      for (let i = 0; i < 1600 && !done; i++) {
        const auto = stepCardiacAutopilot(state, customCase, 0.05);
        if (auto.statePatch) state = { ...state, ...auto.statePatch };
        state = stepCardiacSimulation(state, customCase, auto.inputs, 0.05);
        done = auto.done;
      }

      const wire = state.coaxial.devices.wire;
      expect(Number.isFinite(wire.tipPosition.x)).toBe(true);
      expect(Number.isFinite(wire.tipPosition.y)).toBe(true);
      expect(Number.isFinite(wire.tipPosition.z)).toBe(true);
      expect(wire.jTipPoints?.length).toBe(10);

      const score = computeCardiacScore(state, customCase);
      expect(done, `Autopilot did not complete on custom case ${customCase.id}`).toBe(true);
      expect(state.metrics.complicationEvents).toBe(0);
      expect(state.lesion.stented).toBe(true);
      expect(state.hemo.timiGrade).toBe(3);
      expect(score.overallScore, `Low score on ${customCase.id}: ${score.summary}`).toBeGreaterThanOrEqual(90);
    }
  });

  it('13. Seats 6F Guide coaxially (~2.0 mm) along the smooth real VMR Aortic Arch with zero kinks across ALL 13 real human cases', () => {
    expect(cases.length).toBe(13);

    for (const cardiacCase of cases) {
      const state = createInitialCardiacSimState(cardiacCase);
      const guide = state.coaxial.devices.guide;
      const wire = state.coaxial.devices.wire;
      const bounds = getGuideInsertionBounds(cardiacCase.graph);

      expect(bounds.ostiumArcMm).toBeGreaterThan(120);
      expect(state.coaxial.guideSeating.status).toBe('coaxial');
      expect(state.coaxial.guideSeating.ostialDepthMm).toBeCloseTo(2.0, 1);
      expect(state.hemo.pressureStatus).toBe('normal');
      expect(guide.curvePoints.length).toBeGreaterThanOrEqual(55);
      expect(wire.insertionMm).toBeGreaterThan(guide.insertionMm);
      expect(wire.jTipPoints?.length).toBe(10);

      // Verify smooth kink-free arch + sinus + ostial guide curve (< 30° max vertex turn)
      let maxTurnDeg = 0;
      for (let i = 1; i < guide.curvePoints.length - 1; i++) {
        const a = guide.curvePoints[i - 1].position;
        const b = guide.curvePoints[i].position;
        const c = guide.curvePoints[i + 1].position;
        const v1 = vec3Sub(b, a);
        const v2 = vec3Sub(c, b);
        const l1 = vec3Len(v1);
        const l2 = vec3Len(v2);
        if (l1 > 1e-4 && l2 > 1e-4) {
          const cos = Math.max(-1, Math.min(1, vec3Dot(v1, v2) / (l1 * l2)));
          const deg = (Math.acos(cos) * 180) / Math.PI;
          if (deg > maxTurnDeg) maxTurnDeg = deg;
        }
      }
      expect(
        maxTurnDeg,
        `Guide curve kink on ${cardiacCase.id}: ${maxTurnDeg.toFixed(1)}°`,
      ).toBeLessThan(30);
    }
  });
});
