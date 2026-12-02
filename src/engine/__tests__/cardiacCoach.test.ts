import { describe, expect, it } from 'vitest';
import { getCardiacCases } from '../../data/cardiacCases';
import type { CardiacInputs, CardiacSimulationState } from '../../types/coronary';
import { computeCardiacCoach } from '../cardiacCoach';
import { createInitialCardiacSimState } from '../cardiacMetrics';
import {
  administerCoronaryDrug,
  deferPciWithOmt,
  equalizePressureWire,
  rotateActivePciTorque,
  setActivePciDevice,
  setIndeflatorTargetAtm,
  stepCardiacSimulation,
  triggerCardiacComplicationDrill,
} from '../pciPhysics';

const IDLE: CardiacInputs = {
  advanceSpeedMmPerSec: 0,
  torqueDeltaDeg: 0,
  fluoroPedalDown: false,
  injectingContrast: false,
  cineRequested: false,
  targetPressureAtm: null,
};

function findCase(id: string) {
  const c = getCardiacCases().find((x) => x.id === id);
  if (!c) throw new Error(`Missing cardiac case: ${id}`);
  return c;
}

function runCine(
  state: CardiacSimulationState,
  cardiacCase: ReturnType<typeof findCase>,
  steps = 20,
): CardiacSimulationState {
  let s = state;
  for (let i = 0; i < steps; i++) {
    s = stepCardiacSimulation(
      s,
      cardiacCase,
      { ...IDLE, fluoroPedalDown: true, cineRequested: true, injectingContrast: true },
      0.05,
    );
  }
  // Release cine pedal cleanly
  s = stepCardiacSimulation(s, cardiacCase, IDLE, 0.05);
  return s;
}

function advanceWireAcrossLesion(
  state: CardiacSimulationState,
  cardiacCase: ReturnType<typeof findCase>,
): CardiacSimulationState {
  let s = setActivePciDevice(state, 'wire');
  for (let i = 0; i < 150; i++) {
    s = stepCardiacSimulation(
      s,
      cardiacCase,
      { ...IDLE, advanceSpeedMmPerSec: 18, fluoroPedalDown: true },
      0.05,
    );
    if (
      s.hemo.pressureWireDistal &&
      s.coaxial.devices.wire.insertionMm >= cardiacCase.initialLesion.centerArcMm + 28
    ) {
      break;
    }
  }
  // Settle tip force back to calm baseline
  for (let i = 0; i < 10; i++) {
    s = stepCardiacSimulation(s, cardiacCase, IDLE, 0.05);
  }
  return s;
}

function centerActiveCatheterOnLesion(
  state: CardiacSimulationState,
  cardiacCase: ReturnType<typeof findCase>,
): CardiacSimulationState {
  let s = state;
  const id = s.coaxial.activeDevice;
  const len = s.coaxial.devices[id].lengthMm ?? (id === 'stent' ? 22 : 15);
  for (let i = 0; i < 120; i++) {
    const dev = s.coaxial.devices[id];
    const err = cardiacCase.initialLesion.centerArcMm - (dev.insertionMm - len * 0.5);
    if (Math.abs(err) <= 1.2) break;
    s = stepCardiacSimulation(
      s,
      cardiacCase,
      { ...IDLE, advanceSpeedMmPerSec: Math.max(-20, Math.min(20, err * 4)) },
      0.05,
    );
  }
  for (let i = 0; i < 10; i++) {
    s = stepCardiacSimulation(s, cardiacCase, IDLE, 0.05);
  }
  return s;
}

function inflateHoldAndDeflate(
  state: CardiacSimulationState,
  cardiacCase: ReturnType<typeof findCase>,
  targetAtm: number,
  holdSteps = 60,
): { peakState: CardiacSimulationState; deflatedState: CardiacSimulationState } {
  let s = setIndeflatorTargetAtm(state, targetAtm);
  for (let i = 0; i < holdSteps; i++) {
    s = stepCardiacSimulation(s, cardiacCase, IDLE, 0.05);
  }
  const peakState = s;
  s = setIndeflatorTargetAtm(s, 0);
  for (let i = 0; i < 30; i++) {
    s = stepCardiacSimulation(s, cardiacCase, IDLE, 0.05);
  }
  return { peakState, deflatedState: s };
}

