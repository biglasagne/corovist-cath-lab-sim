/**
 * Single unified help surface for Vasa (Vasa Labs) — opened via `?` or Help from any screen.
 * Three calm levels of depth:
 *   1. Essentials (the handful of keys a newcomer needs immediately)
 *   2. All shortcuts (complete cath-lab keyboard & mouse reference)
 *   3. Cardiology Glossary (searchable 22-term plain-English + clinical dictionary)
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, Search } from 'lucide-react';
import {
  CARDIAC_ACTION_META,
  CARDIAC_GLOSSARY,
  PCI_DEVICE_META,
  PCI_DEVICE_ORDER,
  type CardiacGlossaryEntry,
} from '../data/cardiacGlossary';
import { Button, Chip, Dialog, RichHint, Segmented, cx, type SegmentedOption } from './coroUi';

export interface CardiacHelpDialogProps {
  open: boolean;
  onClose: () => void;
}

type HelpTab = 'essentials' | 'shortcuts' | 'glossary';
type GlossaryCategory = 'All' | CardiacGlossaryEntry['category'];

const TABS: ReadonlyArray<SegmentedOption<HelpTab>> = [
  { value: 'essentials', label: 'Essentials' },
  { value: 'shortcuts', label: 'All shortcuts' },
  { value: 'glossary', label: 'Cardiology Glossary' },
];

const GLOSSARY_CATEGORIES: ReadonlyArray<GlossaryCategory> = [
  'All',
  'Procedure',
  'Imaging',
  'Physiology',
  'Safety',
  'Planning',
];

const DEVICE_LIST = PCI_DEVICE_ORDER.map(
  (id) => `${PCI_DEVICE_META[id].key} ${PCI_DEVICE_META[id].name}`
).join(' · ');

/* -------------------------------------------------------------------------- */
/* Essentials                                                                  */
/* -------------------------------------------------------------------------- */

function BigKey({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="cv-kbd !h-8 !min-w-[32px] !rounded-control !px-2.5 !text-13">{children}</kbd>
  );
}

function KeyWord({ k, word, title }: { k: string; word: string; title?: string }) {
  return (
    <span className="inline-flex items-center gap-2" title={title}>
      <BigKey>{k}</BigKey>
      <span className="text-13 text-ink-1">{word}</span>
    </span>
  );
}

function EssentialRow({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[156px_minmax(0,1fr)] items-center gap-4 border-t border-line py-4 first:border-t-0">
      <div className="text-14 font-medium text-ink-1">{title}</div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">{children}</div>
    </div>
  );
}

