import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ExternalLink, X } from 'lucide-react';
import type {
  CardiacCase,
  CardiacProcedureReport,
  CardiacSimulationState,
} from './types/coronary';
import { getCardiacCases } from './data/cardiacCases';
import {
  appendCardiacTimelineSample,
  createEmptyCardiacReport,
  createInitialCardiacSimState,
} from './engine/cardiacMetrics';
import { createCardiacCathAudio } from './engine/cathLabSoundscape';
import { isRealCtDrrActive, isWebGlThoracicActive } from './engine/webglThoracicEngine';
import {
  cloneCaseForRehearsal,
  deleteUpcomingCase,
  exportCasePackageJson,
  loadUpcomingCases,
  saveUpcomingCase,
  type UpcomingCaseDraft,
} from './engine/realCaseImporters';
import { CardiacHeaderBar, type CoroStage } from './components/CardiacHeaderBar';
import { CasePrepStudio } from './components/CasePrepStudio';
import { CathLabSuite } from './components/CathLabSuite';
import { CardiacDebriefModal } from './components/CardiacDebriefModal';
import { UpcomingCaseModal } from './components/UpcomingCaseModal';

const SHORTCUT_ITEMS: Array<{ keys: string; action: string }> = [
  { keys: '1 – 5', action: 'Select: 1 Guide · 2 Wire · 3 Pre-Dil · 4 DES · 5 NC' },
  { keys: 'W / S · ↑ / ↓', action: 'Advance / retract active device (Shift = fine)' },
  { keys: 'A / D · ← / →', action: 'Torque 0.014″ wire J-tip at bifurcations' },
  { keys: 'Space (hold)', action: 'Live 7.5 fps low-dose Fluoroscopy pedal (LIH on release)' },
  { keys: 'C (hold)', action: 'Hand-inject iodinated contrast through 6F guide' },
  { keys: 'X  ·  R', action: 'X: 15 fps Cine Run · R: Dynamic Coronary Roadmap' },
  { keys: '[ / ]  ·  0', action: 'Indeflator −2 / +2 ATM · 0: Quick-release deflate' },
  { keys: 'E  ·  F  ·  N', action: 'E: Equalize/iFR · F: IC Adenosine (FFR) · N: IC Nitro' },
  { keys: 'H  ·  P', action: 'H: Breath-Hold · P: Toggle Autonomous PCI Demo' },
  { keys: 'Mouse · ?', action: 'Drag monitor: LAO/CRAN · Shift+drag: pan · Wheel: FOV' },
];

