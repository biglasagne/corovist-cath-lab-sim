import { describe, expect, it } from 'vitest';
import {
  buildCoronaryGraph,
  CARDIAC_WORKING_VIEWS,
  getCardiacCases,
} from '../../data/cardiacCases';
import {
  createInitialKinematics,
  stepCardiacKinematics,
} from '../cardiacKinematics';
import { renderIvusOctCrossSection } from '../intravascularImaging';
import {
  accumulateThoracicSkinDose,
  createInitialThoracicSkinDose,
  THORACIC_PSD_COLS,
  THORACIC_PSD_ROWS,
} from '../thoracicSkinDose';
import type {
  CardiacCArmAngles,
  CoronaryComplicationsState,
  CoronaryGraph,
  CoronaryLesionState,
  DeployedStentState,
  MacLabHemodynamics,
  WallBulgeContact,
} from '../../types/coronary';

function makeDummyHemo(hr = 72): MacLabHemodynamics {
  return {
    heartRateBpm: hr,
    systolicAo: 126,
    diastolicAo: 78,
    meanAo: 94,
    systolicPd: 124,
    diastolicPd: 76,
    meanPd: 92,
    spo2: 99,
    stElevationMm: 0,
    rhythm: 'sinus',
    pressureStatus: 'normal',
    pdPaResting: 0.98,
    ifrValue: 0.96,
    ffrValue: 0.92,
    pressureWireDistal: false,
    wireEqualized: true,
    hyperemiaActiveSec: 0,
    wfpActive: false,
    timiGrade: 3,
    mbgGrade: 3,
    ctfcFrames: 21,
    stripSamples: 200,
    ecgStrip: new Float32Array(200),
    aoStrip: new Float32Array(200),
    pdStrip: new Float32Array(200),
    wfpStrip: new Uint8Array(200),
    stripHead: 0,
    stripTimeSec: 0,
  };
}

function makeDummyComplications(): CoronaryComplicationsState {
  return {
    vasospasm: {
      active: false,
      severity: 0,
      segmentName: '',
      affectedNodeIds: [],
      ntgActiveSec: 0,
      ntgDosesMcg: 0,
    },
    noReflow: {
      active: false,
      severity: 0,
      adenosineActiveSec: 0,
    },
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
    ischemia: {
      active: false,
      balloonIschemiaSec: 0,
      stSurgeMm: 0,
    },
    ostialDissection: false,
  };
}

function measureNodeBeatExcursionMm(
  graph: CoronaryGraph,
  lesion: CoronaryLesionState,
  nodeId: string,
  breathHold = true
): number {
  const idx = graph.orderedNodeIds.indexOf(nodeId);
  expect(idx).toBeGreaterThanOrEqual(0);

  let kin = createInitialKinematics(graph, lesion, 72);
  kin = { ...kin, breathHoldActive: breathHold };

  const hemo = makeDummyHemo(72);
  const comp = makeDummyComplications();

  const samples: Array<[number, number, number]> = [];
  const steps = 60;
  const dt = (60 / 72) / steps;

  for (let s = 0; s <= steps; s++) {
    samples.push([
      kin.livePositions[idx * 3],
      kin.livePositions[idx * 3 + 1],
      kin.livePositions[idx * 3 + 2],
    ]);
    kin = stepCardiacKinematics(kin, graph, lesion, hemo, comp, [], null, dt);
  }

  let maxDist = 0;
  for (let i = 0; i < samples.length; i++) {
    for (let j = i + 1; j < samples.length; j++) {
      const d = Math.hypot(
        samples[i][0] - samples[j][0],
        samples[i][1] - samples[j][1],
        samples[i][2] - samples[j][2]
      );
      if (d > maxDist) maxDist = d;
    }
  }
  return maxDist;
}

