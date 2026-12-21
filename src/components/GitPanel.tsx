import { GitBranch, LoaderCircle, RefreshCw } from "lucide-react";
import { baseName, dotColour } from "../lib/files";
import type { GitEntry, GitStatus } from "../lib/types";

interface GitPanelProps {
  status: GitStatus | null;
  loading: boolean;
  onRefresh: () => void;
  onOpenRelative: (relativePath: string) => void;
}

interface Described {
  label: string;
  colour: string;
  group: "staged" | "changed" | "untracked" | "conflict";
}

/** Porcelain v1 codes, translated into words a person would use. */
function describe(entry: GitEntry): Described {
  const [index = " ", worktree = " "] = [entry.status[0], entry.status[1]];
  if (entry.status === "??")
    return { label: "New", colour: "var(--jade)", group: "untracked" };
  if (index === "U" || worktree === "U" || entry.status === "AA" || entry.status === "DD")
    return { label: "Conflict", colour: "var(--rose)", group: "conflict" };
  const code = worktree !== " " ? worktree : index;
  const labels: Record<string, string> = {
    M: "Modified",
    A: "Added",
    D: "Deleted",
    R: "Renamed",
    C: "Copied",
    T: "Type changed",
  };
  const colours: Record<string, string> = {
    M: "var(--amber)",
    A: "var(--jade)",
    D: "var(--rose)",
    R: "var(--accent)",
    C: "var(--accent)",
    T: "var(--amber)",
  };
  return {
    label: labels[code] ?? "Changed",
    colour: colours[code] ?? "var(--amber)",
    group: worktree === " " && index !== " " ? "staged" : "changed",
  };
}

const GROUPS: { id: Described["group"]; title: string }[] = [
  { id: "conflict", title: "Needs attention" },
  { id: "staged", title: "Staged" },
  { id: "changed", title: "Changed" },
  { id: "untracked", title: "Not tracked yet" },
];

export function GitPanel({ status, loading, onRefresh, onOpenRelative }: GitPanelProps) {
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
          This folder is not under git, or git is not on your PATH. Run{" "}
          <code className="rounded-md bg-glass-soft px-1.5 py-0.5 font-mono text-[11px] text-ink">
            git init
          </code>{" "}
          in a terminal and Velora will pick it up on the next refresh.
        </p>
        <button type="button" className="btn-quiet mt-5 !px-4 !py-2 !text-[12.5px]" onClick={onRefresh}>
          <RefreshCw size={13} /> Check again
        </button>
      </div>
    );
  }

  const decorated = status.entries.map((entry) => ({ entry, ...describe(entry) }));

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="px-3.5 pb-3">
        <div className="rounded-3xl border border-line bg-glass-soft p-4">
          <div className="flex items-center gap-2.5">
            <span
              className="flex h-8 w-8 flex-none items-center justify-center rounded-full"
              style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
            >
              <GitBranch size={15} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[14px] font-[620] text-ink">
                {status.branch ?? "Detached HEAD"}
              </p>
              <p className="text-[11.5px] text-ink3">
                {status.entries.length === 0
                  ? "Working tree clean"
                  : `${status.entries.length} file${status.entries.length === 1 ? "" : "s"} with changes`}
              </p>
            </div>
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
        </div>
      </div>

      <div className="soft-scroll min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {status.entries.length === 0 ? (
          <div className="px-4 py-10 text-center">
            <p className="font-display text-[17px] text-ink2 italic">
              Everything is committed.
            </p>
            <p className="mt-2 text-[12px] text-ink3">
              A clean tree is a good place to stop for tea.
            </p>
          </div>
        ) : (
          GROUPS.map((group) => {
            const rows = decorated.filter((item) => item.group === group.id);
            if (rows.length === 0) return null;
            return (
              <div key={group.id} className="mb-3">
                <p className="eyebrow px-3 pt-1 pb-2">
                  {group.title} · {rows.length}
                </p>
                {rows.map(({ entry, label, colour }) => {
                  // Renames arrive as "old -> new"; the new name is the one
                  // that exists on disk.
                  const display = entry.path.split(" -> ").pop() ?? entry.path;
                  return (
                    <button
                      key={`${entry.status}:${entry.path}`}
                      type="button"
                      onClick={() => onOpenRelative(display)}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-[6px] text-left transition-colors duration-150 hover:bg-glass-hover"
                      title={entry.path}
                    >
                      <span
                        aria-hidden
                        className="h-[7px] w-[7px] flex-none rounded-full"
                        style={{ background: dotColour(baseName(display)) }}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[12.5px] font-[540] text-ink">
                          {baseName(display)}
                        </span>
                        <span className="block truncate text-[10.5px] text-ink3">
                          {display}
                        </span>
                      </span>
                      <span
                        className="flex-none rounded-full px-2 py-0.5 text-[10px] font-semibold"
                        style={{ color: colour, background: "var(--glass-soft)" }}
                      >
                        {label}
                      </span>
                    </button>
                  );
                })}
              </div>
            );
          })
        )}

        <p className="mx-1.5 mt-2 rounded-2xl border border-dashed border-line px-4 py-3 text-[11.5px] leading-relaxed text-ink3">
          Velora reads git honestly today. Staging, committing and diffs are
          coming - until they land, your terminal stays in charge of writes.
        </p>
      </div>
    </div>
  );
}
