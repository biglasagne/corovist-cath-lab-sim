import React from 'react';
import { Button, CoroWordmark, ThemeSwitcher } from './coroUi';

export type CoroStage = 'prep' | 'cathlab';

export interface CardiacHeaderBarProps {
  onOpenHelp: () => void;
}

/**
 * Minimalist 52 px top bar for the Cases briefing screen.
 * The Cath Lab procedure screen renders its own dedicated header bar.
 */
export const CardiacHeaderBar: React.FC<CardiacHeaderBarProps> = ({ onOpenHelp }) => {
  return (
    <header className="flex h-[52px] shrink-0 items-center justify-between border-b border-line/70 bg-canvas pl-4 pr-3 select-none">
      <CoroWordmark showTagline />
      <nav aria-label="Console theme and help" className="flex items-center gap-1.5">
        <ThemeSwitcher />
        <a
          href="./docs/"
          target="_blank"
          rel="noopener noreferrer"
          className="cv-btn cv-btn-ghost"
          title="Open the full cardiology user manual in a new tab"
        >
          Manual
        </a>
        <Button
          variant="ghost"
          shortcut="?"
          onClick={onOpenHelp}
          title="Controls, shortcuts, and cardiology glossary"
        >
          Help
        </Button>
      </nav>
    </header>
  );
};
