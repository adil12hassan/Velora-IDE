import { useEffect, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ExternalLink,
  GitBranch,
  GitCommitHorizontal,
  LoaderCircle,
  Minus,
  Plus,
  RefreshCw,
  Undo2,
  X,
} from "lucide-react";
import {
  describeError,
  gitBranchCreate,
  gitBranchSwitch,
  gitCommit,
  gitDiscard,
  gitInit,
  gitPull,
  gitPush,
  gitStage,
  gitUnstage,
} from "../lib/core";
import { baseName, dotColour } from "../lib/files";
import type { GitEntry, GitStatus, LogKind } from "../lib/types";
import type { ConfirmState } from "./Overlays";

interface GitPanelProps {
  root: string;
  status: GitStatus | null;
  loading: boolean;
  onRefresh: () => void;
  /** Re-read git after an action; `treeToo` when files may have changed. */
  onAfterAction: (treeToo: boolean) => Promise<void>;
  onDiff: (path: string, staged: boolean, deleted: boolean) => void;
  onOpenRelative: (relativePath: string) => void;
  onLog: (kind: LogKind, message: string) => void;
  onConfirm: (confirm: ConfirmState) => void;
}

const LABELS: Record<string, { label: string; colour: string }> = {
  M: { label: "Modified", colour: "var(--amber)" },
  A: { label: "Added", colour: "var(--jade)" },
  D: { label: "Deleted", colour: "var(--rose)" },
  R: { label: "Renamed", colour: "var(--accent)" },
  C: { label: "Copied", colour: "var(--accent)" },
  T: { label: "Type changed", colour: "var(--amber)" },
  U: { label: "Conflict", colour: "var(--rose)" },
  "?": { label: "New", colour: "var(--jade)" },
};

function isConflict(entry: GitEntry): boolean {
  return (
    entry.indexStatus === "U" ||
    entry.worktreeStatus === "U" ||
    entry.status === "AA" ||
    entry.status === "DD"
  );
}

/**
 * Git that acts, through your own git.
 *
 * Every button here runs the system git in the Rust core and shows what
 * git actually said — success in a quiet line, failure in git's own
 * words, never paraphrased into something vaguer. Credentials stay
 * git's business: pull and push use whatever your terminal already
 * trusts, and Velora would rather show you git asking than pretend.
 */
