import { useMemo, useState } from "react";
import { CircleAlert, Info, Lightbulb, TriangleAlert } from "lucide-react";
import { baseName, dotColour, isInside, relativePath } from "../lib/files";
import type { Problem, ProblemSeverity } from "../lib/problems";

type ProblemFilter = "all" | "errors" | "warnings";

const SEVERITY: Record<
  ProblemSeverity,
  { label: string; colour: string; icon: React.ReactNode }
> = {
  error: {
    label: "Error",
    colour: "var(--rose)",
    icon: <CircleAlert size={14} />,
  },
  warning: {
    label: "Warning",
    colour: "var(--amber)",
    icon: <TriangleAlert size={14} />,
  },
  info: {
    label: "Info",
    colour: "var(--accent)",
    icon: <Info size={14} />,
  },
  hint: {
    label: "Hint",
    colour: "var(--ink-3)",
    icon: <Lightbulb size={14} />,
  },
};

/**
 * Problems in the files that are open, from Monaco's own markers.
 *
 * Honest scope, said in the pane itself: this is open files only, and
 * for TypeScript and JavaScript it is syntax checking - semantic
 * checking stays off until Velora can see the whole project the way a
 * language server does. JSON, CSS and HTML carry their full Monaco
 * validation. Check project, later in this round, is the
 * whole-project answer; nothing here pretends to be it.
 */
export function ProblemsPane({
  problems,
  root,
  onOpenProblem,
}: {
  problems: Problem[];
  root: string | null;
  onOpenProblem: (problem: Problem) => void;
}) {
  const [filter, setFilter] = useState<ProblemFilter>("all");

  const counts = useMemo(
    () => ({
      errors: problems.filter((problem) => problem.severity === "error").length,
      warnings: problems.filter((problem) => problem.severity === "warning")
        .length,
    }),
    [problems],
  );

  const visible = problems.filter(
    (problem) =>
      filter === "all" ||
      (filter === "errors" && problem.severity === "error") ||
      (filter === "warnings" && problem.severity === "warning"),
  );

  const groups = useMemo(() => {
    const byPath = new Map<string, Problem[]>();
    for (const problem of visible) {
      const group = byPath.get(problem.path);
      if (group) group.push(problem);
      else byPath.set(problem.path, [problem]);
    }
    return [...byPath.entries()];
    // `visible` is rebuilt each render; the memo keys on its inputs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [problems, filter]);

  const filterButton = (value: ProblemFilter, label: string) => (
    <button
      type="button"
      data-on={filter === value}
      aria-pressed={filter === value}
      className="!px-3 !py-1 !text-[11.5px]"
      onClick={() => setFilter(value)}
    >
      {label}
    </button>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-none items-center gap-3 px-4.5 pt-1 pb-2">
        <p className="min-w-0 flex-1 truncate text-[11px] text-ink3" title="Open files only. TypeScript and JavaScript get syntax checks; JSON, CSS and HTML get Monaco validation.">
          Open files only - syntax checks for TS/JS, validation for
          JSON/CSS/HTML.
        </p>
        <span
          className="segmented flex-none !p-[2px]"
          role="group"
          aria-label="Filter problems"
        >
          {filterButton("all", `All ${problems.length}`)}
          {filterButton("errors", `Errors ${counts.errors}`)}
          {filterButton("warnings", `Warnings ${counts.warnings}`)}
        </span>
      </div>

      <div className="soft-scroll min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        {problems.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-8 text-center">
            <p className="font-display text-[17px] text-ink2 italic">
              No problems in open files.
            </p>
            <p className="max-w-[460px] text-[12px] leading-relaxed text-ink3">
              This only covers files you have open. Check project, coming
              next in this round, covers the whole project.
            </p>
          </div>
        ) : visible.length === 0 ? (
          <p className="py-8 text-center text-[12.5px] text-ink3">
            {filter === "errors"
              ? "No errors in open files."
              : "No warnings in open files."}
          </p>
        ) : (
          groups.map(([path, group]) => {
            const relative =
              root && isInside(root, path) ? relativePath(root, path) : path;
            const folder = relative.includes("/")
              ? relative.slice(0, relative.lastIndexOf("/"))
              : "";
            return (
              <section key={path} aria-label={`Problems in ${relative}`}>
                <header className="flex items-center gap-2 px-2.5 pt-3 pb-1">
                  <span
                    aria-hidden
                    className="h-2 w-2 flex-none rounded-full"
                    style={{ background: dotColour(baseName(path)) }}
                  />
                  <span className="flex-none text-[12.5px] font-[620] text-ink">
                    {baseName(path)}
                  </span>
                  {folder && (
                    <span className="min-w-0 truncate text-[11px] text-ink3">
                      {folder}
                    </span>
                  )}
                  <span
                    className="flex-none rounded-full px-2 py-0.5 text-[10.5px] font-bold tabular-nums"
                    style={{
                      background: "var(--glass-soft)",
                      color: "var(--ink-2)",
                      boxShadow: "inset 0 0 0 1px var(--line)",
                    }}
                  >
                    {group.length}
                  </span>
                </header>
                <ul>
                  {group.map((problem, index) => {
                    const severity = SEVERITY[problem.severity];
                    return (
                      <li key={`${problem.line}:${problem.column}:${index}`}>
                        <button
                          type="button"
                          className="flex w-full items-center gap-2.5 rounded-2xl px-2.5 py-[5px] text-left transition-colors hover:bg-glass-hover"
                          title={`${severity.label}: ${problem.message} (${relative}, line ${problem.line}, column ${problem.column})`}
                          onClick={() => onOpenProblem(problem)}
                        >
                          <span
                            aria-hidden
                            className="flex flex-none"
                            style={{ color: severity.colour }}
                          >
                            {severity.icon}
                          </span>
                          <span className="min-w-0 flex-1 truncate text-[12.5px] text-ink2">
                            {problem.message}
                            {problem.source && (
                              <span className="text-ink3">
                                {" "}
                                ({problem.source}
                                {problem.code ? ` ${problem.code}` : ""})
                              </span>
                            )}
                          </span>
                          <span className="flex-none font-mono text-[11px] text-ink3 tabular-nums">
                            Ln {problem.line}, Col {problem.column}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })
        )}
      </div>
    </div>
  );
}