describe('CoroVIST v5.0 Deterministic Cardiology Coach Engine (cardiacCoach.ts)', () => {
  it('1. Preempts normal workflow for all 5 urgent cath-lab emergencies with exact rescue CTAs', () => {
    const calcCase = findCase('calcific_lad_mid');
    const base = createInitialCardiacSimState(calcCase);

    // 1a. Ostial Damping / Ventricularization
    const sDamp = triggerCardiacComplicationDrill(base, 'damping');
    const cDamp = computeCardiacCoach({ simState: sDamp, cardiacCase: calcCase });
    expect(cDamp.tone).toBe('alarm');
    expect(cDamp.action?.id).toBe('pull_guide_back');
    expect(cDamp.highlight).toContain('device:guide');
    expect(cDamp.highlight).toContain('retract');

    // 1b. Ellis III Coronary Perforation (unpositioned -> select balloon; positioned -> seal leak 5 ATM; sealing -> progress)
    const sPerf = triggerCardiacComplicationDrill(base, 'perforation');
    const cPerfLoad = computeCardiacCoach({ simState: sPerf, cardiacCase: calcCase });
    expect(cPerfLoad.tone).toBe('alarm');
    expect(cPerfLoad.action?.id).toBe('select:balloon');

    let sPerfReady = advanceWireAcrossLesion(base, calcCase);
    sPerfReady = setActivePciDevice(sPerfReady, 'balloon');
    sPerfReady = centerActiveCatheterOnLesion(sPerfReady, calcCase);
    sPerfReady = triggerCardiacComplicationDrill(sPerfReady, 'perforation');
    const cPerfSeal = computeCardiacCoach({ simState: sPerfReady, cardiacCase: calcCase });
    expect(cPerfSeal.tone).toBe('alarm');
    expect(cPerfSeal.action?.id).toBe('inflate_tamponade');
    expect(cPerfSeal.highlight).toContain('inflate');

    let sPerfSealing = setIndeflatorTargetAtm(sPerfReady, 5);
    for (let i = 0; i < 35; i++) {
      sPerfSealing = stepCardiacSimulation(sPerfSealing, calcCase, IDLE, 0.05);
    }
    const cPerfHold = computeCardiacCoach({ simState: sPerfSealing, cardiacCase: calcCase });
    expect(cPerfHold.tone).toBe('alarm');
    expect(cPerfHold.progress).toBeGreaterThan(0);

    // 1c. Prolonged Balloon Ischemia (>= 12 s inflated)
    let sIsch = advanceWireAcrossLesion(base, calcCase);
    sIsch = setActivePciDevice(sIsch, 'balloon');
    sIsch = centerActiveCatheterOnLesion(sIsch, calcCase);
    sIsch = setIndeflatorTargetAtm(sIsch, 10);
    for (let i = 0; i < 270; i++) {
      sIsch = stepCardiacSimulation(sIsch, calcCase, IDLE, 0.05);
    }
    const cIsch = computeCardiacCoach({ simState: sIsch, cardiacCase: calcCase });
    expect(cIsch.tone).toBe('alarm');
    expect(cIsch.action?.id).toBe('deflate_balloon');
    expect(cIsch.highlight).toContain('deflate');

    // 1d. Acute No-Reflow
    const sNoRef = triggerCardiacComplicationDrill(base, 'no_reflow');
    const cNoRef = computeCardiacCoach({ simState: sNoRef, cardiacCase: calcCase });
    expect(cNoRef.tone).toBe('alarm');
    expect(cNoRef.action?.id).toBe('give_adenosine');
    expect(cNoRef.highlight).toContain('adenosine');

    // 1e. Coronary Vasospasm
    const sSpasm = triggerCardiacComplicationDrill(base, 'vasospasm');
    const cSpasm = computeCardiacCoach({ simState: sSpasm, cardiacCase: calcCase });
    expect(cSpasm.tone).toBe('alarm');
    expect(cSpasm.action?.id).toBe('give_nitro');
    expect(cSpasm.highlight).toContain('nitro');
  });

  it('2. Guides complete primary PCI progression on Anterior STEMI (stemi_lad_prox) without unnecessary FFR delay', () => {
    const stemi = findCase('stemi_lad_prox');
    let s = createInitialCardiacSimState(stemi);

    // Phase 0: Baseline angiogram
    const c0 = computeCardiacCoach({ simState: s, cardiacCase: stemi });
    expect(c0.tone).toBe('step');
    expect(c0.phaseIndex).toBe(0);
    expect(c0.action?.id).toBe('run_cine');

    // Phase 1: Wire across Prox LAD occlusion
    s = runCine(s, stemi);
    const c1 = computeCardiacCoach({ simState: s, cardiacCase: stemi });
    expect(c1.tone).toBe('step');
    expect(c1.phaseIndex).toBe(1);
    expect(c1.highlight).toContain('advance');
    expect(c1.secondaryAction?.id).toBe('toggle_roadmap');

    // Once wire crosses STEMI occlusion -> straight to Phase 2 Pre-Dil (skip FFR in acute STEMI!)
    s = advanceWireAcrossLesion(s, stemi);
    const c2Select = computeCardiacCoach({ simState: s, cardiacCase: stemi });
    expect(c2Select.tone).toBe('step');
    expect(c2Select.phaseIndex).toBe(2);
    expect(c2Select.action?.id).toBe('select:balloon');

    s = setActivePciDevice(s, 'balloon');
    const c2Pos = computeCardiacCoach({ simState: s, cardiacCase: stemi });
    expect(c2Pos.highlight).toContain('advance');

    s = centerActiveCatheterOnLesion(s, stemi);
    const c2Inf = computeCardiacCoach({ simState: s, cardiacCase: stemi });
    expect(c2Inf.action?.id).toBe('inflate_nominal');

    const preDil = inflateHoldAndDeflate(s, stemi, 10, 65);
    const c2Deflate = computeCardiacCoach({ simState: preDil.peakState, cardiacCase: stemi });
    expect(c2Deflate.action?.id).toBe('deflate_balloon');
    s = preDil.deflatedState;

    // Phase 3: Select, position, deploy DES
    const c3Select = computeCardiacCoach({ simState: s, cardiacCase: stemi });
    expect(c3Select.phaseIndex).toBe(3);
    expect(c3Select.action?.id).toBe('select:stent');

    s = setActivePciDevice(s, 'stent');
    s = centerActiveCatheterOnLesion(s, stemi);
    const c3Inf = computeCardiacCoach({ simState: s, cardiacCase: stemi });
    expect(c3Inf.action?.id).toBe('inflate_nominal');

    s = inflateHoldAndDeflate(s, stemi, 12, 65).deflatedState;

    // Phase 4: Final confirmation cine -> Success!
    const c4Cine = computeCardiacCoach({ simState: s, cardiacCase: stemi });
    expect(c4Cine.tone).toBe('step');
    expect(c4Cine.phaseIndex).toBe(4);
    expect(c4Cine.action?.id).toBe('run_cine');

    s = runCine(s, stemi, 25);
    const cDone = computeCardiacCoach({ simState: s, cardiacCase: stemi });
    expect(cDone.tone).toBe('success');
    expect(cDone.action?.id).toBe('open_results');
  });

  it('3. Guides Calcific Mid-LAD PCI (calcific_lad_mid) through physiology, IVUS hint, DES under-expansion, and 18 ATM NC calcium fracture', () => {
    const calc = findCase('calcific_lad_mid');
    let s = createInitialCardiacSimState(calc);
    s = runCine(s, calc);
    s = advanceWireAcrossLesion(s, calc);

    // Non-STEMI <90%: prompts resting iFR then Adenosine FFR
    const cIfr = computeCardiacCoach({ simState: s, cardiacCase: calc });
    expect(cIfr.action?.id).toBe('measure_ifr');

    s = equalizePressureWire(s);
    const cFfr = computeCardiacCoach({ simState: s, cardiacCase: calc });
    expect(cFfr.action?.id).toBe('give_adenosine');

    s = administerCoronaryDrug(s, 'adenosine').state;
    // Ischemic FFR (~0.62 <= 0.80) -> proceeds to Pre-Dil with IVUS secondary suggestion
    const cPreDil = computeCardiacCoach({ simState: s, cardiacCase: calc });
    expect(cPreDil.phaseIndex).toBe(2);
    expect(cPreDil.action?.id).toBe('select:balloon');
    expect(cPreDil.secondaryAction?.id).toBe('open_ivus');

    s = setActivePciDevice(s, 'balloon');
    s = centerActiveCatheterOnLesion(s, calc);
    s = inflateHoldAndDeflate(s, calc, 10, 55).deflatedState;

    // Deploy DES at 12 ATM -> trapped at ~74% expansion by 270° calcium!
    s = setActivePciDevice(s, 'stent');
    s = centerActiveCatheterOnLesion(s, calc);
    const desRun = inflateHoldAndDeflate(s, calc, 12, 55);
    // While inflated with dog-boning, coach prompts deflation to switch to NC
    const cDogBone = computeCardiacCoach({ simState: desRun.peakState, cardiacCase: calc });
    expect(cDogBone.action?.id).toBe('deflate_balloon');
    s = desRun.deflatedState;

    expect(s.lesion.stented).toBe(true);
    expect(s.lesion.stentExpansionPct).toBeLessThan(85);

    // Coach immediately prescribes NC Balloon + StentBoost secondary CTA!
    const cNcSelect = computeCardiacCoach({ simState: s, cardiacCase: calc });
    expect(cNcSelect.phaseIndex).toBe(3);
    expect(cNcSelect.action?.id).toBe('select:nc_balloon');
    expect(cNcSelect.secondaryAction?.id).toBe('open_stentboost');
    expect(cNcSelect.body.toLowerCase()).toContain('calcium');

    s = setActivePciDevice(s, 'nc_balloon');
    s = centerActiveCatheterOnLesion(s, calc);
    const cNcInflate = computeCardiacCoach({ simState: s, cardiacCase: calc });
    expect(cNcInflate.action?.id).toBe('inflate_high_nc');
    expect(cNcInflate.secondaryAction?.id).toBe('open_stentboost');

    // Inflate NC to 18 ATM -> cracks calcium & achieves >= 95% expansion!
    s = inflateHoldAndDeflate(s, calc, 18, 60).deflatedState;
    expect(s.lesion.calciumFractured).toBe(true);
    expect(s.lesion.stentExpansionPct).toBeGreaterThanOrEqual(95);

    // Final confirmation cine -> Complete!
    const cFinal = computeCardiacCoach({ simState: s, cardiacCase: calc });
    expect(cFinal.phaseIndex).toBe(4);
    expect(cFinal.action?.id).toBe('run_cine');

    s = runCine(s, calc, 25);
    const cDone = computeCardiacCoach({ simState: s, cardiacCase: calc });
    expect(cDone.tone).toBe('success');
    expect(cDone.action?.id).toBe('open_results');
  });

  it('4. Guides Borderline LCx Physiology Deferral (borderline_lcx_ffr) through iFR -> Adenosine FFR > 0.80 -> Defer to medical therapy', () => {
    const bord = findCase('borderline_lcx_ffr');
    let s = createInitialCardiacSimState(bord);

    expect(computeCardiacCoach({ simState: s, cardiacCase: bord }).stepCount).toBe(4);
    s = runCine(s, bord);
    s = advanceWireAcrossLesion(s, bord);

    // Step 1: Measure resting iFR
    const cIfr = computeCardiacCoach({ simState: s, cardiacCase: bord });
    expect(cIfr.action?.id).toBe('measure_ifr');
    expect(cIfr.highlight).toContain('ifr');

    // Step 2: Give Adenosine for stress FFR
    s = equalizePressureWire(s);
    const cFfr = computeCardiacCoach({ simState: s, cardiacCase: bord });
    expect(cFfr.phaseIndex).toBe(2);
    expect(cFfr.action?.id).toBe('give_adenosine');
    expect(cFfr.highlight).toContain('adenosine');

    // Step 3: FFR > 0.80 -> Safe to defer to medical therapy!
    s = administerCoronaryDrug(s, 'adenosine').state;
    expect(s.hemo.ffrValue).toBeGreaterThan(0.8);
    const cDefer = computeCardiacCoach({ simState: s, cardiacCase: bord });
    expect(cDefer.phaseIndex).toBe(3);
    expect(cDefer.title).toContain('Safe to defer');
    expect(cDefer.action?.id).toBe('defer_omt');
    expect(cDefer.highlight).toContain('defer');

    // Step 4: Deferring completes the case cleanly!
    s = deferPciWithOmt(s);
    const cDone = computeCardiacCoach({ simState: s, cardiacCase: bord });
    expect(cDone.tone).toBe('success');
    expect(cDone.action?.id).toBe('open_results');
  });

  it('5. Handles Exam Mode, Auto Demo, off-target wire steering, guide kick-out, and zero neuro terminology', () => {
    const calc = findCase('calcific_lad_mid');
    const base = createInitialCardiacSimState(calc);

    // Exam Mode hides guidance
    const cExam = computeCardiacCoach({
      simState: { ...base, examMode: true },
      cardiacCase: calc,
    });
    expect(cExam.tone).toBe('exam');
    expect(cExam.stepIndex).toBeNull();
    expect(cExam.action).toBeUndefined();
    expect(cExam.highlight).toEqual([]);

    // Auto Demo offers Stop demo
    const cDemo = computeCardiacCoach({
      simState: { ...base, autopilotActive: true, autopilotPhase: 'Phase 2: Wiring Mid LAD' },
      cardiacCase: calc,
    });
    expect(cDemo.tone).toBe('demo');
    expect(cDemo.action?.id).toBe('stop_demo');
    expect(cDemo.action?.shortcut).toBe('P');

    // Guide kick-out caution
    const sKick: CardiacSimulationState = {
      ...base,
      coaxial: {
        ...base.coaxial,
        guideSeating: { ...base.coaxial.guideSeating, status: 'kicked_out' },
      },
    };
    const cKick = computeCardiacCoach({ simState: sKick, cardiacCase: calc });
    expect(cKick.tone).toBe('caution');
    expect(cKick.action?.id).toBe('select:guide');

    // Deliberately steer wire into First Diagonal (D1) -> coach detects off-target side branch!
    const d1First = calc.graph.orderedNodeIds.find((id) => id.startsWith('d1_'))!;
    const d1ParentArc = calc.graph.nodes[calc.graph.nodes[d1First].parentId!].arcLengthFromRoot;
    let sWrong = runCine(base, calc);
    for (let i = 0; i < 80; i++) {
      if (sWrong.coaxial.devices.wire.insertionMm >= d1ParentArc - 6) break;
      sWrong = stepCardiacSimulation(sWrong, calc, { ...IDLE, advanceSpeedMmPerSec: 15 }, 0.05);
    }
    sWrong = rotateActivePciTorque(sWrong, calc.graph, 180);
    for (let i = 0; i < 45; i++) {
      sWrong = stepCardiacSimulation(sWrong, calc, { ...IDLE, advanceSpeedMmPerSec: 15 }, 0.05);
    }
    for (let i = 0; i < 10; i++) {
      sWrong = stepCardiacSimulation(sWrong, calc, IDLE, 0.05);
    }
    const cWrong = computeCardiacCoach({ simState: sWrong, cardiacCase: calc });
    expect(cWrong.tone).toBe('step');
    expect(cWrong.highlight).toContain('retract');
    expect(cWrong.highlight).toContain('steerLeft');
    // Confirm strictly cardiology-only terminology
    const combinedText = `${cWrong.title} ${cWrong.body}`.toLowerCase();
    expect(combinedText).not.toMatch(/stroke|thrombectomy|stentriever|carotid|cerebral|mtici/);
  });
});
