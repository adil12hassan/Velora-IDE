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
  authDeviceCancel,
  authDevicePoll,
  authDeviceStart,
  authSignOut,
  authState,
  describeError,
  gitIdentity,
  gitIdentitySetLocal,
  gitBranchCreate,
  gitBranchDelete,
  gitBranchSwitch,
  gitFetch,
  gitGithubUrl,
  gitLog,
  gitMerge,
  gitOperation,
  gitPushForce,
  gitRebase,
  gitRemoteAdd,
  gitRemoteRemove,
  gitStash,
  openExternalUrl,
  gitCommit,
  gitDiscard,
  gitInit,
  gitPull,
  gitPush,
  gitStage,
  gitUnstage,
} from "../lib/core";
import { baseName, dotColour } from "../lib/files";
import type { AuthState, DeviceStart, GitCommitInfo, GitEntry, GitIdentity, GitStatus, LogKind } from "../lib/types";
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
 * git actually said - success in a quiet line, failure in git's own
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
  const [integrateBranch, setIntegrateBranch] = useState("");
  const [history, setHistory] = useState<GitCommitInfo[]>([]);
  const [remoteName, setRemoteName] = useState("origin");
  const [remoteUrl, setRemoteUrl] = useState("");
  const [githubUrl, setGithubUrl] = useState<string | null>(null);
  const [auth, setAuth] = useState<AuthState | null>(null);
  const [device, setDevice] = useState<DeviceStart | null>(null);
  const [identity, setIdentity] = useState<GitIdentity | null>(null);

  const [authError, setAuthError] = useState<string | null>(null);
  const refreshAuth = () => {
    void authState()
      .then((state) => { setAuth(state); setAuthError(null); })
      .catch((cause: unknown) => {
        // Never leave the card on "Checking…" forever: show the
        // signed-out card with the real error and a way to retry.
        setAuth((current) => current ?? { configured: true, signedIn: false, profile: null, source: null, ghAvailable: false, note: null });
        setAuthError(describeError(cause));
      });
  };
  useEffect(refreshAuth, []);

  useEffect(() => {
    if (!status?.isRepository) { setIdentity(null); return; }
    let live = true;
    void gitIdentity(root).then((value) => { if (live) setIdentity(value); }).catch(() => undefined);
    return () => { live = false; };
  }, [root, status?.isRepository, status?.entries.length]);

  const signedIn = auth?.signedIn ?? false;

  const signInCancelled = useRef(false);
  const startSignIn = async () => {
    if (busy) return;
    signInCancelled.current = false;
    setBusy("sign-in");
    try {
      const started = await authDeviceStart();
      setDevice(started);
      await openExternalUrl(started.verificationUri).catch(() => undefined);
      let interval = started.interval;
      const deadline = Date.now() + started.expiresIn * 1000;
      for (;;) {
        if (signInCancelled.current) break;
        if (Date.now() > deadline) {
          setDevice(null);
          setNote({ kind: "error", text: "That sign-in code expired before it was approved. Start again and enter the new code within 15 minutes." });
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, interval * 1000));
        if (signInCancelled.current) break;
        const poll = await authDevicePoll();
        interval = poll.interval;
        if (poll.status === "authorized") {
          setDevice(null);
          setAuth(await authState());
          onLog("success", `Signed in to GitHub as ${poll.profile?.login ?? "you"}.`);
          break;
        }
        if (poll.status === "expired") {
          setDevice(null);
          setNote({ kind: "error", text: "That sign-in code expired before it was approved. Start again and enter the new code within 15 minutes." });
          break;
        }
        if (poll.status === "denied") {
          setDevice(null);
          setNote({ kind: "error", text: "GitHub sign-in was declined on GitHub's page. Nothing was saved." });
          break;
        }
      }
    } catch (cause) {
      setDevice(null);
      const text = describeError(cause);
      onLog("error", `GitHub sign-in: ${text}`);
      setNote({ kind: "error", text });
    } finally {
      setBusy(null);
    }
  };

  const cancelSignIn = () => {
    signInCancelled.current = true;
    void authDeviceCancel().catch(() => undefined);
    setDevice(null);
    setBusy(null);
  };

  const signOut = async () => {
    try {
      setAuth(await authSignOut());
      onLog("success", "Signed out of GitHub in Velora. The saved token was deleted from the credential store.");
    } catch (cause) {
      setNote({ kind: "error", text: describeError(cause) });
    }
  };

  useEffect(() => {
    if (!status?.isRepository) { setHistory([]); setGithubUrl(null); return; }
    let live = true;
    void gitLog(root, 20).then((items) => { if (live) setHistory(items); }).catch(() => undefined);
    void gitGithubUrl(root, null).then((url) => { if (live) setGithubUrl(url); }).catch(() => undefined);
    return () => { live = false; };
  }, [root, status?.isRepository, status?.entries.length, status?.branch]);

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
      <div className="soft-scroll h-full min-h-0 overflow-x-hidden overflow-y-auto overscroll-contain px-5 py-10 text-center">
        <GitBranch size={22} className="mx-auto text-ink3" />
        <p className="font-display mt-4 text-[17px] text-ink2 italic">
          No repository here.
        </p>
        <p className="mx-auto mt-2 max-w-[240px] text-[12px] leading-relaxed text-ink3">
          This folder isn't under git yet. Velora can start one with your
          own git - nothing is committed until you say so.
        </p>
        {note && <NoteBox note={note} onDismiss={() => setNote(null)} />}
        <div className="mx-auto mt-5 max-w-[300px] text-left">
          <AuthCard auth={auth} device={device} busy={busy} onSignIn={() => void startSignIn()} onCancel={cancelSignIn} onSignOut={() => void signOut()} authError={authError} onRetryAuth={refreshAuth} />
        </div>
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
  const canCommit = signedIn && staged.length > 0 && message.trim().length > 0 && !busy;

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
        : "The file goes back to the way it was at the last commit - staged and unstaged changes both. Git can't undo this, and neither can Velora.",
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

  /* One scroll container for the whole panel. The auth card, branch
     card and commit box used to sit fixed above the only scroll area,
     so the wheel did nothing over most of the panel and at short
     window heights the scroll area was squeezed to nothing - the
     section felt scroll-locked. Now everything scrolls together. */
  return (
    <div className="soft-scroll h-full min-h-0 overflow-x-hidden overflow-y-auto overscroll-contain">
      <div className="relative px-3.5 pb-3">
        <AuthCard auth={auth} device={device} busy={busy} onSignIn={() => void startSignIn()} onCancel={cancelSignIn} onSignOut={() => void signOut()} authError={authError} onRetryAuth={refreshAuth} />
        <div className="mt-2.5 rounded-3xl border border-line bg-glass-soft p-4">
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
              title={`${status.branch ?? "Detached HEAD"} - switch or create a branch`}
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
              disabled={busy !== null || !signedIn || !status.upstream}
              title={!signedIn ? "Sign in to GitHub before pulling" : status.upstream ? `Pull from ${status.upstream}` : "This branch has no upstream to pull from"}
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
              disabled={busy !== null || !signedIn}
              title={!signedIn ? "Sign in to GitHub before pushing" : status.upstream ? `Push to ${status.upstream}` : "Push and set the upstream on origin"}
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
          <div className="mt-2 grid grid-cols-2 gap-2">
            <button type="button" className="btn-quiet min-w-0 justify-center whitespace-nowrap !px-3 !py-[6px] !text-[11.5px]" disabled={busy !== null || !signedIn || status.remotes.length === 0}
              title="Fetch every remote without changing your files"
              onClick={() => void act("fetch", () => gitFetch(root), { done: "Fetched." })}>
              {busy === "fetch" ? <LoaderCircle size={12.5} className="animate-spin" /> : <RefreshCw size={12.5} />} Fetch
            </button>
            {githubUrl && (
              <button type="button" className="btn-quiet min-w-0 justify-center whitespace-nowrap !px-3 !py-[6px] !text-[11.5px]"
                title="Open this repository on GitHub"
                onClick={() => void openExternalUrl(githubUrl).catch((cause: unknown) => onLog("error", describeError(cause)))}>
                <ExternalLink size={12.5} /> GitHub
              </button>
            )}
            <button type="button" className="btn-quiet col-span-2 min-w-0 justify-center whitespace-nowrap !px-3 !py-[6px] !text-[11.5px]" style={{ color: "var(--danger, #e5484d)", borderColor: "color-mix(in srgb, var(--danger, #e5484d) 35%, transparent)" }} disabled={busy !== null || !signedIn || !status.upstream}
              title={!signedIn ? "Sign in to GitHub before force-pushing" : "Force-push with a lease - refuses if the remote moved since your last fetch"}
              onClick={() => onConfirm({
                title: "Force-push this branch?",
                body: "This rewrites the remote branch to match yours. Velora uses --force-with-lease, so git refuses if somebody else pushed since your last fetch - but commits only on the remote will still be lost. Fetch first if you are not sure.",
                primaryLabel: "Force-push with lease", danger: true,
                onPrimary: async () => { await act("force-push", () => gitPushForce(root), { done: "Force-pushed (with lease)." }); },
              })}>
              Force-push…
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
            onDelete={(name) => {
              setBranchesOpen(false);
              onConfirm({
                title: `Delete branch ${name}?`,
                body: "Git refuses to delete a branch with unmerged commits unless forced. Velora asks git the safe way first; if it refuses, its message will say why.",
                primaryLabel: "Delete branch", danger: true,
                onPrimary: async () => { await act("branch-delete", () => gitBranchDelete(root, name, false), { done: `Deleted branch ${name}.` }); },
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
            !signedIn
              ? "Sign in to GitHub before committing"
              : staged.length === 0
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

      <div className="px-2 pb-3">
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

        {status.operation && (
          <div className="mx-1.5 mt-2 rounded-2xl border border-line bg-glass-soft px-4 py-3">
            <p className="text-[12px] font-[620] text-ink">
              A {status.operation} is paused{conflicts.length > 0 ? ` on ${conflicts.length} conflicted file${conflicts.length === 1 ? "" : "s"}` : ""}.
            </p>
            <p className="mt-1 text-[11.5px] leading-relaxed text-ink3">
              Open each conflicted file, fix it, stage it, then continue. Abort returns everything to how it was before the {status.operation} started.
            </p>
            <div className="mt-2.5 flex gap-2">
              <button type="button" className="btn-primary flex-1 justify-center !py-2 !text-[12px]" disabled={busy !== null || !signedIn} title={!signedIn ? "Sign in to GitHub before continuing" : undefined}
                onClick={() => void act("op-continue", () => gitOperation(root, "continue"), { treeToo: true, done: `Continued the ${status.operation}.` })}>
                Continue
              </button>
              <button type="button" className="btn-quiet flex-1 justify-center !py-2 !text-[12px]" disabled={busy !== null}
                onClick={() => onConfirm({
                  title: `Abort the ${status.operation}?`,
                  body: "Git restores the branch to how it was before this operation started. Conflict fixes you have not committed are lost.",
                  primaryLabel: `Abort ${status.operation}`, danger: true,
                  onPrimary: async () => { await act("op-abort", () => gitOperation(root, "abort"), { treeToo: true, done: `Aborted the ${status.operation}.` }); },
                })}>
                Abort…
              </button>
            </div>
          </div>
        )}

        {!status.operation && status.branches.filter((b) => b !== status.branch).length > 0 && (
          <div className="mx-1.5 mt-2 rounded-2xl border border-line bg-glass-soft px-4 py-3">
            <p className="eyebrow">Bring in another branch</p>
            <select aria-label="Branch to merge or rebase" value={integrateBranch}
              onChange={(event) => setIntegrateBranch(event.target.value)}
              className="field mt-2 w-full !rounded-full !px-3.5 !py-[7px] !text-[12.5px]">
              <option value="">Choose a branch…</option>
              {status.branches.filter((b) => b !== status.branch).map((b) => <option key={b} value={b}>{b}</option>)}
            </select>
            <div className="mt-2 flex gap-2">
              <button type="button" className="btn-quiet min-w-0 flex-1 justify-center !px-2 !py-2 !text-[12px]" disabled={busy !== null || !signedIn || !integrateBranch} title={!signedIn ? "Sign in to GitHub before merging" : undefined}
                onClick={() => void act("merge", () => gitMerge(root, integrateBranch), { treeToo: true, done: `Merged ${integrateBranch}.` })}>
                Merge into {status.branch ?? "HEAD"}
              </button>
              <button type="button" className="btn-quiet min-w-0 flex-1 justify-center !px-2 !py-2 !text-[12px]" disabled={busy !== null || !signedIn || !integrateBranch} title={!signedIn ? "Sign in to GitHub before rebasing" : undefined}
                onClick={() => onConfirm({
                  title: `Rebase onto ${integrateBranch}?`,
                  body: "Rebase rewrites this branch's commits on top of the other branch. It is the right tool before merging your own work, and the wrong one for a branch other people have pulled.",
                  primaryLabel: "Rebase",
                  onPrimary: async () => { await act("rebase", () => gitRebase(root, integrateBranch), { treeToo: true, done: `Rebased onto ${integrateBranch}.` }); },
                })}>
                Rebase onto it…
              </button>
            </div>
          </div>
        )}

        <div className="mx-1.5 mt-2 rounded-2xl border border-line bg-glass-soft px-4 py-3">
          <p className="eyebrow">Stash</p>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <button type="button" className="btn-quiet min-w-0 justify-center whitespace-nowrap !px-2 !py-2 !text-[12px]" disabled={busy !== null || status.entries.length === 0}
              title="Set all changes, including untracked files, aside"
              onClick={() => void act("stash", () => gitStash(root, "push", message.trim()), { treeToo: true, done: "Stashed your changes." })}>
              Stash changes
            </button>
            <button type="button" className="btn-quiet min-w-0 justify-center whitespace-nowrap !px-2 !py-2 !text-[12px]" disabled={busy !== null}
              title="Bring back the most recent stash"
              onClick={() => void act("stash-pop", () => gitStash(root, "pop"), { treeToo: true, done: "Popped the latest stash." })}>
              Pop latest
            </button>
            <button type="button" className="btn-quiet col-span-2 min-w-0 justify-center whitespace-nowrap !py-2 !text-[12px]" disabled={busy !== null}
              onClick={() => void act("stash-list", () => gitStash(root, "list"), { done: "Stash list." })}>
              List
            </button>
          </div>
        </div>

        <div className="mx-1.5 mt-2 rounded-2xl border border-line bg-glass-soft px-4 py-3">
          <p className="eyebrow">Remotes</p>
          {status.remotes.length === 0 && <p className="mt-1.5 text-[11.5px] text-ink3">No remotes yet. Add origin to push to GitHub.</p>}
          {status.remotes.map((remote) => (
            <div key={remote.name} className="mt-1.5 flex items-center gap-2 text-[11.5px]">
              <span className="font-[620] text-ink">{remote.name}</span>
              <span className="min-w-0 flex-1 truncate text-ink3" title={remote.url}>{remote.url}</span>
              <button type="button" className="icon-btn flex-none !h-6 !w-6" title={!signedIn ? "Sign in to GitHub before changing remotes" : `Remove remote ${remote.name}`} disabled={busy !== null || !signedIn}
                onClick={() => onConfirm({
                  title: `Remove remote ${remote.name}?`,
                  body: "This only forgets the address locally. Nothing on the server is touched.",
                  primaryLabel: "Remove remote", danger: true,
                  onPrimary: async () => { await act("remote-remove", () => gitRemoteRemove(root, remote.name), { done: `Removed remote ${remote.name}.` }); },
                })}>
                <X size={12} />
              </button>
            </div>
          ))}
          {/* .field is unlayered CSS with width:100%, so the name input
              needs !w- to actually be 72px; without it the row overflowed
              the card and pushed the URL field and Add button off-edge. */}
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            <input aria-label="Remote name" value={remoteName} onChange={(e) => setRemoteName(e.target.value)}
              onKeyDown={(e) => e.stopPropagation()} className="field !w-[72px] flex-none !rounded-full !px-3 !py-[6px] !text-[12px]" />
            <input aria-label="Remote URL" value={remoteUrl} onChange={(e) => setRemoteUrl(e.target.value)}
              onKeyDown={(e) => e.stopPropagation()} placeholder="https://github.com/you/repo.git"
              className="field min-w-[90px] flex-1 !rounded-full !px-3.5 !py-[6px] !text-[12px]" />
            <button type="button" className="btn-primary flex-none !px-3.5 !py-[6px] !text-[12px]" disabled={busy !== null || !signedIn || !remoteUrl.trim()} title={!signedIn ? "Sign in to GitHub before changing remotes" : undefined}
              onClick={() => void act("remote-add", () => gitRemoteAdd(root, remoteName.trim(), remoteUrl.trim()), { done: `Added remote ${remoteName.trim()}.` }).then((ok) => ok && setRemoteUrl(""))}>
              Add
            </button>
          </div>
        </div>

        {history.length > 0 && (
          <div className="mx-1.5 mt-2 rounded-2xl border border-line bg-glass-soft px-4 py-3">
            <p className="eyebrow">History</p>
            <div className="mt-1.5">
              {history.map((commit) => (
                <div key={commit.hash} className="flex items-baseline gap-2 py-[3px] text-[11.5px]">
                  <span className="flex-none font-mono text-[10.5px] text-accent">{commit.shortHash}</span>
                  <span className="min-w-0 flex-1 truncate text-ink2" title={`${commit.subject} - ${commit.author}`}>{commit.subject}</span>
                  <span className="flex-none text-ink3 tabular-nums">{commit.date}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="mx-1.5 mt-2 rounded-2xl border border-line bg-glass-soft px-4 py-3">
          <p className="eyebrow">Commit identity</p>
          <p className="mt-1.5 text-[11.5px] leading-relaxed break-words text-ink3 [overflow-wrap:anywhere]">
            {identity?.name || identity?.email
              ? <>Commits here carry <span className="font-[620] text-ink">{identity.name ?? "no name"}</span>{identity.email ? <> &lt;<span className="[overflow-wrap:anywhere]">{identity.email}</span>&gt;</> : null}.</>
              : "Git has no name or email for this repository yet, so commits would fail or carry a placeholder."}
          </p>
          {auth?.profile && (
            <button type="button" className="btn-quiet mt-2 max-w-full justify-center text-center whitespace-normal !px-3.5 !py-[6px] !text-[11.5px]" disabled={busy !== null}
              title="Write your GitHub name and email into this repository's local git config only"
              onClick={() => {
                const profile = auth.profile;
                if (!profile) return;
                void act("identity", async () => {
                  const value = await gitIdentitySetLocal(root, profile.name ?? profile.login, profile.email ?? profile.noreplyEmail);
                  setIdentity(value);
                  return { output: "" };
                }, { done: "This repository now commits as your GitHub profile (local config only)." });
              }}>
              Use my GitHub profile for this repository
            </button>
          )}
        </div>

        <p className="mx-1.5 mt-2 rounded-2xl border border-dashed border-line px-4 py-3 text-[11.5px] leading-relaxed text-ink3">
          Pull requests and issues are coming, built on this sign-in. Push,
          pull and fetch travel through the credentials your own git trusts;
          Velora's token stays in the credential store and is never handed
          to git, where it could leak into a config or a log.
        </p>
      </div>
    </div>
  );
}

/**
 * GitHub sign-in, like VS Code's: required before committing or any
 * GitHub action, with the reason stated plainly and the button right
 * here. The code flow means the password never touches Velora.
 */
function AuthCard({
  auth,
  device,
  busy,
  onSignIn,
  onCancel,
  onSignOut,
  authError,
  onRetryAuth,
}: {
  auth: AuthState | null;
  device: DeviceStart | null;
  busy: string | null;
  onSignIn: () => void;
  onCancel: () => void;
  onSignOut: () => void;
  authError: string | null;
  onRetryAuth: () => void;
}) {
  if (!auth) {
    return (
      <div className="rounded-3xl border border-line bg-glass-soft px-4 py-3 text-[11.5px] text-ink3">
        Checking GitHub sign-in…
      </div>
    );
  }
  if (auth.signedIn && auth.profile) {
    const profile = auth.profile;
    return (
      <div className="flex items-center gap-3 rounded-3xl border border-line bg-glass-soft px-4 py-3">
        {profile.avatarUrl ? (
          <img src={profile.avatarUrl} alt="" className="h-9 w-9 flex-none rounded-full border border-line" />
        ) : (
          <span className="flex h-9 w-9 flex-none items-center justify-center rounded-full text-[13px] font-bold" style={{ background: "var(--accent-soft)", color: "var(--accent)" }}>
            {profile.login.slice(0, 1).toUpperCase()}
          </span>
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-[620] text-ink">{profile.name ?? profile.login}</p>
          <p className="truncate text-[11px] text-ink3">
            @{profile.login} · {auth.source === "gh" ? "signed in through the GitHub CLI" : "signed in to GitHub"}
          </p>
        </div>
        {auth.source === "velora" && (
          <button type="button" className="btn-quiet flex-none !px-3 !py-[6px] !text-[11.5px]" onClick={onSignOut} title="Delete Velora's saved GitHub token from the credential store">
            Sign out
          </button>
        )}
      </div>
    );
  }
  return (
    <div className="rounded-3xl border border-line bg-glass-soft px-4 py-3.5">
      <p className="text-[13px] font-[620] text-ink">Sign in to GitHub</p>
      <p className="mt-1 text-[11.5px] leading-relaxed text-ink3">
        Committing and GitHub actions need sign-in, like VS Code. Velora
        asks GitHub for repository access and your public profile only;
        your password never touches the app, and the token lives in your
        operating system's credential store.
      </p>
      {auth.note && !device ? (
        <div className="mt-2.5 rounded-2xl border border-dashed border-line px-3.5 py-2.5 text-[11.5px] leading-relaxed text-ink3">
          <p>{auth.note}</p>
          <button type="button" className="btn-quiet mt-2 !px-3.5 !py-[6px] !text-[11.5px]" onClick={onRetryAuth}>
            Try again
          </button>
        </div>
      ) : null}
      {authError && !device ? (
        <div className="mt-2.5 rounded-2xl border border-dashed border-line px-3.5 py-2.5 text-[11.5px] leading-relaxed text-ink3">
          <p>Velora could not check the sign-in: {authError}</p>
          <button type="button" className="btn-quiet mt-2 !px-3.5 !py-[6px] !text-[11.5px]" onClick={onRetryAuth}>
            Try again
          </button>
        </div>
      ) : null}
      {device ? (
        <div className="mt-3 text-center">
          <p className="text-[11.5px] text-ink3">Enter this code at github.com/login/device:</p>
          <p className="mt-1.5 font-mono text-[22px] font-bold tracking-[0.18em] text-ink select-text">{device.userCode}</p>
          <p className="mt-1 flex items-center justify-center gap-1.5 text-[11px] text-ink3">
            <LoaderCircle size={12} className="animate-spin text-accent" /> Waiting for you to approve on GitHub…
          </p>
          <button type="button" className="btn-quiet mt-2.5 !px-3.5 !py-[6px] !text-[11.5px]" onClick={onCancel}>
            Cancel sign-in
          </button>
        </div>
      ) : auth.configured ? (
        <button type="button" className="btn-primary mt-3 w-full justify-center !py-2.5 !text-[12.5px]" disabled={busy !== null} onClick={onSignIn}>
          {busy === "sign-in" ? <LoaderCircle size={14} className="animate-spin" /> : null}
          Sign in with GitHub
        </button>
      ) : (
        <p className="mt-2.5 rounded-2xl border border-dashed border-line px-3.5 py-2.5 text-[11.5px] leading-relaxed text-ink3">
          Sign-in is not configured in this build yet - the OAuth App
          client ID still needs adding (docs/github-sign-in.md).
          {auth.ghAvailable
            ? " The GitHub CLI is installed: run `gh auth login` in the terminal and Velora will recognise that sign-in."
            : " Signing in with the GitHub CLI (`gh auth login`) also works."}
        </p>
      )}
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
      <pre className="soft-scroll max-h-[150px] min-w-0 flex-1 overflow-x-hidden overflow-y-auto font-mono text-[11px] leading-relaxed break-words whitespace-pre-wrap text-ink2 select-text">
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
  onDelete,
}: {
  status: GitStatus;
  busy: string | null;
  newBranch: string;
  onNewBranch: (value: string) => void;
  onClose: () => void;
  onSwitch: (name: string) => void;
  onCreate: () => void;
  onDelete: (name: string) => void;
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
      <div className="soft-scroll max-h-[220px] overflow-x-hidden overflow-y-auto">
        {status.branches.length === 0 && (
          <p className="px-3 py-2 text-[12px] text-ink3">
            No branches yet - the first commit makes one.
          </p>
        )}
        {status.branches.map((name) => {
          const current = name === status.branch;
          return (
            <div key={name} className="flex items-center">
            <button
              type="button"
              role="menuitem"
              disabled={current || busy !== null}
              onClick={() => onSwitch(name)}
              className="flex min-w-0 flex-1 items-center gap-2.5 rounded-[13px] px-3 py-[7px] text-left text-[12.5px] text-ink transition-colors duration-100 enabled:hover:bg-glass-hover"
            >
              <GitBranch size={13.5} className={current ? "text-accent" : "text-ink3"} />
              <span className="min-w-0 flex-1 truncate" style={{ fontWeight: current ? 640 : 500 }}>
                {name}
              </span>
              {current && <Check size={13.5} className="flex-none text-accent" />}
            </button>
            {!current && (
              <button type="button" className="icon-btn !h-6.5 !w-6.5 flex-none" title={`Delete branch ${name}`}
                disabled={busy !== null} onClick={() => onDelete(name)}>
                <X size={12.5} />
              </button>
            )}
            </div>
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
