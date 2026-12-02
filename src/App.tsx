import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import {
  cloneCaseForRehearsal,
  deleteUpcomingCase,
  exportCasePackageJson,
  loadUpcomingCases,
  saveUpcomingCase,
  type UpcomingCaseDraft,
} from './engine/realCaseImporters';
import { useCoroTheme } from './state/coroTheme';
import { CardiacHeaderBar } from './components/CardiacHeaderBar';
import { CasePrepStudio } from './components/CasePrepStudio';
import { CathLabSuite } from './components/CathLabSuite';
import { CardiacDebriefModal } from './components/CardiacDebriefModal';
import { CardiacHelpDialog } from './components/CardiacHelpDialog';
import { UpcomingCaseModal } from './components/UpcomingCaseModal';

type CoroStage = 'prep' | 'cathlab';

export default function App() {
  // Sync console theme (`data-theme`), `theme-color`, and cardiac ECG favicon immediately on mount
  useCoroTheme();

  const builtInCases = useMemo(() => getCardiacCases(), []);
  const [upcomingCases, setUpcomingCases] = useState<CardiacCase[]>(() => loadUpcomingCases());
  const cases = useMemo(() => [...builtInCases, ...upcomingCases], [builtInCases, upcomingCases]);

  const [stage, setStage] = useState<CoroStage>('prep');
  const [activeCase, setActiveCase] = useState<CardiacCase>(() => builtInCases[0]);
  const [simState, setSimState] = useState<CardiacSimulationState>(() =>
    createInitialCardiacSimState(builtInCases[0])
  );
  const [autoStartDemo, setAutoStartDemo] = useState(false);

  const [showDebrief, setShowDebrief] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [upcomingModal, setUpcomingModal] = useState<{
    open: boolean;
    initialTab: 'import' | 'builder';
    initialDraft?: UpcomingCaseDraft;
  }>({ open: false, initialTab: 'import' });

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

  // Silence continuous fluoro/cine audio when returning to Cases screen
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

  // Global `?` shortcut on Cases screen & fallback `Esc` modal close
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
      setAutoStartDemo(false);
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
    (examMode: boolean, options?: { demo?: boolean }) => {
      const wantDemo = Boolean(options?.demo) && !examMode;
      const initial = createInitialCardiacSimState(activeCase);
      setSimState({
        ...initial,
        examMode,
        proctorEnabled: !examMode,
        showAnnotations: !examMode,
      });
      setAutoStartDemo(wantDemo);
      resetReport(examMode);
      setShowDebrief(false);
      setStage('cathlab');
    },
    [activeCase, resetReport]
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
    setAutoStartDemo(false);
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
    setAutoStartDemo(false);
    resetReport(keepExam);
    setShowDebrief(false);
    setStage('cathlab');
  }, [cases, activeIdx, resetReport]);

  const handleBackToCases = useCallback(() => {
    setAutoStartDemo(false);
    setShowDebrief(false);
    setStage('prep');
  }, []);

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-canvas text-ink-1">
      {stage === 'prep' ? (
        <CardiacHeaderBar onOpenHelp={() => setShowHelp(true)} />
      ) : null}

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
          onOpenHelp={() => setShowHelp(true)}
        />
      ) : (
        <CathLabSuite
          cardiacCase={activeCase}
          simState={simState}
          onSimStateChange={setSimState}
          onResetCase={handleResetCase}
          onOpenDebrief={handleOpenDebrief}
          onOpenHelp={() => setShowHelp(true)}
          onBackToCases={handleBackToCases}
          audioEnabled={audioEnabled}
          onToggleAudio={handleToggleAudio}
          autoStartDemo={autoStartDemo}
          onClearAutoStartDemo={() => setAutoStartDemo(false)}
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
        report={reportSnapshot}
        onClose={() => setShowDebrief(false)}
        onRetry={handleResetCase}
        onNextCase={cases.length > 1 ? handleNextCase : undefined}
        onBackToCases={handleBackToCases}
      />

      <CardiacHelpDialog open={showHelp} onClose={() => setShowHelp(false)} />
    </div>
  );
}
