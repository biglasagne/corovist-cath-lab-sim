/**
 * Vasa Guidance Bar — the single calm "what do I do next?" surface on the Cath Lab screen.
 *
 * Renders a deterministic `CardiacCoachState` computed by `src/engine/cardiacCoach.ts`:
 * a leading step/alert tag, a clear plain-English title + rationale with inline keycaps,
 * and at most one unmistakable primary CTA button (or a gentle downward cue when a held
 * movement/pressure control in the dock is highlighted instead).
 */
import React from 'react';
import { AlertTriangle, ArrowDown, Check, EyeOff, Info, Play, X } from 'lucide-react';
import type {
  CardiacCoachActionId,
  CardiacCoachState,
  CardiacCoachTone,
} from './procedureTypes';
import { Button, IconButton, RichHint, cx } from './coroUi';

export interface CardiacCoachBarProps {
  coach: CardiacCoachState;
  onAction: (id: CardiacCoachActionId) => void;
  onDismiss?: () => void;
  className?: string;
}

function LeadingBadge({ coach }: { coach: CardiacCoachState }) {
  const { tone, stepIndex, stepCount } = coach;
  const isAlert = tone === 'alarm' || tone === 'caution' || tone === 'success';

  if (!isAlert && tone !== 'exam' && tone !== 'demo' && stepIndex !== null) {
    return (
      <span className="whitespace-nowrap text-12 font-medium text-accent">
        Step {stepIndex + 1} of {stepCount}
      </span>
    );
  }

  const parts: Record<
    CardiacCoachTone,
    { icon: React.ReactNode; word: string; className: string }
  > = {
    step: {
      icon: null,
      word: stepIndex !== null ? `Step ${stepIndex + 1} of ${stepCount}` : 'Next step',
      className: 'text-accent',
    },
    alarm: {
      icon: <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />,
      word: 'Urgent',
      className: 'text-danger cv-alarm',
    },
    caution: {
      icon: <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />,
      word: 'Careful',
      className: 'text-warn',
    },
    success: {
      icon: <Check className="h-4 w-4 shrink-0" aria-hidden="true" />,
      word: 'Done',
      className: 'text-accent',
    },
    demo: {
      icon: <Play className="h-4 w-4 shrink-0" aria-hidden="true" />,
      word: 'Demo',
      className: 'text-accent',
    },
    exam: {
      icon: <EyeOff className="h-4 w-4 shrink-0" aria-hidden="true" />,
      word: 'Exam',
      className: 'text-ink-2',
    },
    working: {
      icon: null,
      word: 'In progress',
      className: 'text-accent',
    },
    guide: {
      icon: <Info className="h-4 w-4 shrink-0" aria-hidden="true" />,
      word: 'Note',
      className: 'text-ink-2',
    },
  };

  const part = parts[tone];
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1.5 whitespace-nowrap text-12 font-medium',
        part.className
      )}
    >
      {part.icon}
      {part.word}
    </span>
  );
}

export const CardiacCoachBar: React.FC<CardiacCoachBarProps> = ({
  coach,
  onAction,
  onDismiss,
  className,
}) => {
  const { tone, title, body, action, secondaryAction, highlight, progress, dismissible } = coach;
  const hasProgress = typeof progress === 'number' && Number.isFinite(progress);
  const pct = hasProgress ? Math.round(Math.min(1, Math.max(0, progress)) * 100) : 0;
  const pointsAtDock = !action && highlight.length > 0;

  return (
    <section
      aria-label="Guidance"
      className={cx(
        'cv-card relative flex h-16 shrink-0 select-none items-center gap-4 overflow-hidden pl-[18px] pr-3',
        className
      )}
      // Clicking buttons here must never steal keyboard focus from live W/S/A/D/Space cath-lab keys.
      onMouseDown={(e) => e.preventDefault()}
    >
      {tone === 'alarm' ? (
        <span aria-hidden="true" className="pointer-events-none absolute inset-0 bg-danger/10" />
      ) : tone === 'caution' ? (
        <span aria-hidden="true" className="pointer-events-none absolute inset-0 bg-warn/10" />
      ) : null}

      <div className="relative w-[86px] shrink-0">
        <LeadingBadge coach={coach} />
      </div>

      <div className="relative min-w-0 flex-1" aria-live="polite" aria-atomic="true">
        <div key={title} className="cv-fade">
          <h2
            className="truncate text-16 font-semibold leading-5 tracking-[-0.01em] text-ink-1"
            title={title}
          >
            {title}
          </h2>
          {body ? (
            <p className="mt-0.5 line-clamp-2 text-13 leading-snug text-ink-2">
              <RichHint text={body} />
            </p>
          ) : null}
        </div>
      </div>

      <div className="relative flex shrink-0 items-center gap-2">
        {hasProgress && (tone === 'working' || tone === 'alarm' || tone === 'caution') ? (
          <span className="px-1 font-mono text-13 font-medium tabular-nums text-ink-2" aria-hidden="true">
            {pct}%
          </span>
        ) : null}

        {pointsAtDock ? (
          <span className="inline-flex items-center gap-1.5 px-1 text-12 text-ink-3 whitespace-nowrap">
            <ArrowDown className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
            Highlighted below
          </span>
        ) : null}

        {secondaryAction ? (
          <Button
            variant="ghost"
            shortcut={secondaryAction.shortcut}
            onClick={() => onAction(secondaryAction.id)}
          >
            {secondaryAction.label}
          </Button>
        ) : null}

        {action ? (
          <Button
            variant={tone === 'alarm' ? 'danger-solid' : 'primary'}
            size="lg"
            shortcut={action.shortcut}
            onClick={() => onAction(action.id)}
          >
            {action.label}
          </Button>
        ) : null}

        {dismissible && onDismiss ? (
          <IconButton label="Dismiss notice" size="sm" onClick={onDismiss}>
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </IconButton>
        ) : null}
      </div>

      {hasProgress ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-line/50"
        >
          <div
            className={cx(
              'h-full transition-[width] duration-150',
              tone === 'alarm' ? 'bg-danger' : tone === 'caution' ? 'bg-warn' : 'bg-accent'
            )}
            style={{ width: `${pct}%` }}
          />
        </div>
      ) : null}
    </section>
  );
};
