/**
 * One real diagnostic from a Monaco model, flattened for the studio.
 *
 * The editor engine stays in its lazy chunk: EditorPane reads the
 * markers and hands these plain shapes up, so App, the panel badge and
 * the footer capsule never import Monaco just to count errors.
 */
export type ProblemSeverity = "error" | "warning" | "info" | "hint";

export interface Problem {
  /** Absolute disk path of the open document the marker belongs to. */
  path: string;
  severity: ProblemSeverity;
  message: string;
  line: number;
  column: number;
  endLine: number;
  endColumn: number;
  /** Where Monaco says it came from, when it says (for example "ts"). */
  source: string | null;
  code: string | null;
}

export interface ProblemCounts {
  errors: number;
  warnings: number;
}

export function countProblems(problems: Problem[]): ProblemCounts {
  let errors = 0;
  let warnings = 0;
  for (const problem of problems) {
    if (problem.severity === "error") errors += 1;
    else if (problem.severity === "warning") warnings += 1;
  }
  return { errors, warnings };
}

/** True when two publishes say the same thing, so React can sit still. */
export function sameProblems(a: Problem[], b: Problem[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((problem, index) => {
    const other = b[index];
    return (
      problem.path === other.path &&
      problem.severity === other.severity &&
      problem.message === other.message &&
      problem.line === other.line &&
      problem.column === other.column &&
      problem.endLine === other.endLine &&
      problem.endColumn === other.endColumn &&
      problem.source === other.source &&
      problem.code === other.code
    );
  });
}

/**
 * Merge live open-file problems with the last Check project results.
 *
 * The same diagnostic can arrive twice - a syntax error Monaco sees
 * in an open file is also one tsc reports for the whole project - so
 * a check problem that matches an open-file problem (same file, line,
 * column and headline message) is dropped in favour of the live one.
 * Open-file problems are never deduped against each other: two
 * markers Monaco published are two markers.
 */
function problemKey(problem: Problem): string {
  const slashed = problem.path.replace(/\\/g, "/");
  // Windows paths are case-insensitive and the two sources may spell
  // the drive or folders with different case.
  const path = /^[a-zA-Z]:\//.test(slashed) ? slashed.toLowerCase() : slashed;
  const headline = problem.message
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .split(". ")[0]
    .replace(/\.$/, "");
  return `${path}:${problem.line}:${problem.column}:${headline}`;
}

export function mergeProblems(open: Problem[], checked: Problem[]): Problem[] {
  if (checked.length === 0) return open;
  const seen = new Set(open.map(problemKey));
  const merged = [...open];
  for (const problem of checked) {
    const key = problemKey(problem);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(problem);
  }
  return merged;
}

/** One honest line for the last check, e.g. "tsc: 3 errors - cargo: clean". */
export function checkSummaryLine(result: {
  tools: { tool: string; status: string; errors: number; warnings: number }[];
  note: string | null;
  cancelled: boolean;
}): string {
  if (result.note) return result.note;
  const parts = result.tools.map((tool) => {
    if (tool.status === "clean") return `${tool.tool}: clean`;
    if (tool.status === "cancelled") return `${tool.tool}: cancelled`;
    if (tool.status === "skipped") return `${tool.tool}: skipped`;
    if (tool.status === "error" && tool.errors === 0 && tool.warnings === 0) {
      return `${tool.tool}: could not check`;
    }
    const counts: string[] = [];
    if (tool.errors > 0) {
      counts.push(`${tool.errors} error${tool.errors === 1 ? "" : "s"}`);
    }
    if (tool.warnings > 0) {
      counts.push(`${tool.warnings} warning${tool.warnings === 1 ? "" : "s"}`);
    }
    return `${tool.tool}: ${counts.join(", ") || "clean"}`;
  });
  return parts.join(" - ");
}
