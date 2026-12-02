import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Copy,
  FileDown,
  FileJson,
  RotateCcw,
  ShieldCheck,
  X,
} from 'lucide-react';
import type {
  CardiacCase,
  CardiacProcedureReport,
  CardiacSimulationState,
} from '../types/coronary';
import {
  computeCardiacScore,
  downloadCardiacDicomSrJson,
  exportCardiacReportHtml,
} from '../engine/cardiacMetrics';
import { getCardiacCasePlainCopy } from '../data/cardiacGlossary';
import { Button, Chip, Dialog, Segmented, cx, type SegmentedOption } from './coroUi';

export interface CardiacDebriefModalProps {
  open: boolean;
  cardiacCase: CardiacCase;
  simState: CardiacSimulationState;
  report: CardiacProcedureReport;
  onClose: () => void;
  onRetry: () => void;
  onNextCase?: () => void;
  onBackToCases: () => void;
}

type DebriefTab = 'summary' | 'timeline' | 'skinDose';

const DEBRIEF_TABS: ReadonlyArray<SegmentedOption<DebriefTab>> = [
  { value: 'summary', label: 'Summary & Benchmarks' },
  { value: 'timeline', label: 'Timeline' },
  { value: 'skinDose', label: 'Skin-Dose Map' },
];

