/**
 * Studio chrome: the small pieces around the sheet - cursor capsule,
 * loading line, dock buttons, the Output log, and the bottom panel
 * that holds Problems, Output and Terminal on one header line.
 * Extracted from App.tsx unchanged (0.3.6 split, step 1).
 */
import { useEffect, useRef, useState } from "react";
import {
  CircleAlert,
  Eraser,
  LoaderCircle,
  ScrollText,
  SquareTerminal,
  X,
} from "lucide-react";
import { useCursor, useDocumentCounts } from "../lib/documents";
import {
  beginTerminalDrag,
  registerTerminalDropZone,
} from "../lib/terminal-drag";
import type { LogEntry, LogKind } from "../lib/types";

export type PanelTab = "problems" | "output" | "terminal";

export function CursorCapsule() {
  const cursor = useCursor();
  return (
    <span>
      Line {cursor.line}, Column {cursor.column}
    </span>
  );
}

/**
 * Words and lines for the active document, beside the cursor capsule.
 * Subscribes to the document store alone, so typing re-renders this
 * span and nothing else in the studio.
 */
export function DocumentCountsCapsule({ path }: { path: string }) {
  const counts = useDocumentCounts(path);
  return (
    <span
      className="hidden whitespace-nowrap lg:inline"
      title={`${counts.words.toLocaleString()} words, ${counts.lines.toLocaleString()} lines`}
    >
      {counts.words.toLocaleString()} words · {counts.lines.toLocaleString()} lines
    </span>
  );
}

export function SheetLoading({ label }: { label: string }) {
  return (
    <p className="flex h-full items-center justify-center gap-2 text-[12.5px] text-ink3">
      <LoaderCircle size={15} className="animate-spin text-accent" />
      {label}
    </p>
  );
}

export function DockButton({
  label,
  on,
  disabled,
  badge,
  onClick,
  children,
}: {
  label: string;
  on: boolean;
  disabled?: boolean;
  badge?: number;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={on}
      disabled={disabled}
      onClick={onClick}
      className="group relative flex h-10 w-10 items-center justify-center rounded-full transition-all duration-200 enabled:hover:-translate-y-[3px] disabled:opacity-30"
      style={{
        background: on ? "var(--accent-soft)" : "transparent",
        color: on ? "var(--accent)" : "var(--ink-2)",
        boxShadow: on ? "inset 0 0 0 1px var(--line)" : "none",
      }}
    >
      {children}
      {/* The little light under a running app, borrowed from macOS. */}
      <span
        aria-hidden
        className="absolute -bottom-[3px] h-[4px] w-[4px] rounded-full transition-opacity duration-200"
        style={{ background: "var(--accent)", opacity: on ? 1 : 0 }}
      />
      {badge !== undefined && badge > 0 && (
        <span
          className="absolute -top-0.5 -right-0.5 flex h-[16px] min-w-[16px] items-center justify-center rounded-full px-1 text-[9.5px] font-bold"
          style={{ background: "var(--accent-deep)", color: "#fff" }}
        >
          {badge > 99 ? "99+" : badge}
        </span>
      )}
      <span className="glass-island pointer-events-none absolute -top-9 left-1/2 -translate-x-1/2 rounded-full px-2.5 py-1 text-[10.5px] font-[580] whitespace-nowrap text-ink opacity-0 transition-all duration-150 group-hover:-top-10 group-hover:opacity-100">
        {label}
      </span>
    </button>
  );
}

/**
 * Real output: what Velora has actually done this session, with times -
 * including git's own words when a push or a commit had something to say.
 * The terminal is its own card now, and this stays the honest log.
 */
export function OutputPane({ logs }: { logs: LogEntry[] }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = scrollRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [logs]);

  const colours: Record<LogKind, string> = {
    info: "var(--ink-3)",
    success: "var(--jade)",
    warn: "var(--amber)",
    error: "var(--rose)",
  };

  return (
    <div ref={scrollRef} className="soft-scroll min-h-0 flex-1 overflow-y-auto px-5 py-3">
      {logs.length === 0 ? (
        <p className="py-6 text-center text-[12px] text-ink3">
          Quiet so far. Opening, saving and searching will leave a line here.
        </p>
      ) : (
        logs.map((entry) => (
          <p key={entry.id} className="flex gap-3 py-[3px] font-mono text-[11.5px] leading-relaxed">
            <span className="flex-none text-ink3 tabular-nums">
              {entry.at.toLocaleTimeString(undefined, { hour12: false })}
            </span>
            <span
              aria-hidden
              className="mt-[6px] h-[6px] w-[6px] flex-none rounded-full"
              style={{ background: colours[entry.kind] }}
            />
            <span className="text-ink2 break-words whitespace-pre-wrap select-text">{entry.message}</span>
          </p>
        ))
      )}
    </div>
  );
}

/**
 * The bottom panel: Problems, Output and Terminal as tabs on one
 * header line in one sheet, Ctrl+J to toggle, drag the top edge to
 * resize. The terminal stays mounted while hidden, so sessions and
 * scrollback survive; output is the honest session log; problems are
 * real Monaco markers from the open files, with the error and
 * warning counts on the tab itself.
 */