export default function App() {
  const builtInCases = useMemo(() => getCardiacCases(), []);
  const [upcomingCases, setUpcomingCases] = useState<CardiacCase[]>(() => loadUpcomingCases());
  const cases = useMemo(() => [...builtInCases, ...upcomingCases], [builtInCases, upcomingCases]);

  const [stage, setStage] = useState<CoroStage>('prep');
  const [activeCase, setActiveCase] = useState<CardiacCase>(() => builtInCases[0]);
  const [simState, setSimState] = useState<CardiacSimulationState>(() =>
    createInitialCardiacSimState(builtInCases[0])
  );

  const [showDebrief, setShowDebrief] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [upcomingModal, setUpcomingModal] = useState<{
    open: boolean;
    initialTab: 'import' | 'builder';
    initialDraft?: UpcomingCaseDraft;
  }>({ open: false, initialTab: 'import' });
  const [gpuStatus, setGpuStatus] = useState<string>('Detecting…');

  // Procedural WebAudio cath-lab soundscape (strictly user-unlocked, muted by default)
  const audioEngine = useMemo(() => createCardiacCathAudio(), []);
  const [audioEnabled, setAudioEnabled] = useState(false);

  useEffect(() => {
    return () => {
      audioEngine.dispose();
    };
  }, [audioEngine]);

  const simStateRef = useRef(simState);
  simStateRef.current = simState;

  // Quiet continuous fluoro/indeflator audio when leaving Cath Lab
  useEffect(() => {
    if (stage !== 'cathlab' && audioEnabled) {
      const s = simStateRef.current;
      audioEngine.update(
        {
          ...s,
          fluoroPedalDown: false,
          contrast: { ...s.contrast, cineActive: false },
        },
        performance.now()
      );
    }
  }, [stage, audioEnabled, audioEngine]);

  // Poll live WebGL2 Real-CT DRR thoracic engine capability cleanly
  useEffect(() => {
    const check = () => {
      if (isRealCtDrrActive()) {
        setGpuStatus('GPU (WebGL2 Real Human CT DRR)');
      } else if (isWebGlThoracicActive()) {
        setGpuStatus('GPU (WebGL2 4D Thoracic Cine)');
      } else {
        setGpuStatus('Canvas2D Fallback (4D Thoracic)');
      }
    };
    check();
    const id = window.setInterval(check, 1500);
    return () => window.clearInterval(id);
  }, []);

  const handleToggleAudio = useCallback(() => {
    setAudioEnabled((prev) => {
      const next = !prev;
      if (next) audioEngine.unlock();
      audioEngine.setEnabled(next);
      return next;
    });
  }, [audioEngine]);

  // Procedure telemetry timeline & keyframe recorder
  const reportRef = useRef<CardiacProcedureReport>(createEmptyCardiacReport());
  const [reportSnapshot, setReportSnapshot] = useState<CardiacProcedureReport>(() =>
    createEmptyCardiacReport()
  );

  const resetReport = useCallback((examModeUsed: boolean) => {
    const fresh = createEmptyCardiacReport(examModeUsed);
    reportRef.current = fresh;
    setReportSnapshot(fresh);
  }, []);

  const handleTimelineSample = useCallback((state: CardiacSimulationState) => {
    reportRef.current = appendCardiacTimelineSample(reportRef.current, state);
  }, []);

  const handleCaptureKeyframe = useCallback(
    (kind: 'baseline' | 'final' | 'stentboost', dataUrl: string) => {
      const prev = reportRef.current;
      if (kind === 'baseline') {
        reportRef.current = { ...prev, baselineCineDataUrl: dataUrl };
      } else if (kind === 'final') {
        reportRef.current = { ...prev, finalCineDataUrl: dataUrl };
      } else {
        reportRef.current = { ...prev, stentBoostDataUrl: dataUrl };
      }
    },
    []
  );

  const handleOpenDebrief = useCallback(() => {
    setReportSnapshot({
      ...reportRef.current,
      timeline: [...reportRef.current.timeline],
    });
    setShowDebrief(true);
  }, []);

  // Global `?` in Pre-Op & `Esc` modal close
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) {
        return;
      }
      if (e.key === 'Escape') {
        if (upcomingModal.open) setUpcomingModal((prev) => ({ ...prev, open: false }));
        else if (showHelp) setShowHelp(false);
        else if (showDebrief) setShowDebrief(false);
        return;
      }
      if (stage === 'prep' && !upcomingModal.open && e.key === '?') {
        e.preventDefault();
        setShowHelp((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [stage, showHelp, showDebrief, upcomingModal.open]);

  const handleSelectCase = useCallback(
    (caseId: string) => {
      const found = cases.find((c) => c.id === caseId);
      if (!found) return;
      setActiveCase(found);
      setSimState(createInitialCardiacSimState(found));
      resetReport(false);
    },
    [cases, resetReport]
  );

  const handleOpenUpcomingModal = useCallback((mode: 'import' | 'builder') => {
    setUpcomingModal({ open: true, initialTab: mode, initialDraft: undefined });
  }, []);

  const handleCloneCase = useCallback((sourceCase: CardiacCase) => {
    const draft = cloneCaseForRehearsal(sourceCase);
    setUpcomingModal({ open: true, initialTab: 'builder', initialDraft: draft });
  }, []);

  const handleEditUpcomingCase = useCallback((upcomingCase: CardiacCase) => {
    const baseDraft = cloneCaseForRehearsal(upcomingCase);
    const editDraft: UpcomingCaseDraft = {
      ...baseDraft,
      id: upcomingCase.id,
      title: upcomingCase.title,
      caseCode: upcomingCase.patientProfile?.caseCode ?? upcomingCase.shortTitle,
      scheduledAtLabel: upcomingCase.patientProfile?.scheduledAtLabel ?? 'Upcoming Schedule',
      operatorNotes: upcomingCase.patientProfile?.operatorNotes ?? upcomingCase.presentation,
      referenceAngioImageUrl: upcomingCase.referenceAngioImageUrl,
      customPins: upcomingCase.calloutPins,
      clonedFromCaseId: undefined,
    };
    setUpcomingModal({ open: true, initialTab: 'builder', initialDraft: editDraft });
  }, []);

  const handleExportUpcomingCase = useCallback((upcomingCase: CardiacCase) => {
    const exportable: CardiacCase = {
      ...upcomingCase,
      inlineSegMask: undefined,
      inlineMprNiiGzBytes: undefined,
    };
    const json = exportCasePackageJson(exportable);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const slug = (upcomingCase.patientProfile?.caseCode ?? upcomingCase.id)
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '_');
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slug}.corovist.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }, []);

  const handleDeleteUpcomingCase = useCallback(
    (caseId: string) => {
      const nextUpcoming = deleteUpcomingCase(caseId);
      setUpcomingCases((prev) => {
        const byId = new Map(prev.map((c) => [c.id, c]));
        return nextUpcoming.map((c) => byId.get(c.id) ?? c);
      });
      if (activeCase.id === caseId) {
        const fallback = nextUpcoming[0] ?? builtInCases[0];
        if (fallback) {
          setActiveCase(fallback);
          setSimState(createInitialCardiacSimState(fallback));
          resetReport(false);
        }
      }
    },
    [activeCase.id, builtInCases, resetReport]
  );

  const handleSaveUpcomingCase = useCallback(
    (savedCase: CardiacCase, launchImmediately: boolean) => {
      // Keep localStorage lean by omitting raw binary CT/mask/mesh buffers while retaining them live in memory
      const slimForStorage: CardiacCase = {
        ...savedCase,
        inlineAnatomyMeshes: undefined,
        inlineSegMask: undefined,
        inlineMprNiiGzBytes: undefined,
      };
      const persisted = saveUpcomingCase(slimForStorage);
      setUpcomingCases((prev) => {
        const byId = new Map(prev.map((c) => [c.id, c]));
        byId.set(savedCase.id, savedCase);
        return persisted.map((c) => byId.get(c.id) ?? c);
      });
      setActiveCase(savedCase);
      const initial = createInitialCardiacSimState(savedCase);
      setSimState({
        ...initial,
        examMode: false,
        proctorEnabled: true,
        showAnnotations: true,
      });
      resetReport(false);
      setShowDebrief(false);
      setUpcomingModal((prev) => ({ ...prev, open: false }));
      if (launchImmediately) {
        setStage('cathlab');
      }
    },
    [resetReport]
  );

  const handleLaunchCathLab = useCallback(
    (selectedCase: CardiacCase, examMode: boolean) => {
      setActiveCase(selectedCase);
      const initial = createInitialCardiacSimState(selectedCase);
      setSimState({
        ...initial,
        examMode,
        proctorEnabled: !examMode,
        showAnnotations: !examMode,
      });
      resetReport(examMode);
      setShowDebrief(false);
      setStage('cathlab');
    },
    [resetReport]
  );

  const handleToggleExamMode = useCallback(() => {
    setSimState((prev) => {
      const nextExam = !prev.examMode;
      if (nextExam) {
        reportRef.current = { ...reportRef.current, examModeUsed: true };
      }
      return {
        ...prev,
        examMode: nextExam,
        proctorEnabled: !nextExam,
        showAnnotations: !nextExam,
        autopilotActive: nextExam ? false : prev.autopilotActive,
      };
    });
  }, []);

  const handleResetCase = useCallback(() => {
    const keepExam = Boolean(simStateRef.current.examMode);
    const initial = createInitialCardiacSimState(activeCase);
    setSimState({
      ...initial,
      examMode: keepExam,
      proctorEnabled: !keepExam,
      showAnnotations: !keepExam,
    });
    resetReport(keepExam);
    setShowDebrief(false);
  }, [activeCase, resetReport]);

  const activeIdx = cases.findIndex((c) => c.id === activeCase.id);
  const handleNextCase = useCallback(() => {
    if (cases.length === 0) return;
    const keepExam = Boolean(simStateRef.current.examMode);
    const safeIdx = activeIdx >= 0 ? activeIdx : 0;
    const next = cases[(safeIdx + 1) % cases.length];
    const initial = createInitialCardiacSimState(next);
    setActiveCase(next);
    setSimState({
      ...initial,
      examMode: keepExam,
      proctorEnabled: !keepExam,
      showAnnotations: !keepExam,
    });
    resetReport(keepExam);
    setShowDebrief(false);
    setStage('cathlab');
  }, [cases, activeIdx, resetReport]);

  return (
    <div className="h-screen w-screen flex flex-col bg-[#080c12] text-slate-100 overflow-hidden">
      <CardiacHeaderBar
        stage={stage}
        onChangeStage={setStage}
        activeCase={activeCase}
        simState={simState}
        audioEnabled={audioEnabled}
        onToggleAudio={handleToggleAudio}
        onOpenHelp={() => setShowHelp(true)}
        onOpenDebrief={handleOpenDebrief}
      />

      {stage === 'prep' ? (
        <CasePrepStudio
          cases={cases}
          activeCase={activeCase}
          onSelectCase={handleSelectCase}
          onLaunchCathLab={handleLaunchCathLab}
          onOpenUpcomingModal={handleOpenUpcomingModal}
          onCloneCase={handleCloneCase}
          onEditUpcomingCase={handleEditUpcomingCase}
          onExportUpcomingCase={handleExportUpcomingCase}
          onDeleteUpcomingCase={handleDeleteUpcomingCase}
        />
      ) : (
        <CathLabSuite
          cardiacCase={activeCase}
          simState={simState}
          onSimStateChange={setSimState}
          onResetCase={handleResetCase}
          onOpenDebrief={handleOpenDebrief}
          onOpenHelp={() => setShowHelp(true)}
          audioEngine={audioEngine}
          onToggleExamMode={handleToggleExamMode}
          onTimelineSample={handleTimelineSample}
          onCaptureKeyframe={handleCaptureKeyframe}
        />
      )}

      <UpcomingCaseModal
        open={upcomingModal.open}
        initialTab={upcomingModal.initialTab}
        initialDraft={upcomingModal.initialDraft}
        onClose={() => setUpcomingModal((prev) => ({ ...prev, open: false }))}
        onSaveCase={handleSaveUpcomingCase}
      />

      <CardiacDebriefModal
        open={showDebrief}
        cardiacCase={activeCase}
        simState={simState}
        reportData={reportSnapshot}
        hasNextCase={cases.length > 1}
        onContinue={() => setShowDebrief(false)}
        onRetry={handleResetCase}
        onNextCase={handleNextCase}
        onBackToPrep={() => {
          setShowDebrief(false);
          setStage('prep');
        }}
      />

      {/* Zero-Scroll Unified Controls & Clinical Guide Modal */}
      {showHelp && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-3 select-none"
          onClick={() => setShowHelp(false)}
        >
          <div
            className="w-full max-w-3xl max-h-[92vh] flex flex-col rounded-lg bg-[#11161f] border border-[#324156] shadow-[0_20px_60px_rgba(0,0,0,0.75)] overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-2.5 border-b border-[#243041] flex items-center justify-between shrink-0">
              <div>
                <h2 className="text-[14px] font-semibold text-slate-50 leading-tight">
                  Controls &amp; Coronary PCI Clinical Guide
                </h2>
                <p className="text-[11px] text-slate-400">
                  Press <kbd className="font-mono text-slate-300">?</kbd> or{' '}
                  <kbd className="font-mono text-slate-300">Esc</kbd> anytime to close
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowHelp(false)}
                className="w-7 h-7 rounded-md flex items-center justify-center text-slate-400 hover:text-slate-100 hover:bg-[#1b2230]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 space-y-2.5 overflow-y-auto">
              <div>
                <div className="hosp-zone-label mb-1.5">Keyboard &amp; Mouse Controls</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {SHORTCUT_ITEMS.map((item) => (
                    <div
                      key={item.keys}
                      className="flex items-center justify-between gap-2 px-2.5 py-1 rounded bg-[#0c1118] border border-[#243041]"
                    >
                      <kbd className="px-1.5 py-0.5 rounded bg-[#171f2c] border border-[#324156] text-[10px] font-mono font-semibold text-[#93c5fd] shrink-0">
                        {item.keys}
                      </kbd>
                      <span className="text-[11px] text-slate-300 text-right leading-tight">
                        {item.action}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div className="rounded-md bg-[#0c1118] border border-[#243041] p-2.5">
                  <div className="text-[12px] font-semibold text-slate-100 mb-1">
                    ACC / SCAI Primary &amp; Calcific PCI Cadence
                  </div>
                  <ol className="text-[11px] text-slate-300 space-y-0.5 list-decimal list-inside leading-snug">
                    <li>Check red <strong>Ao</strong> trace before every contrast injection (no damping!).</li>
                    <li>Run Baseline 15f Cine (<strong>X</strong>) and engage DCR Roadmap (<strong>R</strong>).</li>
                    <li>Cross lesion with 0.014″ wire (<strong>2</strong>) using A/D J-tip torque.</li>
                    <li>Pre-dilate (<strong>3</strong>) at 10–12 ATM, deploy DES (<strong>4</strong>) at 12 ATM.</li>
                    <li>Inspect <strong>StentBoost / IVUS / OCT</strong>; post-dilate with NC (<strong>5</strong>) at 16–18 ATM to fracture calcium, then capture Final Cine (<strong>X</strong>).</li>
                  </ol>
                </div>

                <div className="rounded-md bg-[#0c1118] border border-[#243041] p-2.5">
                  <div className="text-[12px] font-semibold text-slate-100 mb-1">
                    Physiology &amp; Crisis Safety Protocols
                  </div>
                  <ul className="text-[11px] text-slate-300 space-y-0.5 list-disc list-inside leading-snug">
                    <li><strong>iFR / FFR</strong>: Equalize (<strong>E</strong>), cross lesion, give IC Adenosine (<strong>F</strong>). If FFR &gt; 0.80, click <strong>Defer OMT</strong>!</li>
                    <li><strong>Damping / Ventricularization</strong>: Never inject — pull 6F Guide back 2–3 mm.</li>
                    <li><strong>Vasospasm</strong> → IC Nitro (<strong>N</strong>); <strong>No-Reflow</strong> → IC Adenosine (<strong>F</strong>).</li>
                    <li><strong>Ellis III Perforation</strong> → Immediately inflate balloon to 4–6 ATM for tamponade.</li>
                    <li>Press <strong>P</strong> (Auto Demo) anytime to watch a textbook ACC/SCAI case.</li>
                  </ul>
                </div>
              </div>

              {/* System Capabilities + Illustrated User Manual Link */}
              <div className="rounded-md bg-[#0c1118] border border-[#243041] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <span>
                    <span className="text-slate-500 mr-1">Physics:</span>
                    <span className="font-mono text-slate-200">4D Comoving Endoluminal + Young–Tsai</span>
                  </span>
                  <span>
                    <span className="text-slate-500 mr-1">X-ray:</span>
                    <span className="font-mono text-slate-200">{gpuStatus}</span>
                  </span>
                </div>
                <a
                  href="./docs/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-semibold text-[#93c5fd] hover:text-white underline underline-offset-2 shrink-0"
                >
                  <span>Full Illustrated User Manual</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>

            <div className="px-4 py-2 border-t border-[#243041] flex justify-end shrink-0">
              <button
                type="button"
                onClick={() => setShowHelp(false)}
                className="hosp-btn hosp-btn-primary h-8 px-4 text-[12px]"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