describe('CoroVIST Coronary Atlas & 5 ACC/SCAI Cases', () => {
  it('defines all 6 standard working views with clinically accurate angles & dose multipliers', () => {
    expect(CARDIAC_WORKING_VIEWS).toHaveLength(6);
    const spider = CARDIAC_WORKING_VIEWS.find((v) => v.shortLabel === 'Spider');
    expect(spider).toBeDefined();
    expect(spider!.laoRaoDeg).toBe(45);
    expect(spider!.cranCaudDeg).toBe(-30);
    expect(spider!.doseMultiplier).toBeGreaterThanOrEqual(3.0);

    const raoCaud = CARDIAC_WORKING_VIEWS.find((v) => v.shortLabel === 'RAO Caud');
    expect(raoCaud).toBeDefined();
    expect(spider!.doseMultiplier / raoCaud!.doseMultiplier).toBeGreaterThan(2.0);
  });

  it('builds valid connected acyclic rooted coronary trees (~280-360 nodes) across all 5 clinical cases', () => {
    const cases = getCardiacCases();
    expect(cases).toHaveLength(5);

    const expectedIds = [
      'stemi_lad_prox',
      'calcific_lad_mid',
      'stemi_rca_mid',
      'bifurcation_lad_d1',
      'borderline_lcx_ffr',
    ];
    expect(cases.map((c) => c.id)).toEqual(expectedIds);

    for (const c of cases) {
      const g = c.graph;
      const nodeCount = g.orderedNodeIds.length;
      expect(nodeCount).toBeGreaterThanOrEqual(280);
      expect(nodeCount).toBeLessThanOrEqual(360);
      expect(Object.keys(g.nodes).length).toBe(nodeCount);

      // Verify strict rooted tree & strictly increasing arc lengths
      const root = g.nodes[g.rootNodeId];
      expect(root).toBeDefined();
      expect(root.parentId).toBeNull();
      expect(g.nodes[g.aorticRootNodeId]).toBeDefined();
      expect(g.nodes[g.targetOstiumNodeId]).toBeDefined();
      expect(g.nodes[c.initialLesion.anchorNodeId]).toBeDefined();
      expect(c.initialLesion.coveredNodeIds.length).toBeGreaterThanOrEqual(4);
      expect(c.initialLesion.coveredNodeIds).toContain(c.initialLesion.anchorNodeId);

      const seen = new Set<string>();
      for (const id of g.orderedNodeIds) {
        expect(seen.has(id)).toBe(false);
        seen.add(id);
        const node = g.nodes[id];
        expect(Number.isFinite(node.position.x)).toBe(true);
        expect(Number.isFinite(node.position.y)).toBe(true);
        expect(Number.isFinite(node.position.z)).toBe(true);
        expect(node.radius).toBeGreaterThan(0.2);
        expect(node.curvature).toBeGreaterThanOrEqual(0);
        expect(node.apexFrac).toBeGreaterThanOrEqual(0);
        expect(node.apexFrac).toBeLessThanOrEqual(1);
        expect(node.contractility).toBeGreaterThan(0.1);
        expect(node.contractility).toBeLessThanOrEqual(1.0);

        if (node.parentId) {
          const parent = g.nodes[node.parentId];
          expect(parent).toBeDefined();
          expect(seen.has(node.parentId)).toBe(true);
          expect(node.arcLengthFromRoot).toBeGreaterThan(parent.arcLengthFromRoot);
        }
      }
    }

    // Specific clinical invariants per case
    const stemiLad = cases.find((c) => c.id === 'stemi_lad_prox')!;
    expect(stemiLad.initialLesion.percentDiameterStenosis).toBe(100);
    expect(stemiLad.initialLesion.thrombusBurden).toBeGreaterThanOrEqual(0.85);
    expect(stemiLad.baselineStElevationMm).toBe(3.5);

    const calcLad = cases.find((c) => c.id === 'calcific_lad_mid')!;
    expect(calcLad.initialLesion.percentDiameterStenosis).toBe(86);
    expect(calcLad.initialLesion.calcificationArcDeg).toBe(270);
    expect(calcLad.initialLesion.calcificationThicknessMm).toBe(0.85);

    const stemiRca = cases.find((c) => c.id === 'stemi_rca_mid')!;
    expect(stemiRca.graph.targetSystem).toBe('RCA');
    expect(stemiRca.recommendedGuide).toBe('6F JR4');
    expect(stemiRca.initialLesion.percentDiameterStenosis).toBe(98);

    const bif = cases.find((c) => c.id === 'bifurcation_lad_d1')!;
    expect(bif.initialLesion.sideBranchNodeId).toBeDefined();
    expect(bif.graph.nodes[bif.initialLesion.sideBranchNodeId!].zone).toBe('diagonal');

    const deferCase = cases.find((c) => c.id === 'borderline_lcx_ffr')!;
    expect(deferCase.shouldDeferPci).toBe(true);
    expect(deferCase.graph.targetTerritory).toBe('LCx');
    expect(deferCase.initialLesion.percentDiameterStenosis).toBe(58);
  });
});

