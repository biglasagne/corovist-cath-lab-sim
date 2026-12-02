import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Columns2,
  CopyPlus,
  Download,
  Layers,
  MapPin,
  Pencil,
  Play,
  Plus,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import type { AnatomyMeshPartKey, CardiacCase, SegLabelId } from '../types/coronary';
import type { CasePrepTab } from './procedureTypes';
import { getCardiacCasePlainCopy, type CardiacCasePlainCopy } from '../data/cardiacGlossary';
import { useCoroPrefs } from '../state/coroPrefs';
import { BeatingHeart3D } from './BeatingHeart3D';
import {
  CT_WINDOW_PRESETS,
  createDefaultVisibleSegLabels,
  RealCtMprViewer,
  type CtWindowPreset,
} from './RealCtMprViewer';
import {
  Button,
  Chip,
  IconButton,
  SectionLabel,
  Segmented,
  cx,
  type ChipTone,
  type SegmentedOption,
} from './coroUi';

export interface CasePrepStudioProps {
  cases: CardiacCase[];
  activeCase: CardiacCase;
  onSelectCase: (caseId: string) => void;
  onLaunchCathLab: (examMode: boolean, options?: { demo?: boolean }) => void;
  onOpenUpcomingModal: (mode: 'import' | 'builder') => void;
  onCloneCase: (sourceCase: CardiacCase) => void;
  onEditUpcomingCase: (upcomingCase: CardiacCase) => void;
  onExportUpcomingCase: (upcomingCase: CardiacCase) => void;
  onDeleteUpcomingCase: (caseId: string) => void;
  onOpenHelp: () => void;
}

type LaunchMode = 'guided' | 'exam';
type CtAuditLayout = 'split' | 'full';

const MODE_OPTIONS: ReadonlyArray<SegmentedOption<LaunchMode>> = [
  { value: 'guided', label: 'Guided', title: 'Live step-by-step cardiology coach, 3D heart, IVUS/OCT & StentBoost' },
  { value: 'exam', label: 'Exam', title: 'No coach or companion views — scored independently' },
];

const CT_LAYOUT_OPTIONS: ReadonlyArray<SegmentedOption<CtAuditLayout>> = [
  {
    value: 'split',
    label: (
      <span className="inline-flex items-center gap-1.5">
        <Columns2 className="h-3.5 w-3.5" />
        <span>Split: CT + 3D</span>
      </span>
    ),
    title: '3-plane Cardiac CT alongside synchronized real-CT 3D heart',
  },
  {
    value: 'full',
    label: (
      <span className="inline-flex items-center gap-1.5">
        <Layers className="h-3.5 w-3.5" />
        <span>Full CT Slices</span>
      </span>
    ),
    title: 'Full-width Axial, Coronal, and Sagittal Cardiac CT slices',
  },
];

function formatViewAngle(laoRaoDeg: number, cranCaudDeg: number): string {
  const lr = Math.round(laoRaoDeg);
  const cc = Math.round(cranCaudDeg);
  const lrStr = lr === 0 ? 'AP 0°' : lr > 0 ? `LAO ${lr}°` : `RAO ${Math.abs(lr)}°`;
  const ccStr = cc === 0 ? '0°' : cc > 0 ? `CRAN ${cc}°` : `CAUD ${Math.abs(cc)}°`;
  return `${lrStr} ${ccStr}`;
}

function formatDominancePlain(dom?: string): string {
  if (dom === 'left') return 'Left-dominant';
  if (dom === 'co_dominant') return 'Co-dominant';
  return 'Right-dominant';
}

function patientHeroSubtitle(c: CardiacCase): string {
  const sexWord = c.patientSex === 'F' ? 'woman' : 'man';
  const syndromePhrase =
    c.clinicalSyndrome === 'STEMI'
      ? c.targetVesselLabel.toLowerCase().includes('rca')
        ? 'Acute inferior heart attack'
        : 'Acute anterior heart attack'
      : c.shouldDeferPci
        ? 'Borderline coronary narrowing (physiology check)'
        : c.clinicalSyndrome === 'CTO PCI'
          ? 'Chronic 100% coronary blockage'
          : c.clinicalSyndrome === 'Bypass Graft PCI'
            ? 'Post-bypass vein graft narrowing'
            : c.clinicalSyndrome === 'Aneurysm / Diagnostic'
              ? 'Adult Kawasaki coronary aneurysm'
              : c.clinicalSyndrome === 'Bifurcation PCI'
                ? 'Coronary branch-fork narrowing'
                : 'Tight coronary narrowing';
  const sourcePhrase = c.isUpcomingCase
    ? 'Your custom rehearsal case'
    : c.hasRealCtMpr
      ? 'Full 3D human cardiac CT'
      : 'Real human CT anatomy';
  return `${c.patientAge}-year-old ${sexWord} · ${syndromePhrase} · ${sourcePhrase}`;
}

