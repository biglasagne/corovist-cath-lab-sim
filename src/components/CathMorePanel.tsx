/**
 * Single level-2 slide-over drawer (`More`) for everything on the Cath Lab screen
 * that is not a primary hands-on control. Four cardiology-native tabs:
 *   Views · Imaging & Dose · Training · Settings
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  Droplets,
  ExternalLink,
  Film,
  Keyboard,
  Play,
  RotateCcw,
  Square,
  Wind,
  X,
} from 'lucide-react';
import type {
  AuxPanelMode,
  CardiacCArmAngles,
  CardiacCase,
  CardiacSimulationState,
} from '../types/coronary';
import { CARDIAC_WORKING_VIEWS } from '../data/cardiacCases';
import { CARDIAC_PROCTOR_WHY } from '../data/cardiacGlossary';
import type { CoroPrefs } from '../state/coroPrefs';
import type { CathMoreTab } from './procedureTypes';
import {
  Button,
  Chip,
  IconButton,
  SectionLabel,
  Segmented,
  SliderRow,
  SwitchRow,
  ThemePickerList,
  cx,
} from './coroUi';

export type CardiacDrillKind = 'damping' | 'vasospasm' | 'no_reflow' | 'perforation';

export interface CathMorePanelProps {
  cardiacCase: CardiacCase;
  simState: CardiacSimulationState;
  tab: CathMoreTab;
  onChangeTab: (tab: CathMoreTab) => void;
  prefs: CoroPrefs;
  onUpdatePrefs: (patch: Partial<CoroPrefs>) => void;
  onUpdateCArm: (next: CardiacCArmAngles) => void;
  onToggleBreathHold: () => void;
  onSelectAuxPanel: (mode: AuxPanelMode) => void;
  onTriggerOctFlush: () => void;
  canReplay: boolean;
  cineFrameCount: number;
  onReplay: () => void;
  onToggleAutopilot: () => void;
  onToggleExamMode?: () => void;
  onTriggerDrill: (kind: CardiacDrillKind) => void;
  onResetCase: () => void;
  audioEnabled: boolean;
  onToggleAudio: () => void;
  onOpenHelp: () => void;
  onClose: () => void;
}

const TABS: ReadonlyArray<{ value: CathMoreTab; label: string; title: string }> = [
  { value: 'views', label: 'Views', title: 'Coronary X-ray angles, zoom, breath-hold & overlays' },
  { value: 'imaging', label: 'Imaging & Dose', title: 'Cine replay, OCT flush, radiation & kidney safety' },
  { value: 'training', label: 'Training', title: 'Auto demo, exam mode, checklist & crisis drills' },
  { value: 'settings', label: 'Settings', title: 'Console theme, sound, precision controls & help' },
];

const FOV_OPTIONS: ReadonlyArray<{ fovCm: number; label: string }> = [
  { fovCm: 25, label: 'Wide 25' },
  { fovCm: 20, label: 'Normal 20' },
  { fovCm: 16, label: 'Close 16' },
  { fovCm: 12, label: 'Macro 12' },
];

const DRILLS: ReadonlyArray<{
  kind: CardiacDrillKind;
  label: string;
  line: string;
}> = [
  {
    kind: 'damping',
    label: 'Ostial Damping',
    line: 'Guide blocks artery opening — pull back 2–3 mm before injecting dye.',
  },
  {
    kind: 'vasospasm',
    label: 'Coronary Spasm',
    line: 'Artery clamps down around your wire — relax it with IC Nitro [N].',
  },
  {
    kind: 'no_reflow',
    label: 'No-Reflow',
    line: 'Microvascular debris slows blood flow — rescue with IC Adenosine [F].',
  },
  {
    kind: 'perforation',
    label: 'Vessel Perforation',
    line: 'Ellis III wall leak — inflate balloon to 4–6 ATM to seal tamponade.',
  },
];

function formatClock(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatLaoRao(deg: number): string {
  const r = Math.round(deg);
  if (r === 0) return 'AP 0°';
  return r > 0 ? `LAO ${r}°` : `RAO ${Math.abs(r)}°`;
}

function formatCranCaud(deg: number): string {
  const r = Math.round(deg);
  if (r === 0) return '0°';
  return r > 0 ? `CRAN ${r}°` : `CAUD ${Math.abs(r)}°`;
}

function DrawerSection({
  title,
  right,
  tight,
  children,
}: {
  title: string;
  right?: React.ReactNode;
  tight?: boolean;
  children: React.ReactNode;
}) {
  return (
    <section>
      <div className={cx('flex h-7 items-center justify-between gap-2', tight ? 'mb-0' : 'mb-2')}>
        <SectionLabel>{title}</SectionLabel>
        {right}
      </div>
      <div className={tight ? undefined : 'space-y-2.5'}>{children}</div>
    </section>
  );
}

export const CathMorePanel: React.FC<CathMorePanelProps> = ({
  cardiacCase,
  simState,
  tab,
  onChangeTab,
  prefs,
  onUpdatePrefs,
  onUpdateCArm,
  onToggleBreathHold,
  onSelectAuxPanel,
  onTriggerOctFlush,
  canReplay,
  cineFrameCount,
  onReplay,
  onToggleAutopilot,
  onToggleExamMode,
  onTriggerDrill,
  onResetCase,
  audioEnabled,
  onToggleAudio,
  onOpenHelp,
  onClose,
}) => {
  const [confirmReset, setConfirmReset] = useState(false);
  const confirmTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (confirmTimerRef.current !== null) window.clearTimeout(confirmTimerRef.current);
    };
  }, []);

  const handleResetClick = () => {
    if (!confirmReset) {
      setConfirmReset(true);
      if (confirmTimerRef.current !== null) window.clearTimeout(confirmTimerRef.current);
      confirmTimerRef.current = window.setTimeout(() => {
        confirmTimerRef.current = null;
        setConfirmReset(false);
      }, 3500);
      return;
    }
    if (confirmTimerRef.current !== null) {
      window.clearTimeout(confirmTimerRef.current);
      confirmTimerRef.current = null;
    }
    setConfirmReset(false);
    onResetCase();
    onClose();
  };

  const isExam = Boolean(simState.examMode);
  const { cArm, skinDose, metrics, kinematics } = simState;
  const psdMgy = Math.round(skinDose.peakSkinDoseMgy);
  const contrastUsed = Math.round(metrics.contrastUsedMl);
  const contrastBudget = cardiacCase.patientProfile?.contrastBudgetMl ?? 180;
  const egfr = cardiacCase.patientProfile?.egfrMlMin ?? Math.round(contrastBudget / 3);
  const contrastRatio = contrastBudget > 0 ? contrastUsed / contrastBudget : 0;

  const optimalLabel =
    cardiacCase.defaultView.viewName ??
    `${formatLaoRao(cardiacCase.defaultView.laoRaoDeg)} ${formatCranCaud(
      cardiacCase.defaultView.cranCaudDeg
    )}`;
  const foreshorteningPct = cardiacCase.lesionAnnotation?.qca?.optimalViewForeshorteningPct;

  return (
    <aside
      role="dialog"
      aria-modal="true"
      aria-label="Vasa Controls"
      className="cv-popover cv-rise flex h-full w-full flex-col overflow-hidden select-none"
      onMouseDown={(e) => {
        if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
      }}
    >
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line px-4 py-3">
        <span className="cv-title text-16">Vasa Controls</span>
        <IconButton label="Close panel (Esc)" size="sm" onClick={onClose}>
          <X className="h-4 w-4" aria-hidden="true" />
        </IconButton>
      </div>

      {/* 4-Tab Bar */}
      <div className="shrink-0 border-b border-line/70 px-3 py-2">
        <Segmented
          value={tab}
          options={TABS}
          onChange={onChangeTab}
          size="sm"
          fullWidth
          ariaLabel="More sections"
        />
      </div>

      {/* Scrollable Body */}
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-3.5">
        {/* -------------------------------------------------------------- */}
        {/* TAB 1 · VIEWS                                                   */}
        {/* -------------------------------------------------------------- */}
        {tab === 'views' ? (
          <>
            <DrawerSection
              title="Coronary Camera Views"
              right={
                <span className="font-mono text-11 text-ink-3">
                  {formatLaoRao(cArm.laoRaoDeg)} · {formatCranCaud(cArm.cranCaudDeg)}
                </span>
              }
            >
              {!isExam ? (
                <button
                  type="button"
                  onClick={() =>
                    onUpdateCArm({
                      ...cArm,
                      laoRaoDeg: cardiacCase.defaultView.laoRaoDeg,
                      cranCaudDeg: cardiacCase.defaultView.cranCaudDeg,
                      panX: 0,
                      panY: 0,
                      viewName: cardiacCase.defaultView.viewName,
                    })
                  }
                  className="cv-btn cv-btn-primary h-auto w-full flex-col items-stretch !gap-0.5 px-3 py-2 text-left"
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="text-13 font-medium">Best view for this case</span>
                    <span className="font-mono text-11 opacity-90">{optimalLabel}</span>
                  </span>
                  {typeof foreshorteningPct === 'number' ? (
                    <span className="font-mono text-11 opacity-80">
                      {foreshorteningPct}% foreshortening
                    </span>
                  ) : null}
                </button>
              ) : null}

              <div className="grid grid-cols-2 gap-1.5">
                {CARDIAC_WORKING_VIEWS.map((view) => {
                  const matched =
                    Math.abs(cArm.laoRaoDeg - view.laoRaoDeg) <= 2 &&
                    Math.abs(cArm.cranCaudDeg - view.cranCaudDeg) <= 2;
                  const steepDose = view.doseMultiplier >= 2.5;
                  return (
                    <button
                      key={view.id}
                      type="button"
                      title={`${view.label} (${formatLaoRao(view.laoRaoDeg)} ${formatCranCaud(view.cranCaudDeg)}) — ${view.targetNote}`}
                      onClick={() =>
                        onUpdateCArm({
                          ...cArm,
                          laoRaoDeg: view.laoRaoDeg,
                          cranCaudDeg: view.cranCaudDeg,
                          panX: 0,
                          panY: 0,
                          viewName: view.shortLabel,
                        })
                      }
                      className={cx(
                        'cv-btn h-auto flex-col items-stretch justify-between !gap-0.5 px-2.5 py-2 text-left',
                        matched && 'cv-btn-on'
                      )}
                    >
                      <span className="flex items-center justify-between gap-1.5">
                        <span className="truncate text-12 font-medium text-ink-1">
                          {view.shortLabel}
                        </span>
                        <span
                          className={cx(
                            'rounded px-1 font-mono text-11',
                            steepDose ? 'bg-warn/20 text-warn' : 'bg-surface-1 text-ink-3'
                          )}
                          title="Relative X-ray skin dose multiplier for this angle"
                        >
                          {view.doseMultiplier.toFixed(1)}×
                        </span>
                      </span>
                      <span className="truncate text-11 font-normal text-ink-3">
                        {view.targetNote}
                      </span>
                    </button>
                  );
                })}
              </div>
            </DrawerSection>

            <DrawerSection title="Fine Angle & Zoom">
              <SliderRow
                label="Left / Right tilt (LAO / RAO)"
                valueLabel={<span className="font-mono">{formatLaoRao(cArm.laoRaoDeg)}</span>}
                value={Math.round(cArm.laoRaoDeg)}
                min={-60}
                max={60}
                step={1}
                onChange={(v) => onUpdateCArm({ ...cArm, laoRaoDeg: v, viewName: undefined })}
              />
              <SliderRow
                label="Head / Foot tilt (CRAN / CAUD)"
                valueLabel={<span className="font-mono">{formatCranCaud(cArm.cranCaudDeg)}</span>}
                value={Math.round(cArm.cranCaudDeg)}
                min={-40}
                max={45}
                step={1}
                onChange={(v) => onUpdateCArm({ ...cArm, cranCaudDeg: v, viewName: undefined })}
              />

              <div>
                <div className="mb-1.5 flex items-center justify-between text-12 text-ink-2">
                  <span>Camera Zoom (FOV)</span>
                  <span className="font-mono text-ink-1">{Math.round(cArm.fovCm)} cm</span>
                </div>
                <div className="grid grid-cols-4 gap-1">
                  {FOV_OPTIONS.map((opt) => (
                    <Button
                      key={opt.fovCm}
                      size="sm"
                      variant={Math.round(cArm.fovCm) === opt.fovCm ? 'on' : 'secondary'}
                      className="!px-1 !text-11"
                      onClick={() => onUpdateCArm({ ...cArm, fovCm: opt.fovCm })}
                    >
                      {opt.label}
                    </Button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <SliderRow
                  label="Collimation X"
                  valueLabel={<span className="font-mono">{Math.round(cArm.collimationX * 100)}%</span>}
                  value={cArm.collimationX}
                  min={0}
                  max={0.38}
                  step={0.02}
                  onChange={(v) => onUpdateCArm({ ...cArm, collimationX: v })}
                />
                <SliderRow
                  label="Collimation Y"
                  valueLabel={<span className="font-mono">{Math.round(cArm.collimationY * 100)}%</span>}
                  value={cArm.collimationY}
                  min={0}
                  max={0.38}
                  step={0.02}
                  onChange={(v) => onUpdateCArm({ ...cArm, collimationY: v })}
                />
              </div>

              <Button
                variant={kinematics.breathHoldActive ? 'on' : 'secondary'}
                shortcut="H"
                icon={<Wind className="h-4 w-4" aria-hidden="true" />}
                className="w-full justify-between"
                onClick={onToggleBreathHold}
              >
                <span>
                  {kinematics.breathHoldActive ? 'Breath-Hold Active' : 'Ask Patient for Breath-Hold'}
                </span>
              </Button>
            </DrawerSection>

            <DrawerSection title="Overlays & Display" tight>
              <div className="divide-y divide-line/50">
                <SwitchRow
                  label="Detailed X-ray HUD"
                  hint="Show kV, mA, copper filter, peak skin dose & DAP on the fluoroscopy screen"
                  checked={prefs.detailedHud}
                  onChange={(v) => onUpdatePrefs({ detailedHud: v })}
                />
                <SwitchRow
                  label="SCCT Segment Labels"
                  hint="Show coronary segment names (pLAD, mRCA, D1…) on the 3D heart"
                  checked={!isExam && prefs.showScctLabels}
                  disabled={isExam}
                  onChange={(v) => onUpdatePrefs({ showScctLabels: v })}
                />
                <SwitchRow
                  label="Landing Zone Pins"
                  hint="Show proximal/distal stent landing zones and calcium hazard callouts"
                  checked={!isExam && prefs.showCalloutPins}
                  disabled={isExam}
                  onChange={(v) => onUpdatePrefs({ showCalloutPins: v })}
                />
                <SwitchRow
                  label="Heart Muscle Shell"
                  hint="Show translucent real-CT myocardial shell around the arteries"
                  checked={prefs.showMyocardium}
                  onChange={(v) => onUpdatePrefs({ showMyocardium: v })}
                />
                <SwitchRow
                  label="Coronary Blood Flow"
                  hint="Animate pulsatile diastolic blood-flow particles in 3D"
                  checked={prefs.showFlow}
                  onChange={(v) => onUpdatePrefs({ showFlow: v })}
                />
              </div>
            </DrawerSection>
          </>
        ) : null}

        {/* -------------------------------------------------------------- */}
        {/* TAB 2 · IMAGING & DOSE                                          */}
        {/* -------------------------------------------------------------- */}
        {tab === 'imaging' ? (
          <>
            <DrawerSection title="Cine & Intravascular Imaging">
              <Button
                variant="secondary"
                disabled={!canReplay}
                icon={<Film className="h-4 w-4" aria-hidden="true" />}
                className="w-full justify-between"
                onClick={() => {
                  onReplay();
                  onClose();
                }}
              >
                <span>Replay 15 fps Cine Loop</span>
                <span className="font-mono text-11 text-ink-3">
                  {canReplay ? `${cineFrameCount} frames` : 'Shoot cine [X] first'}
                </span>
              </Button>

              {!isExam ? (
                <div className="space-y-2">
                  <div className="text-12 text-ink-2">Companion Monitor View</div>
                  <Segmented
                    value={simState.auxPanelMode}
                    options={[
                      { value: 'heart3d', label: '3D Heart' },
                      { value: 'ivus', label: 'IVUS' },
                      { value: 'oct', label: 'OCT' },
                      { value: 'stentboost', label: 'StentBoost' },
                    ]}
                    onChange={(mode) => onSelectAuxPanel(mode)}
                    size="sm"
                    fullWidth
                  />
                  <Button
                    variant="secondary"
                    icon={<Droplets className="h-4 w-4 text-info" aria-hidden="true" />}
                    className="w-full justify-between"
                    title="Inject an 8 mL contrast flush to clear red blood cells for a crystal-clear OCT pullback"
                    onClick={() => {
                      onSelectAuxPanel('oct');
                      onTriggerOctFlush();
                    }}
                  >
                    <span>OCT Contrast Flush</span>
                    <span className="font-mono text-11 text-ink-3">+8 mL dye</span>
                  </Button>
                </div>
              ) : (
                <p className="text-12 text-ink-3">
                  Companion imaging (3D Heart, IVUS, OCT, StentBoost) is locked during Blind Exam mode.
                </p>
              )}
            </DrawerSection>

            <DrawerSection title="Radiation & Kidney Safety">
              <div className="cv-inset space-y-2.5 p-3 text-13">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-ink-2">Total X-ray Time</span>
                  <span className="font-mono font-medium text-ink-1">
                    {formatClock(metrics.fluoroTimeSec + metrics.cineTimeSec)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-ink-2">Peak Skin Dose (ALARA)</span>
                  <Chip
                    tone={psdMgy >= 2000 ? 'danger' : psdMgy >= 1000 ? 'warn' : 'neutral'}
                  >
                    {psdMgy} mGy
                  </Chip>
                </div>
                {skinDose.alaraAdvice ? (
                  <p className="text-12 text-warn">{skinDose.alaraAdvice}</p>
                ) : null}
                <div className="flex items-center justify-between gap-2">
                  <span className="text-ink-2">Dose Area Product (DAP)</span>
                  <span className="font-mono font-medium text-ink-1">
                    {Math.round(metrics.dapMgyCm2)} mGy·cm²
                  </span>
                </div>
                <div className="cv-divider" />
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-ink-2">Kidney Contrast Limit</div>
                    <div className="text-11 text-ink-3">3× eGFR {egfr} mL/min safety ceiling</div>
                  </div>
                  <Chip
                    tone={
                      contrastRatio > 1.0
                        ? 'danger'
                        : contrastRatio > 0.66
                          ? 'warn'
                          : 'accent'
                    }
                  >
                    {contrastUsed} / {contrastBudget} mL
                  </Chip>
                </div>
              </div>
            </DrawerSection>
          </>
        ) : null}

        {/* -------------------------------------------------------------- */}
        {/* TAB 3 · TRAINING                                                */}
        {/* -------------------------------------------------------------- */}
        {tab === 'training' ? (
          <>
            <DrawerSection title="Guided Practice & Demo">
              <Button
                variant={simState.autopilotActive ? 'warn' : 'primary'}
                disabled={isExam}
                shortcut="P"
                icon={
                  simState.autopilotActive ? (
                    <Square className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  )
                }
                className="w-full justify-between"
                onClick={() => {
                  onToggleAutopilot();
                  onClose();
                }}
              >
                <span>{simState.autopilotActive ? 'Stop Auto Demo' : 'Watch Auto Demo'}</span>
              </Button>

              {onToggleExamMode ? (
                <SwitchRow
                  label="Vasa Exam Mode"
                  hint="Hides coach hints, 3D Heart, IVUS/OCT, StentBoost, and live TIMI grade"
                  checked={isExam}
                  disabled={simState.autopilotActive}
                  onChange={() => onToggleExamMode()}
                />
              ) : null}
            </DrawerSection>

            {!isExam ? (
              <DrawerSection
                title="Procedure Checklist"
                right={
                  <span className="font-mono text-11 text-ink-3">
                    {metrics.proctorSteps.filter((s) => s.completed).length}/
                    {metrics.proctorSteps.length}
                  </span>
                }
              >
                <div className="space-y-1.5">
                  {metrics.proctorSteps.map((step, idx) => {
                    const why = CARDIAC_PROCTOR_WHY[step.id];
                    return (
                      <div
                        key={step.id}
                        className={cx(
                          'rounded-control border px-2.5 py-2',
                          step.completed
                            ? 'border-accent/50 bg-accent/10'
                            : step.active
                              ? 'border-line-strong bg-surface-2'
                              : 'border-line/70 bg-surface-1'
                        )}
                      >
                        <div className="flex items-start gap-2">
                          <span
                            className={cx(
                              'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full font-mono text-11',
                              step.completed
                                ? 'bg-accent text-on-accent'
                                : step.active
                                  ? 'bg-info/20 text-info'
                                  : 'bg-surface-3 text-ink-3'
                            )}
                          >
                            {step.completed ? <Check className="h-3 w-3" /> : idx + 1}
                          </span>
                          <div className="min-w-0">
                            <div
                              className={cx(
                                'text-12 font-medium leading-snug',
                                step.completed || step.active ? 'text-ink-1' : 'text-ink-3'
                              )}
                            >
                              {step.title.replace(/^\d+\.\s*/, '')}
                            </div>
                            {why ? (
                              <p className="mt-0.5 text-11 leading-snug text-ink-3">{why}</p>
                            ) : null}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </DrawerSection>
            ) : null}

            <DrawerSection title="Emergency Crisis Drills">
              <div className="space-y-1.5">
                {DRILLS.map((d) => (
                  <button
                    key={d.kind}
                    type="button"
                    disabled={isExam || simState.autopilotActive}
                    onClick={() => {
                      onTriggerDrill(d.kind);
                      onClose();
                    }}
                    className="cv-btn h-auto w-full flex-col items-start !gap-0.5 px-3 py-2 text-left"
                  >
                    <span className="flex items-center gap-1.5 text-12 font-medium text-ink-1">
                      <AlertTriangle className="h-3.5 w-3.5 text-warn" aria-hidden="true" />
                      {d.label}
                    </span>
                    <span className="text-11 font-normal text-ink-3">{d.line}</span>
                  </button>
                ))}
              </div>
            </DrawerSection>

            <DrawerSection title="Case Reset">
              <Button
                variant={confirmReset ? 'danger-solid' : 'danger'}
                icon={<RotateCcw className="h-4 w-4" aria-hidden="true" />}
                className="w-full"
                onClick={handleResetClick}
              >
                {confirmReset ? 'Click again to restart this case' : 'Reset case from start'}
              </Button>
            </DrawerSection>
          </>
        ) : null}

        {/* -------------------------------------------------------------- */}
        {/* TAB 4 · SETTINGS                                                */}
        {/* -------------------------------------------------------------- */}
        {tab === 'settings' ? (
          <>
            <DrawerSection title="Vasa Theme">
              <ThemePickerList />
            </DrawerSection>

            <DrawerSection title="Controls & Audio" tight>
              <div className="divide-y divide-line/50">
                <SwitchRow
                  label="Vasa Soundscape"
                  hint="Subtle ECG pulse tone, fluoroscopy hum, balloon clicks & hemodynamic alarms"
                  checked={audioEnabled}
                  onChange={() => onToggleAudio()}
                />
                <SwitchRow
                  label="Precision Controls"
                  hint="Adds proportional speed lever, ±2 mm fine steps & manual X-ray foot pedal [Space]"
                  checked={prefs.precisionControls}
                  onChange={(v) => onUpdatePrefs({ precisionControls: v })}
                />
              </div>
            </DrawerSection>

            <DrawerSection title="Reference & Guide">
              <div className="grid grid-cols-2 gap-2">
                <Button
                  icon={<Keyboard className="h-4 w-4" aria-hidden="true" />}
                  shortcut="?"
                  onClick={() => {
                    onClose();
                    onOpenHelp();
                  }}
                >
                  Help &amp; Glossary
                </Button>
                <a
                  href="./docs/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="cv-btn"
                >
                  <BookOpen className="h-4 w-4" aria-hidden="true" />
                  <span>Manual</span>
                  <ExternalLink className="h-3 w-3 text-ink-3" aria-hidden="true" />
                </a>
              </div>
            </DrawerSection>
          </>
        ) : null}
      </div>
    </aside>
  );
};