describe('4D Beating-Heart & Respiratory Kinematics', () => {
  it('calibrates cardiac excursions so RCA > LCx > LAD > LMCA within published clinical ranges', () => {
    const cases = getCardiacCases();
    const calcCase = cases.find((c) => c.id === 'calcific_lad_mid')!;
    const g = calcCase.graph;
    const lesion = calcCase.initialLesion;

    const midRcaId = g.orderedNodeIds.find((id) => g.nodes[id].zone === 'rca_mid' && id.startsWith('rca_'))!;
    const midLcxId = g.orderedNodeIds.find((id) => id.startsWith('lcx_') && g.nodes[id].arcLengthFromRoot > 90)!;
    const midLadId = g.orderedNodeIds.find((id) => g.nodes[id].zone === 'lad_mid' && id.startsWith('lad_'))!;
    const lmcaId = g.orderedNodeIds.find((id) => g.nodes[id].zone === 'lmca')!;

    const excRca = measureNodeBeatExcursionMm(g, lesion, midRcaId, true);
    const excLcx = measureNodeBeatExcursionMm(g, lesion, midLcxId, true);
    const excLad = measureNodeBeatExcursionMm(g, lesion, midLadId, true);
    const excLmca = measureNodeBeatExcursionMm(g, lesion, lmcaId, true);

    expect(excRca).toBeGreaterThanOrEqual(9.0);
    expect(excRca).toBeLessThanOrEqual(13.8);
    expect(excLcx).toBeGreaterThanOrEqual(6.0);
    expect(excLcx).toBeLessThanOrEqual(10.5);
    expect(excLad).toBeGreaterThanOrEqual(5.0);
    expect(excLad).toBeLessThanOrEqual(8.8);
    expect(excLmca).toBeGreaterThanOrEqual(1.8);
    expect(excLmca).toBeLessThanOrEqual(3.8);

    expect(excRca).toBeGreaterThan(excLcx);
    expect(excLcx).toBeGreaterThan(excLad);
    expect(excLad).toBeGreaterThan(excLmca);
  });

  it('exhibits regional akinesia in anterior STEMI and strictly freezes respiratory drift on breath-hold', () => {
    const cases = getCardiacCases();
    const healthyCase = cases.find((c) => c.id === 'calcific_lad_mid')!;
    const stemiCase = cases.find((c) => c.id === 'stemi_lad_prox')!;

    const healthyLadId = healthyCase.graph.orderedNodeIds.find(
      (id) => healthyCase.graph.nodes[id].zone === 'lad_dist'
    )!;
    const stemiLadId = stemiCase.graph.orderedNodeIds.find(
      (id) => stemiCase.graph.nodes[id].zone === 'lad_dist'
    )!;

    const healthyExc = measureNodeBeatExcursionMm(healthyCase.graph, healthyCase.initialLesion, healthyLadId, true);
    const stemiExc = measureNodeBeatExcursionMm(stemiCase.graph, stemiCase.initialLesion, stemiLadId, true);
    expect(stemiExc).toBeLessThan(healthyExc * 0.55);

    // Respiratory sweep vs breath-hold freeze
    const g = healthyCase.graph;
    const lesion = healthyCase.initialLesion;
    const idx = g.orderedNodeIds.indexOf(healthyLadId);
    const hemo = makeDummyHemo(60); // exact 1.0 s beat so stepping 2.0 s returns to exact cardiacPhase=0
    const comp = makeDummyComplications();

    let freeKin = createInitialKinematics(g, lesion, 60);
    const startZFree = freeKin.livePositions[idx * 3 + 2];
    for (let i = 0; i < 40; i++) {
      freeKin = stepCardiacKinematics(freeKin, g, lesion, hemo, comp, [], null, 0.05);
    }
    // After 2.0 s (half a 0.25 Hz breath = peak inspiration), Z drops ~7.8 mm
    expect(startZFree - freeKin.livePositions[idx * 3 + 2]).toBeGreaterThan(6.5);

    let holdKin = createInitialKinematics(g, lesion, 60);
    holdKin = { ...holdKin, breathHoldActive: true };
    const startZHold = holdKin.livePositions[idx * 3 + 2];
    for (let i = 0; i < 40; i++) {
      holdKin = stepCardiacKinematics(holdKin, g, lesion, hemo, comp, [], null, 0.05);
    }
    expect(holdKin.respPhase).toBe(0);
    expect(Math.abs(holdKin.livePositions[idx * 3 + 2] - startZHold)).toBeLessThan(0.05);
  });

  it('updates liveRadii with stenosis, stent expansion, vasospasm, wallContacts, and Kim diastolic flow', () => {
    const cases = getCardiacCases();
    const stemi = cases.find((c) => c.id === 'stemi_lad_prox')!;
    const g = stemi.graph;
    const anchorIdx = g.orderedNodeIds.indexOf(stemi.initialLesion.anchorNodeId);
    const hemo = makeDummyHemo(72);
    const comp = makeDummyComplications();

    const kinOccluded = createInitialKinematics(g, stemi.initialLesion, 72);
    expect(kinOccluded.liveRadii[anchorIdx]).toBeLessThan(0.2);

    const stentedLesion: CoronaryLesionState = {
      ...stemi.initialLesion,
      percentDiameterStenosis: 8,
      stented: true,
      stentExpansionPct: 92,
      postDilated: true,
    };
    const contact: WallBulgeContact = {
      position: { ...g.nodes[stemi.initialLesion.anchorNodeId].position },
      normal: { x: 1, y: 0, z: 0 },
      bulgeMm: 0.65,
      radiusOfInfluenceMm: 6.0,
      strain: 0.72,
      nodeId: stemi.initialLesion.anchorNodeId,
      deviceId: 'wire',
    };

    const kinStented = stepCardiacKinematics(
      kinOccluded,
      g,
      stentedLesion,
      hemo,
      comp,
      [contact],
      null,
      0.016
    );
    expect(kinStented.liveRadii[anchorIdx]).toBeGreaterThan(1.45);
    expect(kinStented.maxWallBulgeMm).toBeCloseTo(0.65, 2);
    expect(kinStented.wallStrain[anchorIdx]).toBeGreaterThan(0.4);

    // Vasospasm constriction check
    const spasmComp: CoronaryComplicationsState = {
      ...comp,
      vasospasm: {
        ...comp.vasospasm,
        active: true,
        severity: 0.55,
        affectedNodeIds: [stemi.initialLesion.anchorNodeId],
      },
    };
    const kinSpasm = stepCardiacKinematics(
      kinStented,
      g,
      stentedLesion,
      hemo,
      spasmComp,
      [],
      null,
      0.016
    );
    expect(kinSpasm.liveRadii[anchorIdx]).toBeLessThan(kinStented.liveRadii[anchorIdx] * 0.55);

    // Kim (2010) diastolic dominance on LCA vs balanced RCA
    const lcaSys = stepCardiacKinematics(
      { ...kinOccluded, cardiacPhase: 0.17 },
      g,
      stentedLesion,
      hemo,
      comp,
      [],
      null,
      0.001
    );
    const lcaDia = stepCardiacKinematics(
      { ...kinOccluded, cardiacPhase: 0.55 },
      g,
      stentedLesion,
      hemo,
      comp,
      [],
      null,
      0.001
    );
    expect(lcaDia.coronaryFlowFactor).toBeGreaterThan(1.4);
    expect(lcaDia.coronaryFlowFactor).toBeGreaterThan(lcaSys.coronaryFlowFactor * 3.0);

    const rcaGraph = buildCoronaryGraph('RCA', 'standard');
    const rcaSys = stepCardiacKinematics(
      { ...createInitialKinematics(rcaGraph, stentedLesion, 72), cardiacPhase: 0.17 },
      rcaGraph,
      stentedLesion,
      hemo,
      comp,
      [],
      null,
      0.001
    );
    expect(rcaSys.coronaryFlowFactor).toBeGreaterThan(0.65);
  });
});

