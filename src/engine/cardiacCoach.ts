// ============================================================================
// CoroVIST v5.0 — Deterministic Interventional Cardiology Coach Engine
// Pure, React-free function mapping live CardiacSimulationState + CardiacCase
// into one calm, plain-English + clinical cardiology instruction & CTA.
// ============================================================================

import type {
  CardiacCoachState,
  CardiacCoachTarget,
} from '../components/procedureTypes';
import type {
  CardiacCase,
  CardiacSimulationState,
  CardiacWarning,
  CoronaryGraph,
  CoronaryNode,
  PciDeviceState,
} from '../types/coronary';
import { clamp, getPathFromRoot } from './coronaryHemodynamics';

export interface CardiacCoachInput {
  simState: CardiacSimulationState;
  cardiacCase: CardiacCase;
  replayActive?: boolean;
  activeNotice?: CardiacWarning | null;
}

const CENTER_TOLERANCE_MM = 4.5;
const BALLOON_HOLD_TARGET_SEC = 2.5;
const PROLONGED_ISCHEMIA_WARN_SEC = 12.0;

/**
 * Checks whether a balloon/stent catheter is positioned across the target lesion
 * (or a specified target node such as a perforation rent) along the same arterial trunk.
 */
function measureDeviceAlignment(
  graph: CoronaryGraph,
  dev: PciDeviceState,
  targetNodeId: string,
  targetCenterArcMm: number,
): {
  onTargetBranch: boolean;
  centered: boolean;
  signedDistMm: number;
  absDistMm: number;
} {
  const devLen = dev.lengthMm ?? (dev.id === 'stent' ? 22 : 15);
  const devCenterArc = dev.insertionMm - devLen * 0.5;
  const signedDistMm = targetCenterArcMm - devCenterArc;
  const absDistMm = Math.abs(signedDistMm);
  const onTargetBranch =
    dev.inserted &&
    (dev.pathNodeIds.includes(targetNodeId) ||
      getPathFromRoot(graph, targetNodeId).includes(dev.tipNodeId));
  const centered =
    dev.inserted &&
    dev.pathNodeIds.includes(targetNodeId) &&
    absDistMm <= CENTER_TOLERANCE_MM;
  return { onTargetBranch, centered, signedDistMm, absDistMm };
}

/**
 * Checks whether the coronary wire is still on the target artery path
 * (either proximal ancestor on the way to the lesion, or already crossing/distal to it).
 */
function isWireOnTargetPath(
  graph: CoronaryGraph,
  wire: PciDeviceState,
  lesionAnchorNodeId: string,
): boolean {
  if (!wire.inserted) return true;
  if (wire.pathNodeIds.includes(lesionAnchorNodeId)) return true;
  const targetPath = getPathFromRoot(graph, lesionAnchorNodeId);
  if (targetPath.includes(wire.tipNodeId)) return true;
  const lastId = wire.pathNodeIds[wire.pathNodeIds.length - 1];
  return Boolean(lastId && targetPath.includes(lastId));
}

function getVesselShortName(graph: CoronaryGraph, nodeId: string): string {
  const node: CoronaryNode | undefined = graph.nodes[nodeId];
  return node?.segmentName || node?.scctAbbr || 'side branch';
}

function needsStentOptimization(state: CardiacSimulationState): boolean {
  const { lesion, coaxial } = state;
  if (!lesion.stented) return false;
  return (
    lesion.stentExpansionPct < 90 ||
    (lesion.calcificationArcDeg >= 180 && !lesion.calciumFractured) ||
    coaxial.indeflator.dogBoning > 0.25
  );
}

function isFfrMeasured(state: CardiacSimulationState): boolean {
  return (
    state.hemo.hyperemiaActiveSec > 0 ||
    state.metrics.warnings.some((w) => w.code === 'IC_ADENOSINE')
  );
}

function isPhysiologyWorkupAppropriate(
  state: CardiacSimulationState,
  cardiacCase: CardiacCase,
): boolean {
  if (state.lesion.stented) return false;
  if (cardiacCase.shouldDeferPci) return true;
  return (
    cardiacCase.clinicalSyndrome !== 'STEMI' &&
    state.lesion.initialStenosisPct < 90 &&
    !state.lesion.preDilated &&
    !isFfrMeasured(state)
  );
}

