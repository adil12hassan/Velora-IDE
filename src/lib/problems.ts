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