export function BottomPanel({
  open,
  tab,
  onTab,
  onClose,
  outputCount,
  onClearOutput,
  problemCounts,
  problems,
  terminal,
  output,
  onDropTerminal,
  terminalControls,
}: {
  open: boolean;
  tab: PanelTab;
  onTab: (tab: PanelTab) => void;
  onClose: () => void;
  outputCount: number;
  onClearOutput: () => void;
  problemCounts: { errors: number; warnings: number };
  problems: React.ReactNode;
  terminal: React.ReactNode;
  output: React.ReactNode;
  /** A dragged terminal tab landed here - bring it back to the panel. */
  onDropTerminal?: () => void;
  /** Session controls shown in this same header row while the
   *  Terminal tab is active - one row, like VS Code, never a second
   *  pill row underneath. */
  terminalControls?: React.ReactNode;
}) {
  const panelRef = useRef<HTMLElement>(null);
  const dropRef = useRef(onDropTerminal);
  dropRef.current = onDropTerminal;
  useEffect(() => {
    const element = panelRef.current;
    if (!element) return;
    return registerTerminalDropZone(element, "panel", () =>
      dropRef.current?.(),
    );
  }, []);
  const [height, setHeight] = useState(() => {
    const saved = Number(
      localStorage.getItem("velora.bottomPanelHeight") ??
        localStorage.getItem("velora.terminalHeight"),
    );
    return saved >= 150 && saved <= 900 ? saved : 300;
  });

  const startDrag = (event: React.PointerEvent) => {
    event.preventDefault();
    const startY = event.clientY;
    const startHeight = height;
    const clamp = (value: number) =>
      Math.max(150, Math.min(window.innerHeight * 0.75, value));
    const move = (pointer: PointerEvent) =>
      setHeight(clamp(startHeight + (startY - pointer.clientY)));
    const up = (pointer: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      localStorage.setItem(
        "velora.bottomPanelHeight",
        String(Math.round(clamp(startHeight + (startY - pointer.clientY)))),
      );
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const tabButton = (
    value: PanelTab,
    label: string,
    icon: React.ReactNode,
    badge?: React.ReactNode,
  ) => (
    <button
      type="button"
      role="tab"
      aria-selected={tab === value}
      aria-label={
        value === "problems"
          ? `Problems, ${problemCounts.errors} errors, ${problemCounts.warnings} warnings`
          : label
      }
      onPointerDown={
        value === "terminal"
          ? (event) => beginTerminalDrag(event, "panel")
          : undefined
      }
      title={value === "terminal" ? "Terminal - drag into the editor area" : undefined}
      onClick={() => onTab(value)}
      className="flex flex-none items-center gap-1.5 rounded-full px-3 py-1.5 text-[12.5px] whitespace-nowrap transition-colors sm:px-3.5"
      style={{
        background: tab === value ? "var(--accent-soft)" : "transparent",
        color: tab === value ? "var(--ink)" : "var(--ink-2)",
        fontWeight: tab === value ? 620 : 500,
        boxShadow: tab === value ? "inset 0 0 0 1px var(--line-strong)" : undefined,
      }}
    >
      {icon}
      {label}
      {badge}
    </button>
  );

  // The counts ride on the Problems tab: a rose pill for errors, an
  // amber one for warnings, each only when it has something to say.
  const countPill = (count: number, colour: string) =>
    count > 0 ? (
      <span
        className="flex h-[17px] min-w-[17px] items-center justify-center rounded-full px-1 text-[10px] font-bold tabular-nums"
        style={{
          background: "var(--glass-soft)",
          color: colour,
          boxShadow: "inset 0 0 0 1px var(--line-strong)",
        }}
      >
        {count > 99 ? "99+" : count}
      </span>
    ) : null;
  const problemsBadge =
    problemCounts.errors + problemCounts.warnings > 0 ? (
      <span className="flex items-center gap-1">
        {countPill(problemCounts.errors, "var(--rose)")}
        {countPill(problemCounts.warnings, "var(--amber)")}
      </span>
    ) : undefined;

  return (
    <section
      ref={panelRef}
      className="glass-card anim-sheet relative flex flex-none flex-col overflow-hidden"
      style={{ height, display: open ? undefined : "none" }}
      aria-label="Bottom panel"
    >
      <div
        role="separator"
        aria-label="Resize bottom panel"
        onPointerDown={startDrag}
        className="group absolute inset-x-0 top-0 z-10 flex h-[14px] cursor-ns-resize items-start justify-center"
      >
        <span className="mt-[5px] h-[4px] w-11 rounded-full bg-line-strong transition-colors group-hover:bg-accent" />
      </div>
      <header className="flex flex-none items-center gap-1 px-3 pt-3.5 pb-1.5 sm:gap-1.5 sm:px-4.5" role="tablist" aria-label="Bottom panel tabs">
        {tabButton("problems", "Problems", <CircleAlert size={13.5} className="text-accent" />, problemsBadge)}
        {tabButton("output", "Output", <ScrollText size={13.5} className="text-accent" />)}
        {tabButton("terminal", "Terminal", <SquareTerminal size={13.5} className="text-accent" />)}
        {tab === "output" && (
          <>
            <span className="ml-2 hidden text-[11px] whitespace-nowrap text-ink3 md:inline">
              {outputCount} event{outputCount === 1 ? "" : "s"} this session
            </span>
            <button type="button" className="icon-btn !h-7 !w-7" title="Clear output" onClick={onClearOutput}>
              <Eraser size={13.5} />
            </button>
          </>
        )}
        {tab === "terminal" && terminalControls && (
          <span className="ml-auto flex flex-none items-center gap-1">
            {terminalControls}
          </span>
        )}
        <button
          type="button"
          className={`icon-btn !h-7 !w-7 ${tab === "terminal" && terminalControls ? "" : "ml-auto"}`}
          title="Hide panel (Ctrl+J)"
          aria-label="Hide bottom panel"
          onClick={onClose}
        >
          <X size={14} />
        </button>
      </header>
      <div className="flex min-h-0 flex-1 flex-col" style={{ display: tab === "terminal" ? undefined : "none" }}>
        {terminal}
      </div>
      {tab === "problems" && problems}
      {tab === "output" && output}
    </section>
  );
}