export function computeCardiacCoach(input: CardiacCoachInput): CardiacCoachState {
  const { simState, cardiacCase, replayActive = false, activeNotice = null } = input;
  const { coaxial, lesion, hemo, contrast, complications, metrics } = simState;
  const graph = cardiacCase.graph;

  const isDeferCase = Boolean(cardiacCase.shouldDeferPci);
  const stepCount = isDeferCase ? 4 : 5;
  const guideStatus = coaxial.guideSeating.status;
  const activeDev = coaxial.devices[coaxial.activeDevice];
  const indef = coaxial.indeflator;
  const vesselLabel = cardiacCase.targetVesselLabel;

  const needsPostDil = needsStentOptimization(simState);
  const wire = coaxial.devices.wire;
  const wireCrossed =
    hemo.pressureWireDistal ||
    (wire.inserted &&
      wire.pathNodeIds.includes(lesion.anchorNodeId) &&
      wire.insertionMm >= lesion.centerArcMm + lesion.lengthMm * 0.35);

  const baselineCineDone = metrics.cineRunsCount >= 1;
  const ffrMeasured = isFfrMeasured(simState);

  // Compute current high-level phase (0..stepCount-1) for the minimalist top stepper
  const computePhaseIndex = (): number => {
    if (isDeferCase) {
      if (!baselineCineDone || guideStatus === 'unengaged') return 0;
      if (!wireCrossed || !hemo.wireEqualized) return 1;
      if (!ffrMeasured) return 2;
      return 3;
    }
    if (!baselineCineDone || guideStatus === 'unengaged') return 0;
    if (!wireCrossed || isPhysiologyWorkupAppropriate(simState, cardiacCase)) return 1;
    if (lesion.initialStenosisPct >= 75 && !lesion.preDilated && !lesion.stented) return 2;
    if (!lesion.stented || needsPostDil) return 3;
    return 4;
  };
  const phaseIndex = computePhaseIndex();

  // ==========================================================================
  // Priority 1 — Urgent Cath-Lab Emergencies (always preempt normal guidance)
  // ==========================================================================

  // 1a. Ostial Pressure Damping / Ventricularization
  if (
    guideStatus === 'damped' ||
    guideStatus === 'ventricularized' ||
    hemo.pressureStatus === 'damped' ||
    hemo.pressureStatus === 'ventricularized'
  ) {
    const isVent =
      guideStatus === 'ventricularized' || hemo.pressureStatus === 'ventricularized';
    return {
      tone: 'alarm',
      stepIndex: null,
      stepCount,
      phaseIndex,
      title: isVent
        ? 'Ventricularized aortic pressure — pull guide back'
        : 'Damped aortic pressure — pull guide back',
      body: isVent
        ? `Guide tip is wedged in the coronary ostium (Ao ${hemo.systolicAo}/${hemo.diastolicAo}). NEVER inject contrast while ventricularized — retract [S] 2–4 mm now.`
        : `Guide tip is choking ostial flow (Ao ${hemo.systolicAo}/${hemo.diastolicAo}). Never inject dye while damped — ease the guide back [S] until the dicrotic notch returns.`,
      action: { id: 'pull_guide_back', label: 'Pull guide back', shortcut: 'S' },
      highlight: ['device:guide', 'retract'],
    };
  }

  // 1b. Ellis III Coronary Perforation + Tamponade Rescue
  if (complications.perforation.active && !complications.perforation.sealed) {
    const perfNodeId = complications.perforation.nodeId ?? lesion.anchorNodeId;
    const perfArc = graph.nodes[perfNodeId]?.arcLengthFromRoot ?? lesion.centerArcMm;
    const tamponadePct = Math.round(complications.perforation.tamponadeProgress * 100);

    const activeIsBalloon =
      coaxial.activeDevice === 'balloon' ||
      coaxial.activeDevice === 'nc_balloon' ||
      coaxial.activeDevice === 'stent';
    const balloonDev = activeIsBalloon
      ? activeDev
      : coaxial.devices.balloon.inserted
        ? coaxial.devices.balloon
        : coaxial.devices.nc_balloon;
    const align = measureDeviceAlignment(graph, balloonDev, perfNodeId, perfArc);

    const activelySealing =
      align.onTargetBranch &&
      align.absDistMm <= 18 &&
      indef.pressureAtm >= 3.5 &&
      indef.pressureAtm <= 7.5;

    if (activelySealing) {
      return {
        tone: 'alarm',
        stepIndex: null,
        stepCount,
        phaseIndex,
        title: `Sealing coronary perforation (${tamponadePct}%)`,
        body: `Hold gentle ${indef.pressureAtm.toFixed(0)} ATM balloon tamponade across the leak until extravasation stops and blood pressure recovers.`,
        progress: clamp(complications.perforation.tamponadeProgress, 0.05, 1),
        highlight: ['indeflator'],
      };
    }

    if (align.onTargetBranch && align.absDistMm <= 12) {
      return {
        tone: 'alarm',
        stepIndex: null,
        stepCount,
        phaseIndex,
        title: 'Ellis III coronary perforation — seal the leak',
        body: 'Active vessel extravasation into the pericardium. Inflate the balloon gently to 5 ATM across the rent to stop bleeding and prevent cardiac tamponade.',
        action: { id: 'inflate_tamponade', label: 'Seal leak (5 ATM)' },
        highlight: ['indeflator', 'inflate'],
      };
    }

    if (!activeIsBalloon) {
      return {
        tone: 'alarm',
        stepIndex: null,
        stepCount,
        phaseIndex,
        title: 'Ellis III coronary perforation — load tamponade balloon',
        body: 'Vessel wall leak detected. Select the balloon [3], advance it across the leak, and inflate gently to 5 ATM for prolonged tamponade.',
        action: { id: 'select:balloon', label: 'Select balloon', shortcut: '3' },
        highlight: ['device:balloon'],
      };
    }

    const moveWord = align.signedDistMm >= 0 ? 'Advance [W]' : 'Pull back [S]';
    const moveTarget: CardiacCoachTarget = align.signedDistMm >= 0 ? 'advance' : 'retract';
    return {
      tone: 'alarm',
      stepIndex: null,
      stepCount,
      phaseIndex,
      title: 'Ellis III perforation — position balloon over leak',
      body: `${moveWord} ~${Math.max(1, Math.round(align.absDistMm))} mm to cover the rent, then inflate gently to 5 ATM to seal the bleeding.`,
      highlight: [moveTarget],
    };
  }

  // 1c. Prolonged Balloon Ischemia (>= 12 s inflated OR active ischemia with balloon still up)
  if (
    (indef.inflationDurationSec >= PROLONGED_ISCHEMIA_WARN_SEC ||
      complications.ischemia.active) &&
    indef.pressureAtm > 1.0
  ) {
    return {
      tone: 'alarm',
      stepIndex: null,
      stepCount,
      phaseIndex,
      title: 'Prolonged balloon ischemia — deflate immediately',
      body: `Coronary flow has been blocked for ${Math.round(indef.inflationDurationSec)} s (ST ↑ ${hemo.stElevationMm.toFixed(1)} mm). Deflate [0] right away to restore blood flow and stop arrhythmias.`,
      action: { id: 'deflate_balloon', label: 'Deflate now', shortcut: '0' },
      highlight: ['deflate', 'indeflator'],
    };
  }

  // 1d. Acute No-Reflow / Slow-Flow
  if (complications.noReflow.active) {
    const recovering = complications.noReflow.adenosineActiveSec > 0;
    return {
      tone: 'alarm',
      stepIndex: null,
      stepCount,
      phaseIndex,
      title: recovering
        ? 'Reversing no-reflow with intracoronary adenosine'
        : 'No-reflow detected — give intracoronary adenosine',
      body: recovering
        ? 'Microvascular vasodilator is clearing distal thrombus plugs — watch TIMI flow recover to TIMI 3 on the monitor.'
        : 'The artery looks open, but tiny clot debris plugged the downstream microcirculation (TIMI slow-flow). Give IC Adenosine [F] immediately to reopen flow.',
      action: { id: 'give_adenosine', label: 'Give Adenosine', shortcut: 'F' },
      progress: recovering
        ? clamp(1 - complications.noReflow.severity / 0.78, 0.1, 0.96)
        : undefined,
      highlight: ['adenosine'],
    };
  }

  // 1e. Coronary Vasospasm
  if (complications.vasospasm.active) {
    const recovering = complications.vasospasm.ntgActiveSec > 0;
    return {
      tone: 'alarm',
      stepIndex: null,
      stepCount,
      phaseIndex,
      title: recovering
        ? 'Relaxing coronary vasospasm with IC nitroglycerin'
        : 'Coronary vasospasm — give IC nitroglycerin',
      body: recovering
        ? 'Vasodilator active — smooth-muscle constriction is relaxing back to normal vessel caliber.'
        : 'Arterial wall spasm has sharply narrowed the lumen and restricted flow. Administer intracoronary Nitroglycerin [N] to relax the artery.',
      action: { id: 'give_nitro', label: 'Give IC Nitro', shortcut: 'N' },
      progress: recovering
        ? clamp(1 - complications.vasospasm.severity / 0.55, 0.1, 0.96)
        : undefined,
      highlight: ['nitro'],
    };
  }

  // ==========================================================================
  // Priority 2 — Active Demo / Blind Exam / Procedure Complete
  // ==========================================================================

  if (simState.autopilotActive) {
    return {
      tone: 'demo',
      stepIndex: null,
      stepCount,
      phaseIndex,
      title: simState.autopilotPhase || 'Auto Demo in progress',
      body: 'Watch how each cardiology step unfolds on X-ray and the live ECG/pressure strip. Press [P] or Stop demo anytime to take over manually.',
      action: { id: 'stop_demo', label: 'Stop demo', shortcut: 'P' },
      highlight: [],
    };
  }

  if (simState.examMode) {
    return {
      tone: 'exam',
      stepIndex: null,
      stepCount,
      phaseIndex,
      title: 'Exam mode — guidance hidden',
      body: 'Perform the procedure using the X-ray and live ECG/pressure monitor. Click Finish when done.',
      highlight: [],
    };
  }

  // Completed — Appropriate OMT Deferral OR Complete TIMI 3 Optimized PCI
  const deferralComplete =
    isDeferCase && metrics.deferredPciAppropriately && !lesion.stented;
  const pciComplete =
    !isDeferCase &&
    lesion.stented &&
    metrics.finalCinePerformed &&
    hemo.timiGrade === 3 &&
    !needsPostDil;

  if (deferralComplete || pciComplete) {
    return {
      tone: 'success',
      stepIndex: null,
      stepCount,
      phaseIndex: stepCount - 1,
      title: deferralComplete
        ? `Case complete — safely deferred to medical therapy (FFR ${hemo.ffrValue.toFixed(2)})`
        : `Case complete — TIMI 3 flow restored (${Math.round(lesion.stentExpansionPct)}% stent expansion)`,
      body: deferralComplete
        ? 'Excellent clinical judgment: physiologic testing confirmed this narrowing is non-ischemic, avoiding an unnecessary stent.'
        : `Brisk TIMI 3 coronary flow confirmed on final cine with post-PCI FFR ${hemo.ffrValue.toFixed(2)}. Review your scorecard and radiation stewardship.`,
      action: { id: 'open_results', label: 'See case results' },
      highlight: [],
    };
  }

  if (replayActive) {
    return {
      tone: 'guide',
      stepIndex: null,
      stepCount,
      phaseIndex,
      title: 'Reviewing 15 fps cine replay',
      body: 'Scrub the angiogram loop to inspect vessel caliber, calcium, and landing zones, then exit replay to continue the procedure.',
      highlight: [],
    };
  }

  // ==========================================================================
  // Priority 3 — Active Real-Time Cautions & Active Inflation / Cine Progress
  // ==========================================================================

  // 3a. Guide Catheter Kicked Out
  if (guideStatus === 'kicked_out') {
    if (coaxial.activeDevice !== 'guide') {
      return {
        tone: 'caution',
        stepIndex: null,
        stepCount,
        phaseIndex,
        title: 'Guide catheter backed out of the ostium',
        body: 'Heavy forward resistance pushed the guide into the aortic root. Select Guide catheter [1] and gently re-seat it coaxially.',
        action: { id: 'select:guide', label: 'Select guide catheter', shortcut: '1' },
        highlight: ['device:guide'],
      };
    }
    return {
      tone: 'caution',
      stepIndex: null,
      stepCount,
      phaseIndex,
      title: 'Re-engage guide catheter coaxially',
      body: 'Advance [W] gently 2–4 mm back into the coronary ostium while watching the red Ao trace stay crisp and undamped.',
      highlight: ['advance'],
    };
  }

  // 3b. Active Balloon Inflation Hold -> Deflate Prompt
  if (indef.pressureAtm >= 1.5 && indef.connectedDevice) {
    const isDogBoningStent =
      indef.connectedDevice === 'stent' &&
      indef.dogBoning > 0.35 &&
      lesion.calcificationArcDeg >= 180 &&
      !lesion.calciumFractured;

    if (indef.inflationDurationSec < BALLOON_HOLD_TARGET_SEC && !isDogBoningStent) {
      return {
        tone: 'working',
        stepIndex: null,
        stepCount,
        phaseIndex,
        title: `Inflating at ${indef.pressureAtm.toFixed(1)} ATM (${indef.inflatedDiameterMm.toFixed(2)} mm)`,
        body: 'Hold briefly so the plaque or stent expands evenly against the arterial wall, then deflate promptly to restore coronary flow.',
        progress: clamp(indef.inflationDurationSec / BALLOON_HOLD_TARGET_SEC, 0.08, 1),
        highlight: ['indeflator'],
      };
    }

    return {
      tone: 'caution',
      stepIndex: null,
      stepCount,
      phaseIndex,
      title: isDogBoningStent
        ? 'Calcific waist pinching stent — deflate and switch to NC balloon'
        : 'Deflate balloon to restore coronary flow',
      body: isDogBoningStent
        ? 'Heavy calcium caused hourglass dog-boning on the stent balloon. Deflate [0] now, then post-dilate with the high-pressure NC balloon [5].'
        : 'Expansion is complete — deflate [0] promptly to reopen blood flow and prevent myocardial ischemia.',
      action: { id: 'deflate_balloon', label: 'Deflate balloon', shortcut: '0' },
      highlight: ['deflate', 'indeflator'],
    };
  }

  // 3c. High Tip Force / Wire or Catheter Buckling
  if (activeDev.tipForceN >= 0.72 || activeDev.buckling) {
    return {
      tone: 'caution',
      stepIndex: null,
      stepCount,
      phaseIndex,
      title: 'High resistance at device tip — ease back gently',
      body: `Tip force reached ${activeDev.tipForceN.toFixed(2)} N. Pull back slightly [S] and rotate the tip [A]/[D] rather than forcing against the vessel wall.`,
      highlight: ['retract', 'steerLeft', 'steerRight'],
    };
  }

  // 3d. Active 15 fps Cine Recording
  if (contrast.cineActive) {
    return {
      tone: 'working',
      stepIndex: null,
      stepCount,
      phaseIndex,
      title: 'Recording 15 fps coronary cine angiogram',
      body: 'Hold steady as dye fills the coronary tree so you can evaluate vessel size, blockage severity, and TIMI flow.',
      progress: clamp(contrast.cineElapsedSec / 1.4, 0.1, 1),
      highlight: ['cine'],
    };
  }

  // 3e. Explicit Actionable Notice (e.g., off-lesion stent warning or CI-AKI contrast limit)
  if (
    activeNotice &&
    (activeNotice.code === 'STENT_OFF_LESION' ||
      activeNotice.code === 'BALLOON_INFLATED_LOCK' ||
      activeNotice.code === 'CONTRAST_LIMIT_EXCEEDED' ||
      activeNotice.code === 'CONTRAST_2X_EGFR')
  ) {
    return {
      tone: activeNotice.severity === 'critical' ? 'alarm' : 'caution',
      stepIndex: null,
      stepCount,
      phaseIndex,
      title:
        activeNotice.code === 'CONTRAST_LIMIT_EXCEEDED'
          ? 'Kidney contrast limit exceeded (>3× eGFR)'
          : activeNotice.code === 'CONTRAST_2X_EGFR'
            ? 'Approaching renal contrast limit (>2× eGFR)'
            : activeNotice.code === 'STENT_OFF_LESION'
              ? 'Stent is off the target narrowing'
              : 'Balloon still inflated',
      body: activeNotice.message,
      dismissible: true,
      highlight:
        activeNotice.code === 'BALLOON_INFLATED_LOCK' ? ['deflate', 'indeflator'] : [],
    };
  }

  // ==========================================================================
  // Priority 4 — Smart Guided Step-by-Step Cardiology Workflow
  // ==========================================================================

  // --------------------------------------------------------------------------
  // Phase 0 — Engage Coaxially & Baseline Coronary Angiogram
  // --------------------------------------------------------------------------
  if (guideStatus === 'unengaged') {
    if (coaxial.activeDevice !== 'guide') {
      return {
        tone: 'step',
        stepIndex: 0,
        stepCount,
        phaseIndex: 0,
        title: `Engage the ${cardiacCase.recommendedGuide} guide catheter`,
        body: 'A coaxially seated guide catheter delivers dye cleanly and gives stable backup support for wiring and stenting.',
        action: { id: 'select:guide', label: 'Select guide catheter', shortcut: '1' },
        highlight: ['device:guide'],
      };
    }
    return {
      tone: 'step',
      stepIndex: 0,
      stepCount,
      phaseIndex: 0,
      title: 'Advance guide gently into the coronary ostium',
      body: 'Hold [W] to seat the guide 2–3 mm inside the ostium while confirming a crisp, undamped red Ao waveform.',
      highlight: ['advance'],
    };
  }

  if (!baselineCineDone) {
    return {
      tone: 'step',
      stepIndex: 0,
      stepCount,
      phaseIndex: 0,
      title: 'Take a baseline coronary angiogram',
      body: `Shoot a short 15 fps cine run [X] to visualize the ${vesselLabel} blockage, measure artery size, and seed your Dynamic Coronary Roadmap.`,
      action: { id: 'run_cine', label: 'Shoot cine', shortcut: 'X' },
      highlight: ['cine'],
    };
  }

  // --------------------------------------------------------------------------
  // Phase 1 — Wire Across Narrowing & Physiology Assessment (iFR / FFR)
  // --------------------------------------------------------------------------
  if (!wireCrossed) {
    if (coaxial.activeDevice !== 'wire') {
      return {
        tone: 'step',
        stepIndex: 1,
        stepCount,
        phaseIndex: 1,
        title: 'Select the 0.014″ coronary wire',
        body: `You need a soft workhorse wire across the ${vesselLabel} narrowing to create a safe rail for physiology checks, balloons, and stents.`,
        action: { id: 'select:wire', label: 'Select coronary wire', shortcut: '2' },
        highlight: ['device:wire'],
      };
    }

    const onTarget = isWireOnTargetPath(graph, wire, lesion.anchorNodeId);
    if (!onTarget) {
      const wrongBranchName = getVesselShortName(graph, wire.tipNodeId);
      return {
        tone: 'step',
        stepIndex: 1,
        stepCount,
        phaseIndex: 1,
        title: `Wire entered ${wrongBranchName} — steer back to ${vesselLabel}`,
        body: `Pull back [S] just before the fork, rotate the J-tip [A]/[D] toward ${vesselLabel}, then advance [W] cleanly across the narrowing.`,
        highlight: ['retract', 'steerLeft', 'steerRight'],
      };
    }

    const distToCrossMm = Math.max(
      1,
      Math.round(lesion.centerArcMm + lesion.lengthMm * 0.35 - wire.insertionMm),
    );
    const showRoadmapAction =
      simState.fluoroMode !== 'roadmap'
        ? { id: 'toggle_roadmap' as const, label: 'Show roadmap', shortcut: 'R' }
        : undefined;

    return {
      tone: 'step',
      stepIndex: 1,
      stepCount,
      phaseIndex: 1,
      title: `Advance wire across the ${vesselLabel} narrowing`,
      body: `Hold [W] gently (~${distToCrossMm} mm to distal landing zone). Steer with [A]/[D] if needed — neutral torque tracks straight down the main trunk.`,
      secondaryAction: showRoadmapAction,
      highlight: ['advance'],
    };
  }

  // Non-STEMI Physiology Workup (iFR -> Adenosine FFR -> Defer OMT or Proceed to PCI)
  if (isPhysiologyWorkupAppropriate(simState, cardiacCase)) {
    if (!hemo.wireEqualized) {
      return {
        tone: 'step',
        stepIndex: 1,
        stepCount,
        phaseIndex: 1,
        title: 'Measure resting pressure (iFR)',
        body: 'Equalize the pressure sensor [E] to compare distal coronary pressure (Pd) to aortic pressure (Ao) during diastole — iFR ≤ 0.89 indicates flow-limiting ischemia.',
        action: { id: 'measure_ifr', label: 'Measure iFR', shortcut: 'E' },
        highlight: ['ifr'],
      };
    }

    if (!ffrMeasured) {
      return {
        tone: 'step',
        stepIndex: isDeferCase ? 2 : 1,
        stepCount,
        phaseIndex: isDeferCase ? 2 : 1,
        title: 'Give adenosine for stress FFR',
        body: `Resting iFR is ${hemo.ifrValue.toFixed(2)}. Give IC Adenosine [F] for maximal coronary flow: FFR ≤ 0.80 confirms ischemia (stent), whereas FFR > 0.80 is safe to treat medically.`,
        action: { id: 'give_adenosine', label: 'Give Adenosine (FFR)', shortcut: 'F' },
        highlight: ['adenosine'],
      };
    }

    if (isDeferCase && hemo.ffrValue > 0.80) {
      return {
        tone: 'step',
        stepIndex: 3,
        stepCount,
        phaseIndex: 3,
        title: `Safe to defer — FFR ${hemo.ffrValue.toFixed(2)} is non-ischemic`,
        body: 'Per DEFER & FAME trials, an FFR > 0.80 does not limit blood flow — optimal medical therapy beats placing an unnecessary stent.',
        action: { id: 'defer_omt', label: 'Defer to medical therapy' },
        highlight: ['defer'],
      };
    }
  }

  // --------------------------------------------------------------------------
  // Phase 2 — Lesion Preparation (Pre-Dilatation Balloon)
  // --------------------------------------------------------------------------
  if (
    lesion.initialStenosisPct >= 75 &&
    !lesion.preDilated &&
    !lesion.stented &&
    !isDeferCase
  ) {
    const isCalcific = lesion.calcificationArcDeg >= 150;
    const ivusHint =
      isCalcific && simState.auxPanelMode !== 'ivus'
        ? { id: 'open_ivus' as const, label: 'Inspect IVUS' }
        : undefined;

    if (coaxial.activeDevice !== 'balloon') {
      return {
        tone: 'step',
        stepIndex: 2,
        stepCount,
        phaseIndex: 2,
        title: 'Select pre-dilatation balloon',
        body: isCalcific
          ? `Open a tight calcified channel (${lesion.calcificationArcDeg}° Ca²⁺) first so the stent crosses smoothly without kicking out your guide.`
          : 'Pre-dilating the tight narrowing restores early blood flow and lets the drug-eluting stent track cleanly into position.',
        action: { id: 'select:balloon', label: 'Select pre-dil balloon', shortcut: '3' },
        secondaryAction: ivusHint,
        highlight: ['device:balloon'],
      };
    }

    const align = measureDeviceAlignment(
      graph,
      coaxial.devices.balloon,
      lesion.anchorNodeId,
      lesion.centerArcMm,
    );

    if (!align.centered) {
      const forward = align.signedDistMm >= 0;
      return {
        tone: 'step',
        stepIndex: 2,
        stepCount,
        phaseIndex: 2,
        title: 'Position pre-dil balloon across the narrowing',
        body: `${forward ? 'Hold [W]' : 'Pull back [S]'} ~${Math.max(1, Math.round(align.absDistMm))} mm until the twin balloon markers straddle the ${vesselLabel} lesion.`,
        secondaryAction: ivusHint,
        highlight: [forward ? 'advance' : 'retract'],
      };
    }

    return {
      tone: 'step',
      stepIndex: 2,
      stepCount,
      phaseIndex: 2,
      title: 'Pre-dilate the narrowing',
      body: 'Markers are centered across the narrowing. Inflate to nominal pressure (12 ATM) to open the lumen before stent delivery.',
      action: { id: 'inflate_nominal', label: 'Inflate to 12 ATM' },
      secondaryAction: ivusHint,
      highlight: ['indeflator', 'inflate'],
    };
  }

  // --------------------------------------------------------------------------
  // Phase 3 — DES Stent Deployment & High-Pressure NC Calcium Optimization
  // --------------------------------------------------------------------------
  if (!lesion.stented && !isDeferCase) {
    if (coaxial.activeDevice !== 'stent') {
      return {
        tone: 'step',
        stepIndex: 3,
        stepCount,
        phaseIndex: 3,
        title: 'Select the drug-eluting stent (DES)',
        body: `Lesion preparation is complete. Load the ${cardiacCase.recommendedStentLabel} to scaffold the ${vesselLabel} open permanently.`,
        action: { id: 'select:stent', label: 'Select DES stent', shortcut: '4' },
        highlight: ['device:stent'],
      };
    }

    const align = measureDeviceAlignment(
      graph,
      coaxial.devices.stent,
      lesion.anchorNodeId,
      lesion.centerArcMm,
    );

    if (!align.centered) {
      const forward = align.signedDistMm >= 0;
      return {
        tone: 'step',
        stepIndex: 3,
        stepCount,
        phaseIndex: 3,
        title: 'Center stent between the landing zones',
        body: `${forward ? 'Advance [W]' : 'Pull back [S]'} ~${Math.max(1, Math.round(align.absDistMm))} mm to align the stent markers cleanly across the proximal and distal landing zones.`,
        highlight: [forward ? 'advance' : 'retract'],
      };
    }

    return {
      tone: 'step',
      stepIndex: 3,
      stepCount,
      phaseIndex: 3,
      title: 'Deploy the drug-eluting stent',
      body: 'Stent is aligned across the target segment. Inflate to nominal pressure (12 ATM) to seat the metallic scaffold against the vessel wall.',
      action: { id: 'inflate_nominal', label: 'Deploy stent (12 ATM)' },
      highlight: ['indeflator', 'inflate'],
    };
  }

  // Phase 3b — Calcific Under-Expansion / High-Pressure NC Post-Dilatation
  if (lesion.stented && needsPostDil) {
    const stentBoostCta =
      simState.auxPanelMode !== 'stentboost'
        ? { id: 'open_stentboost' as const, label: 'Open StentBoost' }
        : undefined;
    const expPct = Math.round(lesion.stentExpansionPct);

    if (coaxial.activeDevice !== 'nc_balloon') {
      return {
        tone: 'step',
        stepIndex: 3,
        stepCount,
        phaseIndex: 3,
        title: `Crack heavy calcium — stent only ${expPct}% expanded`,
        body: `Heavy calcium pinched the stent (${expPct}% expanded). Select the high-pressure non-compliant (NC) balloon [5] to crack the calcium ring safely.`,
        action: { id: 'select:nc_balloon', label: 'Select NC balloon', shortcut: '5' },
        secondaryAction: stentBoostCta,
        highlight: ['device:nc_balloon'],
      };
    }

    const align = measureDeviceAlignment(
      graph,
      coaxial.devices.nc_balloon,
      lesion.anchorNodeId,
      coaxial.deployedStent?.centerArcMm ?? lesion.centerArcMm,
    );

    if (!align.centered) {
      const forward = align.signedDistMm >= 0;
      return {
        tone: 'step',
        stepIndex: 3,
        stepCount,
        phaseIndex: 3,
        title: 'Center NC balloon inside the under-expanded stent',
        body: `${forward ? 'Advance [W]' : 'Pull back [S]'} ~${Math.max(1, Math.round(align.absDistMm))} mm to place the NC balloon strictly inside the stent waist before inflating.`,
        secondaryAction: stentBoostCta,
        highlight: [forward ? 'advance' : 'retract'],
      };
    }

    return {
      tone: 'step',
      stepIndex: 3,
      stepCount,
      phaseIndex: 3,
      title: 'Post-dilate with NC balloon at 18 ATM',
      body: `Heavy calcium pinched the stent (${expPct}% expanded). Inflate the NC balloon to 18 ATM to fracture the calcium ring and expand struts ≥ 95%.`,
      action: { id: 'inflate_high_nc', label: 'Post-dilate (18 ATM)' },
      secondaryAction:
        simState.auxPanelMode !== 'stentboost'
          ? { id: 'open_stentboost', label: 'Check StentBoost' }
          : undefined,
      highlight: ['indeflator', 'inflate'],
    };
  }

  // --------------------------------------------------------------------------
  // Phase 4 — Final Confirmation Coronary Angiogram
  // --------------------------------------------------------------------------
  if (lesion.stented && !metrics.finalCinePerformed) {
    return {
      tone: 'step',
      stepIndex: 4,
      stepCount,
      phaseIndex: 4,
      title: 'Take a final confirmation angiogram',
      body: 'Always record a final 15 fps cine run [X] to confirm brisk TIMI 3 flow, full stent expansion, and clean proximal/distal stent edges.',
      action: { id: 'run_cine', label: 'Shoot final cine', shortcut: 'X' },
      highlight: ['cine'],
    };
  }

  // Safe fallback for any transitional state (e.g. non-defer physiology case ready for final cine)
  return {
    tone: 'step',
    stepIndex: phaseIndex,
    stepCount,
    phaseIndex,
    title: 'Take a confirmation angiogram',
    body: 'Record a brief 15 fps cine [X] to verify coronary flow and review your final case results.',
    action: { id: 'run_cine', label: 'Shoot cine', shortcut: 'X' },
    highlight: ['cine'],
  };
}