export function GitPanel({
  root,
  status,
  loading,
  onRefresh,
  onAfterAction,
  onDiff,
  onOpenRelative,
  onLog,
  onConfirm,
}: GitPanelProps) {
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [note, setNote] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [branchesOpen, setBranchesOpen] = useState(false);
  const [newBranch, setNewBranch] = useState("");

  useEffect(() => {
    setMessage("");
    setNote(null);
    setBranchesOpen(false);
  }, [root]);

  const act = async (
    key: string,
    run: () => Promise<{ output: string }>,
    options: { treeToo?: boolean; done: string; quiet?: boolean },
  ): Promise<boolean> => {
    if (busy) return false;
    setBusy(key);
    try {
      const { output } = await run();
      const trimmed = output.trim();
      onLog("success", trimmed ? `${options.done}\n${trimmed}` : options.done);
      if (!options.quiet) {
        setNote({ kind: "success", text: trimmed || options.done });
      } else if (note?.kind === "error") {
        setNote(null);
      }
      await onAfterAction(Boolean(options.treeToo));
      return true;
    } catch (cause) {
      const text = describeError(cause);
      onLog("error", `Git: ${text}`);
      setNote({ kind: "error", text });
      await onAfterAction(Boolean(options.treeToo));
      return false;
    } finally {
      setBusy(null);
    }
  };

  if (loading && !status) {
    return (
      <p className="flex items-center gap-2 px-5 py-10 text-[12.5px] text-ink3">
        <LoaderCircle size={15} className="animate-spin text-accent" />
        Asking git where things stand…
      </p>
    );
  }

  if (!status || !status.isRepository) {
    return (
      <div className="px-5 py-10 text-center">
        <GitBranch size={22} className="mx-auto text-ink3" />
        <p className="font-display mt-4 text-[17px] text-ink2 italic">
          No repository here.
        </p>
        <p className="mx-auto mt-2 max-w-[240px] text-[12px] leading-relaxed text-ink3">
          This folder isn't under git yet. Velora can start one with your
          own git — nothing is committed until you say so.
        </p>
        {note && <NoteBox note={note} onDismiss={() => setNote(null)} />}
        <div className="mt-5 flex flex-col items-center gap-2">
          <button
            type="button"
            className="btn-primary !px-5 !py-2.5 !text-[12.5px]"
            disabled={busy !== null}
            onClick={() =>
              void act("init", () => gitInit(root), {
                treeToo: true,
                done: "Repository initialized.",
              })
            }
          >
            {busy === "init" ? (
              <LoaderCircle size={13.5} className="animate-spin" />
            ) : (
              <GitBranch size={13.5} />
            )}
            Initialize repository
          </button>
          <button type="button" className="btn-quiet !px-4 !py-2 !text-[12.5px]" onClick={onRefresh}>
            <RefreshCw size={13} /> Check again
          </button>
        </div>
      </div>
    );
  }

  const conflicts = status.entries.filter(isConflict);
  const staged = status.entries.filter(
    (entry) => !isConflict(entry) && entry.indexStatus !== " " && entry.indexStatus !== "?",
  );
  const changes = status.entries.filter(
    (entry) => !isConflict(entry) && entry.worktreeStatus !== " ",
  );
  const canCommit = staged.length > 0 && message.trim().length > 0 && !busy;

  const commit = async () => {
    if (!canCommit) return;
    const ok = await act("commit", () => gitCommit(root, message.trim()), {
      done: `Committed: ${message.trim().split("\n")[0]}`,
    });
    if (ok) setMessage("");
  };

  const discard = (entry: GitEntry) => {
    const untracked = entry.status === "??";
    onConfirm({
      title: untracked ? `Delete ${baseName(entry.path)}?` : `Discard changes to ${baseName(entry.path)}?`,
      body: untracked
        ? "Git isn't tracking this file yet, so discarding it means deleting it from disk. There is no copy in history to bring back."
        : "The file goes back to the way it was at the last commit — staged and unstaged changes both. Git can't undo this, and neither can Velora.",
      primaryLabel: untracked ? "Delete the file" : "Discard changes",
      danger: true,
      onPrimary: async () => {
        await act(`discard:${entry.path}`, () => gitDiscard(root, entry.path), {
          treeToo: true,
          done: untracked ? `Deleted ${entry.path}.` : `Discarded changes to ${entry.path}.`,
          quiet: true,
        });
      },
    });
  };

  const row = (entry: GitEntry, section: "conflict" | "staged" | "changes") => {
    const code =
      section === "staged"
        ? entry.indexStatus
        : entry.status === "??"
          ? "?"
          : entry.worktreeStatus !== " "
            ? entry.worktreeStatus
            : entry.indexStatus;
    const described = LABELS[code] ?? { label: "Changed", colour: "var(--amber)" };
    const deleted = entry.worktreeStatus === "D";
    const rowBusy = busy?.endsWith(`:${entry.path}`);
    return (
      <div
        key={`${section}:${entry.path}`}
        className="group flex items-center gap-2 rounded-xl px-2.5 py-[5px] transition-colors duration-150 hover:bg-glass-hover"
      >
        <button
          type="button"
          onClick={() => onDiff(entry.path, section === "staged", entry.worktreeStatus === "D")}
          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
          title={
            entry.originalPath
              ? `${entry.originalPath} → ${entry.path}\nClick for the diff`
              : `${entry.path}\nClick for the diff`
          }
        >
          <span
            aria-hidden
            className="h-[7px] w-[7px] flex-none rounded-full"
            style={{ background: dotColour(baseName(entry.path)) }}
          />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[12.5px] font-[540] text-ink">
              {baseName(entry.path)}
            </span>
            <span className="block truncate text-[10.5px] text-ink3">
              {entry.originalPath ? `${entry.originalPath} → ${entry.path}` : entry.path}
            </span>
          </span>
        </button>
        <span
          className="flex-none rounded-full px-2 py-0.5 text-[10px] font-semibold group-hover:hidden"
          style={{ color: described.colour, background: "var(--glass-soft)" }}
        >
          {described.label}
        </span>
        <span className="hidden flex-none items-center gap-0.5 group-hover:flex">
          {rowBusy ? (
            <LoaderCircle size={13} className="animate-spin text-accent" />
          ) : (
            <>
              {!deleted && (
                <button
                  type="button"
                  className="icon-btn !h-6.5 !w-6.5"
                  title="Open the file"
                  onClick={() => onOpenRelative(entry.path)}
                >
                  <ExternalLink size={12.5} />
                </button>
              )}
              {section !== "staged" && (
                <button
                  type="button"
                  className="icon-btn !h-6.5 !w-6.5"
                  title={entry.status === "??" ? "Delete this untracked file" : "Discard changes"}
                  disabled={busy !== null}
                  onClick={() => discard(entry)}
                >
                  <Undo2 size={13} />
                </button>
              )}
              {section === "staged" ? (
                <button
                  type="button"
                  className="icon-btn !h-6.5 !w-6.5"
                  title="Unstage"
                  disabled={busy !== null}
                  onClick={() =>
                    void act(`unstage:${entry.path}`, () => gitUnstage(root, [entry.path], false), {
                      done: `Unstaged ${entry.path}.`,
                      quiet: true,
                    })
                  }
                >
                  <Minus size={13.5} />
                </button>
              ) : (
                <button
                  type="button"
                  className="icon-btn !h-6.5 !w-6.5"
                  title="Stage"
                  disabled={busy !== null}
                  onClick={() =>
                    void act(`stage:${entry.path}`, () => gitStage(root, [entry.path], false), {
                      done: `Staged ${entry.path}.`,
                      quiet: true,
                    })
                  }
                >
                  <Plus size={13.5} />
                </button>
              )}
            </>
          )}
        </span>
      </div>
    );
  };

  const sectionHeader = (
    title: string,
    count: number,
    action?: { label: string; icon: React.ReactNode; key: string; run: () => void },
  ) => (
    <div className="flex items-center justify-between px-3 pt-1 pb-1.5">
      <p className="eyebrow">
        {title} · {count}
      </p>
      {action && (
        <button
          type="button"
          className="flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-[600] text-ink3 transition-colors hover:bg-glass-hover hover:text-ink"
          disabled={busy !== null}
          onClick={action.run}
          title={action.label}
        >
          {busy === action.key ? <LoaderCircle size={11} className="animate-spin" /> : action.icon}
          {action.label}
        </button>
      )}
    </div>
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="relative px-3.5 pb-3">
        <div className="rounded-3xl border border-line bg-glass-soft p-4">
          <div className="flex items-center gap-2.5">
            <span
              className="flex h-8 w-8 flex-none items-center justify-center rounded-full"
              style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
            >
              <GitBranch size={15} />
            </span>
            <button
              type="button"
              className="min-w-0 flex-1 text-left"
              onClick={() => setBranchesOpen((value) => !value)}
              title={`${status.branch ?? "Detached HEAD"} — switch or create a branch`}
            >
              <span className="flex items-center gap-1 text-[14px] font-[620] text-ink">
                <span className="truncate">{status.branch ?? "Detached HEAD"}</span>
                <ChevronDown
                  size={13}
                  className="flex-none text-ink3 transition-transform duration-200"
                  style={{ transform: branchesOpen ? "rotate(180deg)" : "none" }}
                />
              </span>
              <span className="block truncate text-[11.5px] text-ink3">
                {status.upstream
                  ? `tracks ${status.upstream}`
                  : "no upstream yet"}
                {status.entries.length > 0
                  ? ` · ${status.entries.length} changed`
                  : " · clean"}
              </span>
            </button>
            <button
              type="button"
              className="icon-btn"
              title="Refresh git status"
              onClick={onRefresh}
              disabled={loading}
            >
              <RefreshCw size={14} className={loading ? "animate-spin" : undefined} />
            </button>
          </div>

          <div className="mt-3 flex gap-2">
            <button
              type="button"
              className="btn-quiet flex-1 justify-center !px-3 !py-[7px] !text-[12px]"
              disabled={busy !== null || !status.upstream}
              title={status.upstream ? `Pull from ${status.upstream}` : "This branch has no upstream to pull from"}
              onClick={() =>
                void act("pull", () => gitPull(root), { treeToo: true, done: "Pulled." })
              }
              style={!status.upstream ? { opacity: 0.45 } : undefined}
            >
              {busy === "pull" ? <LoaderCircle size={13} className="animate-spin" /> : <ArrowDown size={13.5} />}
              Pull
              {status.behind > 0 && (
                <span className="rounded-full px-1.5 py-px text-[10px] font-bold" style={{ background: "var(--accent-soft)", color: "var(--accent)" }}>
                  {status.behind}
                </span>
              )}
            </button>
            <button
              type="button"
              className="btn-quiet flex-1 justify-center !px-3 !py-[7px] !text-[12px]"
              disabled={busy !== null}
              title={status.upstream ? `Push to ${status.upstream}` : "Push and set the upstream on origin"}
              onClick={() =>
                void act("push", () => gitPush(root), { done: "Pushed." })
              }
            >
              {busy === "push" ? <LoaderCircle size={13} className="animate-spin" /> : <ArrowUp size={13.5} />}
              Push
              {status.ahead > 0 && (
                <span className="rounded-full px-1.5 py-px text-[10px] font-bold" style={{ background: "var(--accent-soft)", color: "var(--accent)" }}>
                  {status.ahead}
                </span>
              )}
            </button>
          </div>
          {(status.ahead > 0 || status.behind > 0) && (
            <p className="mt-2 text-center text-[10.5px] text-ink3">
              {status.ahead > 0 && `${status.ahead} commit${status.ahead === 1 ? "" : "s"} to push`}
              {status.ahead > 0 && status.behind > 0 && " · "}
              {status.behind > 0 && `${status.behind} to pull`}
            </p>
          )}
        </div>

        {branchesOpen && (
          <BranchMenu
            status={status}
            busy={busy}
            newBranch={newBranch}
            onNewBranch={setNewBranch}
            onClose={() => setBranchesOpen(false)}
            onSwitch={(name) => {
              setBranchesOpen(false);
              void act("branch", () => gitBranchSwitch(root, name), {
                treeToo: true,
                done: `Switched to ${name}.`,
              });
            }}
            onCreate={() => {
              const name = newBranch.trim();
              if (!name) return;
              setBranchesOpen(false);
              void act("branch", () => gitBranchCreate(root, name), {
                treeToo: true,
                done: `Created and switched to ${name}.`,
              }).then((ok) => ok && setNewBranch(""));
            }}
          />
        )}
      </div>

      {note && (
        <div className="px-3.5 pb-3">
          <NoteBox note={note} onDismiss={() => setNote(null)} />
        </div>
      )}

      {/* Commit */}
      <div className="px-3.5 pb-3">
        <textarea
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
              event.preventDefault();
              void commit();
            }
            event.stopPropagation();
          }}
          rows={2}
          placeholder={
            staged.length > 0
              ? "What does this commit do?"
              : "Stage something, then say what it does"
          }
          aria-label="Commit message"
          className="field soft-scroll resize-none !rounded-2xl !px-3.5 !py-2.5 !text-[12.5px] leading-relaxed"
        />
        <button
          type="button"
          className="btn-primary mt-2 w-full justify-center !py-2.5 !text-[12.5px]"
          disabled={!canCommit}
          style={!canCommit ? { opacity: 0.45, pointerEvents: "none" } : undefined}
          title={
            staged.length === 0
              ? "Nothing is staged yet"
              : !message.trim()
                ? "A commit deserves a message"
                : "Commit the staged changes (Ctrl+Enter)"
          }
          onClick={() => void commit()}
        >
          {busy === "commit" ? (
            <LoaderCircle size={14} className="animate-spin" />
          ) : (
            <GitCommitHorizontal size={14.5} />
          )}
          Commit{staged.length > 0 ? ` ${staged.length} file${staged.length === 1 ? "" : "s"}` : ""}
        </button>
      </div>

      <div className="soft-scroll min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {status.entries.length === 0 ? (
          <div className="px-4 py-8 text-center">
            <p className="font-display text-[17px] text-ink2 italic">
              Everything is committed.
            </p>
            <p className="mt-2 text-[12px] text-ink3">
              A clean tree is a good place to stop for tea.
            </p>
          </div>
        ) : (
          <>
            {conflicts.length > 0 && (
              <div className="mb-3">
                {sectionHeader("Needs attention", conflicts.length)}
                {conflicts.map((entry) => row(entry, "conflict"))}
              </div>
            )}
            {staged.length > 0 && (
              <div className="mb-3">
                {sectionHeader("Staged", staged.length, {
                  label: "Unstage all",
                  icon: <Minus size={11.5} />,
                  key: "unstage-all",
                  run: () =>
                    void act("unstage-all", () => gitUnstage(root, [], true), {
                      done: "Unstaged everything.",
                      quiet: true,
                    }),
                })}
                {staged.map((entry) => row(entry, "staged"))}
              </div>
            )}
            {changes.length > 0 && (
              <div className="mb-3">
                {sectionHeader("Changes", changes.length, {
                  label: "Stage all",
                  icon: <Plus size={11.5} />,
                  key: "stage-all",
                  run: () =>
                    void act("stage-all", () => gitStage(root, [], true), {
                      done: "Staged everything.",
                      quiet: true,
                    }),
                })}
                {changes.map((entry) => row(entry, "changes"))}
              </div>
            )}
          </>
        )}

        <p className="mx-1.5 mt-2 rounded-2xl border border-dashed border-line px-4 py-3 text-[11.5px] leading-relaxed text-ink3">
          GitHub sign-in and pull requests are coming. Push and pull already
          work through the credentials your own git trusts.
        </p>
      </div>
    </div>
  );
}