function shortCaseMeta(c: CardiacCase): string {
  const syndromeShort =
    c.clinicalSyndrome === 'STEMI'
      ? 'STEMI'
      : c.shouldDeferPci
        ? 'Physiology'
        : c.clinicalSyndrome === 'CTO PCI'
          ? 'CTO'
          : c.clinicalSyndrome === 'Bypass Graft PCI'
            ? 'CABG SVG'
            : c.clinicalSyndrome === 'Bifurcation PCI'
              ? 'Bifurcation'
              : c.clinicalSyndrome === 'Aneurysm / Diagnostic'
                ? 'Aneurysm'
                : c.clinicalSyndrome;
  return `${c.patientAge} ${c.patientSex} · ${syndromeShort} · ${Math.round(c.initialLesion.initialStenosisPct)}%`;
}

function difficultyTone(diff: CardiacCasePlainCopy['difficulty']): ChipTone {
  if (diff === 'Beginner') return 'accent';
  if (diff === 'Advanced') return 'warn';
  return 'neutral';
}

/** Synthesizes a clean 3-beat Lead II ECG SVG path reflecting baseline ST elevation. */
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

function CaseGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <section>
      <h3 className="cv-label mb-1.5 px-1">{label}</h3>
      <div className="space-y-1.5">{children}</div>
    </section>
  );
}

function BriefCard({
  label,
  right,
  children,
}: {
  label: string;
  right?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="cv-card p-3.5">
      <SectionLabel right={right} className="mb-2">
        {label}
      </SectionLabel>
      {children}
    </section>
  );
}

