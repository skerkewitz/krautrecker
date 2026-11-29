import { useEffect, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { noteName } from '../model/notes';
import { CloseIcon } from './icons';
import { trackColor } from './theme';

/**
 * The named UI components. Each one has a section in docs/style-guide.md and a sample in the
 * style guide dialog (☰ → Style guide), so a request can name it ("put that in a Section", "show
 * it as a Tag") and a change reuses it instead of styling a new look. Their CSS is in kit.css.
 */

export type Tone = 'neutral' | 'primary' | 'secondary' | 'success' | 'warning' | 'danger';

// ------------------------------------------------------------------ layout

/**
 * A bordered, rounded panel that stands on the ground with a gap around it. Every top-level area
 * is one island (toolbar, sidebars, editor, panel), so it is always clear what belongs together.
 */
export function Island({ header, children, className, label, row }: { header?: ReactNode; children?: ReactNode; className?: string; label?: string; row?: boolean }) {
  return (
    <section className={`island${row ? ' island-row' : ''}${className ? ` ${className}` : ''}`} aria-label={label}>
      {header}
      {row ? children : <div className="island-body">{children}</div>}
    </section>
  );
}

/** The bar on top of an island: a title, tabs or both, and actions at its right end. */
export function IslandHeader({ title, children }: { title?: ReactNode; children?: ReactNode }) {
  return (
    <div className="island-header">
      {title !== undefined && <span className="island-title">{title}</span>}
      {children}
    </div>
  );
}

/** A row of controls inside an island, under its header (the song view's order buttons, the scene bar). */
export function IslandToolbar({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={`island-toolbar${className ? ` ${className}` : ''}`}>{children}</div>;
}

/** A titled group of fields inside an island. */
export function Section({ title, children, className }: { title: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`section${className ? ` ${className}` : ''}`}>
      <h3 className="section-title">{title}</h3>
      {children}
    </section>
  );
}

/** A thin vertical line between groups of controls in a toolbar. */
export function Divider() {
  return <span className="divider" aria-hidden="true" />;
}

/** Buttons side by side, wrapping when the space runs out. */
export function ButtonRow({ children }: { children: ReactNode }) {
  return <div className="button-row">{children}</div>;
}

/** Pushes what follows to the right end of a flex row. */
export function Spacer() {
  return <span className="spacer" />;
}

// ------------------------------------------------------------------ navigation

/** Tabs that switch what an island shows: the editor views and the panel tabs. */
export function TabBar({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="tab-bar" role="tablist" aria-label={label}>
      {children}
    </div>
  );
}

export function Tab({ active, onClick, title, children }: { active: boolean; onClick: () => void; title?: string; children: ReactNode }) {
  return (
    <button role="tab" aria-selected={active} className={`tab${active ? ' active' : ''}`} title={title} onClick={onClick}>
      {children}
    </button>
  );
}

/** A selectable row in a list: devices, samples, order entries. */
export function ListItem({ active, onClick, title, children }: { active: boolean; onClick: () => void; title?: string; children: ReactNode }) {
  return (
    <button className={`list-item${active ? ' active' : ''}`} aria-pressed={active} title={title} onClick={onClick}>
      {children}
    </button>
  );
}

export function List({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <div className="list" aria-label={label}>
      {children}
    </div>
  );
}

// ------------------------------------------------------------------ buttons

/** A button that shows only an icon; `label` is its accessible name and tooltip. */
export function IconButton({ label, children, className, ...rest }: { label: string; children: ReactNode } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button className={`icon-button${className ? ` ${className}` : ''}`} aria-label={label} title={rest.title ?? label} {...rest}>
      {children}
    </button>
  );
}

/** A button that stays lit while its setting is on: loop, follow, edit mode. */
export function ToggleButton({ pressed, tone = 'success', className, children, ...rest }: { pressed: boolean; tone?: 'success' | 'danger'; children: ReactNode } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button className={`toggle-button tone-${tone}${pressed ? ' on' : ''}${className ? ` ${className}` : ''}`} aria-pressed={pressed} {...rest}>
      {children}
    </button>
  );
}

// ------------------------------------------------------------------ labels

/** A count in a pill, next to a tab or button label. */
export function Badge({ tone = 'neutral', children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  return (
    <span className={`badge tone-${tone}`} title={title}>
      {children}
    </span>
  );
}

/** A short filled label on an item: LOOP on a scene, a slot's mix override. */
export function Tag({ tone = 'primary', children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  return (
    <span className={`tag tone-${tone}`} title={title}>
      {children}
    </span>
  );
}

/** Marks a linked clip with the number of scenes that play it. */
export function LinkMark({ count }: { count: number }) {
  return (
    <span className="link-mark" title={`Linked: plays in ${count} scenes, and edits change all of them`}>
      ⛓{count}
    </span>
  );
}

/** The colour mark of a track; the same colour as its clips everywhere. */
export function TrackChip({ index, size = 'md' }: { index: number; size?: 'sm' | 'md' }) {
  return <span className={`track-chip ${size}`} style={{ background: trackColor(index) }} aria-hidden="true" />;
}

/** A key or key combination. */
export function Kbd({ children }: { children: ReactNode }) {
  return <kbd>{children}</kbd>;
}

// ------------------------------------------------------------------ fields

/** A form line: a label on the left, its control filling the rest. */
export function Row({ label, children, title }: { label: string; children: ReactNode; title?: string }) {
  return (
    <label className="row" title={title}>
      <span className="row-label">{label}</span>
      {children}
    </label>
  );
}

/** A short label and a boxed value side by side, for toolbars and headers (BPM, Oct, V P T). */
export function ValueField({ label, title, highlight, children }: { label: string; title?: string; highlight?: boolean; children: ReactNode }) {
  return (
    <label className={`value-field${highlight ? ' highlight' : ''}`} title={title}>
      <span className="value-field-label">{label}</span>
      {children}
    </label>
  );
}

export function NumberInput({ value, min, max, step = 1, onChange, width = 64 }: { value: number; min: number; max: number; step?: number; onChange: (v: number) => void; width?: number }) {
  return (
    <input
      type="number"
      value={value}
      min={min}
      max={max}
      step={step}
      style={{ width }}
      onChange={(e) => {
        const v = Number(e.target.value);
        if (Number.isFinite(v)) onChange(Math.max(min, Math.min(max, v)));
      }}
    />
  );
}

export function Slider({ value, min, max, step = 1, onChange, format }: { value: number; min: number; max: number; step?: number; onChange: (v: number) => void; format?: (v: number) => string }) {
  return (
    <span className="slider">
      <input type="range" value={value} min={min} max={max} step={step} onChange={(e) => onChange(Number(e.target.value))} />
      <span className="slider-value">{format ? format(value) : value}</span>
    </span>
  );
}

/** MIDI note input showing the note name next to the number. */
export function NoteInput({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <span className="note-input">
      <NumberInput value={value} min={0} max={127} onChange={onChange} width={52} />
      <span className="dim">{noteName(value)}</span>
    </span>
  );
}

// ------------------------------------------------------------------ overlays

/** A modal box over a dimmed app; Escape or a click outside closes it. */
export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);
  return (
    <div className="dialog-backdrop" onMouseDown={onClose}>
      <div className={`dialog${wide ? ' wide' : ''}`} role="dialog" aria-label={title} onMouseDown={(e) => e.stopPropagation()}>
        <div className="dialog-head">
          {title}
          <IconButton label="Close" onClick={onClose}>
            <CloseIcon />
          </IconButton>
        </div>
        {children}
      </div>
    </div>
  );
}
