import React from 'react';
import { HelpCircle, Volume2, VolumeX } from 'lucide-react';
import type { CardiacCase, CardiacSimulationState } from '../types/coronary';

export type CoroStage = 'prep' | 'cathlab';

export interface CardiacHeaderBarProps {
  stage: CoroStage;
  onChangeStage: (stage: CoroStage) => void;
  activeCase: CardiacCase;
  simState: CardiacSimulationState;
  audioEnabled: boolean;
  onToggleAudio: () => void;
  onOpenHelp: () => void;
  onOpenDebrief: () => void;
}

function formatDuration(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function syndromeBadge(c: CardiacCase): { label: string; cls: string } {
  if (c.clinicalSyndrome === 'STEMI') {
    return { label: 'STEMI', cls: 'border-[#cf4a4a]/70 text-[#fca5a5] bg-[#2c1216]' };
  }
  if (c.clinicalSyndrome === 'CTO PCI') {
    return { label: 'CTO', cls: 'border-[#cf4a4a]/70 text-[#fca5a5] bg-[#2c1216]' };
  }
  if (c.shouldDeferPci || c.urgencyTag === 'PHYSIOLOGY') {
    return { label: 'PHYSIOLOGY', cls: 'border-[#2f6ea8]/70 text-[#93c5fd] bg-[#122437]' };
  }
  if (c.initialLesion.calcificationArcDeg >= 180) {
    return { label: 'CALCIFIC', cls: 'border-[#d99b26]/70 text-[#f5ce7a] bg-[#281f0d]' };
  }
  if (c.clinicalSyndrome === 'Bypass Graft PCI') {
    return { label: 'CABG SVG', cls: 'border-[#d99b26]/70 text-[#f5ce7a] bg-[#281f0d]' };
  }
  if (c.clinicalSyndrome === 'Aneurysm / Diagnostic') {
    return { label: 'KAWASAKI', cls: 'border-[#7c6cb8]/70 text-[#c4b5fd] bg-[#19162b]' };
  }
  if (c.clinicalSyndrome === 'Bifurcation PCI') {
    return { label: 'COMPLEX', cls: 'border-[#7c6cb8]/70 text-[#c4b5fd] bg-[#19162b]' };
  }
  return { label: c.urgencyTag, cls: 'border-[#324156] text-slate-300 bg-[#0d121a]' };
}

export const CardiacHeaderBar: React.FC<CardiacHeaderBarProps> = ({
  stage,
  onChangeStage,
  activeCase,
  simState,
  audioEnabled,
  onToggleAudio,
  onOpenHelp,
  onOpenDebrief,
}) => {
  const inCathLab = stage === 'cathlab';
  const badge = syndromeBadge(activeCase);
  const { metrics, hemo, fluoroPedalDown, contrast, examMode } = simState;
  const beamOn = fluoroPedalDown || contrast.cineActive;
  const contrastBudgetMl = activeCase.patientProfile?.contrastBudgetMl;
  const contrastRatio =
    contrastBudgetMl && contrastBudgetMl > 0 ? metrics.contrastUsedMl / contrastBudgetMl : 0;
  const contrastCls =
    contrastRatio > 1.0
      ? 'text-[#fca5a5] font-semibold animate-alert-blink'
      : contrastRatio > 0.66
        ? 'text-[#f5ce7a] font-semibold'
        : '';
  const caseCode = activeCase.patientProfile?.caseCode;
  const scctLabel = activeCase.lesionAnnotation?.scctLabel;

  const segBtn = (active: boolean) =>
    `px-2.5 h-[26px] rounded-[4px] text-[12px] font-semibold transition-colors whitespace-nowrap flex items-center gap-1.5 ${
      active
        ? 'bg-[#2166b8] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.14)]'
        : 'text-slate-400 hover:text-slate-100 hover:bg-[#1a2230]'
    }`;

  const timiCls =
    metrics.deferredPciAppropriately || hemo.timiGrade === 3
      ? 'border-[#2d936c] text-[#8ee5be] bg-[#10281f]'
      : hemo.timiGrade === 0
        ? 'border-[#cf4a4a]/70 text-[#fca5a5] bg-[#2a1317]'
        : 'border-[#d99b26]/70 text-[#f5ce7a] bg-[#261d0c]';

  return (
    <header className="h-10 shrink-0 bg-[#11161f] border-b border-[#252f3f] px-2.5 flex items-center gap-2 select-none overflow-hidden z-30">
      {/* Brand mark + 2-stage workflow switch */}
      <div className="flex items-center gap-2 shrink-0">
        <div className="text-[15px] font-bold tracking-tight text-slate-100 leading-none">
          Coro<span className="text-[#5299d3]">VIST</span>
        </div>
        <div className="flex items-center bg-[#090d13] border border-[#252f3f] rounded-md p-0.5">
          <button type="button" onClick={() => onChangeStage('prep')} className={segBtn(!inCathLab)}>
            <span className={`font-mono text-[10px] ${!inCathLab ? 'text-white/80' : 'text-slate-500'}`}>
              1
            </span>
            <span>Case &amp; Pre-Op</span>
          </button>
          <button type="button" onClick={() => onChangeStage('cathlab')} className={segBtn(inCathLab)}>
            <span className={`font-mono text-[10px] ${inCathLab ? 'text-white/80' : 'text-slate-500'}`}>
              2
            </span>
            <span>Cath Lab</span>
          </button>
        </div>
      </div>

      {/* Active case clinical ribbon */}
      <div className="min-w-0 flex-1 flex items-center gap-1.5 text-[12px] overflow-hidden">
        {activeCase.hasRealCtMpr && !examMode && (
          <span className="hidden lg:inline shrink-0 px-1.5 py-[1px] rounded border border-[#38bdf8]/70 bg-[#0e2638] text-[#bae6fd] text-[9px] font-mono font-semibold tracking-wide">
            3D CT
          </span>
        )}
        <span
          className={`shrink-0 px-1.5 py-[1px] rounded border text-[9.5px] font-mono font-semibold tracking-wide ${badge.cls}`}
        >
          {badge.label}
        </span>
        <span className="truncate font-semibold text-slate-100">{activeCase.shortTitle}</span>
        {caseCode && !examMode && (
          <span className="hidden lg:inline shrink-0 font-mono text-[10.5px] text-slate-400">
            · {caseCode}
            {scctLabel ? ` · ${scctLabel}` : ''}
          </span>
        )}
        <span className="hidden md:inline shrink-0 text-slate-600">·</span>
        <span className="hidden md:inline shrink-0 font-mono text-slate-300 tabular-nums">
          {activeCase.patientAge}
          {activeCase.patientSex}
        </span>
        <span className="hidden 2xl:inline shrink-0 text-slate-600">·</span>
        <span className="hidden 2xl:inline shrink-0 text-slate-400 truncate">
          {activeCase.recommendedGuide}
        </span>
        {inCathLab && hemo.stElevationMm >= 1.0 && !examMode && (
          <span
            title="Live Lead II ST-segment elevation"
            className="hidden 2xl:inline shrink-0 px-1.5 py-[1px] rounded border border-[#cf4a4a]/60 bg-[#2a1317] text-[#fca5a5] font-mono text-[10px] tabular-nums"
          >
            ST +{hemo.stElevationMm.toFixed(1)} mm
          </span>
        )}
      </div>

      {/* Recessed hospital telemetry capsule & utility actions */}
      <div className="flex items-center gap-1.5 shrink-0">
        {inCathLab && (
          <div className="flex items-center h-[28px] px-2 rounded-md bg-[#090d13] border border-[#252f3f] gap-2 font-mono text-[11px] tabular-nums text-slate-300 shrink-0">
            <span
              title="Cumulative fluoroscopy + cine exposure time"
              className={beamOn ? 'text-[#f5ce7a] font-semibold animate-alert-blink' : ''}
            >
              <span className="text-slate-500 mr-1">FLU</span>
              {formatDuration(metrics.fluoroTimeSec + metrics.cineTimeSec)}
            </span>
            <span title="Cumulative Dose Area Product (mGy·cm²)">
              <span className="text-slate-500 mr-1">DAP</span>
              {Math.round(metrics.dapMgyCm2)}
              <span className="hidden 2xl:inline text-slate-500 text-[9.5px] ml-0.5">mGy·cm²</span>
            </span>
            <span
              title={
                contrastBudgetMl
                  ? `Iodinated contrast administered · Renal CI-AKI ceiling ${contrastBudgetMl} mL (3× eGFR ${activeCase.patientProfile?.egfrMlMin ?? 60})`
                  : 'Iodinated contrast administered'
              }
              className={contrastCls}
            >
              <span className="text-slate-500 mr-1">CM</span>
              {Math.round(metrics.contrastUsedMl)}
              {contrastBudgetMl ? `/${contrastBudgetMl}` : ''}
              <span className="text-slate-500 text-[9.5px] ml-0.5">mL</span>
            </span>

            {examMode ? (
              <div className="flex items-center gap-1.5">
                <span className="hidden xl:inline text-slate-300" title="Elapsed procedure time">
                  <span className="text-slate-500 mr-1">T</span>
                  {formatDuration(metrics.procedureElapsedSec)}
                </span>
                <span
                  title="Blind Exam Mode — live TIMI, Proctor, and Auxiliary Pane hidden until End Case"
                  className="px-1.5 py-[1px] rounded border border-[#d99b26]/70 bg-[#261d0c] text-[#f5ce7a] font-semibold text-[10px] tracking-wide"
                >
                  BLIND EXAM
                </span>
              </div>
            ) : (
              <span
                title={
                  metrics.deferredPciAppropriately
                    ? 'Appropriate physiology-guided deferral to Optimal Medical Therapy'
                    : `Coronary epicardial flow TIMI ${hemo.timiGrade} · Myocardial Blush Grade ${hemo.mbgGrade}`
                }
                className={`px-1.5 py-[1px] rounded border font-semibold text-[10.5px] ${timiCls}`}
              >
                {metrics.deferredPciAppropriately ? 'OMT DEFER' : `TIMI ${hemo.timiGrade}`}
              </span>
            )}
          </div>
        )}

        <button
          type="button"
          onClick={onToggleAudio}
          aria-pressed={audioEnabled}
          title="Cath-lab audio: ECG/SpO₂ tone · Fluoro/Cine · Indeflator · Hemodynamic alarms"
          className={`hosp-btn h-[28px] w-[28px] px-0 ${audioEnabled ? 'hosp-btn-active' : ''}`}
        >
          {audioEnabled ? (
            <Volume2 className="w-3.5 h-3.5" />
          ) : (
            <VolumeX className="w-3.5 h-3.5 text-slate-400" />
          )}
        </button>

        <button
          type="button"
          onClick={onOpenHelp}
          title="Controls & clinical workflow guide (?)"
          className="hosp-btn h-[28px] px-2 lg:px-2.5 text-[11.5px]"
        >
          <HelpCircle className="w-3.5 h-3.5 text-slate-400" />
          <span className="hidden md:inline">Controls</span>
        </button>

        {inCathLab && (
          <button
            type="button"
            onClick={onOpenDebrief}
            className="hosp-btn hosp-btn-ok h-[28px] px-2.5 text-[11.5px]"
          >
            End Case
          </button>
        )}
      </div>
    </header>
  );
};
