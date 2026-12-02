import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  Columns2,
  CopyPlus,
  Download,
  HeartPulse,
  Layers,
  MapPin,
  Pencil,
  Plus,
  Tag,
  Trash2,
} from 'lucide-react';
import type { AnatomyMeshPartKey, CardiacCase, SegLabelId } from '../types/coronary';
import { BeatingHeart3D } from './BeatingHeart3D';
import {
  CT_WINDOW_PRESETS,
  createDefaultVisibleSegLabels,
  RealCtMprViewer,
  type CtWindowPreset,
} from './RealCtMprViewer';

export interface CasePrepStudioProps {
  cases: CardiacCase[];
  activeCase: CardiacCase;
  onSelectCase: (caseId: string) => void;
  onLaunchCathLab: (selectedCase: CardiacCase, examMode: boolean) => void;
  onOpenUpcomingModal: (mode: 'import' | 'builder') => void;
  onCloneCase: (sourceCase: CardiacCase) => void;
  onEditUpcomingCase: (upcomingCase: CardiacCase) => void;
  onExportUpcomingCase: (upcomingCase: CardiacCase) => void;
  onDeleteUpcomingCase: (caseId: string) => void;
}

type WorklistFilter = 'all' | 'real' | 'upcoming';
type PreviewMode = 'heart3d' | 'ct_mpr' | 'split';

function sourceBadge(c: CardiacCase): { label: string; cls: string } {
  if (c.isUpcomingCase) {
    return { label: 'UPCOMING', cls: 'border-[#3882d6]/70 text-[#93c5fd] bg-[#132942]' };
  }
  if (c.hasRealCtMpr) {
    return { label: 'REAL 3D CT', cls: 'border-[#38bdf8]/70 text-[#bae6fd] bg-[#0e2638]' };
  }
  const kind = c.provenance?.sourceKind;
  if (kind === 'VMR_REAL_CTA') {
    return { label: 'REAL VMR', cls: 'border-[#2d936c]/70 text-[#8ee5be] bg-[#0f2920]' };
  }
  if (kind === 'IMAGECAS_X_REAL_CTA' || kind === 'ASOCA_REAL_CTA' || c.provenance?.isRealHumanAnatomy) {
    return { label: 'REAL CCTA', cls: 'border-[#2d936c]/70 text-[#8ee5be] bg-[#0f2920]' };
  }
  return { label: 'CURRICULUM', cls: 'border-[#324156] text-slate-300 bg-[#121823]' };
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
  return { label: 'COMPLEX', cls: 'border-[#7c6cb8]/70 text-[#c4b5fd] bg-[#19162b]' };
}

function formatViewAngle(laoRaoDeg: number, cranCaudDeg: number): string {
  const lr = Math.round(laoRaoDeg);
  const cc = Math.round(cranCaudDeg);
  const lrStr = lr === 0 ? 'AP 0°' : lr > 0 ? `LAO ${lr}°` : `RAO ${Math.abs(lr)}°`;
  const ccStr = cc === 0 ? '0°' : cc > 0 ? `CRAN ${cc}°` : `CAUD ${Math.abs(cc)}°`;
  return `${lrStr} ${ccStr}`;
}