describe('40 MHz IVUS & 1310 nm OCT Polar Cross-Section Renderer', () => {
  it('renders crisp 224x224 IVUS and OCT frames with contrast flush gating & stent expansion metrics', () => {
    const calcCase = getCardiacCases().find((c) => c.id === 'calcific_lad_mid')!;
    const lesion = calcCase.initialLesion;

    // 1. IVUS needs no contrast flush & reports 270 deg calcium
    const ivusPre = renderIvusOctCrossSection('ivus', lesion, null, 0.5, 0);
    expect(ivusPre.width).toBe(224);
    expect(ivusPre.height).toBe(224);
    expect(ivusPre.rgba.length).toBe(224 * 224 * 4);
    expect(ivusPre.bloodCleared).toBe(true);
    expect(ivusPre.calciumArcDeg).toBe(270);
    expect(ivusPre.mlaMm2).toBeGreaterThan(0);
    expect(ivusPre.stentAreaMm2).toBe(0);

    // 2. OCT blood clearance gating:
    //    (a) at stenotic throat (pb=0.5), flushed OCT reveals bright sharp wall while unflushed is blinded
    //    (b) in open reference lumen (pb=0.05), unflushed OCT shows bright turbid blood swirl vs dark cleared lumen
    const octUnflushed = renderIvusOctCrossSection('oct', lesion, null, 0.5, 0);
    const octFlushed = renderIvusOctCrossSection('oct', lesion, null, 0.5, 2.5);
    expect(octUnflushed.bloodCleared).toBe(false);
    expect(octFlushed.bloodCleared).toBe(true);
    expect(octUnflushed.summaryText.toLowerCase()).toContain('flush');

    const sampleLuma = (rgba: Uint8ClampedArray, px: number, py: number) => {
      const o = (py * 224 + px) * 4;
      return rgba[o] * 0.3 + rgba[o + 1] * 0.59 + rgba[o + 2] * 0.11;
    };
    const wallLumaUnflushed = sampleLuma(octUnflushed.rgba, 112 + 18, 112);
    const wallLumaFlushed = sampleLuma(octFlushed.rgba, 112 + 18, 112);
    expect(wallLumaFlushed).toBeGreaterThan(wallLumaUnflushed * 3);

    const octRefUnflushed = renderIvusOctCrossSection('oct', lesion, null, 0.05, 0);
    const octRefFlushed = renderIvusOctCrossSection('oct', lesion, null, 0.05, 2.5);
    const lumenLumaUnflushed = sampleLuma(octRefUnflushed.rgba, 112 + 24, 112);
    const lumenLumaFlushed = sampleLuma(octRefFlushed.rgba, 112 + 24, 112);
    expect(lumenLumaUnflushed).toBeGreaterThan(lumenLumaFlushed + 30);

    // 3. Stent under-expansion pre-NC vs optimal post-NC
    const stentPreNc: DeployedStentState = {
      present: true,
      modelName: '3.0x22 mm DES',
      centerArcMm: lesion.centerArcMm,
      nodeIds: lesion.coveredNodeIds,
      nominalDiameterMm: 3.0,
      lengthMm: 22,
      currentDiameterMm: 2.48,
      expansionPct: 68,
      malappositionMm: 0.34,
      calciumFractured: false,
      curvePoints: [],
    };
    const stentPostNc: DeployedStentState = {
      ...stentPreNc,
      currentDiameterMm: 2.91,
      expansionPct: 94,
      malappositionMm: 0.04,
      calciumFractured: true,
    };

    const octPreNc = renderIvusOctCrossSection('oct', lesion, stentPreNc, 0.5, 2.0);
    const octPostNc = renderIvusOctCrossSection('oct', lesion, stentPostNc, 0.5, 2.0);
    expect(octPostNc.expansionPct).toBeGreaterThan(octPreNc.expansionPct);
    expect(octPostNc.stentAreaMm2).toBeGreaterThan(octPreNc.stentAreaMm2);
    expect(octPostNc.malappositionMm).toBeLessThan(octPreNc.malappositionMm);
    expect(octPreNc.summaryText.toLowerCase()).toContain('nc');
  });
});