function formatTime(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatAngle(laoRao: number, cranCaud: number): string {
  const lr = Math.round(laoRao);
  const cc = Math.round(cranCaud);
  const lrStr = lr === 0 ? 'AP 0°' : lr > 0 ? `LAO ${lr}°` : `RAO ${Math.abs(lr)}°`;
  const ccStr = cc === 0 ? '0°' : cc > 0 ? `CRAN ${cc}°` : `CAUD ${Math.abs(cc)}°`;
  return `${lrStr} · ${ccStr}`;
}

function skinDoseFill(mgy: number): string {
  if (mgy <= 1) return '#0b1017';
  if (mgy < 120) return '#15304d';
  if (mgy < 360) return '#225282';
  if (mgy < 750) return '#2e72b3';
  if (mgy < 1300) return '#a67b1e';
  if (mgy < 2000) return '#d99b26';
  return '#cf4a4a';
}

function plainOutcomeHeadline(
  simState: CardiacSimulationState,
  cardiacCase: CardiacCase,
  outcomePassed: boolean
): string {
  if (simState.metrics.deferredPciAppropriately) {
    return 'Safe deferral to medical therapy';
  }
  if (cardiacCase.shouldDeferPci && simState.lesion.stented) {
    return 'Unnecessary stent on non-ischemic artery';
  }
  if (simState.lesion.stented && simState.hemo.timiGrade === 3 && outcomePassed) {
    return 'Blood flow restored — TIMI 3';
  }
  if (simState.lesion.stented && simState.hemo.timiGrade < 3) {
    return `Stent placed — flow still reduced (TIMI ${simState.hemo.timiGrade})`;
  }
  if (simState.lesion.stented) {
    return 'Stent placed — expansion needs review';
  }
  return 'Case ended before completion';
}

function plainGradeLabel(grade: string): string {
  const letter = grade.split(' ')[0] ?? grade;
  if (letter === 'A+' || letter === 'A') return 'Attending proficiency';
  if (letter === 'B+' || letter === 'B') return 'Solid cath-lab technique';
  if (letter === 'C+' || letter === 'C') return 'Developing technique';
  return 'Review & retry';
}

const EVENT_CODE_LABELS: Record<string, string> = {
  IC_NTG: 'IC Nitroglycerin given',
  IC_ADENOSINE: 'IC Adenosine given',
  WIRE_EQUALIZED: 'Pressure wire equalized',
  PCI_DEFERRED_OMT: 'Deferred to medical therapy',
  DEFER_NOT_INDICATED: 'Deferral not recommended',
  OSTIAL_DAMPING: 'Ostial pressure damping',
  OSTIAL_VENTRICULARIZATION: 'Ostial ventricularization',
  OSTIAL_INJECTION_TRAP: 'Injected while pressure damped',
  GUIDE_COAXIAL_RESTORED: 'Guide seating restored',
  GUIDE_KICK_OUT: 'Guide backed out',
  WIRE_RAIL_LIMIT: 'Wire rail limit',
  BALLOON_INFLATED_LOCK: 'Deflate balloon before moving',
  STENT_OFF_LESION: 'Stent off lesion',
  CALCIUM_FRACTURED: 'Calcium ring fractured',
  CALCIFIC_DOG_BONING: 'Calcific stent pinching',
  DES_DEPLOYED: 'Drug-eluting stent deployed',
  CORONARY_VASOSPASM: 'Coronary spasm',
  VASOSPASM: 'Coronary spasm',
  VASOSPASM_RESOLVED: 'Coronary spasm resolved',
  STEMI_NO_REFLOW: 'Slow / no-reflow',
  NO_REFLOW: 'Slow / no-reflow',
  NO_REFLOW_RESOLVED: 'Microvascular flow restored',
  ELLIS_III_PERFORATION: 'Vessel perforation',
  PERFORATION: 'Vessel perforation',
  PERFORATION_SEALED: 'Vessel leak sealed',
  PROLONGED_ISCHEMIA: 'Prolonged balloon inflation',
  CONTRAST_2X_EGFR: 'High contrast volume (2× eGFR)',
  CONTRAST_LIMIT_EXCEEDED: 'Kidney contrast ceiling exceeded',
};

function formatEventCode(code: string): string {
  const known = EVENT_CODE_LABELS[code];
  if (known) return known;
  const words = code.replace(/_/g, ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function benchmarkPlainHint(label: string): string {
  const lower = label.toLowerCase();
  if (lower.includes('timi') || lower.includes('reperf') || lower.includes('defer')) {
    return 'Restoring brisk TIMI 3 blood flow (or deferring when FFR > 0.80) is the primary clinical goal.';
  }
  if (lower.includes('expansion') || lower.includes('stent') || lower.includes('calcium')) {
    return 'Full stent expansion (≥ 85–90%) prevents future stent clotting and re-narrowing.';
  }
  if (lower.includes('physio') || lower.includes('ffr') || lower.includes('ifr')) {
    return 'Checking resting iFR and Adenosine stress FFR confirms whether a narrowing truly starves heart muscle.';
  }
  if (lower.includes('contrast') || lower.includes('renal')) {
    return 'Keeping iodine contrast dye under 3× eGFR protects the patient’s kidneys from contrast injury.';
  }
  if (lower.includes('radiation') || lower.includes('dose') || lower.includes('fluoro') || lower.includes('alara')) {
    return 'Short fluoro bursts, Roadmap navigation, and rotating C-arm angles keep patient skin dose safe (ALARA).';
  }
  if (lower.includes('cine') || lower.includes('confirm')) {
    return 'Always shoot a final confirmation angiogram to document open branches and clean stent edges.';
  }
  return 'Safety and vessel-handling benchmark defined by ACC/SCAI cath-lab standards.';
}

export const CardiacDebriefModal: React.FC<CardiacDebriefModalProps> = ({
  open,
  cardiacCase,
  simState,
  report,
  onClose,
  onRetry,
  onNextCase,
  onBackToCases,
}) => {
  const [copied, setCopied] = useState(false);
  const [tab, setTab] = useState<DebriefTab>('summary');

  const scoreCard = useMemo(
    () => computeCardiacScore(simState, cardiacCase),
    [simState, cardiacCase]
  );

  const copy = useMemo(() => getCardiacCasePlainCopy(cardiacCase), [cardiacCase]);
  const { metrics, hemo, lesion, skinDose } = simState;
  const prof = cardiacCase.patientProfile;
  const prov = cardiacCase.provenance;
  const ann = cardiacCase.lesionAnnotation;
  const contrastCeilingMl = prof?.contrastBudgetMl ?? 180;
  const contrastOverBudget = metrics.contrastUsedMl > contrastCeilingMl;

  const hemoChart = useMemo(() => {
    const tl = report.timeline;
    const maxT = Math.max(
      20,
      metrics.procedureElapsedSec,
      tl.length > 0 ? tl[tl.length - 1].tSec : 0
    );
    const W = 680;
    const H = 220;
    const padL = 38;
    const padR = 38;
    const padT = 16;
    const padB = 26;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const xOf = (t: number) => padL + (Math.min(maxT, Math.max(0, t)) / maxT) * plotW;
    const yAo = (ao: number) => padT + (1 - Math.min(150, Math.max(30, ao)) / 150) * plotH;
    const yAtm = (atm: number) => padT + (1 - Math.min(22, Math.max(0, atm)) / 22) * plotH;
    const yForce = (f: number) => padT + (1 - Math.min(12, Math.max(0, f)) / 12) * plotH;

    const aoLine = tl.map((p) => `${xOf(p.tSec).toFixed(1)},${yAo(p.meanAo).toFixed(1)}`).join(' ');
    const atmLine = tl
      .map((p) => `${xOf(p.tSec).toFixed(1)},${yAtm(p.pressureAtm).toFixed(1)}`)
      .join(' ');
    const forceLine = tl
      .map((p) => `${xOf(p.tSec).toFixed(1)},${yForce(p.tipForceN).toFixed(1)}`)
      .join(' ');
    const ticks = tl
      .filter((p) => Boolean(p.eventCode))
      .map((p) => ({ x: xOf(p.tSec), code: p.eventCode! }));

    return { W, H, padL, padR, padT, padB, maxT, yAo, yAtm, aoLine, atmLine, forceLine, ticks };
  }, [report.timeline, metrics.procedureElapsedSec]);

  const score = Math.round(Math.max(0, Math.min(100, scoreCard.overallScore)));
  const radius = 34;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - score / 100);
  const scoreStroke =
    score >= 85
      ? 'rgb(var(--c-accent))'
      : score >= 70
        ? 'rgb(var(--c-info))'
        : score >= 50
          ? 'rgb(var(--c-warn))'
          : 'rgb(var(--c-danger))';
  const passedCount = scoreCard.categories.filter((c) => c.passed).length;
  const headline = plainOutcomeHeadline(simState, cardiacCase, scoreCard.outcomePassed);

  const handleCopySummary = async () => {
    const lines = [
      'Vasa Debrief — Cardiac Cath Lab Simulator (Simulated procedure · For training only)',
      `Case: ${copy.plainTitle} — ${cardiacCase.title} (${cardiacCase.patientAge}${cardiacCase.patientSex}, LVEF ${cardiacCase.lvefPct}%)${report.examModeUsed ? ' [VASA EXAM]' : ''}`,
      `Outcome: ${headline} (${scoreCard.outcomeLabel}) — ${scoreCard.summary}`,
      `TIMI ${hemo.timiGrade} / MBG ${hemo.mbgGrade} | Final Stenosis: ${Math.round(metrics.finalStenosisPct)}% | Stent Expansion: ${Math.round(metrics.finalStentExpansionPct)}%`,
      `Physiology: iFR ${hemo.ifrValue.toFixed(2)} | FFR ${hemo.ffrValue.toFixed(2)} | OMT Deferral: ${metrics.deferredPciAppropriately ? 'Yes' : 'No'}`,
      `X-Ray Time: ${formatTime(metrics.fluoroTimeSec + metrics.cineTimeSec)} (${metrics.cineRunsCount} cine) | DAP: ${Math.round(metrics.dapMgyCm2)} mGy·cm² | PSD: ${Math.round(skinDose.peakSkinDoseMgy)} mGy | Contrast: ${Math.round(metrics.contrastUsedMl)}/${contrastCeilingMl} mL`,
      `Proficiency Score: ${score}/100 (Grade ${scoreCard.grade})`,
    ];
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(lines.join('\n'));
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const kpis: Array<{ label: string; value: string; sub: string; tone?: 'warn' | 'danger' | 'accent' }> = [
    {
      label: 'Blood flow',
      value: `TIMI ${hemo.timiGrade}`,
      sub: `Blush grade ${hemo.mbgGrade}`,
      tone: hemo.timiGrade === 3 ? 'accent' : 'warn',
    },
    {
      label: lesion.stented ? 'Stent expansion' : 'Stress FFR',
      value: lesion.stented
        ? `${Math.round(metrics.finalStentExpansionPct)}%`
        : hemo.ffrValue.toFixed(2),
      sub: lesion.stented ? 'Goal ≥ 85%' : `Resting iFR ${hemo.ifrValue.toFixed(2)}`,
      tone: lesion.stented && metrics.finalStentExpansionPct < 80 ? 'warn' : undefined,
    },
    {
      label: 'X-ray time',
      value: formatTime(metrics.fluoroTimeSec + metrics.cineTimeSec),
      sub: `${metrics.cineRunsCount} cine ${metrics.cineRunsCount === 1 ? 'run' : 'runs'}`,
    },
    {
      label: 'Peak skin dose',
      value: `${Math.round(skinDose.peakSkinDoseMgy)} mGy`,
      sub: `DAP ${Math.round(metrics.dapMgyCm2)} mGy·cm²`,
      tone: skinDose.peakSkinDoseMgy >= 2000 ? 'danger' : skinDose.peakSkinDoseMgy >= 1000 ? 'warn' : undefined,
    },
    {
      label: 'Contrast dye',
      value: `${Math.round(metrics.contrastUsedMl)} / ${contrastCeilingMl} mL`,
      sub: prof ? `3× eGFR ${prof.egfrMlMin}` : 'Renal ceiling',
      tone: contrastOverBudget ? 'danger' : undefined,
    },
    {
      label: 'Safety events',
      value: String(metrics.complicationEvents),
      sub: 'Goal: 0 complications',
      tone: metrics.complicationEvents > 0 ? 'danger' : 'accent',
    },
  ];

  const subtitleParts = [
    `${cardiacCase.patientAge}${cardiacCase.patientSex}`,
    ann?.scctLabel ?? cardiacCase.targetVesselLabel,
    cardiacCase.recommendedGuide,
    ann ? `SYNTAX ${ann.syntax.totalScore}` : null,
  ].filter(Boolean);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`Vasa Debrief · ${copy.plainTitle}`}
      subtitle={subtitleParts.join(' · ')}
      widthClass="max-w-4xl"
      headerRight={
        <div className="flex items-center gap-1.5">
          {report.examModeUsed ? <Chip tone="warn">Vasa Exam</Chip> : null}
          {prov ? <Chip tone="info">{prov.repositoryLabel}</Chip> : null}
        </div>
      }
      footer={
        <div className="flex w-full flex-nowrap items-center justify-between gap-2">
          <div className="flex shrink-0 items-center gap-1">
            <Button variant="ghost" size="sm" onClick={onBackToCases}>
              Back to cases
            </Button>
            <Button
              variant="secondary"
              size="sm"
              icon={<RotateCcw className="h-3.5 w-3.5" />}
              onClick={onRetry}
            >
              Try again
            </Button>
            <Button
              variant={copied ? 'on' : 'ghost'}
              size="sm"
              title="Copy concise procedure summary note"
              icon={copied ? <Check className="h-3.5 w-3.5 text-accent" /> : <Copy className="h-3.5 w-3.5" />}
              onClick={() => void handleCopySummary()}
            >
              {copied ? 'Copied' : 'Copy'}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              title="Export printable Vasa Debrief PDF report"
              icon={<FileDown className="h-3.5 w-3.5" />}
              onClick={() => exportCardiacReportHtml(report, simState, cardiacCase)}
            >
              PDF
            </Button>
            <Button
              variant="ghost"
              size="sm"
              title="Download structured Vasa DICOM-SR JSON report"
              icon={<FileJson className="h-3.5 w-3.5" />}
              onClick={() => downloadCardiacDicomSrJson(report, simState, cardiacCase)}
            >
              JSON
            </Button>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button variant="secondary" size="sm" onClick={onClose}>
              Keep practicing
            </Button>
            {onNextCase ? (
              <Button variant="primary" size="sm" onClick={onNextCase}>
                <span>Next case</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            ) : null}
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Outcome hero + Proficiency Score */}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-[1.6fr_1fr]">
          <div
            className={cx(
              'cv-card flex flex-col justify-between p-4',
              scoreCard.outcomePassed
                ? 'ring-1 ring-inset ring-accent/40'
                : 'ring-1 ring-inset ring-warn/40'
            )}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="cv-label">Case outcome</span>
              <Chip tone={scoreCard.outcomePassed ? 'accent' : 'warn'}>
                {scoreCard.outcomePassed ? 'Goal met' : 'Needs review'}
              </Chip>
            </div>
            <div className="mt-2">
              <div
                className={cx(
                  'text-20 font-semibold tracking-tight',
                  scoreCard.outcomePassed ? 'text-accent' : 'text-warn'
                )}
              >
                {headline}
              </div>
              <p className="mt-1 text-13 leading-relaxed text-ink-2">{scoreCard.summary}</p>
            </div>
          </div>

          <div className="cv-card flex items-center gap-4 p-4">
            <div className="relative flex h-[78px] w-[78px] shrink-0 items-center justify-center">
              <svg className="h-[78px] w-[78px] -rotate-90" viewBox="0 0 84 84" aria-hidden="true">
                <circle
                  cx="42"
                  cy="42"
                  r={radius}
                  fill="none"
                  stroke="rgb(var(--c-surface-3))"
                  strokeWidth="6.5"
                />
                <circle
                  cx="42"
                  cy="42"
                  r={radius}
                  fill="none"
                  stroke={scoreStroke}
                  strokeWidth="6.5"
                  strokeLinecap="round"
                  strokeDasharray={circumference}
                  strokeDashoffset={dashOffset}
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="font-mono text-20 font-semibold leading-none text-ink-1">
                  {score}
                </span>
                <span className="mt-0.5 font-mono text-11 text-ink-3">/ 100</span>
              </div>
            </div>
            <div className="min-w-0 space-y-1">
              <div className="cv-label">ACC / SCAI grade</div>
              <div className="text-16 font-semibold text-ink-1">Grade {scoreCard.grade}</div>
              <div className="text-12 text-ink-2">{plainGradeLabel(scoreCard.grade)}</div>
              <div className="font-mono text-11 text-ink-3">
                Duration {formatTime(metrics.procedureElapsedSec)} · Final cine{' '}
                {metrics.finalCinePerformed ? 'recorded' : 'missing'}
              </div>
            </div>
          </div>
        </div>

        {/* 6 KPI tiles */}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          {kpis.map((k) => (
            <div key={k.label} className="cv-inset px-3 py-2">
              <div className="text-11 text-ink-3">{k.label}</div>
              <div
                className={cx(
                  'mt-0.5 font-mono text-14 font-semibold',
                  k.tone === 'danger'
                    ? 'text-danger'
                    : k.tone === 'warn'
                      ? 'text-warn'
                      : k.tone === 'accent'
                        ? 'text-accent'
                        : 'text-ink-1'
                )}
              >
                {k.value}
              </div>
              <div className="truncate text-11 text-ink-3">{k.sub}</div>
            </div>
          ))}
        </div>

        {/* Tab strip */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Segmented
            ariaLabel="Case results sections"
            size="sm"
            value={tab}
            options={DEBRIEF_TABS}
            onChange={setTab}
          />
          <span className="font-mono text-12 text-ink-3">
            {tab === 'summary'
              ? `${passedCount} of ${scoreCard.categories.length} benchmarks met`
              : tab === 'timeline'
                ? `${report.timeline.length} recorded telemetry samples`
                : `Peak skin dose ${Math.round(skinDose.peakSkinDoseMgy)} mGy`}
          </span>
        </div>

        {/* Tab bodies */}
        {tab === 'summary' ? (
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-[1.25fr_1fr]">
            <section className="cv-card p-3.5">
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-13 font-semibold text-ink-1">ACC / SCAI Benchmarks</h3>
                <span className="text-12 text-ink-3">Hover any row for rationale</span>
              </div>
              <ul className="m-0 list-none p-0">
                {scoreCard.categories.map((cat, idx) => (
                  <li
                    key={cat.label}
                    title={benchmarkPlainHint(cat.label)}
                    className={cx(
                      'flex items-center justify-between gap-3 py-2',
                      idx > 0 && 'border-t border-line'
                    )}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-13 font-medium text-ink-1">{cat.label}</div>
                      <div className="truncate text-12 text-ink-3">Target: {cat.benchmark}</div>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="font-mono text-12 font-semibold text-ink-1">{cat.value}</div>
                      <div
                        className={cx(
                          'inline-flex items-center gap-1 text-11 font-medium',
                          cat.passed ? 'text-accent' : 'text-danger'
                        )}
                      >
                        {cat.passed ? <Check className="h-3 w-3" /> : <X className="h-3 w-3" />}
                        {cat.passed ? 'Met' : 'Missed'}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </section>

            <section className="cv-card flex max-h-[340px] flex-col p-3.5">
              <div className="mb-2 flex items-center justify-between shrink-0">
                <h3 className="text-13 font-semibold text-ink-1">Cath-Lab Event Log</h3>
                <span className="font-mono text-11 text-ink-3">
                  {metrics.warnings.length} {metrics.warnings.length === 1 ? 'event' : 'events'}
                </span>
              </div>

              {cardiacCase.referenceAngioImageUrl ? (
                <div className="cv-inset mb-2 flex shrink-0 items-center gap-2.5 p-2">
                  <img
                    src={cardiacCase.referenceAngioImageUrl}
                    alt="Reference diagnostic angiogram"
                    className="h-11 w-11 shrink-0 rounded-control border border-line object-cover"
                  />
                  <div className="min-w-0 text-12">
                    <div className="truncate font-medium text-ink-1">
                      Reference diagnostic angiogram
                    </div>
                    <div className="truncate text-11 text-ink-3">
                      {prov?.repositoryLabel ?? 'Imported 2D frame'} ·{' '}
                      {ann?.scctLabel ?? cardiacCase.targetVesselLabel}
                    </div>
                  </div>
                </div>
              ) : null}

              {metrics.warnings.length === 0 ? (
                <div className="cv-inset flex flex-1 flex-col items-center justify-center p-5 text-center">
                  <ShieldCheck className="h-7 w-7 text-accent" />
                  <div className="mt-2 text-14 font-semibold text-ink-1">Clean safety record</div>
                  <p className="mt-1 max-w-xs text-12 text-ink-2">
                    No ostial damping injections, vessel leak, burst pressure exceed, or uncontrolled
                    ischemia occurred.
                  </p>
                </div>
              ) : (
                <div className="flex-1 space-y-1.5 overflow-y-auto pr-1">
                  {metrics.warnings.map((w) => (
                    <div
                      key={w.id}
                      className={cx(
                        'rounded-control border px-2.5 py-2 text-12',
                        w.severity === 'critical'
                          ? 'border-danger/50 bg-danger/10 text-danger'
                          : w.severity === 'warning'
                            ? 'border-warn/50 bg-warn/10 text-warn'
                            : 'border-line bg-surface-2 text-ink-2'
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className="inline-flex items-center gap-1.5 text-12 font-semibold"
                          title={w.code}
                        >
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          {formatEventCode(w.code)}
                        </span>
                        <span className="font-mono text-11 opacity-80">
                          T+{formatTime(w.timestampSec)}
                        </span>
                      </div>
                      <div className="mt-1 text-12 text-ink-1">{w.message}</div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        ) : tab === 'timeline' ? (
          <section className="cv-card p-4">
            <div className="cv-well p-2">
              <svg
                viewBox={`0 0 ${hemoChart.W} ${hemoChart.H}`}
                className="block h-[220px] w-full"
              >
                {[60, 100, 140].map((v) => (
                  <line
                    key={v}
                    x1={hemoChart.padL}
                    y1={hemoChart.yAo(v)}
                    x2={hemoChart.W - hemoChart.padR}
                    y2={hemoChart.yAo(v)}
                    stroke="rgb(var(--c-line))"
                    strokeOpacity="0.45"
                    strokeWidth="1"
                  />
                ))}
                {hemoChart.ticks.map((tk, idx) => (
                  <line
                    key={`${tk.code}-${idx}`}
                    x1={tk.x}
                    y1={hemoChart.H - hemoChart.padB - 8}
                    x2={tk.x}
                    y2={hemoChart.H - hemoChart.padB}
                    stroke="rgb(var(--c-warn))"
                    strokeWidth="1.6"
                  />
                ))}
                {report.timeline.length >= 2 ? (
                  <>
                    <polyline
                      points={hemoChart.aoLine}
                      fill="none"
                      stroke="rgb(var(--c-danger))"
                      strokeWidth="2"
                      strokeLinejoin="round"
                    />
                    <polyline
                      points={hemoChart.atmLine}
                      fill="none"
                      stroke="rgb(var(--c-warn))"
                      strokeWidth="1.8"
                      strokeDasharray="5,3"
                    />
                    <polyline
                      points={hemoChart.forceLine}
                      fill="none"
                      stroke="rgb(var(--c-info))"
                      strokeWidth="1.8"
                      strokeLinejoin="round"
                    />
                  </>
                ) : (
                  <text
                    x={hemoChart.W / 2}
                    y={hemoChart.H / 2}
                    textAnchor="middle"
                    fontSize="12"
                    fill="rgb(var(--c-ink-3))"
                  >
                    Run the procedure in the Cath Lab to record hemodynamic &amp; force telemetry.
                  </text>
                )}
                <text
                  x="6"
                  y={hemoChart.yAo(140) + 3}
                  fontSize="10"
                  fill="rgb(var(--c-danger))"
                  fontFamily="var(--font-mono)"
                >
                  140
                </text>
                <text
                  x="6"
                  y={hemoChart.yAo(60) + 3}
                  fontSize="10"
                  fill="rgb(var(--c-danger))"
                  fontFamily="var(--font-mono)"
                >
                  60
                </text>
                <text
                  x={hemoChart.W - hemoChart.padR + 4}
                  y={hemoChart.yAtm(18) + 3}
                  fontSize="10"
                  fill="rgb(var(--c-warn))"
                  fontFamily="var(--font-mono)"
                >
                  18A
                </text>
                <text
                  x={hemoChart.padL}
                  y={hemoChart.H - 6}
                  fontSize="10"
                  fill="rgb(var(--c-ink-3))"
                  fontFamily="var(--font-mono)"
                >
                  0 s
                </text>
                <text
                  x={hemoChart.W - hemoChart.padR}
                  y={hemoChart.H - 6}
                  textAnchor="end"
                  fontSize="10"
                  fill="rgb(var(--c-ink-3))"
                  fontFamily="var(--font-mono)"
                >
                  {Math.round(hemoChart.maxT)} s
                </text>
              </svg>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-5 text-12 text-ink-2">
              <span className="inline-flex items-center gap-2">
                <span className="h-0.5 w-4 rounded-full bg-danger" />
                Mean aortic pressure (mmHg)
              </span>
              <span className="inline-flex items-center gap-2">
                <span className="h-0.5 w-4 border-t-2 border-dashed border-warn" />
                Balloon indeflator pressure (ATM)
              </span>
              <span className="inline-flex items-center gap-2">
                <span className="h-0.5 w-4 rounded-full bg-info" />
                Catheter / wire tip force (N)
              </span>
            </div>
          </section>
        ) : (
          (() => {
            const cols = Math.max(1, skinDose.cols);
            const rows = Math.max(1, skinDose.rows);
            const padL = 42;
            const padR = 14;
            const padT = 14;
            const padB = 26;
            const W = 680;
            const H = 220;
            const plotW = W - padL - padR;
            const plotH = H - padT - padB;
            const cellW = plotW / cols;
            const cellH = plotH / rows;
            const psd = Math.round(skinDose.peakSkinDoseMgy);
            let hotIdx = -1;
            let hotVal = 1;
            for (let i = 0; i < skinDose.gridMgy.length; i++) {
              if (skinDose.gridMgy[i] > hotVal) {
                hotVal = skinDose.gridMgy[i];
                hotIdx = i;
              }
            }
            const hotCol = hotIdx >= 0 ? hotIdx % cols : -1;
            const hotRow = hotIdx >= 0 ? Math.floor(hotIdx / cols) : -1;

            return (
              <section className="cv-card p-4">
                <div className="cv-well p-2">
                  <svg viewBox={`0 0 ${W} ${H}`} className="block h-[220px] w-full">
                    {Array.from({ length: rows }).map((_, r) =>
                      Array.from({ length: cols }).map((__, c) => {
                        const val = skinDose.gridMgy[r * cols + c] ?? 0;
                        return (
                          <rect
                            key={`${r}-${c}`}
                            x={padL + c * cellW + 0.8}
                            y={padT + r * cellH + 0.8}
                            width={Math.max(1, cellW - 1.6)}
                            height={Math.max(1, cellH - 1.6)}
                            rx="2"
                            fill={skinDoseFill(val)}
                            stroke="#16202e"
                            strokeWidth="0.6"
                          />
                        );
                      })
                    )}
                    {hotIdx >= 0 ? (
                      <circle
                        cx={padL + (hotCol + 0.5) * cellW}
                        cy={padT + (hotRow + 0.5) * cellH}
                        r={Math.min(cellW, cellH) * 0.42}
                        fill="none"
                        stroke="#f8fafc"
                        strokeWidth="1.8"
                      />
                    ) : null}
                    <text
                      x={padL - 6}
                      y={padT + 10}
                      textAnchor="end"
                      fontSize="10"
                      fill="rgb(var(--c-ink-3))"
                      fontFamily="var(--font-mono)"
                    >
                      +45°
                    </text>
                    <text
                      x={padL - 6}
                      y={padT + plotH * 0.5 + 3}
                      textAnchor="end"
                      fontSize="10"
                      fill="rgb(var(--c-ink-3))"
                      fontFamily="var(--font-mono)"
                    >
                      0°
                    </text>
                    <text
                      x={padL - 6}
                      y={padT + plotH}
                      textAnchor="end"
                      fontSize="10"
                      fill="rgb(var(--c-ink-3))"
                      fontFamily="var(--font-mono)"
                    >
                      −45°
                    </text>
                    <text
                      x={padL}
                      y={H - 6}
                      textAnchor="start"
                      fontSize="10"
                      fill="rgb(var(--c-ink-3))"
                      fontFamily="var(--font-mono)"
                    >
                      RAO 60°
                    </text>
                    <text
                      x={padL + plotW * 0.5}
                      y={H - 6}
                      textAnchor="middle"
                      fontSize="10"
                      fill="rgb(var(--c-ink-2))"
                      fontFamily="var(--font-mono)"
                    >
                      AP 0°
                    </text>
                    <text
                      x={padL + plotW}
                      y={H - 6}
                      textAnchor="end"
                      fontSize="10"
                      fill="rgb(var(--c-ink-3))"
                      fontFamily="var(--font-mono)"
                    >
                      LAO 60°
                    </text>
                  </svg>
                </div>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-13">
                  <span
                    className={cx(
                      'font-mono font-semibold',
                      psd >= 2000 ? 'text-danger' : psd >= 1000 ? 'text-warn' : 'text-accent'
                    )}
                  >
                    Peak thoracic skin dose: {psd} mGy / 2,000 mGy ALARA limit
                  </span>
                  <span className="font-mono text-12 text-ink-2">
                    Hotspot:{' '}
                    {psd > 0
                      ? formatAngle(skinDose.hotspotLaoRaoDeg, skinDose.hotspotCranCaudDeg)
                      : 'None recorded'}
                  </span>
                </div>
                <p className="mt-1 text-12 text-ink-2">
                  {skinDose.alaraAdvice ??
                    'Thoracic skin dose stayed well inside safe ALARA limits. Rotate off steep LAO/Spider angles during long procedures to spread X-ray entrance dose.'}
                </p>
              </section>
            );
          })()
        )}
      </div>
    </Dialog>
  );
};