function formatDominance(dom?: string): string {
  if (dom === 'left') return 'Left-Dom';
  if (dom === 'codominant') return 'Co-Dom';
  return 'Right-Dom';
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
  onOpenUpcomingModal,
  onCloneCase,
  onEditUpcomingCase,
  onExportUpcomingCase,
  onDeleteUpcomingCase,
}) => {
  const [examMode, setExamMode] = useState(false);
  const [filter, setFilter] = useState<WorklistFilter>('all');
  const [dossierTab, setDossierTab] = useState<'dossier' | 'qca'>('dossier');
  const hasCtMpr = Boolean(
    activeCase.hasRealCtMpr || activeCase.ctMprUrl || activeCase.inlineMprNiiGzBytes
  );
  const [previewMode, setPreviewMode] = useState<PreviewMode>(() =>
    hasCtMpr ? 'split' : 'heart3d'
  );
  const [showScctLabels, setShowScctLabels] = useState(true);
  const [showCalloutPins, setShowCalloutPins] = useState(true);

  const [ctPreset, setCtPreset] = useState<CtWindowPreset>('cta');
  const [showSegOverlay, setShowSegOverlay] = useState(true);
  const [segOpacity, setSegOpacity] = useState(0.38);
  const [visibleLabels, setVisibleLabels] = useState<Record<SegLabelId, boolean>>(
    createDefaultVisibleSegLabels
  );
  const [mprSlicePlanesMm, setMprSlicePlanesMm] = useState<{
    x: number;
    y: number;
    z: number;
  } | null>(null);

  // Auto-open Split: CT + 3D whenever user selects a REAL 3D CT case; snap to 3D Heart otherwise
  useEffect(() => {
    if (hasCtMpr) {
      setPreviewMode('split');
    } else {
      setPreviewMode('heart3d');
      setMprSlicePlanesMm(null);
    }
  }, [activeCase.id, hasCtMpr]);

  const effectivePreviewMode: PreviewMode =
    hasCtMpr && !examMode ? previewMode : 'heart3d';

  const visibleAnatomyParts = useMemo<Partial<Record<AnatomyMeshPartKey, boolean>>>(
    () => ({
      heart: visibleLabels[1],
      bloodPool: visibleLabels[2],
      aorta: visibleLabels[3],
      pulmonary: visibleLabels[4],
      venaCava: visibleLabels[5],
    }),
    [visibleLabels]
  );

  const handleToggleLabel = (id: SegLabelId) => {
    setVisibleLabels((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const realCount = useMemo(
    () => cases.filter((c) => !c.isUpcomingCase && c.provenance?.isRealHumanAnatomy).length,
    [cases]
  );
  const upcomingCount = useMemo(() => cases.filter((c) => Boolean(c.isUpcomingCase)).length, [cases]);

  const filteredCases = useMemo(() => {
    if (filter === 'real') {
      return cases.filter((c) => !c.isUpcomingCase && c.provenance?.isRealHumanAnatomy);
    }
    if (filter === 'upcoming') {
      return cases.filter((c) => Boolean(c.isUpcomingCase));
    }
    return cases;
  }, [cases, filter]);

  const ecgPath = useMemo(
    () => buildPreviewEcgPath(activeCase.baselineStElevationMm, 340, 48),
    [activeCase.baselineStElevationMm]
  );

  const activeSource = sourceBadge(activeCase);
  const activeSyndrome = syndromeBadge(activeCase);
  const ann = activeCase.lesionAnnotation;
  const prof = activeCase.patientProfile;
  const prov = activeCase.provenance;
  const pinsCount = activeCase.calloutPins?.length ?? 0;

  const viewText = activeCase.defaultView.viewName
    ? `${activeCase.defaultView.viewName} (${formatViewAngle(
        activeCase.defaultView.laoRaoDeg,
        activeCase.defaultView.cranCaudDeg
      )})`
    : formatViewAngle(activeCase.defaultView.laoRaoDeg, activeCase.defaultView.cranCaudDeg);

  return (
    <div className="flex-1 min-h-0 flex bg-[#080c12] overflow-hidden select-none">
      {/* LEFT WORKLIST — Real Annotated Human Cases & Upcoming Rehearsals */}
      <aside className="w-[300px] xl:w-[330px] shrink-0 bg-[#0d121a] border-r border-[#243041] flex flex-col min-h-0">
        {/* Worklist Header + Filter Pills */}
        <div className="px-2.5 pt-2 pb-1.5 border-b border-[#243041] space-y-1.5 shrink-0">
          <div className="flex items-center justify-between px-0.5">
            <span className="hosp-zone-label">Cath Lab Worklist</span>
            <span className="text-[10px] font-mono text-slate-400 tabular-nums">
              {cases.length} Total
            </span>
          </div>
          <div className="grid grid-cols-3 gap-1 bg-[#080c12] border border-[#243041] rounded p-0.5">
            {(
              [
                ['all', `All (${cases.length})`],
                ['real', `Real (${realCount})`],
                ['upcoming', `Upcoming (${upcomingCount})`],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setFilter(id)}
                className={`h-6 rounded-[3px] text-[10.5px] font-semibold transition-colors whitespace-nowrap ${
                  filter === id
                    ? 'bg-[#2166b8] text-white'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Scrollable Case Cards */}
        <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-1.5">
          {filteredCases.length === 0 ? (
            <div className="rounded-md border border-dashed border-[#324156] bg-[#0a0f16] p-4 text-center space-y-2">
              <div className="text-[12px] font-semibold text-slate-200">No Upcoming Cases Yet</div>
              <p className="text-[11px] text-slate-400 leading-snug">
                Import a patient `.vtp` / `.nii.gz` / `.dcm` / `.png` scan locally or build tomorrow&apos;s case in 60 seconds.
              </p>
              <button
                type="button"
                onClick={() => onOpenUpcomingModal('builder')}
                className="hosp-btn hosp-btn-primary h-7 px-3 text-[11px]"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Create Upcoming Case</span>
              </button>
            </div>
          ) : (
            filteredCases.map((c) => {
              const selected = c.id === activeCase.id;
              const sTag = sourceBadge(c);
              const synTag = syndromeBadge(c);
              const cAnn = c.lesionAnnotation;
              const cProf = c.patientProfile;

              return (
                <div
                  key={c.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => onSelectCase(c.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectCase(c.id);
                    }
                  }}
                  className={`w-full text-left rounded-md border px-2.5 py-1.5 transition-colors cursor-pointer ${
                    selected
                      ? 'bg-[#162d47] border-[#3882d6] border-l-2 border-l-[#5299d3]'
                      : 'bg-[#111722] border-[#243041] hover:bg-[#161e2b] hover:border-[#324156]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 mb-0.5">
                    <div className="flex items-center gap-1 min-w-0">
                      <span
                        className={`px-1 py-[1px] rounded border text-[8.5px] font-mono font-semibold tracking-wide shrink-0 ${sTag.cls}`}
                      >
                        {sTag.label}
                      </span>
                      <span
                        className={`px-1 py-[1px] rounded border text-[8.5px] font-mono font-semibold tracking-wide shrink-0 ${synTag.cls}`}
                      >
                        {synTag.label}
                      </span>
                    </div>
                    <span className="text-[10px] font-mono text-slate-400 tabular-nums shrink-0">
                      {cProf?.caseCode ?? `${c.patientAge}${c.patientSex}`}
                    </span>
                  </div>

                  <div className="text-[12px] font-semibold text-slate-100 leading-snug truncate">
                    {c.shortTitle}
                  </div>

                  <div className="mt-0.5 flex items-center justify-between gap-1.5 text-[10px] text-slate-400 font-mono tabular-nums">
                    <span className="truncate">
                      {cAnn ? cAnn.scctLabel : c.targetVesselLabel} · {c.initialLesion.initialStenosisPct}%
                    </span>
                    <span className="shrink-0 text-slate-300">
                      {cAnn?.jCto
                        ? `J-CTO ${cAnn.jCto.totalScore}`
                        : cAnn
                          ? `SYN ${cAnn.syntax.totalScore}`
                          : ''}
                      {c.initialLesion.calcificationArcDeg >= 180
                        ? ` · Ca ${c.initialLesion.calcificationArcDeg}°`
                        : ''}
                    </span>
                  </div>

                  {c.isUpcomingCase && (
                    <div className="mt-1 pt-1 border-t border-[#243041]/80 flex items-center justify-between gap-1">
                      <span className="text-[9.5px] text-[#93c5fd] truncate">
                        {cProf?.scheduledAtLabel ?? 'Local Rehearsal'}
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onEditUpcomingCase(c);
                          }}
                          title="Edit upcoming case"
                          className="p-1 rounded hover:bg-[#24344c] text-slate-400 hover:text-slate-100"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onExportUpcomingCase(c);
                          }}
                          title="Export portable .corovist.json"
                          className="p-1 rounded hover:bg-[#24344c] text-slate-400 hover:text-slate-100"
                        >
                          <Download className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteUpcomingCase(c.id);
                          }}
                          title="Delete upcoming case"
                          className="p-1 rounded hover:bg-[#3a1a1f] text-slate-400 hover:text-[#fca5a5]"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Sticky Footer CTA — Practice Your Upcoming Case */}
        <div className="p-2 border-t border-[#243041] bg-[#0a0e15] shrink-0">
          <button
            type="button"
            onClick={() => onOpenUpcomingModal('import')}
            className="w-full hosp-btn hosp-btn-active h-10 px-3 justify-between text-left"
          >
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-5 h-5 rounded bg-[#2166b8] text-white flex items-center justify-center shrink-0">
                <Plus className="w-3.5 h-3.5" />
              </span>
              <div className="min-w-0 leading-tight">
                <div className="text-[11.5px] font-semibold text-slate-50 truncate">
                  Practice Upcoming Case
                </div>
                <div className="text-[9.5px] text-slate-400 truncate">
                  Import Scan (.vtp/.nii/.dcm/.png) or Build
                </div>
              </div>
            </div>
            <ArrowRight className="w-3.5 h-3.5 text-[#93c5fd] shrink-0" />
          </button>
        </div>
      </aside>

      {/* RIGHT PRE-OP PLANNING DECK (strict zero scroll at 1440×900 & 1280×800) */}
      <main className="flex-1 min-w-0 flex flex-col gap-1.5 p-2 overflow-hidden">
        {/* Top Case Banner & Launch Bar (~54px) */}
        <div className="hosp-panel px-3 py-1.5 flex items-center justify-between gap-2.5 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                className={`shrink-0 px-1.5 py-[1px] rounded border text-[9px] font-mono font-semibold ${activeSource.cls}`}
              >
                {activeSource.label}
              </span>
              <span
                className={`shrink-0 px-1.5 py-[1px] rounded border text-[9px] font-mono font-semibold ${activeSyndrome.cls}`}
              >
                {activeSyndrome.label}
              </span>
              <h1 className="text-[13.5px] xl:text-[14px] font-semibold text-slate-50 truncate">
                {activeCase.title}
              </h1>
            </div>
            <div className="mt-0.5 text-[11px] text-slate-400 font-mono tabular-nums truncate">
              {activeCase.patientAge}
              {activeCase.patientSex} · {formatDominance(prof?.dominance ?? activeCase.graph.dominance)} · EF{' '}
              {activeCase.lvefPct}%
              {prof ? (
                <>
                  {' '}
                  · eGFR {prof.egfrMlMin}{' '}
                  <span className="text-slate-500">(Max {prof.contrastBudgetMl} mL)</span>
                </>
              ) : null}
              {ann ? (
                <>
                  {' '}
                  · <span className="text-slate-200">SYNTAX {ann.syntax.totalScore}</span> · Fujino{' '}
                  {ann.fujinoCalciumScore}/4
                </>
              ) : null}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onCloneCase(activeCase)}
              title="Clone this real anatomy into the 60-Second Case Builder to modify lesion or vitals"
              className="hosp-btn h-8 px-2.5 text-[11px] shrink-0"
            >
              <CopyPlus className="w-3.5 h-3.5 text-[#93c5fd]" />
              <span className="hidden xl:inline">Clone &amp; Modify</span>
              <span className="xl:hidden">Clone</span>
            </button>

            <div
              role="group"
              aria-label="Session mode"
              title="Exam Mode hides 3D Heart, IVUS/OCT, StentBoost, Proctor, Guidance, and live TIMI"
              className="flex items-center bg-[#090d13] border border-[#243041] rounded-md p-0.5 h-8"
            >
              <button
                type="button"
                onClick={() => setExamMode(false)}
                className={`px-2 h-full rounded-[4px] text-[11px] font-semibold transition-colors ${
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
                className={`px-2 h-full rounded-[4px] text-[11px] font-semibold transition-colors ${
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
              className="hosp-btn hosp-btn-primary h-8 px-3.5 text-[12.5px] font-semibold shrink-0"
            >
              <span>Open in Cath Lab</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Slim 1-Line Pre-Op Sizing & Working View Strip (28px) */}
        <div className="h-7 shrink-0 px-3 rounded-md bg-[#0d121a] border border-[#243041] flex items-center justify-between gap-2 text-[10.5px] xl:text-[11px] font-mono tabular-nums text-slate-300 overflow-hidden">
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
              <span className="text-slate-500">Target:</span>{' '}
              <span className="text-slate-100">{ann?.scctLabel ?? activeCase.targetVesselLabel}</span>
              <span className="text-slate-600 mx-1.5">·</span>
              <span className="text-slate-500">RVD:</span>{' '}
              {activeCase.initialLesion.referenceDiameterMm.toFixed(1)} mm
              <span className="text-slate-600 mx-1.5">·</span>
              <span className="text-slate-500">View:</span>{' '}
              <span className="text-slate-100">{viewText}</span>
            </span>
          </div>
          <span className="hidden xl:inline text-[10.5px] text-[#93c5fd] shrink-0">
            {activeCase.recommendedStentLabel}
          </span>
        </div>

        {/* Fixed-Height (124px) Tabbed [Clinical Dossier | QCA & Scores] + Live ECG Row */}
        <div className="grid grid-cols-1 lg:grid-cols-[1.45fr_1fr] gap-1.5 h-[124px] shrink-0">
          {/* Left Tabbed Clinical Dossier / QCA & Scores Card */}
          <div className="hosp-panel px-2.5 py-1.5 flex flex-col justify-between overflow-hidden">
            <div className="flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center bg-[#080c12] border border-[#243041] rounded p-0.5">
                <button
                  type="button"
                  onClick={() => setDossierTab('dossier')}
                  className={`px-2 py-0.5 rounded-[3px] text-[10.5px] font-semibold transition-colors ${
                    dossierTab === 'dossier'
                      ? 'bg-[#2166b8] text-white'
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  Clinical Dossier
                </button>
                <button
                  type="button"
                  onClick={() => setDossierTab('qca')}
                  className={`px-2 py-0.5 rounded-[3px] text-[10.5px] font-semibold transition-colors ${
                    dossierTab === 'qca'
                      ? 'bg-[#2166b8] text-white'
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  QCA &amp; Scores
                </button>
              </div>
              {prov && (
                <span className="text-[10px] font-mono text-slate-400 truncate">
                  {prov.repositoryLabel} · {prov.licenseLabel}
                </span>
              )}
            </div>

            {dossierTab === 'dossier' ? (
              <div className="flex-1 min-h-0 flex flex-col justify-between pt-1 overflow-hidden">
                <p className="text-[11px] text-slate-300 leading-snug line-clamp-2">
                  {activeCase.presentation}
                </p>
                <div className="flex flex-wrap gap-x-3 gap-y-0.5 overflow-hidden max-h-[30px]">
                  {activeCase.preOpHighlights.slice(0, 2).map((hl) => (
                    <span
                      key={hl}
                      className="inline-flex items-center gap-1 text-[10.5px] text-slate-400 truncate max-w-full"
                    >
                      <CheckCircle2 className="w-3 h-3 text-[#468ad4] shrink-0" />
                      <span className="truncate">{hl}</span>
                    </span>
                  ))}
                </div>
              </div>
            ) : (
              <div className="flex-1 min-h-0 grid grid-cols-3 grid-rows-2 gap-1 pt-1 font-mono tabular-nums text-[10px]">
                <div className="rounded bg-[#0a0f16] border border-[#232d3d] px-2 py-0.5 flex flex-col justify-center leading-tight min-h-0">
                  <span className="text-[8.5px] leading-tight text-slate-500">SYNTAX I</span>
                  <span className="text-[11px] leading-tight font-bold text-slate-100 truncate">
                    {ann ? `${ann.syntax.totalScore} · ${ann.syntax.tier.split(' ')[0]}` : '—'}
                  </span>
                </div>
                <div className="rounded bg-[#0a0f16] border border-[#232d3d] px-2 py-0.5 flex flex-col justify-center leading-tight min-h-0">
                  <span className="text-[8.5px] leading-tight text-slate-500">FUJINO Ca²⁺ / CLASS</span>
                  <span className="text-[11px] leading-tight font-bold text-[#f5ce7a] truncate">
                    {ann ? `${ann.fujinoCalciumScore}/4 · Type ${ann.accAhaClass}` : '—'}
                  </span>
                </div>
                <div className="rounded bg-[#0a0f16] border border-[#232d3d] px-2 py-0.5 flex flex-col justify-center leading-tight min-h-0">
                  <span className="text-[8.5px] leading-tight text-slate-500">
                    {ann?.jCto ? 'J-CTO SCORE' : ann?.medinaClass ? 'BIFURCATION' : 'EST. PHYSIOLOGY'}
                  </span>
                  <span className="text-[11px] leading-tight font-bold text-[#93c5fd] truncate">
                    {ann?.jCto
                      ? `${ann.jCto.totalScore}/5 (${ann.jCto.difficulty})`
                      : ann?.medinaClass
                        ? `Medina ${ann.medinaClass} (${ann.bifurcationAngleDeg ?? 58}°)`
                        : ann?.baselineExpectedFfr !== undefined
                          ? `iFR ${ann.baselineExpectedIfr?.toFixed(2)} · FFR ${ann.baselineExpectedFfr.toFixed(2)}`
                          : '—'}
                  </span>
                </div>
                <div className="rounded bg-[#0a0f16] border border-[#232d3d] px-2 py-0.5 flex flex-col justify-center leading-tight min-h-0">
                  <span className="text-[8.5px] leading-tight text-slate-500">LANDING ZONES</span>
                  <span className="text-[10.5px] leading-tight text-slate-200 truncate">
                    {ann
                      ? `P ${ann.qca.rvdProxMm.toFixed(1)} → D ${ann.qca.rvdDistMm.toFixed(1)} mm`
                      : '—'}
                  </span>
                </div>
                <div className="rounded bg-[#0a0f16] border border-[#232d3d] px-2 py-0.5 flex flex-col justify-center leading-tight min-h-0">
                  <span className="text-[8.5px] leading-tight text-slate-500">QCA MLD / LENGTH</span>
                  <span className="text-[10.5px] leading-tight text-slate-200 truncate">
                    {ann
                      ? `${ann.qca.mldMm.toFixed(2)} mm · L ${ann.qca.lesionLengthMm.toFixed(0)} mm`
                      : '—'}
                  </span>
                </div>
                <div className="rounded bg-[#0a0f16] border border-[#232d3d] px-2 py-0.5 flex flex-col justify-center leading-tight min-h-0">
                  <span className="text-[8.5px] leading-tight text-slate-500">RENAL CEILING</span>
                  <span className="text-[10.5px] leading-tight text-[#8ee5be] truncate">
                    {prof ? `≤ ${prof.contrastBudgetMl} mL (eGFR ${prof.egfrMlMin})` : '≤ 180 mL'}
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Right Live Lead II ECG + Provenance Metadata Card */}
          <div className="hosp-panel px-2.5 py-1.5 flex flex-col justify-between overflow-hidden">
            <div className="flex items-center justify-between text-[10.5px] font-mono shrink-0">
              <span className="flex items-center gap-1.5 font-sans font-semibold text-slate-200">
                <Activity className="w-3.5 h-3.5 text-[#22c55e]" />
                Lead II ECG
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
                  : `NSR ${prof?.baselineHrBpm ?? 72} bpm`}
              </span>
            </div>

            <svg
              viewBox="0 0 340 48"
              className="w-full h-[46px] rounded bg-[#070a0f] border border-[#1d2736] block shrink-0"
            >
              {[12, 24, 36].map((y) => (
                <line key={y} x1="0" y1={y} x2="340" y2={y} stroke="#131c29" strokeWidth="0.8" />
              ))}
              {[68, 136, 204, 272].map((x) => (
                <line key={x} x1={x} y1="0" x2={x} y2="48" stroke="#131c29" strokeWidth="0.8" />
              ))}
              <path
                d={ecgPath}
                fill="none"
                stroke="#22c55e"
                strokeWidth="1.55"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            </svg>

            <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-slate-400 truncate shrink-0">
              <span className="truncate">{activeCase.ecgSummary}</span>
              <span className="shrink-0 text-slate-500">
                {activeCase.graph.orderedNodeIds.length} nodes
              </span>
            </div>
          </div>
        </div>

        {/* 3D Beating Heart / Real Human Cardiac CT MPR / Split CT + 3D Verification Preview */}
        <div className="flex-1 min-h-0 hosp-panel flex flex-col overflow-hidden">
          <div className="h-8 px-2.5 bg-[#0d121a] border-b border-[#243041] flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              {hasCtMpr && !examMode && (
                <div className="flex items-center bg-[#080c12] border border-[#243041] rounded p-0.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setPreviewMode('heart3d')}
                    className={`h-5 px-2 rounded-[3px] text-[10.5px] font-semibold transition-colors inline-flex items-center gap-1 whitespace-nowrap ${
                      effectivePreviewMode === 'heart3d'
                        ? 'bg-[#2166b8] text-white'
                        : 'text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    <HeartPulse className="w-3 h-3" />
                    <span>3D Heart</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewMode('ct_mpr')}
                    className={`h-5 px-2 rounded-[3px] text-[10.5px] font-semibold transition-colors inline-flex items-center gap-1 whitespace-nowrap ${
                      effectivePreviewMode === 'ct_mpr'
                        ? 'bg-[#2166b8] text-white'
                        : 'text-[#bae6fd] hover:text-white'
                    }`}
                  >
                    <Layers className="w-3 h-3" />
                    <span>Real CT MPR</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewMode('split')}
                    className={`h-5 px-2 rounded-[3px] text-[10.5px] font-semibold transition-colors inline-flex items-center gap-1 whitespace-nowrap ${
                      effectivePreviewMode === 'split'
                        ? 'bg-[#2166b8] text-white'
                        : 'text-[#8ee5be] hover:text-white'
                    }`}
                  >
                    <Columns2 className="w-3 h-3" />
                    <span>Split: CT + 3D</span>
                  </button>
                </div>
              )}

              <span className="flex items-center gap-1.5 text-[11px] xl:text-[11.5px] font-semibold text-slate-200 min-w-0 truncate">
                {(!hasCtMpr || examMode) && (
                  <HeartPulse className="w-3.5 h-3.5 text-[#5299d3] shrink-0" />
                )}
                <span className="truncate">
                  {effectivePreviewMode === 'ct_mpr'
                    ? activeCase.ctMprLabel ?? 'Real Human Cardiac CTA (3-Plane MPR)'
                    : effectivePreviewMode === 'split'
                      ? 'CT Segmentation Audit + Real CT 3D Anatomy'
                      : `3D Beating Coronary Anatomy — ${activeCase.targetVesselLabel}`}
                </span>
                {effectivePreviewMode === 'heart3d' && prov?.sourceSubjectId && (
                  <span className="hidden xl:inline text-[10px] font-mono text-slate-400 font-normal shrink-0">
                    ({prov.sourceSubjectId})
                  </span>
                )}
              </span>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {(effectivePreviewMode === 'ct_mpr' || effectivePreviewMode === 'split') && (
                <div className="flex items-center gap-1 shrink-0">
                  {(['cta', 'calcium', 'lung'] as const).map((presetKey) => {
                    const p = CT_WINDOW_PRESETS[presetKey];
                    return (
                      <button
                        key={presetKey}
                        type="button"
                        onClick={() => setCtPreset(presetKey)}
                        className={`hosp-btn h-5 px-1.5 xl:px-2 text-[9.5px] xl:text-[10px] font-mono ${
                          ctPreset === presetKey ? 'hosp-btn-active' : ''
                        }`}
                      >
                        <span className="hidden 2xl:inline">{p.label}</span>
                        <span className="2xl:hidden">{p.shortLabel}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {effectivePreviewMode !== 'ct_mpr' && (
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    disabled={examMode}
                    onClick={() => setShowScctLabels((v) => !v)}
                    title={
                      examMode
                        ? 'SCCT segment labels are hidden in Blind Exam Mode'
                        : 'Toggle SCCT 1–18 anatomical segment labels on the 3D beating heart'
                    }
                    className={`hosp-btn h-5 px-1.5 xl:px-2 text-[9.5px] xl:text-[10px] ${
                      !examMode && showScctLabels ? 'hosp-btn-active' : ''
                    }`}
                  >
                    <Tag className="w-2.5 h-2.5" />
                    <span className="hidden xl:inline">Seg 1–18</span>
                    <span className="xl:hidden">Seg</span>
                  </button>
                  <button
                    type="button"
                    disabled={examMode}
                    onClick={() => setShowCalloutPins((v) => !v)}
                    title={
                      examMode
                        ? 'Anatomical callout pins are hidden in Blind Exam Mode'
                        : 'Toggle 4D-anchored landing zone & hazard callout pins'
                    }
                    className={`hosp-btn h-5 px-1.5 xl:px-2 text-[9.5px] xl:text-[10px] ${
                      !examMode && showCalloutPins ? 'hosp-btn-active' : ''
                    }`}
                  >
                    <MapPin className="w-2.5 h-2.5" />
                    <span>Pins ({pinsCount})</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="flex-1 min-h-0 relative bg-[#070a0f] overflow-hidden">
            {effectivePreviewMode === 'ct_mpr' ? (
              <RealCtMprViewer
                cardiacCase={activeCase}
                layout="horizontal"
                visibleLabels={visibleLabels}
                onToggleLabel={handleToggleLabel}
                showSegOverlay={showSegOverlay}
                onToggleSegOverlay={() => setShowSegOverlay((v) => !v)}
                segOpacity={segOpacity}
                onChangeSegOpacity={setSegOpacity}
                windowPreset={ctPreset}
                onChangeWindowPreset={setCtPreset}
                hideWindowControls
              />
            ) : effectivePreviewMode === 'split' ? (
              <div className="w-full h-full grid grid-cols-[1.15fr_1fr] gap-1.5 p-1.5 overflow-hidden">
                <div className="min-w-0 min-h-0 rounded-md bg-[#06090e] border border-[#243041] overflow-hidden">
                  <RealCtMprViewer
                    cardiacCase={activeCase}
                    layout="split-grid"
                    visibleLabels={visibleLabels}
                    onToggleLabel={handleToggleLabel}
                    showSegOverlay={showSegOverlay}
                    onToggleSegOverlay={() => setShowSegOverlay((v) => !v)}
                    segOpacity={segOpacity}
                    onChangeSegOpacity={setSegOpacity}
                    windowPreset={ctPreset}
                    onChangeWindowPreset={setCtPreset}
                    hideWindowControls
                    onSliceMmChange={setMprSlicePlanesMm}
                  />
                </div>
                <div className="min-w-0 min-h-0 rounded-md bg-[#06090e] border border-[#243041] relative overflow-hidden">
                  <BeatingHeart3D
                    cardiacCase={activeCase}
                    calloutPins={activeCase.calloutPins}
                    lesionAnnotation={activeCase.lesionAnnotation}
                    anatomyMeshUrl={activeCase.ctAnatomyMeshUrl}
                    inlineAnatomyMeshes={activeCase.inlineAnatomyMeshes}
                    visibleAnatomyParts={visibleAnatomyParts}
                    mprSlicePlanesMm={mprSlicePlanesMm}
                    showScctLabels={!examMode && showScctLabels}
                    showCalloutPins={!examMode && showCalloutPins}
                    examMode={examMode}
                    compact
                    className="w-full h-full"
                  />
                </div>
              </div>
            ) : (
              <BeatingHeart3D
                cardiacCase={activeCase}
                calloutPins={activeCase.calloutPins}
                lesionAnnotation={activeCase.lesionAnnotation}
                anatomyMeshUrl={activeCase.ctAnatomyMeshUrl}
                inlineAnatomyMeshes={activeCase.inlineAnatomyMeshes}
                visibleAnatomyParts={visibleAnatomyParts}
                mprSlicePlanesMm={null}
                showScctLabels={!examMode && showScctLabels}
                showCalloutPins={!examMode && showCalloutPins}
                examMode={examMode}
                className="w-full h-full"
              />
            )}
          </div>
        </div>
      </main>
    </div>
  );
};
