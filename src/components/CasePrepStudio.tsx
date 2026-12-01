import React, { useMemo, useState } from 'react';
import { Activity, ArrowRight, CheckCircle2, HeartPulse } from 'lucide-react';
import type { CardiacCase } from '../types/coronary';
import { BeatingHeart3D } from './BeatingHeart3D';

export interface CasePrepStudioProps {
  cases: CardiacCase[];
  activeCase: CardiacCase;
  onSelectCase: (caseId: string) => void;
  onLaunchCathLab: (selectedCase: CardiacCase, examMode: boolean) => void;
}

function worklistBadge(c: CardiacCase): { label: string; cls: string } {
  if (c.clinicalSyndrome === 'STEMI') {
    return { label: 'EMERGENT STEMI', cls: 'border-[#cf4a4a]/70 text-[#fca5a5] bg-[#2c1216]' };
  }
  if (c.shouldDeferPci || c.urgencyTag === 'PHYSIOLOGY') {
    return { label: 'PHYSIOLOGY', cls: 'border-[#2f6ea8]/70 text-[#93c5fd] bg-[#122437]' };
  }
  if (c.initialLesion.calcificationArcDeg >= 180) {
    return { label: 'CALCIFIC', cls: 'border-[#d99b26]/70 text-[#f5ce7a] bg-[#281f0d]' };
  }
  return { label: 'COMPLEX', cls: 'border-[#7c6cb8]/70 text-[#c4b5fd] bg-[#19162b]' };
}

function formatViewAngle(laoRaoDeg: number, cranCaudDeg: number): string {
  const lr = Math.round(laoRaoDeg);
  const cc = Math.round(cranCaudDeg);
  const lrStr = lr === 0 ? 'AP 0°' : lr > 0 ? `LAO ${lr}°` : `RAO ${Math.abs(lr)}°`;
  const ccStr = cc === 0 ? '0°' : cc > 0 ? `CRAN ${cc}°` : `CAUD ${Math.abs(cc)}°`;
  return `${lrStr} ${ccStr}`;
}

/** Synthesizes a 3-beat Lead II ECG SVG path faithfully reflecting baseline ST-segment elevation. */
function buildPreviewEcgPath(stElevationMm: number, width: number, height: number): string {
  const beats = 3;
  const samples = 210;
  const baseY = height * 0.66;
  const ampScale = height * 0.36;
  const stShift = Math.max(0, Math.min(4.5, stElevationMm)) * 0.14;

  const gauss = (x: number, mu: number, sigma: number, a: number) => {
    const d = (x - mu) / sigma;
    return a * Math.exp(-0.5 * d * d);
  };

  const parts: string[] = [];
  for (let i = 0; i <= samples; i++) {
    const u = i / samples;
    const phase = (u * beats) % 1;
    let mv =
      gauss(phase, 0.12, 0.026, 0.16) +
      gauss(phase, 0.21, 0.009, -0.14) +
      gauss(phase, 0.235, 0.011, 1.05) +
      gauss(phase, 0.262, 0.011, -0.26) +
      gauss(phase, 0.45, 0.055, 0.28 + stShift * 0.55);

    // Convex STEMI ST-segment tombstoning plateau from J-point (0.27) through T-wave onset (0.43)
    if (stShift > 0.01 && phase >= 0.265 && phase <= 0.48) {
      const t = (phase - 0.265) / (0.48 - 0.265);
      const env = Math.sin(Math.min(1, Math.max(0, t)) * Math.PI);
      mv += stShift * (0.68 * env + 0.32 * Math.exp(-Math.pow((t - 0.28) / 0.26, 2)));
    }

    const x = (u * width).toFixed(1);
    const y = Math.max(3, Math.min(height - 3, baseY - mv * ampScale)).toFixed(1);
    parts.push(`${i === 0 ? 'M' : 'L'}${x},${y}`);
  }
  return parts.join(' ');
}

