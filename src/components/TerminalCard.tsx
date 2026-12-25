import { useCallback, useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { listen } from "@tauri-apps/api/event";
import "@xterm/xterm/css/xterm.css";
import "./terminal.css";
import {
  ExternalLink,
  Globe,
  PanelBottom,
  Play,
  Plus,
  PanelTop,
  X,
} from "lucide-react";
import {
  describeError,
  isDesktop,
  terminalClose,
  terminalCreate,
  terminalResize,
  terminalWrite,
} from "../lib/core";
import { ACCENT_HEX } from "../lib/theme";
import { beginTerminalDrag } from "../lib/terminal-drag";
import { codeFontStack, loadSelectedCodeFont, onCodeFontLoaded } from "../lib/fonts";
import {
  TerminalDataSchema,
  TerminalExitSchema,
  type LogKind,
  type Settings,
} from "../lib/types";

export interface RunRequest {
  nonce: number;
  command: string;
  label: string;
  cwd: string;
  /** Plain display line from the Rust core, shown before the
   * command. Written to the terminal, never to the shell. */
  banner: string | null;
}

interface Session {
  id: string;
  title: string;
  kind: "shell" | "run";
  cwd: string | null;
  exited: boolean;
}

interface Instance {
  term: Terminal;
  fit: FitAddon;
  decoder: TextDecoder;
  tail: string;
  sentCols: number;
  sentRows: number;
}

interface TerminalCardProps {
  visible: boolean;
  /** Where the card is living right now: bottom panel or editor sheet. */
  placement: "panel" | "editor";
  /** Move between the bottom panel and the editor sheet. Sessions stay. */
  onMove: () => void;
  settings: Settings;
  root: string | null;
  runRequest: RunRequest | null;
  /** Bumped by Ctrl+Shift+` - every bump is one new shell. */
  newTerminalNonce: number;
  onHide: () => void;
  onLog: (kind: LogKind, message: string) => void;
  onOpenBrowser: (url: string) => void;
  /** A shell exited - files may have changed, so git is worth a re-read. */
  onSessionExit: () => void;
  /**
   * The last session was closed. Like VS Code, the bottom section
   * then closes by itself instead of sitting there empty; reopening
   * the terminal starts a fresh shell.
   */
  onLastSessionClosed: () => void;
}

/**
 * A real terminal, floating like everything else.
 *
 * Each session is a genuine PTY in the Rust core (PowerShell on Windows,
 * the login shell elsewhere), rendered by xterm with its colours intact.
 * The card hides rather than unmounts, so a dev server started an hour
 * ago is still running, with its scrollback, when you come back. This
 * whole component is a lazy chunk - xterm costs startup nothing.
 */
export default function TerminalCard({
  visible,
  placement,
  onMove,
  settings,
  root,
  runRequest,
  newTerminalNonce,
  onHide,
  onLog,
  onOpenBrowser,
  onSessionExit,
  onLastSessionClosed,
}: TerminalCardProps) {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [detected, setDetected] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const instances = useRef(new Map<string, Instance>());
  const pending = useRef(new Map<string, Uint8Array[]>());
  const bodyRef = useRef<HTMLDivElement>(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const activeRef = useRef(activeId);
  activeRef.current = activeId;
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  const rootRef = useRef(root);
  rootRef.current = root;
  const callbacksRef = useRef({ onLog, onOpenBrowser, onSessionExit });
  callbacksRef.current = { onLog, onOpenBrowser, onSessionExit };
  const booted = useRef(false);
  const handledRun = useRef(0);
  const lastDetected = useRef<string | null>(null);
  const counter = useRef(0);

  const fitSession = useCallback((id: string | null) => {
    if (!id) return;
    const instance = instances.current.get(id);
    if (!instance) return;
    try {
      instance.fit.fit();
    } catch {
      return; // Hidden or mid-layout; the next resize will catch it.
    }
    const { cols, rows } = instance.term;
    if (cols > 0 && rows > 0 && (cols !== instance.sentCols || rows !== instance.sentRows)) {
      instance.sentCols = cols;
      instance.sentRows = rows;
      void terminalResize(id, cols, rows).catch(() => {});
    }
  }, []);

  const scanForLocalhost = useCallback((instance: Instance, bytes: Uint8Array) => {
    const text = instance.decoder.decode(bytes, { stream: true });
    instance.tail = (instance.tail + text).slice(-3000);
    const plain = instance.tail
      .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "")
      .replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g, "")
      .replace(/\r/g, "\n");
    const matches = [
      ...plain.matchAll(/https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?[^\s"'<>]*/g),
    ];
    const found = matches[matches.length - 1]?.[0]?.replace(/[)\].,;]+$/, "");
    if (found && found !== lastDetected.current) {
      lastDetected.current = found;
      setDetected(found);
      callbacksRef.current.onLog(
        "info",
        `A dev server is up at ${found} - the terminal is offering to open it in Velora's browser.`,
      );
    }
  }, []);

  // --- The event stream from Rust --------------------------------------

  useEffect(() => {
    if (!isDesktop) return;
    let alive = true;
    const unlisteners: (() => void)[] = [];
    void (async () => {
      const offData = await listen("terminal-data", (event) => {
        const parsed = TerminalDataSchema.safeParse(event.payload);
        if (!parsed.success) return;
        const binary = atob(parsed.data.data);
        const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
        const instance = instances.current.get(parsed.data.id);
        if (!instance) {
          // Output can beat React to the first render; keep it safe.
          const queue = pending.current.get(parsed.data.id) ?? [];
          queue.push(bytes);
          pending.current.set(parsed.data.id, queue);
          return;
        }
        instance.term.write(bytes);
        scanForLocalhost(instance, bytes);
      });
      const offExit = await listen("terminal-exit", (event) => {
        const parsed = TerminalExitSchema.safeParse(event.payload);
        if (!parsed.success) return;
        const instance = instances.current.get(parsed.data.id);
        const line =
          parsed.data.code === null
            ? "- shell exited -"
            : `Shell exited with code ${parsed.data.code}.`;
        instance?.term.write(`
${line}
`);
        setSessions((current) =>
          current.map((session) =>
            session.id === parsed.data.id ? { ...session, exited: true } : session,
          ),
        );
        callbacksRef.current.onSessionExit();
      });
      if (alive) unlisteners.push(offData, offExit);
      else {
        offData();
        offExit();
      }
    })();
    return () => {
      alive = false;
      unlisteners.forEach((off) => off());
    };
  }, [scanForLocalhost]);

  // --- Sessions ----------------------------------------------------------

  const createSession = useCallback(
    async (kind: "shell" | "run", cwd: string | null): Promise<string | null> => {
      try {
        const info = await terminalCreate(cwd, 110, 28);
        if (info.welcome) {
          const queue = pending.current.get(info.id) ?? [];
          queue.push(new TextEncoder().encode(`${info.welcome}\r\n`));
          pending.current.set(info.id, queue);
        }
        counter.current += 1;
        const shellName =
          info.shell.split(/[\\/]/).pop()?.replace(/\.exe$/i, "") ?? "shell";
        const pretty =
          shellName.toLowerCase() === "powershell"
            ? "PowerShell"
            : shellName.toLowerCase() === "pwsh"
              ? "pwsh"
              : shellName;
        const sameKind = sessionsRef.current.filter(
          (session) => session.kind === kind,
        ).length;
        const title =
          kind === "run"
            ? sameKind > 0
              ? `Run ${sameKind + 1}`
              : "Run"
            : sameKind > 0
              ? `${pretty} ${sameKind + 1}`
              : pretty;
        setSessions((current) => [
          ...current,
          { id: info.id, title, kind, cwd: cwd ?? info.cwd, exited: false },
        ]);
        setActiveId(info.id);
        setProblem(null);
        return info.id;
      } catch (cause) {
        const message = describeError(cause);
        setProblem(message);
        callbacksRef.current.onLog("error", `Terminal: ${message}`);
        return null;
      }
    },
    [],
  );

  // The first time the card opens, it opens with a shell already in it.
  useEffect(() => {
    if (!visible || booted.current || !isDesktop) return;
    // A run request brings its own session; don't also spawn an empty shell.
    if (runRequest) return;
    booted.current = true;
    void createSession("shell", rootRef.current);
  }, [visible, createSession, runRequest]);

  // Ctrl+Shift+`: a new shell on every press, however many already run.
  const handledNewTerminal = useRef(0);
  useEffect(() => {
    if (newTerminalNonce === 0 || newTerminalNonce === handledNewTerminal.current) return;
    handledNewTerminal.current = newTerminalNonce;
    booted.current = true;
    if (isDesktop) void createSession("shell", rootRef.current);
  }, [newTerminalNonce, createSession]);

  const closeSession = useCallback(
    (id: string) => {
      const current = sessionsRef.current;
      const index = current.findIndex((item) => item.id === id);
      if (index === -1) return;
      const session = current[index];
      if (!session.exited) void terminalClose(id).catch(() => {});
      instances.current.get(id)?.term.dispose();
      instances.current.delete(id);
      pending.current.delete(id);
      const next = current.filter((item) => item.id !== id);
      sessionsRef.current = next;
      setSessions(next);
      if (activeRef.current === id) {
        setActiveId(next[Math.min(index, next.length - 1)]?.id ?? null);
      }
      if (next.length === 0) {
        // No terminals left: the bottom section closes by itself,
        // and the next time the terminal is shown a fresh shell
        // starts, instead of an empty "no sessions" card.
        booted.current = false;
        setDetected(null);
        setProblem(null);
        onLastSessionClosed();
      }
    },
    [onLastSessionClosed],
  );

  // The bottom panel header carries the session controls in its one
  // row; its close button asks here to close the active session.
  useEffect(() => {
    const closeActive = () => {
      if (activeRef.current) closeSession(activeRef.current);
    };
    window.addEventListener("velora:close-active-terminal", closeActive);
    return () =>
      window.removeEventListener("velora:close-active-terminal", closeActive);
  }, [closeSession]);

  // --- Run requests --------------------------------------------------------

  useEffect(() => {
    if (!runRequest || runRequest.nonce === handledRun.current) return;
    handledRun.current = runRequest.nonce;
    booted.current = true;
    void (async () => {
      const existing = sessionsRef.current.find(
        (session) =>
          session.kind === "run" && !session.exited && session.cwd === runRequest.cwd,
      );
      const id = existing?.id ?? (await createSession("run", runRequest.cwd));
      if (!id) return;
      setActiveId(id);
      // A brand-new shell needs a breath before its first line, or
      // PowerShell's startup banner and the command trip over each other.
      if (!existing) await new Promise((resolve) => setTimeout(resolve, 350));
      if (runRequest.banner) {
        instances.current.get(id)?.term.write(`\r\n${runRequest.banner}\r\n`);
      }
      try {
        await terminalWrite(id, `${runRequest.command}\r`);
      } catch (cause) {
        callbacksRef.current.onLog(
          "error",
          `Could not send the run command: ${describeError(cause)}`,
        );
      }
      requestAnimationFrame(() => {
        fitSession(id);
        instances.current.get(id)?.term.focus();
      });
    })();
  }, [runRequest, createSession, fitSession]);

  // --- Mounting xterm -------------------------------------------------------

  const mountSession = useCallback(
    (id: string, host: HTMLDivElement) => {
      if (instances.current.has(id)) return;
      const current = settingsRef.current;
      const term = new Terminal({
        fontFamily: codeFontStack(current),
        fontSize: Math.max(12, current.fontSize - 1),
        lineHeight: 1.38,
        fontWeight: 450,
        cursorBlink: true,
        cursorStyle: "bar",
        cursorWidth: 2,
        scrollback: 8000,
        smoothScrollDuration: 90,
        minimumContrastRatio: 1,
        theme: terminalTheme(current),
      });
      const fit = new FitAddon();
      term.loadAddon(fit);
      term.open(host);
      const instance: Instance = {
        term,
        fit,
        decoder: new TextDecoder(),
        tail: "",
        sentCols: 0,
        sentRows: 0,
      };
      instances.current.set(id, instance);

      term.onData((data) => {
        void terminalWrite(id, data).catch(() => {});
      });
      term.attachCustomKeyEventHandler((event) => {
        if (event.type !== "keydown") return true;
        // Ctrl+C stays a signal; copy and paste get the shifted chords.
        if (event.ctrlKey && event.shiftKey && event.code === "KeyC") {
          const selection = term.getSelection();
          if (selection) void navigator.clipboard.writeText(selection).catch(() => {});
          return false;
        }
        if (event.ctrlKey && event.shiftKey && event.code === "KeyV") {
          void navigator.clipboard
            .readText()
            .then((text) => { if (text) return terminalWrite(id, text); })
            .catch(() => {});
          return false;
        }
        return true;
      });

      for (const bytes of pending.current.get(id) ?? []) {
        term.write(bytes);
        scanForLocalhost(instance, bytes);
      }
      pending.current.delete(id);
      requestAnimationFrame(() => {
        fitSession(id);
        if (activeRef.current === id) term.focus();
      });
      // If the chosen font lands after xterm first measures its cell,
      // measure again rather than live with the fallback's metrics.
      void document.fonts?.ready.then(() => fitSession(id));
    },
    [fitSession, scanForLocalhost],
  );

  // Theme and type follow Preferences live, in every session at once.
  useEffect(() => {
    for (const instance of instances.current.values()) {
      instance.term.options.theme = terminalTheme(settings);
      instance.term.options.fontSize = Math.max(12, settings.fontSize - 1);
      instance.term.options.fontFamily = codeFontStack(settings);
    }
    requestAnimationFrame(() => fitSession(activeRef.current));
    // The webfont lands after this first fit; loadSelectedCodeFont
    // announces it below so cells are measured with the real font.
    void loadSelectedCodeFont(settings);
  }, [settings, fitSession]);

  useEffect(
    () =>
      onCodeFontLoaded(() => {
        for (const instance of instances.current.values()) {
          instance.term.options.fontFamily = codeFontStack(settingsRef.current);
          instance.term.refresh(0, instance.term.rows - 1);
        }
        requestAnimationFrame(() => fitSession(activeRef.current));
      }),
    [fitSession],
  );

  useEffect(() => {
    if (!visible) return;
    const frame = requestAnimationFrame(() => {
      fitSession(activeRef.current);
      instances.current.get(activeRef.current ?? "")?.term.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [visible, activeId, fitSession]);

  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => fitSession(activeRef.current));
    });
    observer.observe(body);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [fitSession]);

  // One terminal needs no list: its pill sits in the header, as
  // always. Two or more get the stack - a vertical list down the
  // right side of the panel, one row per session, so switching and
  // closing stay one click away however many shells are running.
  // The header pills step aside then, so there is exactly one place
  // that switches sessions. It works the same in the bottom panel
  // and in the editor area, because it is the same card.
  const showStack = sessions.length >= 2;
  const activeSession = sessions.find((session) => session.id === activeId);

  const sessionMark = (session: Session) =>
    session.kind === "run" ? (
      <Play size={10.5} className="flex-none text-accent" fill="currentColor" />
    ) : (
      <span
        aria-hidden
        className="h-[6px] w-[6px] flex-none rounded-full"
        style={{
          background: session.exited ? "var(--ink-3)" : "var(--jade)",
          boxShadow: session.exited ? "none" : "0 0 7px var(--jade)",
        }}
      />
    );

  if (!isDesktop) {
    return (
      <section
        className="flex min-h-0 flex-1 flex-col overflow-hidden"
        style={{ display: visible ? undefined : "none" }}
      >
        <p className="px-5 py-4 text-[12.5px] leading-relaxed text-ink3">
          The terminal is a real shell in the Rust core, so it needs the
          desktop app. Run{" "}
          <code className="rounded-md bg-glass-soft px-1.5 py-0.5 font-mono text-[11.5px] text-ink">
            npm run tauri dev
          </code>{" "}
          and PowerShell will be waiting here.
        </p>
      </section>
    );
  }

  return (
    <section
      data-velora-terminal
      className="relative flex min-h-0 flex-1 flex-col overflow-hidden"
      style={{ display: visible ? undefined : "none" }}
      aria-label="Terminal"
    >
      {placement === "editor" && (
      <header className="flex flex-none items-center gap-2.5 px-3 pt-1.5 pb-2.5 sm:px-4.5">
        {showStack ? (
          <span className="min-w-0 flex-1 truncate text-[12px] text-ink3">
            <span className="font-[620] text-ink2">
              {activeSession?.title ?? "Terminal"}
            </span>
            {"  ·  "}
            {sessions.length} terminals
          </span>
        ) : (
        <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto">
          {sessions.map((session) => {
            const on = session.id === activeId;
            return (
              <div
                key={session.id}
                onPointerDown={(event) =>
                  beginTerminalDrag(event, placement, session.title)
                }
                title="Drag to move the terminal between the panel and the editor area"
                className="group flex flex-none cursor-grab items-center gap-1.5 rounded-full py-1 pr-1 pl-3 transition-all duration-200 active:cursor-grabbing"
                style={{
                  background: on ? "var(--accent-soft)" : "var(--glass-soft)",
                  boxShadow: on
                    ? "inset 0 0 0 1px var(--line-strong), var(--shadow-lift)"
                    : "inset 0 0 0 1px var(--line)",
                  opacity: session.exited && !on ? 0.55 : 1,
                }}
              >
                <button
                  type="button"
                  onClick={() => setActiveId(session.id)}
                  className="flex items-center gap-1.5"
                  title={session.cwd ?? undefined}
                >
                  {sessionMark(session)}
                  <span
                    className="text-[12px] whitespace-nowrap"
                    style={{
                      color: on ? "var(--ink)" : "var(--ink-2)",
                      fontWeight: on ? 620 : 500,
                    }}
                  >
                    {session.title}
                    {session.exited ? " · exited" : ""}
                  </span>
                </button>
                <button
                  type="button"
                  data-no-terminal-drag
                  aria-label={`Close ${session.title}`}
                  title="Close this session"
                  onClick={() => closeSession(session.id)}
                  className="flex h-5 w-5 flex-none items-center justify-center rounded-full text-ink3 transition-colors hover:bg-glass-hover hover:text-ink"
                >
                  <X size={11.5} className="opacity-70" />
                </button>
              </div>
            );
          })}
          <button
            type="button"
            className="icon-btn flex-none border border-line bg-glass-soft !h-7 !w-7"
            title="New terminal"
            onClick={() => void createSession("shell", root)}
          >
            <Plus size={14} />
          </button>
        </div>
        )}

        {detected && (
          <button
            type="button"
            onClick={() => {
              onOpenBrowser(detected);
              setDetected(null);
            }}
            className="anim-settle flex flex-none items-center gap-2 rounded-full py-1.5 pr-3.5 pl-3 text-[12px] font-[600] transition-transform duration-150 hover:-translate-y-px"
            style={{
              background: "var(--accent-soft)",
              color: "var(--ink)",
              boxShadow: "inset 0 0 0 1px var(--line-strong), var(--shadow-lift)",
            }}
            title={`Open ${detected} in Velora's browser`}
          >
            <Globe size={13} className="text-accent" />
            <span className="max-w-[120px] truncate sm:max-w-[210px]">
              {detected.replace(/^https?:\/\//, "")}
            </span>
            <ExternalLink size={11.5} className="text-ink3" />
          </button>
        )}

        <button
          type="button"
          className="flex flex-none items-center gap-1.5 rounded-full border border-line bg-glass-soft px-3 py-1.5 text-[12px] font-[580] text-ink2 transition-colors hover:bg-glass-hover hover:text-ink"
          title={
            placement === "editor"
              ? "Move the terminal back to the bottom panel - sessions keep running"
              : "Move the terminal into the editor area - sessions keep running"
          }
          onClick={onMove}
        >
          {placement === "editor" ? (
            <PanelBottom size={13} className="text-accent" />
          ) : (
            <PanelTop size={13} className="text-accent" />
          )}
          <span className="hidden whitespace-nowrap min-[1100px]:inline">
            {placement === "editor" ? "Move to panel" : "Move to editor"}
          </span>
        </button>
        <button
          type="button"
          className="icon-btn flex-none !h-7 !w-7"
          title={
            placement === "editor"
              ? "Hide the terminal - sessions keep running"
              : "Hide panel (Ctrl+J) - sessions keep running"
          }
          onClick={onHide}
        >
          <X size={14} />
        </button>
      </header>
      )}

      {placement === "panel" && detected && (
        <button
          type="button"
          onClick={() => {
            onOpenBrowser(detected);
            setDetected(null);
          }}
          className="anim-settle absolute top-2 right-4 z-10 flex items-center gap-2 rounded-full py-1.5 pr-3.5 pl-3 text-[12px] font-[600]"
          style={{
            background: "var(--accent-soft)",
            color: "var(--ink)",
            boxShadow: "inset 0 0 0 1px var(--line-strong), var(--shadow-lift)",
          }}
          title={`Open ${detected} in Velora's browser`}
        >
          <Globe size={13} className="text-accent" />
          <span className="max-w-[160px] truncate">
            {detected.replace(/^https?:\/\//, "")}
          </span>
          <ExternalLink size={11.5} className="text-ink3" />
        </button>
      )}

      <div
        className={
          placement === "editor"
            ? "mx-4 mb-4 flex min-h-0 flex-1 gap-2.5"
            : "mx-3 mt-2.5 mb-3 flex min-h-0 flex-1 gap-2.5"
        }
      >
      <div
        ref={bodyRef}
        data-terminal-surface
        className={
          placement === "editor"
            ? "relative min-h-0 min-w-0 flex-1 overflow-hidden rounded-[28px] border border-line-strong"
            : "relative min-h-0 min-w-0 flex-1 overflow-hidden rounded-[24px] border border-line-strong"
        }
        style={{
          background: "var(--terminal-surface)",
          boxShadow:
            "inset 0 1px 0 rgba(255, 255, 255, 0.08), inset 0 0 0 1px rgba(0, 0, 0, 0.12)",
        }}
      >
        {sessions.length === 0 && (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center">
            <p className="font-display text-[17px] text-ink2 italic">
              {problem ? "The shell didn't start." : "No sessions right now."}
            </p>
            {problem && (
              <p className="max-w-[440px] text-[12px] leading-relaxed text-ink3">{problem}</p>
            )}
            <button
              type="button"
              className="btn-quiet !px-4 !py-2 !text-[12.5px]"
              onClick={() => void createSession("shell", root)}
            >
              <Plus size={13.5} /> New terminal
            </button>
          </div>
        )}
        {sessions.map((session) => (
          <div
            key={session.id}
            ref={(node) => {
              if (node) mountSession(session.id, node);
            }}
            className="velora-terminal absolute"
            style={{
              top: 10,
              left: 14,
              right: 6,
              bottom: 8,
              display: session.id === activeId ? undefined : "none",
            }}
          />
        ))}
      </div>

      {showStack && (
        <aside
          aria-label="Terminals"
          className="flex max-w-[34%] min-w-[128px] flex-none basis-[172px] flex-col gap-1 overflow-hidden rounded-[24px] border border-line bg-glass-soft p-2"
        >
          <div className="flex flex-none items-center gap-2 px-1.5 pt-0.5 pb-1">
            <span className="min-w-0 flex-1 truncate text-[10.5px] font-[650] tracking-[0.08em] text-ink3 uppercase">
              Terminals
            </span>
            <button
              type="button"
              className="icon-btn flex-none border border-line bg-glass-soft !h-6.5 !w-6.5"
              title="New terminal"
              aria-label="New terminal"
              onClick={() => void createSession("shell", root)}
            >
              <Plus size={13} />
            </button>
          </div>
          <div className="soft-scroll flex min-h-0 flex-col gap-1 overflow-y-auto">
            {sessions.map((session) => {
              const on = session.id === activeId;
              return (
                <div
                  key={session.id}
                  onPointerDown={(event) =>
                    beginTerminalDrag(event, placement, session.title)
                  }
                  className="group flex flex-none cursor-grab items-center gap-1 rounded-2xl py-1 pr-1 pl-2.5 transition-colors active:cursor-grabbing"
                  style={{
                    background: on ? "var(--accent-soft)" : "transparent",
                    boxShadow: on
                      ? "inset 0 0 0 1px var(--line-strong), var(--shadow-lift)"
                      : undefined,
                    opacity: session.exited && !on ? 0.55 : 1,
                  }}
                >
                  <button
                    type="button"
                    aria-current={on || undefined}
                    onClick={() => setActiveId(session.id)}
                    className="flex min-w-0 flex-1 items-center gap-2 py-1 text-left"
                    title={session.cwd ?? session.title}
                  >
                    {sessionMark(session)}
                    <span
                      className="min-w-0 flex-1 truncate text-[12px]"
                      style={{
                        color: on ? "var(--ink)" : "var(--ink-2)",
                        fontWeight: on ? 620 : 500,
                      }}
                    >
                      {session.title}
                      {session.exited ? " · exited" : ""}
                    </span>
                  </button>
                  <button
                    type="button"
                    data-no-terminal-drag
                  aria-label={`Close ${session.title}`}
                    title="Close this session"
                    onClick={() => {
                      const wasActive = session.id === activeId;
                      closeSession(session.id);
                      // Closing a background row should not steal the
                      // keyboard from the shell that stays on screen.
                      if (!wasActive) {
                        requestAnimationFrame(() =>
                          instances.current.get(activeRef.current ?? "")?.term.focus(),
                        );
                      }
                    }}
                    className="flex h-6 w-6 flex-none items-center justify-center rounded-full text-ink3 opacity-60 transition-all hover:bg-glass-hover hover:text-ink hover:opacity-100"
                  >
                    <X size={12} />
                  </button>
                </div>
              );
            })}
          </div>
        </aside>
      )}
      </div>
    </section>
  );
}

/**
 * Velora's ANSI palettes. A terminal's colours are information - errors
 * red, paths blue - so these keep every hue honest and only tune them to
 * sit on the sheet the way the editor's syntax colours do.
 */
function terminalTheme(settings: Settings) {
  const accent = `#${ACCENT_HEX[settings.accent][settings.theme]}`;
  if (settings.theme === "dark") {
    return {
      background: "#262626",
      foreground: "#f0f0f0",
      cursor: accent,
      cursorAccent: "#262626",
      selectionBackground: `${accent}40`,
      selectionInactiveBackground: `${accent}26`,
      black: "#3a3a3a",
      red: "#f09090",
      green: "#a8dcb8",
      yellow: "#f0c98a",
      blue: "#a8c8ff",
      magenta: "#b8a6ff",
      cyan: "#8fd4d9",
      white: "#d8d4ea",
      brightBlack: "#6f6b8c",
      brightRed: "#f0a8a0",
      brightGreen: "#bde8c8",
      brightYellow: "#f4dcb0",
      brightBlue: "#c0d4ff",
      brightMagenta: "#cdbfff",
      brightCyan: "#a8e4e8",
      brightWhite: "#f2f1f8",
    };
  }
  return {
    background: "#e9e9e9",
    foreground: "#262626",
    cursor: accent,
    cursorAccent: "#e9e9e9",
    selectionBackground: `${accent}33`,
    selectionInactiveBackground: `${accent}1f`,
    black: "#3a3750",
    red: "#c0392b",
    green: "#1e7a4a",
    yellow: "#a86a10",
    blue: "#2456b8",
    magenta: "#6a4fd0",
    cyan: "#0e7490",
    white: "#c9c4d8",
    brightBlack: "#8a84a3",
    brightRed: "#d05040",
    brightGreen: "#26915c",
    brightYellow: "#c07e18",
    brightBlue: "#3468cc",
    brightMagenta: "#7c62dc",
    brightCyan: "#1488a8",
    brightWhite: "#ece9e2",
  };
}