function EssentialsTab() {
  const aside = 'text-13 text-ink-2';
  return (
    <div>
      <EssentialRow title="Pick equipment">
        <span className="inline-flex items-center gap-2" title={DEVICE_LIST}>
          <BigKey>1</BigKey>
          <span className={aside}>to</span>
          <BigKey>5</BigKey>
        </span>
        <span className={aside}>Guide · Wire · Pre-dil balloon · DES stent · NC balloon</span>
      </EssentialRow>

      <EssentialRow title="Move it">
        <KeyWord k="W" word="advance" title={CARDIAC_ACTION_META.advance.hint} />
        <KeyWord k="S" word="pull back" title={CARDIAC_ACTION_META.retract.hint} />
        <span className="inline-flex items-center gap-2">
          <span className={aside}>hold</span>
          <BigKey>Shift</BigKey>
          <span className={aside}>for fine control</span>
        </span>
      </EssentialRow>

      <EssentialRow title="Steer the wire">
        <span className="inline-flex items-center gap-2" title={CARDIAC_ACTION_META.steerLeft.hint}>
          <BigKey>A</BigKey>
          <BigKey>D</BigKey>
        </span>
        <span className={aside}>rotate the 0.014″ J-tip to choose a branch at forks</span>
      </EssentialRow>

      <EssentialRow title="Take X-ray pictures">
        <KeyWord k="X" word="Cine" title={CARDIAC_ACTION_META.cine.hint} />
        <KeyWord k="R" word="Roadmap" title={CARDIAC_ACTION_META.roadmap.hint} />
        <KeyWord k="C" word="Dye puff" title={CARDIAC_ACTION_META.contrast.hint} />
      </EssentialRow>

      <EssentialRow title="Check & Treat">
        <KeyWord k="E" word="iFR" title={CARDIAC_ACTION_META.ifr.hint} />
        <KeyWord k="F" word="Adenosine" title={CARDIAC_ACTION_META.adenosine.hint} />
        <span
          className="inline-flex items-center gap-1.5"
          title="Adjust indeflator pressure in ATM or press 0 to deflate immediately"
        >
          <BigKey>[</BigKey>
          <BigKey>]</BigKey>
          <BigKey>0</BigKey>
          <span className="text-13 text-ink-1">Balloon ATM</span>
        </span>
      </EssentialRow>

      <p className="mt-4 text-13 text-ink-3">
        Not sure what to do next? Follow the calm guidance bar directly below the X-ray — it always
        tells you the next step and highlights the exact button.
      </p>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* All Shortcuts                                                               */
/* -------------------------------------------------------------------------- */

interface ShortcutItem {
  label: string;
  combo: string;
  hint?: string;
}

interface ShortcutGroup {
  title: string;
  subheads?: Record<number, string>;
  items: ShortcutItem[];
}

const MOVE_GROUP: ShortcutGroup = {
  title: 'Equipment & Movement',
  items: [
    { label: 'Select device', combo: '[1] to [5]', hint: DEVICE_LIST },
    { label: 'Advance (hold)', combo: '[W] or [↑]', hint: CARDIAC_ACTION_META.advance.hint },
    { label: 'Pull back (hold)', combo: '[S] or [↓]', hint: CARDIAC_ACTION_META.retract.hint },
    { label: 'Torque wire CCW', combo: '[A] or [←]', hint: CARDIAC_ACTION_META.steerLeft.hint },
    { label: 'Torque wire CW', combo: '[D] or [→]', hint: CARDIAC_ACTION_META.steerRight.hint },
    {
      label: 'Fine micro-control (hold)',
      combo: '[Shift]',
      hint: 'Slows device movement and steering for accurate stent landing.',
    },
  ],
};

const IMAGING_GROUP: ShortcutGroup = {
  title: 'Angiography & X-Ray',
  items: [
    { label: 'Shoot 15 fps Cine', combo: '[X]', hint: CARDIAC_ACTION_META.cine.hint },
    { label: 'Dynamic Roadmap', combo: '[R]', hint: CARDIAC_ACTION_META.roadmap.hint },
    { label: 'Manual dye puff (hold)', combo: '[C]', hint: CARDIAC_ACTION_META.contrast.hint },
    { label: 'X-ray pedal (precision mode)', combo: '[Space]', hint: CARDIAC_ACTION_META.xray.hint },
    { label: 'Patient breath-hold', combo: '[B] or [H]', hint: CARDIAC_ACTION_META.breathHold.hint },
  ],
};

const THERAPY_GROUP: ShortcutGroup = {
  title: 'Physiology & Balloons',
  items: [
    { label: 'Equalize & measure iFR', combo: '[E]', hint: CARDIAC_ACTION_META.ifr.hint },
    { label: 'Give IC Adenosine (FFR)', combo: '[F]', hint: CARDIAC_ACTION_META.adenosine.hint },
    { label: 'Give IC Nitroglycerin', combo: '[N]', hint: CARDIAC_ACTION_META.nitro.hint },
    { label: 'Decrease / increase ATM', combo: '[[] / []]', hint: CARDIAC_ACTION_META.inflate.hint },
    { label: 'Deflate balloon to 0 ATM', combo: '[0]', hint: CARDIAC_ACTION_META.deflate.hint },
  ],
};

const VIEW_GROUP: ShortcutGroup = {
  title: 'Camera & Mouse',
  subheads: { 0: 'On the X-ray Cine', 4: 'On the 3D Heart' },
  items: [
    { label: 'Angle C-arm (LAO/RAO · CRAN/CAUD)', combo: 'Drag' },
    { label: 'Pan table', combo: '[Shift] + drag' },
    { label: 'Change FOV zoom', combo: 'Scroll' },
    { label: 'Reset working view', combo: 'Double-click' },
    { label: 'Orbit 3D heart', combo: 'Drag' },
    { label: 'Zoom 3D heart', combo: 'Scroll' },
  ],
};

const GENERAL_GROUP: ShortcutGroup = {
  title: 'Session & Panels',
  items: [
    { label: 'Start or stop Auto Demo', combo: '[P]' },
    { label: 'Open More drawer', combo: '[M]', hint: 'Views, radiation dose, training drills, and settings.' },
    { label: 'Open this help', combo: '[?]' },
    { label: 'Close open dialog or drawer', combo: '[Esc]' },
  ],
};

const SHORTCUT_COLUMNS: ShortcutGroup[][] = [
  [MOVE_GROUP, GENERAL_GROUP],
  [IMAGING_GROUP, THERAPY_GROUP],
  [VIEW_GROUP],
];

function ShortcutGroupList({ group }: { group: ShortcutGroup }) {
  return (
    <section>
      <h3 className="mb-1 text-13 font-semibold text-ink-1">{group.title}</h3>
      <ul className="m-0 list-none p-0">
        {group.items.map((item, idx) => (
          <React.Fragment key={`${item.label}-${idx}`}>
            {group.subheads?.[idx] ? (
              <li className={cx('cv-label pb-0.5', idx > 0 ? 'pt-3' : 'pt-1')}>
                {group.subheads[idx]}
              </li>
            ) : null}
            <li
              className="flex min-h-[28px] items-center justify-between gap-3"
              title={item.hint}
            >
              <span className="text-12 text-ink-2">{item.label}</span>
              <RichHint
                text={item.combo}
                className="shrink-0 whitespace-nowrap text-12 text-ink-2"
              />
            </li>
          </React.Fragment>
        ))}
      </ul>
    </section>
  );
}

function AllShortcutsTab() {
  return (
    <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
      {SHORTCUT_COLUMNS.map((groups, colIdx) => (
        <div key={colIdx} className="flex flex-col gap-5">
          {groups.map((group) => (
            <ShortcutGroupList key={group.title} group={group} />
          ))}
        </div>
      ))}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Cardiology Glossary (Searchable 22-Term Reference)                          */
/* -------------------------------------------------------------------------- */

function GlossaryTab() {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<GlossaryCategory>('All');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return CARDIAC_GLOSSARY.filter((entry) => {
      if (category !== 'All' && entry.category !== category) return false;
      if (!q) return true;
      return (
        entry.term.toLowerCase().includes(q) ||
        entry.plainName.toLowerCase().includes(q) ||
        entry.summary.toLowerCase().includes(q)
      );
    });
  }, [query, category]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-3"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search cardiology terms (e.g. TIMI, FFR, IVUS, damping)…"
            aria-label="Search cardiology glossary"
            className="cv-input w-full !h-8 !pl-8 !pr-3 !text-12"
          />
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {GLOSSARY_CATEGORIES.map((cat) => {
            const active = category === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={cx('cv-btn cv-btn-sm !h-7 !px-2.5', active && 'cv-btn-on')}
              >
                {cat}
              </button>
            );
          })}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="cv-inset py-8 text-center text-13 text-ink-3">
          No cardiology terms match &ldquo;{query}&rdquo;.
        </div>
      ) : (
        <dl className="m-0">
          {filtered.map((entry) => (
            <div
              key={entry.id}
              className="grid grid-cols-1 gap-2 border-t border-line py-3 first:border-t-0 first:pt-1 sm:grid-cols-[200px_minmax(0,1fr)] sm:gap-4"
            >
              <dt className="space-y-1">
                <div className="text-13 font-semibold text-ink-1">{entry.term}</div>
                <div className="text-12 text-accent">{entry.plainName}</div>
                <Chip className="!h-[19px] !px-2 !text-11">{entry.category}</Chip>
              </dt>
              <dd className="m-0 text-13 leading-relaxed text-ink-2">{entry.summary}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Dialog                                                                      */
/* -------------------------------------------------------------------------- */

export const CardiacHelpDialog: React.FC<CardiacHelpDialogProps> = ({ open, onClose }) => {
  const [tab, setTab] = useState<HelpTab>('essentials');
  const doneRef = useRef<HTMLButtonElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) setTab('essentials');
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    doneRef.current?.focus({ preventScroll: true });
    return () => {
      if (previous && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, [open]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [tab]);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Vasa Help & Cardiology Glossary"
      subtitle="Cardiac Cath Lab Simulator — everything you need to run a coronary angiogram, measure iFR/FFR, and deploy a stent."
      widthClass="max-w-3xl"
      zClass="z-[60]"
      footer={
        <>
          <a
            href="./docs/"
            target="_blank"
            rel="noopener noreferrer"
            className="cv-btn cv-btn-ghost -ml-3"
            title="Opens the Vasa user manual in a new tab"
          >
            Open the Vasa manual
            <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
          </a>
          <Button ref={doneRef} variant="primary" onClick={onClose}>
            Got it
          </Button>
        </>
      }
    >
      <div className="flex h-[min(450px,62vh)] flex-col">
        <Segmented
          ariaLabel="Help sections"
          value={tab}
          options={TABS}
          onChange={setTab}
          className="shrink-0 self-start"
        />
        <div ref={scrollRef} className="-mr-3 mt-4 min-h-0 flex-1 overflow-y-auto pr-3">
          {tab === 'essentials' ? (
            <EssentialsTab />
          ) : tab === 'shortcuts' ? (
            <AllShortcutsTab />
          ) : (
            <GlossaryTab />
          )}
        </div>
      </div>
    </Dialog>
  );
};