export const CasePrepStudio: React.FC<CasePrepStudioProps> = ({
  cases,
  activeCase,
  onSelectCase,
  onLaunchCathLab,
}) => {
  const [examMode, setExamMode] = useState(false);

  const ecgPath = useMemo(
    () => buildPreviewEcgPath(activeCase.baselineStElevationMm, 340, 56),
    [activeCase.baselineStElevationMm]
  );

  const activeBadge = worklistBadge(activeCase);
  const viewText = activeCase.defaultView.viewName
    ? `${activeCase.defaultView.viewName} (${formatViewAngle(
        activeCase.defaultView.laoRaoDeg,
        activeCase.defaultView.cranCaudDeg
      )})`
    : formatViewAngle(activeCase.defaultView.laoRaoDeg, activeCase.defaultView.cranCaudDeg);

  return (
    <div className="flex-1 min-h-0 flex bg-[#080c12] overflow-hidden select-none">
      {/* LEFT WORKLIST — 5 ACC/SCAI Cardiac Cath Cases */}
      <aside className="w-[300px] xl:w-[330px] shrink-0 bg-[#0d121a] border-r border-[#243041] flex flex-col min-h-0">
        <div className="px-3 py-2 border-b border-[#243041] flex items-center justify-between shrink-0">
          <span className="hosp-zone-label">Cath Lab Worklist</span>
          <span className="text-[10.5px] font-mono text-slate-500">{cases.length} Cases</span>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-1.5">
          {cases.map((c) => {
            const selected = c.id === activeCase.id;
            const tag = worklistBadge(c);
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => onSelectCase(c.id)}
                className={`w-full text-left rounded-md border px-2.5 py-2 transition-colors ${
                  selected
                    ? 'bg-[#162d47] border-[#3882d6] border-l-2 border-l-[#5299d3]'
                    : 'bg-[#111722] border-[#243041] hover:bg-[#161e2b] hover:border-[#324156]'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5 mb-1">
                  <span
                    className={`px-1.5 py-[1px] rounded border text-[9px] font-mono font-semibold tracking-wide ${tag.cls}`}
                  >
                    {tag.label}
                  </span>
                  <span className="text-[10.5px] font-mono text-slate-400 tabular-nums">
                    {c.patientAge}
                    {c.patientSex} · EF {c.lvefPct}%
                  </span>
                </div>
                <div className="text-[12.5px] font-semibold text-slate-100 leading-snug">
                  {c.shortTitle}
                </div>
                <div className="mt-1 flex items-center justify-between gap-2 text-[10.5px] text-slate-400 font-mono tabular-nums">
                  <span className="truncate">{c.targetVesselLabel}</span>
                  <span className="shrink-0 text-slate-300">
                    {c.initialLesion.initialStenosisPct}%
                    {c.initialLesion.calcificationArcDeg >= 180
                      ? ` · Ca²⁺ ${c.initialLesion.calcificationArcDeg}°`
                      : ''}
                  </span>
                </div>
              </button>
            );
          })}
        </div>

        <div className="px-3 py-2 border-t border-[#243041] bg-[#0a0e15] text-[10.5px] text-slate-400 leading-snug shrink-0">
          <div className="font-semibold text-slate-300">ACC / SCAI Procedural Suite</div>
          <div className="mt-0.5 text-slate-500">
            Native 15 fps beating cine · GE Mac-Lab iFR/FFR · IVUS/OCT &amp; StentBoost Live
          </div>
        </div>
      </aside>

      {/* RIGHT PRE-OP PLANNING DECK */}
      <main className="flex-1 min-w-0 flex flex-col gap-1.5 p-2 overflow-hidden">
        {/* Top Case Banner & Launch Bar */}
        <div className="hosp-panel px-3.5 py-2 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`shrink-0 px-1.5 py-[1px] rounded border text-[9.5px] font-mono font-semibold ${activeBadge.cls}`}
              >
                {activeBadge.label}
              </span>
              <h1 className="text-[14.5px] font-semibold text-slate-50 truncate">
                {activeCase.title}
              </h1>
            </div>
            <div className="mt-0.5 text-[11.5px] text-slate-400 truncate">
              {activeCase.patientAge}
              {activeCase.patientSex} · LVEF {activeCase.lvefPct}% · {activeCase.troponinLabel} ·{' '}
              <span className="text-slate-300">{activeCase.clinicalSyndrome}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div
              role="group"
              aria-label="Session mode"
              title="Exam Mode hides 3D Heart, IVUS/OCT, StentBoost, Proctor, Guidance, and live TIMI"
              className="flex items-center bg-[#090d13] border border-[#243041] rounded-md p-0.5 h-9"
            >
              <button
                type="button"
                onClick={() => setExamMode(false)}
                className={`px-2.5 h-full rounded-[4px] text-[11.5px] font-semibold transition-colors ${
                  !examMode
                    ? 'bg-[#1e2c40] text-slate-100 border border-[#3a4d66]'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
              >
                Practice
              </button>
              <button
                type="button"
                onClick={() => setExamMode(true)}
                className={`px-2.5 h-full rounded-[4px] text-[11.5px] font-semibold transition-colors ${
                  examMode
                    ? 'bg-[#2b210e] text-[#f5ce7a] border border-[#d99b26]/70'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
              >
                Exam
              </button>
            </div>

            <button
              type="button"
              onClick={() => onLaunchCathLab(activeCase, examMode)}
              className="hosp-btn hosp-btn-primary h-9 px-4 text-[13px] font-semibold shrink-0"
            >
              <span>Open in Cath Lab</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Slim 1-Line Pre-Op Strategy Strip */}
        <div className="h-7 shrink-0 px-3 rounded-md bg-[#0d121a] border border-[#243041] flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-300 overflow-hidden">
          <div className="flex items-center gap-1.5 min-w-0 truncate">
            <span className="font-sans text-[10px] font-semibold uppercase tracking-wider text-[#8cc0ea] shrink-0">
              Pre-Op Plan
            </span>
            <span className="text-slate-600 shrink-0">|</span>
            <span className="truncate">
              <span className="text-slate-500">Access:</span> {activeCase.accessRoute}
              <span className="text-slate-600 mx-1.5">·</span>
              <span className="text-slate-500">Guide:</span>{' '}
              <span className="text-slate-100 font-semibold">{activeCase.recommendedGuide}</span>
              <span className="text-slate-600 mx-1.5">·</span>
              <span className="text-slate-500">Target RVD:</span>{' '}
              {activeCase.initialLesion.referenceDiameterMm.toFixed(1)} mm
              <span className="text-slate-600 mx-1.5">·</span>
              <span className="text-slate-500">Optimal View:</span>{' '}
              <span className="text-slate-100">{viewText}</span>
            </span>
          </div>
          <span className="hidden xl:inline text-[10.5px] text-[#93c5fd] shrink-0">
            {activeCase.recommendedStentLabel}
          </span>
        </div>

        {/* Clinical Presentation + Live Lead II ECG Preview Row */}
        <div className="grid grid-cols-1 lg:grid-cols-[1.35fr_1fr] gap-1.5 shrink-0">
          <div className="hosp-panel px-3 py-2 flex flex-col justify-between gap-1.5">
            <p className="text-[11.5px] text-slate-300 leading-snug">{activeCase.presentation}</p>
            <div className="flex flex-wrap gap-x-3 gap-y-0.5">
              {activeCase.preOpHighlights.slice(0, 3).map((hl) => (
                <span
                  key={hl}
                  className="inline-flex items-center gap-1 text-[11px] text-slate-400"
                >
                  <CheckCircle2 className="w-3 h-3 text-[#468ad4] shrink-0" />
                  <span>{hl}</span>
                </span>
              ))}
            </div>
          </div>

          <div className="hosp-panel px-3 py-2 flex flex-col justify-between gap-1">
            <div className="flex items-center justify-between text-[10.5px] font-mono">
              <span className="flex items-center gap-1.5 font-sans font-semibold text-slate-200">
                <Activity className="w-3.5 h-3.5 text-[#22c55e]" />
                Lead II ECG Preview
              </span>
              <span
                className={
                  activeCase.baselineStElevationMm >= 1.0
                    ? 'text-[#fca5a5] font-semibold'
                    : 'text-[#8ee5be]'
                }
              >
                {activeCase.baselineStElevationMm >= 1.0
                  ? `ST +${activeCase.baselineStElevationMm.toFixed(1)} mm`
                  : 'Isoelectric ST'}
              </span>
            </div>

            <svg
              viewBox="0 0 340 56"
              className="w-full h-[54px] rounded bg-[#070a0f] border border-[#1d2736] block"
            >
              {/* Subtle ECG grid */}
              {[14, 28, 42].map((y) => (
                <line key={y} x1="0" y1={y} x2="340" y2={y} stroke="#131c29" strokeWidth="0.8" />
              ))}
              {[68, 136, 204, 272].map((x) => (
                <line key={x} x1={x} y1="0" x2={x} y2="56" stroke="#131c29" strokeWidth="0.8" />
              ))}
              <path
                d={ecgPath}
                fill="none"
                stroke="#22c55e"
                strokeWidth="1.6"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            </svg>

            <div className="text-[10.5px] text-slate-400 truncate">{activeCase.ecgSummary}</div>
          </div>
        </div>

        {/* 3D Beating Heart Interactive Pre-Op Preview */}
        <div className="flex-1 min-h-0 hosp-panel flex flex-col overflow-hidden">
          <div className="h-7 px-3 bg-[#0d121a] border-b border-[#243041] flex items-center justify-between gap-2 shrink-0">
            <span className="flex items-center gap-1.5 text-[11.5px] font-semibold text-slate-200">
              <HeartPulse className="w-3.5 h-3.5 text-[#5299d3]" />
              <span>3D Beating Coronary Anatomy — {activeCase.targetVesselLabel}</span>
            </span>
            <span className="text-[10.5px] font-mono text-slate-400 tabular-nums truncate">
              Stenosis {activeCase.initialLesion.initialStenosisPct}% · Length{' '}
              {activeCase.initialLesion.lengthMm} mm · Ca²⁺{' '}
              {activeCase.initialLesion.calcificationArcDeg}°
            </span>
          </div>
          <div className="flex-1 min-h-0 relative bg-[#070a0f]">
            <BeatingHeart3D cardiacCase={activeCase} className="w-full h-full" />
          </div>
        </div>
      </main>
    </div>
  );
};