describe('Thoracic Peak Skin Dose & ALARA Radiation Tracker', () => {
  const spiderView: CardiacCArmAngles = {
    laoRaoDeg: 45,
    cranCaudDeg: -30,
    fovCm: 18,
    panX: 0,
    panY: 0,
    collimationX: 0.05,
    collimationY: 0.05,
  };
  const raoCaudView: CardiacCArmAngles = {
    laoRaoDeg: -30,
    cranCaudDeg: -20,
    fovCm: 18,
    panX: 0,
    panY: 0,
    collimationX: 0.05,
    collimationY: 0.05,
  };

  it('initializes clean 18x9 grid and enforces >2.5x Spider vs RAO Caudal skin dose ratio', () => {
    const init = createInitialThoracicSkinDose();
    expect(init.cols).toBe(THORACIC_PSD_COLS);
    expect(init.rows).toBe(THORACIC_PSD_ROWS);
    expect(init.gridMgy.length).toBe(18 * 9);
    expect(init.peakSkinDoseMgy).toBe(0);
    expect(init.alaraAdvice).toBeNull();

    // Beam off accumulates zero dose
    const offState = accumulateThoracicSkinDose(init, spiderView, 1.0, false, false);
    expect(offState.peakSkinDoseMgy).toBe(0);

    // 10 seconds of cine in Spider vs RAO Caudal
    let spiderDose = init;
    let raoDose = init;
    for (let i = 0; i < 10; i++) {
      spiderDose = accumulateThoracicSkinDose(spiderDose, spiderView, 1.0, false, true);
      raoDose = accumulateThoracicSkinDose(raoDose, raoCaudView, 1.0, false, true);
    }

    const ratio = spiderDose.peakSkinDoseMgy / raoDose.peakSkinDoseMgy;
    expect(ratio).toBeGreaterThan(2.5);
    expect(spiderDose.hotspotLaoRaoDeg).toBeGreaterThan(30);
    expect(spiderDose.hotspotCranCaudDeg).toBeLessThan(-15);

    // Cine (15 fps) delivers much higher dose rate than fluoro (7.5 fps)
    const fluoroDose = accumulateThoracicSkinDose(init, spiderView, 1.0, true, false);
    const cineDose = accumulateThoracicSkinDose(init, spiderView, 1.0, false, true);
    expect(cineDose.peakSkinDoseMgy / fluoroDose.peakSkinDoseMgy).toBeGreaterThan(7.5);
  });

  it('triggers ALARA advice cleanly at >=1000 mGy and escalates at >=2000 mGy', () => {
    let dose = createInitialThoracicSkinDose();
    // Run Spider cine until >= 1000 mGy
    let guard = 0;
    while (dose.peakSkinDoseMgy < 1000 && guard < 400) {
      dose = accumulateThoracicSkinDose(dose, spiderView, 1.0, false, true);
      guard++;
    }
    expect(dose.peakSkinDoseMgy).toBeGreaterThanOrEqual(1000);
    expect(dose.alaraAdvice).not.toBeNull();
    expect(dose.alaraAdvice!).toContain('ALARA Advisory');

    // Continue until >= 2000 mGy
    while (dose.peakSkinDoseMgy < 2000 && guard < 800) {
      dose = accumulateThoracicSkinDose(dose, spiderView, 1.0, false, true);
      guard++;
    }
    expect(dose.peakSkinDoseMgy).toBeGreaterThanOrEqual(2000);
    expect(dose.alaraAdvice).not.toBeNull();
    expect(dose.alaraAdvice!).toContain('ALARA Alert');
  });
});
