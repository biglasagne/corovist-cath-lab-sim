import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  FileDown,
  FileJson,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import type {
  CardiacCase,
  CardiacProcedureReport,
  CardiacSimulationState,
} from '../types/coronary';
import {
  computeCardiacScore,
  createEmptyCardiacReport,
  downloadCardiacDicomSrJson,
  exportCardiacReportHtml,
} from '../engine/cardiacMetrics';

export interface CardiacDebriefModalProps {
  open: boolean;
  cardiacCase: CardiacCase;
  simState: CardiacSimulationState;
  reportData?: CardiacProcedureReport;
  hasNextCase: boolean;
  onContinue: () => void;
  onRetry: () => void;
  onNextCase: () => void;
  onBackToPrep: () => void;
}

function formatTime(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function skinDoseFill(mgy: number): string {
  if (mgy <= 1) return '#0c121b';
  if (mgy < 120) return '#15304d';
  if (mgy < 360) return '#225282';
  if (mgy < 750) return '#2e72b3';
  if (mgy < 1300) return '#a67b1e';
  if (mgy < 2000) return '#d99b26';
  return '#cf4a4a';
}

function formatAngle(laoRao: number, cranCaud: number): string {
  const lr = Math.round(laoRao);
  const cc = Math.round(cranCaud);
  const lrStr = lr === 0 ? 'AP 0°' : lr > 0 ? `LAO ${lr}°` : `RAO ${Math.abs(lr)}°`;
  const ccStr = cc === 0 ? '0°' : cc > 0 ? `CRAN ${cc}°` : `CAUD ${Math.abs(cc)}°`;
  return `${lrStr} · ${ccStr}`;
}

export const CardiacDebriefModal: React.FC<CardiacDebriefModalProps> = ({
  open,
  cardiacCase,
  simState,
  reportData,
  hasNextCase,
  onContinue,
  onRetry,
  onNextCase,
  onBackToPrep,
}) => {
  const [copied, setCopied] = useState(false);
  const [rightTab, setRightTab] = useState<'events' | 'hemo' | 'skinDose'>('events');

  const safeReport = useMemo<CardiacProcedureReport>(
    () => reportData ?? createEmptyCardiacReport(),
    [reportData]
  );

  const scoreCard = useMemo(
    () => computeCardiacScore(simState, cardiacCase),
    [simState, cardiacCase]
  );

  const { metrics, hemo, lesion, skinDose } = simState;
  const prov = cardiacCase.provenance;
  const prof = cardiacCase.patientProfile;
  const ann = cardiacCase.lesionAnnotation;
  const contrastCeilingMl = prof?.contrastBudgetMl ?? 180;
  const contrastOverBudget = metrics.contrastUsedMl > contrastCeilingMl;

  const hemoChart = useMemo(() => {
    const tl = safeReport.timeline;
    const maxT = Math.max(
      20,
      metrics.procedureElapsedSec,
      tl.length > 0 ? tl[tl.length - 1].tSec : 0
    );
    const W = 380;
    const H = 166;
    const padL = 28;
    const padR = 28;
    const padT = 12;
    const padB = 20;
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
  }, [safeReport.timeline, metrics.procedureElapsedSec]);

  if (!open) return null;

  const score = Math.round(Math.max(0, Math.min(100, scoreCard.overallScore)));
  const radius = 34;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - score / 100);
  const scoreColor =
    score >= 85 ? '#2d936c' : score >= 70 ? '#468ad4' : score >= 50 ? '#d99b26' : '#cf4a4a';
  const passedCount = scoreCard.categories.filter((c) => c.passed).length;

  const handleCopySummary = async () => {
    const lines = [
      'CoroVIST Cardiac Catheterization & PCI Procedure Note',
      `Case: ${cardiacCase.title} (${cardiacCase.patientAge}${cardiacCase.patientSex}, LVEF ${cardiacCase.lvefPct}%)${safeReport.examModeUsed ? ' [BLIND EXAM]' : ''}`,
      `Outcome: ${scoreCard.outcomeLabel} — ${scoreCard.summary}`,
      `TIMI ${hemo.timiGrade} / MBG ${hemo.mbgGrade} | Final Stenosis: ${Math.round(metrics.finalStenosisPct)}% | Stent Expansion: ${Math.round(metrics.finalStentExpansionPct)}%`,
      `Physiology: iFR ${hemo.ifrValue.toFixed(2)} | FFR ${hemo.ffrValue.toFixed(2)} | OMT Deferral: ${metrics.deferredPciAppropriately ? 'Yes' : 'No'}`,
      `Fluoro+Cine: ${formatTime(metrics.fluoroTimeSec + metrics.cineTimeSec)} (${metrics.cineRunsCount} cine) | DAP: ${Math.round(metrics.dapMgyCm2)} mGy·cm² | PSD: ${Math.round(skinDose.peakSkinDoseMgy)} mGy | Contrast: ${Math.round(metrics.contrastUsedMl)} mL`,
      `Proficiency Score: ${score}/100 (Grade ${scoreCard.grade})`,
    ];
    const text = lines.join('\n');
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const kpis: Array<{ label: string; value: string; sub: string; warn?: boolean }> = [
    { label: 'TIMI / MBG', value: `${hemo.timiGrade} / ${hemo.mbgGrade}`, sub: 'Epicardial / Blush' },
    {
      label: lesion.stented ? 'Stent MSA' : 'Physiology',
      value: lesion.stented
        ? `${Math.round(metrics.finalStentExpansionPct)}%`
        : `FFR ${hemo.ffrValue.toFixed(2)}`,
      sub: lesion.stented ? 'Goal ≥ 85%' : `iFR ${hemo.ifrValue.toFixed(2)}`,
      warn: lesion.stented && metrics.finalStentExpansionPct < 80,
    },
    {
      label: 'Fluoro + Cine',
      value: formatTime(metrics.fluoroTimeSec + metrics.cineTimeSec),
      sub: `${metrics.cineRunsCount} cine runs`,
    },
    { label: 'DAP', value: String(Math.round(metrics.dapMgyCm2)), sub: 'mGy·cm²' },
    {
      label: 'Contrast',
      value: `${Math.round(metrics.contrastUsedMl)}/${contrastCeilingMl}`,
      sub: prof ? `mL (3×eGFR ${prof.egfrMlMin})` : 'mL ceiling',
      warn: contrastOverBudget,
    },
    {
      label: 'Complications',
      value: String(metrics.complicationEvents),
      sub: 'Safe goal: 0',
      warn: metrics.complicationEvents > 0,
    },
  ];

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-2.5 select-none">
      <div className="w-full max-w-4xl max-h-[94vh] flex flex-col rounded-lg bg-[#11161f] border border-[#324156] shadow-[0_20px_60px_rgba(0,0,0,0.75)] overflow-hidden">
        {/* Header */}
        <div className="px-4 py-2 border-b border-[#252f3f] flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-[14px] font-semibold text-slate-50 leading-tight">
                ACC / SCAI Cardiac Cath Debrief
              </h2>
              {prov && (
                <span className="px-1.5 py-[1px] rounded border border-[#2f6ea8]/60 text-[#93c5fd] bg-[#122437] font-mono text-[9.5px] font-semibold">
                  {prov.repositoryLabel} · {prov.licenseLabel}
                </span>
              )}
              {safeReport.examModeUsed && (
                <span className="px-1.5 py-[1px] rounded border border-[#d99b26]/70 text-[#f5ce7a] bg-[#261d0c] font-mono text-[9.5px] font-semibold">
                  BLIND EXAM
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-400 truncate">
              {prof?.caseCode ? `${prof.caseCode} · ` : ''}
              {cardiacCase.title} · {cardiacCase.patientAge}
              {cardiacCase.patientSex} · LVEF {cardiacCase.lvefPct}% · {cardiacCase.recommendedGuide}
              {ann
                ? ` · ${ann.scctLabel} · SYNTAX ${ann.syntax.totalScore} · Fujino ${ann.fujinoCalciumScore}/4${
                    ann.jCto ? ` · J-CTO ${ann.jCto.totalScore}/5` : ''
                  }`
                : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onContinue}
            className="w-7 h-7 rounded-md flex items-center justify-center text-slate-400 hover:text-slate-100 hover:bg-[#1b2230]"
            title="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-3.5 py-2.5 space-y-2.5">
          {/* Top Outcome + Proficiency Row */}
          <div className="grid grid-cols-1 md:grid-cols-[1.55fr_1fr] gap-2.5">
            <div
              className={`rounded-md p-2.5 bg-[#0c1118] border ${
                scoreCard.outcomePassed ? 'border-[#2d936c]/65' : 'border-[#d99b26]/60'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  Final Angiographic &amp; Clinical Outcome
                </span>
                <span
                  className={`px-1.5 py-[1px] rounded font-mono text-[10px] font-semibold ${
                    scoreCard.outcomePassed
                      ? 'bg-[#10281f] text-[#8ee5be]'
                      : 'bg-[#261d0c] text-[#f5ce7a]'
                  }`}
                >
                  {scoreCard.outcomePassed ? 'GOAL MET' : 'NEEDS REVIEW'}
                </span>
              </div>
              <div
                className={`mt-0.5 text-[22px] leading-tight font-bold font-mono ${
                  scoreCard.outcomePassed ? 'text-[#8ee5be]' : 'text-[#f5ce7a]'
                }`}
              >
                {scoreCard.outcomeLabel}
              </div>
              <p className="mt-0.5 text-[11.5px] text-slate-400 leading-snug">{scoreCard.summary}</p>
            </div>

            <div className="rounded-md p-2.5 bg-[#0c1118] border border-[#252f3f] flex items-center gap-3">
              <div className="relative w-[74px] h-[74px] shrink-0 flex items-center justify-center">
                <svg className="w-[74px] h-[74px] -rotate-90" viewBox="0 0 84 84">
                  <circle cx="42" cy="42" r={radius} fill="none" stroke="#1e2838" strokeWidth="6.5" />
                  <circle
                    cx="42"
                    cy="42"
                    r={radius}
                    fill="none"
                    stroke={scoreColor}
                    strokeWidth="6.5"
                    strokeLinecap="round"
                    strokeDasharray={circumference}
                    strokeDashoffset={dashOffset}
                  />
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center">
                  <span className="text-[20px] font-bold font-mono text-slate-50 tabular-nums leading-none">
                    {score}
                  </span>
                  <span className="text-[9px] font-mono text-slate-500">/ 100</span>
                </div>
              </div>
              <div className="min-w-0 space-y-0.5">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  Proficiency Grade
                </div>
                <div className="text-[15px] font-bold font-mono text-slate-50 leading-tight">
                  Grade {scoreCard.grade}
                </div>
                <div className="text-[11px] text-slate-400">
                  Final Cine:{' '}
                  <span className={metrics.finalCinePerformed ? 'text-[#8ee5be]' : 'text-[#f5ce7a]'}>
                    {metrics.finalCinePerformed ? 'Recorded' : 'Missing'}
                  </span>
                </div>
                <div className="text-[11px] text-slate-400 font-mono tabular-nums">
                  Case Time {formatTime(metrics.procedureElapsedSec)}
                </div>
              </div>
            </div>
          </div>

          {/* 6 KPI Tiles */}
          <div className="grid grid-cols-3 lg:grid-cols-6 gap-1.5">
            {kpis.map((k) => (
              <div key={k.label} className="rounded-md px-2.5 py-1.5 bg-[#0c1118] border border-[#252f3f]">
                <div className="text-[10px] text-slate-500">{k.label}</div>
                <div
                  className={`text-[15px] leading-tight font-semibold font-mono tabular-nums ${
                    k.warn ? 'text-[#fca5a5]' : 'text-slate-50'
                  }`}
                >
                  {k.value}
                </div>
                <div className="text-[10px] text-slate-500 truncate">{k.sub}</div>
              </div>
            ))}
          </div>

          {/* 7 Benchmarks + 3-Tab Right Telemetry Card */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
            <div className="rounded-md bg-[#0c1118] border border-[#252f3f] p-2.5">
              <div className="flex items-center justify-between mb-1.5">
                <h3 className="text-[11.5px] font-semibold text-slate-200">ACC / SCAI Benchmarks</h3>
                <span className="text-[10.5px] font-mono text-slate-400">
                  {passedCount}/{scoreCard.categories.length} passed
                </span>
              </div>
              <div className="space-y-1">
                {scoreCard.categories.map((cat) => (
                  <div
                    key={cat.label}
                    className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-[#11161f] border border-[#232d3d]"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {cat.passed ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#2d936c] shrink-0" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5 text-[#cf4a4a] shrink-0" />
                      )}
                      <div className="min-w-0 leading-tight">
                        <div className="text-[11.5px] font-medium text-slate-100 truncate">
                          {cat.label}
                        </div>
                        <div className="text-[10px] text-slate-500 truncate">Target: {cat.benchmark}</div>
                      </div>
                    </div>
                    <div
                      className={`text-[11px] font-mono font-semibold shrink-0 tabular-nums ${
                        cat.passed ? 'text-[#8ee5be]' : 'text-[#fca5a5]'
                      }`}
                    >
                      {cat.value}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-md bg-[#0c1118] border border-[#252f3f] p-2.5 flex flex-col max-h-[305px]">
              <div className="flex items-center justify-between gap-2 mb-1.5 shrink-0">
                <div className="flex items-center bg-[#080c12] border border-[#243041] rounded p-0.5">
                  {(
                    [
                      ['events', 'Event Log'],
                      ['hemo', 'Hemo & Force'],
                      ['skinDose', 'ALARA Skin Dose'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setRightTab(id)}
                      className={`px-2 py-0.5 rounded-[3px] text-[10.5px] font-semibold transition-colors whitespace-nowrap ${
                        rightTab === id
                          ? 'bg-[#2166b8] text-white'
                          : 'text-slate-400 hover:text-slate-100'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <span className="text-[10.5px] font-mono text-slate-400 tabular-nums shrink-0">
                  {rightTab === 'events'
                    ? `${metrics.warnings.length} events`
                    : rightTab === 'hemo'
                      ? `${safeReport.timeline.length} pts`
                      : `PSD ${Math.round(skinDose.peakSkinDoseMgy)} mGy`}
                </span>
              </div>

              {rightTab === 'events' ? (
                <div className="flex-1 min-h-0 flex flex-col gap-1.5 overflow-hidden">
                  {cardiacCase.referenceAngioImageUrl && (
                    <div className="shrink-0 flex items-center gap-2 p-1.5 rounded bg-[#080c12] border border-[#243041]">
                      <img
                        src={cardiacCase.referenceAngioImageUrl}
                        alt="Reference diagnostic angiogram"
                        className="w-12 h-12 rounded object-cover border border-[#324156] shrink-0"
                      />
                      <div className="min-w-0 text-[10.5px] leading-snug">
                        <div className="font-semibold text-slate-200 truncate">
                          Reference Diagnostic Angiogram
                        </div>
                        <div className="text-slate-400 truncate">
                          {prov?.repositoryLabel ?? 'Local imported 2D cine frame'} · {ann?.scctLabel ?? cardiacCase.targetVesselLabel}
                        </div>
                      </div>
                    </div>
                  )}
                  {metrics.warnings.length === 0 ? (
                    <div className="flex-1 flex flex-col items-center justify-center text-center py-4 px-4 rounded bg-[#10281f]/60 border border-[#2d936c]/30">
                      <ShieldCheck className="w-7 h-7 text-[#2d936c] mb-1.5" />
                      <div className="text-[12.5px] font-semibold text-[#8ee5be]">
                        Clean Cath-Lab Safety Record
                      </div>
                      <p className="text-[11px] text-slate-400 mt-1 max-w-xs">
                        No ostial damping injections, perforation, RBP exceed, or uncontrolled ischemia recorded.
                      </p>
                    </div>
                  ) : (
                    <div className="flex-1 overflow-y-auto space-y-1 pr-1">
                      {metrics.warnings.map((w) => {
                        const tone =
                          w.severity === 'critical'
                            ? 'border-[#cf4a4a]/50 bg-[#2a1517] text-[#fca5a5]'
                            : w.severity === 'warning'
                              ? 'border-[#d99b26]/50 bg-[#2a2010] text-[#f5ce7a]'
                              : 'border-[#324156] bg-[#151c27] text-slate-300';
                        return (
                          <div
                            key={w.id}
                            className={`px-2 py-1.5 rounded border text-[11px] flex items-start gap-2 ${tone}`}
                          >
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-mono text-[10px] font-semibold">{w.code}</span>
                                <span className="font-mono text-[10px] opacity-75 tabular-nums">
                                  T+{formatTime(w.timestampSec)}
                                </span>
                              </div>
                              <div className="mt-0.5 leading-snug">{w.message}</div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : rightTab === 'hemo' ? (
                <div className="flex-1 flex flex-col justify-between gap-1.5">
                  <svg
                    viewBox={`0 0 ${hemoChart.W} ${hemoChart.H}`}
                    className="w-full h-[176px] rounded bg-[#080c12] border border-[#243041]"
                  >
                    {[60, 100, 140].map((v) => (
                      <line
                        key={v}
                        x1={hemoChart.padL}
                        y1={hemoChart.yAo(v)}
                        x2={hemoChart.W - hemoChart.padR}
                        y2={hemoChart.yAo(v)}
                        stroke="#192231"
                        strokeWidth="1"
                      />
                    ))}
                    {hemoChart.ticks.map((tk, idx) => (
                      <line
                        key={`${tk.code}-${idx}`}
                        x1={tk.x}
                        y1={hemoChart.H - hemoChart.padB - 6}
                        x2={tk.x}
                        y2={hemoChart.H - hemoChart.padB}
                        stroke="#d99b26"
                        strokeWidth="1.4"
                      />
                    ))}
                    {safeReport.timeline.length >= 2 ? (
                      <>
                        <polyline
                          points={hemoChart.aoLine}
                          fill="none"
                          stroke="#ef4444"
                          strokeWidth="1.7"
                          strokeLinejoin="round"
                        />
                        <polyline
                          points={hemoChart.atmLine}
                          fill="none"
                          stroke="#f5ce7a"
                          strokeWidth="1.5"
                          strokeDasharray="4,2"
                        />
                        <polyline
                          points={hemoChart.forceLine}
                          fill="none"
                          stroke="#5299d3"
                          strokeWidth="1.6"
                          strokeLinejoin="round"
                        />
                      </>
                    ) : (
                      <text
                        x={hemoChart.W / 2}
                        y={hemoChart.H / 2}
                        textAnchor="middle"
                        fontSize="10"
                        fill="#64748b"
                      >
                        Run cath-lab procedure to record hemodynamic &amp; force timeline
                      </text>
                    )}
                    <text x="4" y={hemoChart.yAo(140) + 3} fontSize="8" fill="#ef4444" fontFamily="monospace">
                      140
                    </text>
                    <text x="4" y={hemoChart.yAo(60) + 3} fontSize="8" fill="#ef4444" fontFamily="monospace">
                      60
                    </text>
                    <text
                      x={hemoChart.W - hemoChart.padR + 3}
                      y={hemoChart.yAtm(18) + 3}
                      fontSize="8"
                      fill="#f5ce7a"
                      fontFamily="monospace"
                    >
                      18A
                    </text>
                    <text x={hemoChart.padL} y={hemoChart.H - 5} fontSize="8" fill="#64748b" fontFamily="monospace">
                      0s
                    </text>
                    <text
                      x={hemoChart.W - hemoChart.padR - 20}
                      y={hemoChart.H - 5}
                      fontSize="8"
                      fill="#64748b"
                      fontFamily="monospace"
                    >
                      {Math.round(hemoChart.maxT)}s
                    </text>
                  </svg>
                  <div className="flex flex-wrap items-center justify-between gap-2 px-0.5 text-[10px] text-slate-400">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-3 h-0.5 bg-[#ef4444]" />
                      Mean Ao (mmHg)
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-3 h-0.5 border-t border-dashed border-[#f5ce7a]" />
                      Indeflator (ATM)
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-3 h-0.5 bg-[#5299d3]" />
                      Tip Force (N)
                    </span>
                  </div>
                </div>
              ) : (() => {
                const cols = Math.max(1, skinDose.cols);
                const rows = Math.max(1, skinDose.rows);
                const padL = 32;
                const padR = 10;
                const padT = 10;
                const padB = 20;
                const W = 380;
                const H = 166;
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
                  <div className="flex-1 flex flex-col justify-between gap-1.5">
                    <svg
                      viewBox={`0 0 ${W} ${H}`}
                      className="w-full h-[176px] rounded bg-[#080c12] border border-[#243041]"
                    >
                      {Array.from({ length: rows }).map((_, r) =>
                        Array.from({ length: cols }).map((__, c) => {
                          const val = skinDose.gridMgy[r * cols + c] ?? 0;
                          return (
                            <rect
                              key={`${r}-${c}`}
                              x={padL + c * cellW + 0.6}
                              y={padT + r * cellH + 0.6}
                              width={Math.max(1, cellW - 1.2)}
                              height={Math.max(1, cellH - 1.2)}
                              rx="1.5"
                              fill={skinDoseFill(val)}
                              stroke="#16202e"
                              strokeWidth="0.6"
                            />
                          );
                        })
                      )}
                      {hotIdx >= 0 && (
                        <circle
                          cx={padL + (hotCol + 0.5) * cellW}
                          cy={padT + (hotRow + 0.5) * cellH}
                          r={Math.min(cellW, cellH) * 0.44}
                          fill="none"
                          stroke="#f8fafc"
                          strokeWidth="1.5"
                        />
                      )}
                      <text x={padL - 4} y={padT + 8} textAnchor="end" fontSize="8" fill="#64748b" fontFamily="monospace">
                        +45°
                      </text>
                      <text x={padL - 4} y={padT + plotH * 0.5 + 3} textAnchor="end" fontSize="8" fill="#64748b" fontFamily="monospace">
                        0°
                      </text>
                      <text x={padL - 4} y={padT + plotH} textAnchor="end" fontSize="8" fill="#64748b" fontFamily="monospace">
                        −45°
                      </text>
                      <text x={padL} y={H - 5} textAnchor="start" fontSize="8" fill="#64748b" fontFamily="monospace">
                        RAO 60°
                      </text>
                      <text x={padL + plotW * 0.5} y={H - 5} textAnchor="middle" fontSize="8" fill="#94a3b8" fontFamily="monospace">
                        AP 0°
                      </text>
                      <text x={padL + plotW} y={H - 5} textAnchor="end" fontSize="8" fill="#64748b" fontFamily="monospace">
                        LAO 60°
                      </text>
                    </svg>
                    <div className="space-y-0.5 text-[10.5px]">
                      <div className="flex items-center justify-between gap-2 font-mono tabular-nums">
                        <span
                          className={
                            psd >= 2000
                              ? 'text-[#fca5a5] font-semibold'
                              : psd >= 1000
                                ? 'text-[#f5ce7a] font-semibold'
                                : 'text-[#8ee5be] font-semibold'
                          }
                        >
                          Thoracic PSD {psd} mGy / 2000 mGy
                        </span>
                        <span className="text-slate-400">
                          Hotspot:{' '}
                          <span className="text-slate-200">
                            {psd > 0
                              ? formatAngle(skinDose.hotspotLaoRaoDeg, skinDose.hotspotCranCaudDeg)
                              : 'None'}
                          </span>
                        </span>
                      </div>
                      <div className="text-slate-400 truncate">
                        {skinDose.alaraAdvice ??
                          'ALARA skin dose well within deterministic threshold — limit steep Spider dwell time.'}
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 py-2 border-t border-[#252f3f] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <button type="button" onClick={onBackToPrep} className="hosp-btn h-8 px-2.5 text-[11.5px]">
              Back to Pre-Op
            </button>
            <button
              type="button"
              onClick={() => void handleCopySummary()}
              className={`hosp-btn h-8 px-2.5 text-[11.5px] ${copied ? 'hosp-btn-ok' : ''}`}
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5 text-slate-400" />}
              <span>{copied ? 'Copied' : 'Copy Summary'}</span>
            </button>
            <button
              type="button"
              onClick={() => exportCardiacReportHtml(safeReport, simState, cardiacCase)}
              className="hosp-btn h-8 px-2.5 text-[11.5px]"
            >
              <FileDown className="w-3.5 h-3.5 text-slate-400" />
              <span>Export PDF</span>
            </button>
            <button
              type="button"
              onClick={() => downloadCardiacDicomSrJson(safeReport, simState, cardiacCase)}
              className="hosp-btn h-8 px-2.5 text-[11.5px]"
            >
              <FileJson className="w-3.5 h-3.5 text-slate-400" />
              <span>DICOM-SR JSON</span>
            </button>
          </div>
          <div className="flex items-center gap-1.5">
            <button type="button" onClick={onContinue} className="hosp-btn h-8 px-2.5 text-[11.5px]">
              Continue
            </button>
            <button type="button" onClick={onRetry} className="hosp-btn h-8 px-2.5 text-[11.5px]">
              Retry Case
            </button>
            {hasNextCase && (
              <button
                type="button"
                onClick={onNextCase}
                className="hosp-btn hosp-btn-primary h-8 px-3 text-[11.5px]"
              >
                <span>Next Case</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