function GlanceRow({
  label,
  value,
  title,
  tone,
}: {
  label: string;
  value: React.ReactNode;
  title?: string;
  tone?: 'accent' | 'warn';
}) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1" title={title}>
      <dt className="text-12 text-ink-2">{label}</dt>
      <dd
        className={cx(
          'm-0 text-right text-12 font-medium',
          tone === 'accent' ? 'text-accent' : tone === 'warn' ? 'text-warn' : 'text-ink-1'
        )}
      >
        {value}
      </dd>
    </div>
  );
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
  onOpenHelp,
}) => {
  const [prefs, updatePrefs] = useCoroPrefs();
  const [launchMode, setLaunchMode] = useState<LaunchMode>('guided');
  const isExam = launchMode === 'exam';

  const hasCtMpr = Boolean(
    activeCase.hasRealCtMpr || activeCase.ctMprUrl || activeCase.inlineMprNiiGzBytes
  );

  const [tab, setTab] = useState<CasePrepTab>(() => (hasCtMpr ? 'ct_audit' : 'briefing'));
  const [ctAuditLayout, setCtAuditLayout] = useState<CtAuditLayout>('split');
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

  const caseListRef = useRef<HTMLDivElement | null>(null);

  // Default to CT & AI Segmentation (Split: CT + 3D) on Full 3D CT cases, and Briefing otherwise
  useEffect(() => {
    if (hasCtMpr && !isExam) {
      setTab('ct_audit');
      setCtAuditLayout('split');
    } else {
      setTab('briefing');
      setMprSlicePlanesMm(null);
    }
  }, [activeCase.id, hasCtMpr, isExam]);

  useEffect(() => {
    caseListRef.current
      ?.querySelector('[aria-pressed="true"]')
      ?.scrollIntoView({ block: 'nearest' });
  }, [activeCase.id]);

  const effectiveTab: CasePrepTab =
    tab === 'ct_audit' && (!hasCtMpr || isExam) ? 'briefing' : tab;

  const tabOptions = useMemo<ReadonlyArray<SegmentedOption<CasePrepTab>>>(() => {
    const opts: Array<SegmentedOption<CasePrepTab>> = [
      { value: 'briefing', label: 'Briefing', title: 'Plain-English patient summary, plan, ECG, and 3D heart' },
    ];
    if (hasCtMpr && !isExam) {
      opts.push({
        value: 'ct_audit',
        label: 'CT & AI Segmentation',
        title: 'Inspect real 3-plane Cardiac CT slices, 8-structure segmentation mask, and synchronized 3D heart',
      });
    }
    opts.push({
      value: 'scores',
      label: 'Full clinical scores',
      title: 'QCA landing zones, SYNTAX I, Fujino calcium, J-CTO, dataset provenance, and clone tool',
    });
    return opts;
  }, [hasCtMpr, isExam]);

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

  // Group sidebar cases cleanly
  const groupedCases = useMemo(() => {
    const start: CardiacCase[] = [];
    const core: CardiacCase[] = [];
    const complex: CardiacCase[] = [];
    const upcoming: CardiacCase[] = [];

    for (const c of cases) {
      if (c.isUpcomingCase) {
        upcoming.push(c);
        continue;
      }
      const copy = getCardiacCasePlainCopy(c);
      if (copy.group === 'start') start.push(c);
      else if (copy.group === 'core') core.push(c);
      else complex.push(c);
    }
    return { start, core, complex, upcoming };
  }, [cases]);

  const activeCopy = useMemo(() => getCardiacCasePlainCopy(activeCase), [activeCase]);
  const ecgPath = useMemo(
    () => buildPreviewEcgPath(activeCase.baselineStElevationMm, 340, 50),
    [activeCase.baselineStElevationMm]
  );

  const ann = activeCase.lesionAnnotation;
  const prof = activeCase.patientProfile;
  const prov = activeCase.provenance;
  const lesion = activeCase.initialLesion;
  const pinsCount = activeCase.calloutPins?.length ?? 0;

  const viewText = activeCase.defaultView.viewName
    ? `${activeCase.defaultView.viewName} (${formatViewAngle(
        activeCase.defaultView.laoRaoDeg,
        activeCase.defaultView.cranCaudDeg
      )})`
    : formatViewAngle(activeCase.defaultView.laoRaoDeg, activeCase.defaultView.cranCaudDeg);

  const handleStart = (demo: boolean) => {
    updatePrefs({ welcomed: true });
    if (demo) onLaunchCathLab(false, { demo: true });
    else onLaunchCathLab(launchMode === 'exam');
  };

  const renderSidebarCard = (c: CardiacCase) => {
    const selected = c.id === activeCase.id;
    const copy = getCardiacCasePlainCopy(c);
    const hasCt = Boolean(c.hasRealCtMpr || c.ctMprUrl || c.inlineMprNiiGzBytes);

    return (
      <div
        key={c.id}
        role="button"
        tabIndex={0}
        aria-pressed={selected}
        onClick={() => onSelectCase(c.id)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelectCase(c.id);
          }
        }}
        className={cx(
          'group block w-full cursor-pointer rounded-panel px-3 py-2.5 text-left transition-colors duration-150',
          selected
            ? 'bg-surface-3 ring-[1.5px] ring-inset ring-accent/90'
            : 'bg-surface-1 hover:bg-surface-2'
        )}
      >
        <div className="truncate text-13 font-medium text-ink-1" title={copy.plainTitle}>
          {copy.plainTitle}
        </div>
        <div
          className={cx(
            'mt-0.5 truncate text-12',
            selected ? 'text-ink-2' : 'text-ink-3'
          )}
        >
          {shortCaseMeta(c)}
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {copy.startHere ? (
              <Chip tone="accent" className="!h-[20px] !text-11">
                Start here
              </Chip>
            ) : null}
            <Chip
              tone={difficultyTone(copy.difficulty)}
              className={cx('!h-[20px] !text-11', selected && '!bg-surface-1')}
            >
              {copy.difficulty}
            </Chip>
            {hasCt ? (
              <Chip tone="info" className="!h-[20px] !text-11">
                Full 3D CT
              </Chip>
            ) : !c.isUpcomingCase && !copy.startHere ? (
              <Chip className={cx('!h-[20px] !text-11', selected && '!bg-surface-1')}>Real CT</Chip>
            ) : c.isUpcomingCase ? (
              <Chip tone="info" className="!h-[20px] !text-11">
                Custom
              </Chip>
            ) : null}
          </div>

          {c.isUpcomingCase ? (
            <div
              className={cx(
                'flex items-center gap-0.5 transition-opacity',
                selected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
              )}
              onClick={(e) => e.stopPropagation()}
            >
              <IconButton
                label="Edit case"
                size="sm"
                className="!h-6 !w-6"
                onClick={() => onEditUpcomingCase(c)}
              >
                <Pencil className="h-3 w-3" />
              </IconButton>
              <IconButton
                label="Export .corovist.json"
                size="sm"
                className="!h-6 !w-6"
                onClick={() => onExportUpcomingCase(c)}
              >
                <Download className="h-3 w-3" />
              </IconButton>
              <IconButton
                label="Delete case"
                size="sm"
                variant="danger"
                className="!h-6 !w-6"
                onClick={() => onDeleteUpcomingCase(c.id)}
              >
                <Trash2 className="h-3 w-3" />
              </IconButton>
            </div>
          ) : null}
        </div>
      </div>
    );
  };

  const calciumSummary =
    lesion.calcificationArcDeg >= 180
      ? `Heavy ${Math.round(lesion.calcificationArcDeg)}° — needs NC balloon`
      : lesion.calcificationArcDeg >= 90
        ? `Moderate ${Math.round(lesion.calcificationArcDeg)}°`
        : lesion.calcificationArcDeg > 0
          ? `Light ${Math.round(lesion.calcificationArcDeg)}°`
          : 'None';

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden bg-canvas select-none">
      {/* LEFT SIDEBAR — Clean Grouped Cath Lab Cases */}
      <aside className="flex min-h-0 w-[296px] shrink-0 flex-col border-r border-line/70 bg-canvas min-[1360px]:w-[312px]">
        <div className="shrink-0 px-4 pb-2.5 pt-3">
          <h1 className="m-0 text-20 font-semibold tracking-tight text-ink-1">Cath Lab Cases</h1>
          <p className="m-0 mt-0.5 text-13 text-ink-2">Real human coronary anatomy.</p>
        </div>

        <div ref={caseListRef} className="min-h-0 flex-1 space-y-4 overflow-y-auto px-3 pb-3">
          {groupedCases.start.length > 0 ? (
            <CaseGroup label="Recommended to start">
              {groupedCases.start.map(renderSidebarCard)}
            </CaseGroup>
          ) : null}

          {groupedCases.core.length > 0 ? (
            <CaseGroup label="Core PCI & Physiology">
              {groupedCases.core.map(renderSidebarCard)}
            </CaseGroup>
          ) : null}

          {groupedCases.complex.length > 0 ? (
            <CaseGroup label="Complex & Bypass">
              {groupedCases.complex.map(renderSidebarCard)}
            </CaseGroup>
          ) : null}

          {groupedCases.upcoming.length > 0 ? (
            <CaseGroup label="Your Upcoming Cases">
              {groupedCases.upcoming.map(renderSidebarCard)}
            </CaseGroup>
          ) : null}
        </div>

        <div className="shrink-0 border-t border-line/70 px-3 py-2.5">
          <Button
            variant="secondary"
            className="w-full !justify-start"
            icon={<Plus className="h-4 w-4 text-accent" />}
            onClick={() => onOpenUpcomingModal('import')}
            title="Import a local Cardiac CT (.nii.gz/.nrrd/.dcm), 3D mesh (.vtp/.stl), 2D angiogram, or build a custom case"
          >
            Import or build a case…
          </Button>
          <p className="m-0 mt-2 px-1 text-11 text-ink-3">
            3D Slicer · ImageCAS-X v3 · SimVascular VMR
          </p>
        </div>
      </aside>

      {/* RIGHT BRIEFING WORKSPACE */}
      <main className="flex min-w-0 flex-1 flex-col gap-3 overflow-hidden px-4 py-3">
        {/* Hero Header Row */}
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="cv-display m-0 truncate" title={activeCase.title}>
              {activeCopy.plainTitle}
            </h2>
            <p className="m-0 mt-0.5 truncate text-14 text-ink-2">
              {patientHeroSubtitle(activeCase)}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {!isExam ? (
              <Button
                variant="ghost"
                icon={<Play className="h-4 w-4" />}
                onClick={() => handleStart(true)}
                title="Watch the full coronary procedure performed step by step. Press any control to take over."
              >
                Watch demo
              </Button>
            ) : null}
            <Segmented
              ariaLabel="Session mode"
              value={launchMode}
              options={MODE_OPTIONS}
              onChange={setLaunchMode}
            />
            <Button
              variant="primary"
              size="lg"
              className="min-w-[144px]"
              onClick={() => handleStart(false)}
            >
              Start case
            </Button>
          </div>
        </header>

        {/* First-Visit Welcome Banner (order-first renders above hero while keeping Start case first in DOM) */}
        {!prefs.welcomed ? (
          <div className="cv-rise order-first flex shrink-0 items-center gap-3 rounded-panel border border-accent/25 bg-accent/10 py-2.5 pl-4 pr-2">
            <div className="min-w-0 flex-1">
              <div className="text-14 font-semibold text-ink-1">
                Welcome to CoroVIST{' '}
                <span className="font-normal text-ink-2">· Calm hands in the cath lab.</span>
              </div>
              <p className="m-0 text-13 text-ink-2">
                Practice real coronary angiography, physiology (iFR/FFR), and stenting step by step.
                Press <span className="font-medium text-ink-1">Start case</span> and follow the
                guidance bar below the X-ray.
              </p>
            </div>
            <Button
              variant="ghost"
              size="sm"
              className="hidden shrink-0 lg:inline-flex"
              onClick={onOpenHelp}
            >
              See the controls
            </Button>
            <IconButton
              label="Dismiss welcome banner"
              size="sm"
              onClick={() => updatePrefs({ welcomed: true })}
            >
              <X className="h-3.5 w-3.5" />
            </IconButton>
          </div>
        ) : null}

        {/* Clean Tab Strip + Contextual View Controls */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Segmented
              ariaLabel="Case preparation view"
              size="sm"
              value={effectiveTab}
              options={tabOptions}
              onChange={setTab}
            />
            {effectiveTab === 'ct_audit' ? (
              <Segmented
                ariaLabel="CT Audit layout"
                size="sm"
                value={ctAuditLayout}
                options={CT_LAYOUT_OPTIONS}
                onChange={setCtAuditLayout}
              />
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {effectiveTab === 'ct_audit' ? (
              <div className="flex items-center gap-1">
                {(['cta', 'calcium', 'lung'] as const).map((presetKey) => {
                  const preset = CT_WINDOW_PRESETS[presetKey];
                  return (
                    <Button
                      key={presetKey}
                      size="sm"
                      variant={ctPreset === presetKey ? 'on' : 'secondary'}
                      onClick={() => setCtPreset(presetKey)}
                      title={preset.label}
                    >
                      {preset.shortLabel}
                    </Button>
                  );
                })}
              </div>
            ) : null}

            {(effectiveTab === 'briefing' ||
              (effectiveTab === 'ct_audit' && ctAuditLayout === 'split')) &&
            !isExam ? (
              <div className="flex items-center gap-1">
                <Button
                  size="sm"
                  variant={prefs.showScctLabels ? 'on' : 'ghost'}
                  icon={<Tag className="h-3.5 w-3.5" />}
                  onClick={() => updatePrefs({ showScctLabels: !prefs.showScctLabels })}
                  title="Toggle SCCT 1–18 coronary segment labels on the 3D beating heart"
                >
                  Seg 1–18
                </Button>
                <Button
                  size="sm"
                  variant={prefs.showCalloutPins ? 'on' : 'ghost'}
                  icon={<MapPin className="h-3.5 w-3.5" />}
                  onClick={() => updatePrefs({ showCalloutPins: !prefs.showCalloutPins })}
                  title="Toggle 4D landing zone and anatomical hazard pins"
                >
                  Pins{pinsCount > 0 ? ` (${pinsCount})` : ''}
                </Button>
              </div>
            ) : null}
          </div>
        </div>

        {/* MAIN TAB BODY */}
        <div className="min-h-0 flex-1 overflow-hidden">
          {effectiveTab === 'briefing' ? (
            <div className="flex h-full min-h-0 gap-3 overflow-hidden">
              {/* Left: Spacious 3D Beating Heart */}
              <div className="cv-well min-h-0 min-w-0 flex-1">
                <BeatingHeart3D
                  cardiacCase={activeCase}
                  calloutPins={activeCase.calloutPins}
                  lesionAnnotation={activeCase.lesionAnnotation}
                  anatomyMeshUrl={activeCase.ctAnatomyMeshUrl}
                  inlineAnatomyMeshes={activeCase.inlineAnatomyMeshes}
                  visibleAnatomyParts={visibleAnatomyParts}
                  mprSlicePlanesMm={null}
                  showScctLabels={!isExam && prefs.showScctLabels}
                  showCalloutPins={!isExam && prefs.showCalloutPins}
                  examMode={isExam}
                  className="h-full w-full"
                />
              </div>

              {/* Right: Calm 320px Scrollable Briefing Column */}
              <div className="w-[320px] shrink-0 space-y-2.5 overflow-y-auto pr-0.5 xl:w-[348px]">
                <BriefCard label="The patient">
                  <p className="m-0 text-13 leading-relaxed text-ink-1">
                    {activeCopy.plainSummary}
                  </p>
                  <p className="m-0 mt-2 text-12 leading-relaxed text-ink-2">
                    {activeCase.presentation}
                  </p>
                </BriefCard>

                <BriefCard label="The cath-lab plan">
                  <div className="text-14 font-semibold text-ink-1">
                    {activeCopy.plainPlanHeadline}
                  </div>
                  <p className="m-0 mt-1 text-13 leading-relaxed text-ink-2">
                    {activeCopy.plainPlanBody}
                  </p>
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <div className="cv-inset px-2.5 py-1.5">
                      <div className="text-11 text-ink-3">Access</div>
                      <div className="truncate text-12 font-medium text-ink-1">
                        {activeCase.accessRoute}
                      </div>
                    </div>
                    <div className="cv-inset px-2.5 py-1.5">
                      <div className="text-11 text-ink-3">Guide catheter</div>
                      <div className="truncate text-12 font-medium text-ink-1">
                        {activeCase.recommendedGuide}
                      </div>
                    </div>
                    <div className="cv-inset px-2.5 py-1.5">
                      <div className="text-11 text-ink-3">Optimal view</div>
                      <div className="truncate text-12 font-medium text-ink-1" title={viewText}>
                        {activeCase.defaultView.viewName ??
                          formatViewAngle(
                            activeCase.defaultView.laoRaoDeg,
                            activeCase.defaultView.cranCaudDeg
                          )}
                      </div>
                    </div>
                    <div className="cv-inset px-2.5 py-1.5">
                      <div className="text-11 text-ink-3">Target device</div>
                      <div
                        className="truncate text-12 font-medium text-accent"
                        title={activeCase.recommendedStentLabel}
                      >
                        {activeCase.recommendedStentLabel}
                      </div>
                    </div>
                  </div>
                </BriefCard>

                <BriefCard
                  label="Live Lead II ECG"
                  right={
                    <span
                      className={cx(
                        'font-mono text-11 font-semibold',
                        activeCase.baselineStElevationMm >= 1.0 ? 'text-danger' : 'text-accent'
                      )}
                    >
                      {activeCase.baselineStElevationMm >= 1.0
                        ? `ST ↑ +${activeCase.baselineStElevationMm.toFixed(1)} mm`
                        : `NSR ${prof?.baselineHrBpm ?? 72} bpm`}
                    </span>
                  }
                >
                  <div className="cv-well p-1.5">
                    <svg viewBox="0 0 340 50" className="block h-[48px] w-full" aria-hidden="true">
                      {[12, 25, 38].map((y) => (
                        <line
                          key={y}
                          x1="0"
                          y1={y}
                          x2="340"
                          y2={y}
                          stroke="rgb(var(--c-line))"
                          strokeOpacity="0.32"
                          strokeWidth="0.8"
                        />
                      ))}
                      {[68, 136, 204, 272].map((x) => (
                        <line
                          key={x}
                          x1={x}
                          y1="0"
                          x2={x}
                          y2="50"
                          stroke="rgb(var(--c-line))"
                          strokeOpacity="0.32"
                          strokeWidth="0.8"
                        />
                      ))}
                      <path
                        d={ecgPath}
                        fill="none"
                        stroke="rgb(var(--c-accent))"
                        strokeWidth="1.7"
                        strokeLinejoin="round"
                        strokeLinecap="round"
                      />
                    </svg>
                  </div>
                  <div className="mt-1.5 flex items-center gap-1.5 text-11 text-ink-2">
                    <Activity className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
                    <span className="truncate">{activeCase.ecgSummary}</span>
                  </div>
                </BriefCard>

                <BriefCard label="Anatomy & safety at a glance">
                  <dl className="m-0 divide-y divide-line/60">
                    <GlanceRow
                      label="Blocked artery"
                      value={ann?.scctLabel ?? activeCase.targetVesselLabel}
                      title="SCCT standardized coronary artery segment"
                    />
                    <GlanceRow
                      label="Narrowing"
                      value={`${Math.round(lesion.initialStenosisPct)}% · ${Math.round(lesion.lengthMm)} mm`}
                      title="Baseline diameter narrowing and plaque length"
                    />
                    <GlanceRow
                      label="Calcium"
                      value={calciumSummary}
                      tone={lesion.calcificationArcDeg >= 180 ? 'warn' : undefined}
                      title="Circumferential calcium arc; ≥ 180° requires high-pressure NC post-dilatation"
                    />
                    <GlanceRow
                      label="Kidney contrast limit"
                      value={
                        prof
                          ? `${prof.contrastBudgetMl} mL · 3× eGFR ${prof.egfrMlMin}`
                          : '≤ 180 mL'
                      }
                      tone="accent"
                      title="Recommended maximum iodinated contrast volume (3 × eGFR) to prevent kidney injury"
                    />
                    <GlanceRow
                      label="Complexity (SYNTAX I)"
                      value={ann ? `${ann.syntax.totalScore} · ${ann.syntax.tier.split(' ')[0]}` : '—'}
                      title="SYNTAX I anatomical complexity score"
                    />
                  </dl>
                </BriefCard>
              </div>
            </div>
          ) : effectiveTab === 'ct_audit' ? (
            <div className="h-full min-h-0 overflow-hidden">
              {ctAuditLayout === 'full' ? (
                <div className="cv-well h-full w-full">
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
                </div>
              ) : (
                <div className="grid h-full min-h-0 grid-cols-1 gap-2.5 overflow-hidden lg:grid-cols-[1.15fr_1fr]">
                  <div className="cv-well min-h-0 min-w-0">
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
                  <div className="cv-well min-h-0 min-w-0">
                    <BeatingHeart3D
                      cardiacCase={activeCase}
                      calloutPins={activeCase.calloutPins}
                      lesionAnnotation={activeCase.lesionAnnotation}
                      anatomyMeshUrl={activeCase.ctAnatomyMeshUrl}
                      inlineAnatomyMeshes={activeCase.inlineAnatomyMeshes}
                      visibleAnatomyParts={visibleAnatomyParts}
                      mprSlicePlanesMm={mprSlicePlanesMm}
                      showScctLabels={!isExam && prefs.showScctLabels}
                      showCalloutPins={!isExam && prefs.showCalloutPins}
                      examMode={isExam}
                      compact
                      className="h-full w-full"
                    />
                  </div>
                </div>
              )}
            </div>
          ) : (
            /* Full Clinical Scores & Provenance Tab */
            <div className="h-full overflow-y-auto pr-1">
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                {/* QCA Landing Zones */}
                <BriefCard label="QCA Landing Zones & Sizing" right={ann?.scctLabel}>
                  <dl className="m-0 divide-y divide-line/60">
                    <GlanceRow
                      label="Proximal reference diameter (RVD)"
                      value={ann ? `${ann.qca.rvdProxMm.toFixed(2)} mm` : `${lesion.referenceDiameterMm.toFixed(2)} mm`}
                    />
                    <GlanceRow
                      label="Distal reference diameter (RVD)"
                      value={ann ? `${ann.qca.rvdDistMm.toFixed(2)} mm` : `${lesion.referenceDiameterMm.toFixed(2)} mm`}
                    />
                    <GlanceRow
                      label="Minimum lumen diameter (MLD)"
                      value={ann ? `${ann.qca.mldMm.toFixed(2)} mm` : '—'}
                    />
                    <GlanceRow
                      label="Lesion length"
                      value={`${(ann?.qca.lesionLengthMm ?? lesion.lengthMm).toFixed(1)} mm`}
                    />
                    <GlanceRow
                      label="Recommended stent / strategy"
                      value={activeCase.recommendedStentLabel}
                      tone="accent"
                    />
                    <GlanceRow label="Optimal working view" value={viewText} />
                    <GlanceRow
                      label="Coronary dominance"
                      value={formatDominancePlain(prof?.dominance ?? activeCase.graph.dominance)}
                    />
                  </dl>
                </BriefCard>

                {/* Clinical Scores Breakdown */}
                <BriefCard
                  label="Risk & Complexity Scores"
                  right={ann ? `ACC/AHA Type ${ann.accAhaClass}` : undefined}
                >
                  <div className="grid grid-cols-2 gap-2">
                    <div className="cv-inset p-2.5">
                      <div className="text-11 text-ink-3">SYNTAX I Score</div>
                      <div className="mt-0.5 font-mono text-16 font-semibold text-ink-1">
                        {ann ? ann.syntax.totalScore : '—'}
                      </div>
                      <div className="text-11 text-ink-2">{ann?.syntax.tier ?? 'Standard'}</div>
                    </div>
                    <div className="cv-inset p-2.5">
                      <div className="text-11 text-ink-3">Fujino Calcium Score</div>
                      <div className="mt-0.5 font-mono text-16 font-semibold text-warn">
                        {ann ? `${ann.fujinoCalciumScore} / 4` : '—'}
                      </div>
                      <div className="text-11 text-ink-2">
                        {Math.round(lesion.calcificationArcDeg)}° arc ·{' '}
                        {lesion.calcificationThicknessMm.toFixed(2)} mm thick
                      </div>
                    </div>
                    {ann?.jCto ? (
                      <div className="cv-inset p-2.5">
                        <div className="text-11 text-ink-3">J-CTO Difficulty</div>
                        <div className="mt-0.5 font-mono text-16 font-semibold text-danger">
                          {ann.jCto.totalScore} / 5
                        </div>
                        <div className="text-11 text-ink-2">{ann.jCto.difficulty}</div>
                      </div>
                    ) : ann?.medinaClass ? (
                      <div className="cv-inset p-2.5">
                        <div className="text-11 text-ink-3">Bifurcation Class</div>
                        <div className="mt-0.5 font-mono text-16 font-semibold text-info">
                          Medina {ann.medinaClass}
                        </div>
                        <div className="text-11 text-ink-2">
                          Side-branch angle {ann.bifurcationAngleDeg ?? 58}°
                        </div>
                      </div>
                    ) : (
                      <div className="cv-inset p-2.5">
                        <div className="text-11 text-ink-3">Estimated Physiology</div>
                        <div className="mt-0.5 font-mono text-16 font-semibold text-info">
                          {ann?.baselineExpectedFfr !== undefined
                            ? `FFR ${ann.baselineExpectedFfr.toFixed(2)}`
                            : '—'}
                        </div>
                        <div className="text-11 text-ink-2">
                          {ann?.baselineExpectedIfr !== undefined
                            ? `Resting iFR ${ann.baselineExpectedIfr.toFixed(2)}`
                            : 'Direct PCI indicated'}
                        </div>
                      </div>
                    )}
                    <div className="cv-inset p-2.5">
                      <div className="text-11 text-ink-3">Baseline Hemodynamics</div>
                      <div className="mt-0.5 font-mono text-16 font-semibold text-ink-1">
                        {prof ? `${prof.baselineBpSys}/${prof.baselineBpDia}` : '124/76'}
                      </div>
                      <div className="text-11 text-ink-2">
                        HR {prof?.baselineHrBpm ?? 72} bpm · LVEF {activeCase.lvefPct}%
                      </div>
                    </div>
                  </div>

                  {ann && ann.syntax.modifiers.length > 0 ? (
                    <div className="mt-3 border-t border-line/60 pt-2.5">
                      <div className="cv-label mb-1.5">SYNTAX I Modifiers</div>
                      <div className="flex flex-wrap gap-1.5">
                        {ann.syntax.modifiers.map((m) => (
                          <Chip key={m.label}>
                            {m.label} (+{m.points})
                          </Chip>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </BriefCard>

                {/* Clinical Pre-Op Highlights */}
                <BriefCard label="Key Procedural Takeaways">
                  <ul className="m-0 list-none space-y-2 p-0">
                    {activeCase.preOpHighlights.map((hl) => (
                      <li key={hl} className="flex items-start gap-2 text-13 text-ink-2">
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                        <span>{hl}</span>
                      </li>
                    ))}
                  </ul>
                </BriefCard>

                {/* Provenance + Clone & Customize CTA */}
                <BriefCard label="Anatomy Provenance & Customization">
                  <dl className="m-0 divide-y divide-line/60">
                    <GlanceRow
                      label="Dataset source"
                      value={prov?.repositoryLabel ?? 'CoroVIST Real Human Library'}
                    />
                    <GlanceRow
                      label="Subject / case code"
                      value={
                        prov?.sourceSubjectId ??
                        prof?.caseCode ??
                        activeCase.id
                      }
                    />
                    <GlanceRow label="License" value={prov?.licenseLabel ?? 'CC BY 4.0'} />
                    <GlanceRow
                      label="Coronary centerline"
                      value={`${activeCase.graph.orderedNodeIds.length} nodes`}
                    />
                  </dl>
                  <div className="mt-3.5 flex items-center justify-between gap-3 border-t border-line/60 pt-3">
                    <p className="m-0 text-12 text-ink-2">
                      Want to rehearse a different narrowing, calcium arc, or eGFR on this exact
                      human anatomy?
                    </p>
                    <Button
                      variant="secondary"
                      icon={<CopyPlus className="h-4 w-4 text-accent" />}
                      onClick={() => onCloneCase(activeCase)}
                      className="shrink-0"
                    >
                      Clone &amp; customize case
                    </Button>
                  </div>
                </BriefCard>
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
};
