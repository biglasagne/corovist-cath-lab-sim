// ============================================================================
// Vasa — Initial Simulation Factory, ACC/SCAI Proficiency Scoring,
// Timeline Telemetry, Printable Hospital Debrief & DICOM-SR JSON Export
// ============================================================================

import type {
  CardiacCase,
  CardiacProcedureMetrics,
  CardiacProcedureReport,
  CardiacSimulationState,
  CardiacTimelineSample,
  CoronaryComplicationsState,
} from '../types/coronary';
import { createInitialKinematics } from './cardiacKinematics';
import { createInitialThoracicSkinDose } from './thoracicSkinDose';
import {
  createInitialContrastState,
  createInitialMacLabHemo,
} from './coronaryHemodynamics';
import {
  buildCardiacProctorSteps,
  computeCardiacScoreInternal,
  createInitialPciCoaxial,
  projectDevicesOntoLiveKinematics,
  type CardiacScoreCategory,
  type CardiacScoreResult,
} from './pciPhysics';

export type { CardiacScoreCategory, CardiacScoreResult };

export function createInitialComplicationsState(): CoronaryComplicationsState {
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

export function createInitialCardiacSimState(
  cardiacCase: CardiacCase,
): CardiacSimulationState {
  const lesion = {
    ...cardiacCase.initialLesion,
    coveredNodeIds: [...cardiacCase.initialLesion.coveredNodeIds],
  };
  const hemo = createInitialMacLabHemo(cardiacCase);
  const kinematics = createInitialKinematics(
    cardiacCase.graph,
    lesion,
    hemo.heartRateBpm,
  );
  const contrast = createInitialContrastState(cardiacCase.graph);
  const complications = createInitialComplicationsState();
  const skinDose = createInitialThoracicSkinDose();
  const rawCoaxial = createInitialPciCoaxial(cardiacCase.graph, cardiacCase);

  // Immediately project all devices & 10-point wire J-tip onto Frame-0 live 4D kinematics
  const proj = projectDevicesOntoLiveKinematics(
    rawCoaxial,
    cardiacCase.graph,
    kinematics,
    kinematics.wallContacts,
    false,
  );

  const initialMetrics: CardiacProcedureMetrics = {
    procedureElapsedSec: 0,
    fluoroTimeSec: 0,
    cineTimeSec: 0,
    cineRunsCount: 0,
    dapMgyCm2: 0,
    contrastUsedMl: 0,
    peakForceN: 0,
    complicationEvents: 0,
    timiGrade: hemo.timiGrade,
    mbgGrade: hemo.mbgGrade,
    finalStenosisPct: lesion.percentDiameterStenosis,
    finalStentExpansionPct: lesion.stentExpansionPct,
    finalFfr: hemo.ffrValue,
    finalIfr: hemo.ifrValue,
    physiologyAssessed: false,
    intravascularImagingUsed: false,
    stentBoostUsed: false,
    deferredPciAppropriately: false,
    finalCinePerformed: false,
    warnings: [],
    proctorSteps: [],
    overallScore: 0,
  };

  const state: CardiacSimulationState = {
    caseId: cardiacCase.id,
    running: true,
    fluoroPedalDown: false,
    fluoroMode: 'fluoro',
    auxPanelMode: 'heart3d',
    proctorEnabled: true,
    examMode: false,
    autopilotActive: false,
    autopilotPhase: '',
    showAnnotations: true,
    cArm: { ...cardiacCase.defaultView },
    coaxial: proj.coaxial,
    lesion,
    kinematics,
    hemo,
    contrast,
    complications,
    skinDose,
    metrics: initialMetrics,
    imagingPullbackFrac: 0.5,
  };

  const proctorSteps = buildCardiacProctorSteps(state, cardiacCase);
  const scoreRes = computeCardiacScoreInternal(state, cardiacCase);
  state.metrics = {
    ...initialMetrics,
    proctorSteps,
    overallScore: scoreRes.overallScore,
  };

  return state;
}

export function computeCardiacScore(
  state: CardiacSimulationState,
  cardiacCase: CardiacCase,
): CardiacScoreResult {
  return computeCardiacScoreInternal(state, cardiacCase);
}

// ----------------------------------------------------------------------------
// Procedure Timeline Report & Clinical Exports (HTML Print & DICOM-SR JSON)
// ----------------------------------------------------------------------------

export function createEmptyCardiacReport(examModeUsed = false): CardiacProcedureReport {
  return {
    timeline: [],
    examModeUsed,
    startedAtIso: new Date().toISOString(),
  };
}

export function appendCardiacTimelineSample(
  report: CardiacProcedureReport,
  state: CardiacSimulationState,
  eventCode?: string,
): CardiacProcedureReport {
  const tSec = Number(state.metrics.procedureElapsedSec.toFixed(1));
  const prev = report.timeline[report.timeline.length - 1];
  if (!eventCode && prev && tSec - prev.tSec < 0.45) {
    return report;
  }
  const sample: CardiacTimelineSample = {
    tSec,
    tipForceN: Number(state.coaxial.hapticForceN.toFixed(2)),
    pressureAtm: Number(state.coaxial.indeflator.pressureAtm.toFixed(1)),
    meanAo: Math.round(state.hemo.meanAo),
    pdPa: Number(
      (state.hemo.hyperemiaActiveSec > 0.2
        ? state.hemo.ffrValue
        : state.hemo.pdPaResting
      ).toFixed(2),
    ),
    stElevationMm: Number(state.hemo.stElevationMm.toFixed(2)),
    eventCode,
  };
  const nextTimeline = [...report.timeline, sample];
  if (nextTimeline.length > 420) {
    nextTimeline.splice(0, nextTimeline.length - 420);
  }
  return {
    ...report,
    examModeUsed: report.examModeUsed || state.examMode,
    timeline: nextTimeline,
  };
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function resolveExportArgs(
  a: CardiacCase | CardiacProcedureReport,
  state: CardiacSimulationState,
  c: CardiacProcedureReport | CardiacCase,
): { report: CardiacProcedureReport; state: CardiacSimulationState; cardiacCase: CardiacCase } {
  if ('timeline' in a) {
    return { report: a, state, cardiacCase: c as CardiacCase };
  }
  return { report: c as CardiacProcedureReport, state, cardiacCase: a };
}

export function exportCardiacReportHtml(
  cardiacCase: CardiacCase,
  state: CardiacSimulationState,
  report: CardiacProcedureReport,
): void;
export function exportCardiacReportHtml(
  report: CardiacProcedureReport,
  state: CardiacSimulationState,
  cardiacCase: CardiacCase,
): void;
export function exportCardiacReportHtml(
  a: CardiacCase | CardiacProcedureReport,
  state: CardiacSimulationState,
  c: CardiacProcedureReport | CardiacCase,
): void {
  const { report, cardiacCase } = resolveExportArgs(a, state, c);
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const score = computeCardiacScore(state, cardiacCase);
  const rowsHtml = score.categories
    .map(
      (c) =>
        `<tr><td>${escapeHtml(c.label)}</td><td>${escapeHtml(c.value)}</td><td>${escapeHtml(c.benchmark)}</td><td style="color:${c.passed ? '#0f766e' : '#b91c1c'};font-weight:600">${c.passed ? 'PASS' : 'REVIEW'} (${c.score}/${c.maxScore})</td></tr>`,
    )
    .join('');

  const eventsHtml = state.metrics.warnings
    .slice(0, 18)
    .map(
      (w) =>
        `<li><strong>[${w.timestampSec.toFixed(1)}s] ${escapeHtml(w.code)}</strong> — ${escapeHtml(w.message)}</li>`,
    )
    .join('');

  const provenanceLine = cardiacCase.provenance
    ? ` · Source: ${cardiacCase.provenance.repositoryLabel} (${cardiacCase.provenance.licenseLabel})`
    : '';
  const profileLine = cardiacCase.patientProfile
    ? ` · Case Code: ${cardiacCase.patientProfile.caseCode} · eGFR ${cardiacCase.patientProfile.egfrMlMin} (Budget ${cardiacCase.patientProfile.contrastBudgetMl} mL)`
    : '';
  const annotLine = cardiacCase.lesionAnnotation
    ? ` · Target: ${cardiacCase.lesionAnnotation.scctLabel} · SYNTAX ${cardiacCase.lesionAnnotation.syntax.totalScore} · Fujino Ca²⁺ ${cardiacCase.lesionAnnotation.fujinoCalciumScore}/4`
    : '';

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Vasa Debrief — ${escapeHtml(cardiacCase.shortTitle)}</title>
  <style>
    body { font-family: "Outfit", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #0b1d33; margin: 28px; line-height: 1.45; }
    h1 { font-size: 20px; font-weight: 600; margin: 0 0 4px 0; color: #0b1d33; }
    .meta { font-size: 12px; color: #5b6b7c; margin-bottom: 16px; }
    .banner { padding: 12px 16px; border-radius: 8px; background: #eef3f6; border-left: 4px solid ${score.outcomePassed ? '#187ea8' : '#b56f0a'}; margin-bottom: 18px; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; margin-bottom: 18px; }
    th, td { border: 1px solid #d7dde3; padding: 7px 10px; text-align: left; }
    th { background: #eef3f6; }
    ul { font-size: 12px; padding-left: 18px; }
    .foot { margin-top: 22px; padding-top: 10px; border-top: 1px solid #d7dde3; font-size: 11px; color: #5b6b7c; }
  </style>
</head>
<body>
  <h1>Vasa Debrief — Cardiac Cath Lab Procedure Report</h1>
  <div class="meta">Case: ${escapeHtml(cardiacCase.title)}${escapeHtml(profileLine)}${escapeHtml(annotLine)}${escapeHtml(provenanceLine)} · Started: ${escapeHtml(report.startedAtIso)} · Mode: ${report.examModeUsed ? 'Vasa Exam' : 'Guided Practice'}</div>
  <div class="banner">
    <strong>Outcome:</strong> ${escapeHtml(score.outcomeLabel)} &nbsp;|&nbsp;
    <strong>Score:</strong> ${score.overallScore}/100 (${score.grade}) &nbsp;|&nbsp;
    <strong>Peak Skin Dose:</strong> ${Math.round(state.skinDose.peakSkinDoseMgy)} mGy
  </div>
  <table>
    <thead><tr><th>ACC/SCAI Benchmark</th><th>Measured</th><th>Target</th><th>Status</th></tr></thead>
    <tbody>${rowsHtml}</tbody>
  </table>
  <h2 style="font-size:15px;margin-bottom:6px">Procedural Event Log</h2>
  <ul>${eventsHtml || '<li>No clinical alerts recorded.</li>'}</ul>
  <div class="foot">Vasa — Cardiac Cath Lab Simulator · Quiet hands. Clear vessels. · Simulated procedure — For training only.</div>
</body>
</html>`;

  const w = window.open('', '_blank', 'width=880,height=760');
  if (w) {
    w.document.open();
    w.document.write(html);
    w.document.close();
    w.focus();
    setTimeout(() => {
      try {
        w.print();
      } catch {
        // Ignore blocked print dialogs in headless browsers
      }
    }, 180);
  }
}

export function downloadCardiacDicomSrJson(
  cardiacCase: CardiacCase,
  state: CardiacSimulationState,
  report: CardiacProcedureReport,
): void;
export function downloadCardiacDicomSrJson(
  report: CardiacProcedureReport,
  state: CardiacSimulationState,
  cardiacCase: CardiacCase,
): void;
export function downloadCardiacDicomSrJson(
  first: CardiacCase | CardiacProcedureReport,
  state: CardiacSimulationState,
  third: CardiacProcedureReport | CardiacCase,
): void {
  const { report, cardiacCase } = resolveExportArgs(first, state, third);
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  const score = computeCardiacScore(state, cardiacCase);
  const payload = {
    dicomStandard: 'DICOM-SR TID 10001 (X-Ray Radiation Dose SR) + ACC/SCAI PCI Telemetry',
    simulator: 'Vasa — Cardiac Cath Lab Simulator (Simulated procedure · For training only)',
    generatedAtIso: new Date().toISOString(),
    startedAtIso: report.startedAtIso,
    examModeUsed: report.examModeUsed,
    case: {
      id: cardiacCase.id,
      title: cardiacCase.title,
      clinicalSyndrome: cardiacCase.clinicalSyndrome,
      targetVessel: cardiacCase.targetVesselLabel,
      recommendedGuide: cardiacCase.recommendedGuide,
      shouldDeferPci: Boolean(cardiacCase.shouldDeferPci),
      provenance: cardiacCase.provenance ?? null,
      patientProfile: cardiacCase.patientProfile ?? null,
      lesionAnnotation: cardiacCase.lesionAnnotation
        ? {
            scctSegment: cardiacCase.lesionAnnotation.scctSegment,
            scctLabel: cardiacCase.lesionAnnotation.scctLabel,
            accAhaClass: cardiacCase.lesionAnnotation.accAhaClass,
            syntaxTotal: cardiacCase.lesionAnnotation.syntax.totalScore,
            fujinoCalciumScore: cardiacCase.lesionAnnotation.fujinoCalciumScore,
            jCtoTotal: cardiacCase.lesionAnnotation.jCto?.totalScore ?? null,
          }
        : null,
    },
    outcome: {
      overallScore: score.overallScore,
      grade: score.grade,
      label: score.outcomeLabel,
      passed: score.outcomePassed,
      timiGrade: state.hemo.timiGrade,
      mbgGrade: state.hemo.mbgGrade,
      ctfcFrames: state.hemo.ctfcFrames,
      finalStenosisPct: state.lesion.percentDiameterStenosis,
      stentDeployed: state.lesion.stented,
      stentExpansionPct: state.lesion.stentExpansionPct,
      stentMalappositionMm: state.lesion.stentMalappositionMm,
      calciumFractured: state.lesion.calciumFractured,
      finalIfr: state.hemo.ifrValue,
      finalFfr: state.hemo.ffrValue,
      deferredPciAppropriately: state.metrics.deferredPciAppropriately,
    },
    radiationAlara: {
      fluoroTimeSec: state.metrics.fluoroTimeSec,
      cineTimeSec: state.metrics.cineTimeSec,
      cineRunsCount: state.metrics.cineRunsCount,
      dapMgyCm2: state.metrics.dapMgyCm2,
      peakSkinDoseMgy: state.skinDose.peakSkinDoseMgy,
      hotspotLaoRaoDeg: state.skinDose.hotspotLaoRaoDeg,
      hotspotCranCaudDeg: state.skinDose.hotspotCranCaudDeg,
      contrastUsedMl: state.metrics.contrastUsedMl,
    },
    benchmarks: score.categories,
    warnings: state.metrics.warnings,
    timeline: report.timeline,
  };

  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `vasa-${cardiacCase.id}-dicom-sr.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