/** Git's own words, kept where the action happened. */
function NoteBox({
  note,
  onDismiss,
}: {
  note: { kind: "success" | "error"; text: string };
  onDismiss: () => void;
}) {
  const colour = note.kind === "error" ? "var(--rose)" : "var(--jade)";
  return (
    <div
      className="anim-settle mt-3 flex items-start gap-2.5 rounded-2xl border border-line bg-glass-soft px-3.5 py-2.5 text-left"
      role={note.kind === "error" ? "alert" : "status"}
    >
      <span
        aria-hidden
        className="mt-[5px] h-[7px] w-[7px] flex-none rounded-full"
        style={{ background: colour, boxShadow: `0 0 8px ${colour}` }}
      />
      <pre className="soft-scroll max-h-[150px] min-w-0 flex-1 overflow-y-auto font-mono text-[11px] leading-relaxed break-words whitespace-pre-wrap text-ink2 select-text">
        {note.text}
      </pre>
      <button type="button" className="icon-btn flex-none !h-6 !w-6" title="Dismiss" onClick={onDismiss}>
        <X size={12} />
      </button>
    </div>
  );
}

function BranchMenu({
  status,
  busy,
  newBranch,
  onNewBranch,
  onClose,
  onSwitch,
  onCreate,
}: {
  status: GitStatus;
  busy: string | null;
  newBranch: string;
  onNewBranch: (value: string) => void;
  onClose: () => void;
  onSwitch: (name: string) => void;
  onCreate: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const away = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) onClose();
    };
    window.addEventListener("mousedown", away, true);
    return () => window.removeEventListener("mousedown", away, true);
  }, [onClose]);

  return (
    <div
      ref={ref}
      className="glass-menu anim-settle absolute inset-x-3.5 top-full z-30 -mt-1 rounded-[22px] p-1.5"
      role="menu"
      aria-label="Branches"
    >
      <p className="eyebrow px-3 pt-2.5 pb-1.5">Branches</p>
      <div className="soft-scroll max-h-[220px] overflow-y-auto">
        {status.branches.length === 0 && (
          <p className="px-3 py-2 text-[12px] text-ink3">
            No branches yet — the first commit makes one.
          </p>
        )}
        {status.branches.map((name) => {
          const current = name === status.branch;
          return (
            <button
              key={name}
              type="button"
              role="menuitem"
              disabled={current || busy !== null}
              onClick={() => onSwitch(name)}
              className="flex w-full items-center gap-2.5 rounded-[13px] px-3 py-[7px] text-left text-[12.5px] text-ink transition-colors duration-100 enabled:hover:bg-glass-hover"
            >
              <GitBranch size={13.5} className={current ? "text-accent" : "text-ink3"} />
              <span className="min-w-0 flex-1 truncate" style={{ fontWeight: current ? 640 : 500 }}>
                {name}
              </span>
              {current && <Check size={13.5} className="flex-none text-accent" />}
            </button>
          );
        })}
      </div>
      <div className="mx-3 my-1.5 h-px bg-line" />
      <div className="flex items-center gap-1.5 px-1.5 pb-1.5">
        <input
          value={newBranch}
          onChange={(event) => onNewBranch(event.target.value)}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === "Enter") onCreate();
            if (event.key === "Escape") onClose();
          }}
          placeholder="New branch name"
          aria-label="New branch name"
          className="field min-w-0 flex-1 !rounded-full !px-3.5 !py-[7px] !text-[12.5px]"
        />
        <button
          type="button"
          className="btn-primary flex-none !px-3.5 !py-[7px] !text-[12px]"
          disabled={!newBranch.trim() || busy !== null}
          style={!newBranch.trim() ? { opacity: 0.45, pointerEvents: "none" } : undefined}
          onClick={onCreate}
        >
          <Plus size={13} /> Create
        </button>
      </div>
    </div>
  );
}
