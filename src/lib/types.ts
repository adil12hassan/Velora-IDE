import { z } from "zod";

/**
 * Every value that crosses a boundary - Rust IPC responses, persisted
 * settings, recent projects - is parsed with Zod before the UI trusts it.
 * If the shape is wrong we would rather know loudly than render nonsense.
 */

// --- Rust core responses ---------------------------------------------

export interface FileNode {
  name: string;
  path: string;
  kind: "file" | "directory";
  children: FileNode[];
  /** Gitignored or heavy (node_modules and friends): shown dimmed in
   * the tree, skipped by search, replace and the palette. */
  ignored: boolean;
  /** Directory not scanned yet; expanding loads one level. */
  lazy: boolean;
}

export const FileNodeSchema: z.ZodType<FileNode> = z.lazy(() =>
  z.object({
    name: z.string(),
    path: z.string(),
    kind: z.enum(["file", "directory"]),
    children: z.array(FileNodeSchema),
    ignored: z.boolean(),
    lazy: z.boolean(),
  }),
);

export const WorkspaceSchema = z.object({
  name: z.string(),
  path: z.string(),
  tree: z.array(FileNodeSchema),
  fileCount: z.number().int().nonnegative(),
  truncated: z.boolean(),
});
export type Workspace = z.infer<typeof WorkspaceSchema>;

export const FileContentSchema = z.object({
  path: z.string(),
  content: z.string(),
  size: z.number().nonnegative(),
  modifiedMs: z.number().nullable(),
  lineEnding: z.enum(["lf", "crlf"]),
});
export type FileContent = z.infer<typeof FileContentSchema>;

export const ImageContentSchema = z.object({
  path: z.string(),
  dataUrl: z.string().startsWith("data:image/"),
  mime: z.string(),
  size: z.number().nonnegative(),
  modifiedMs: z.number().nullable(),
});
export type ImageContent = z.infer<typeof ImageContentSchema>;

export const SavedFileSchema = z.object({
  path: z.string(),
  size: z.number().nonnegative(),
});
export type SavedFile = z.infer<typeof SavedFileSchema>;

export const WriteOutcomeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("saved"), path: z.string(), size: z.number().nonnegative(), modifiedMs: z.number().nullish() }),
  z.object({ kind: z.literal("conflict"), path: z.string(), size: z.number().nonnegative(), modifiedMs: z.number().nullish() }),
  z.object({ kind: z.literal("missing"), path: z.string() }),
]);
export type WriteOutcome = z.infer<typeof WriteOutcomeSchema>;

export const FileBaselineSchema = z.object({ path: z.string(), exists: z.boolean(), size: z.number().nullable(), modifiedMs: z.number().nullable() });
export const BackupEntrySchema = z.object({ path: z.string(), modifiedMs: z.number().nullable(), size: z.number(), backupMs: z.number() });
export type BackupEntry = z.infer<typeof BackupEntrySchema>;

export const SearchHitSchema = z.object({
  path: z.string(),
  line: z.number().int().positive(),
  column: z.number().int().positive(),
  length: z.number().int().positive(),
  preview: z.string(),
  previewColumn: z.number().int().positive(),
});
export type SearchHit = z.infer<typeof SearchHitSchema>;

export const SearchResultSchema = z.object({
  hits: z.array(SearchHitSchema),
  totalMatches: z.number().int().nonnegative(),
  matchingFiles: z.number().int().nonnegative(),
  filesSearched: z.number().int().nonnegative(),
  truncated: z.boolean(),
  elapsedMs: z.number().nonnegative(),
});
export type SearchResult = z.infer<typeof SearchResultSchema>;

export const ReplaceResultSchema = z.object({
  filesChanged: z.number().int().nonnegative(),
  replacements: z.number().int().nonnegative(),
  changed: z.array(z.object({
    path: z.string(),
    replacements: z.number().int().positive(),
    size: z.number().nonnegative(),
    modifiedMs: z.number().nullable(),
  })),
  skipped: z.array(z.string()),
  errors: z.array(z.object({ path: z.string(), message: z.string() })),
  elapsedMs: z.number().nonnegative(),
});
export type ReplaceResult = z.infer<typeof ReplaceResultSchema>;

export const GitEntrySchema = z.object({
  /** Porcelain v1 XY code, exactly as git printed it. */
  status: z.string(),
  indexStatus: z.string(),
  worktreeStatus: z.string(),
  /** Repo-relative, forward slashes - a display name and a pathspec,
   *  never a disk path the frontend should assemble itself. */
  path: z.string(),
  originalPath: z.string().nullable(),
});
export type GitEntry = z.infer<typeof GitEntrySchema>;

export const GitRemoteSchema = z.object({ name: z.string(), url: z.string() });
export type GitRemote = z.infer<typeof GitRemoteSchema>;
export const GitCommitInfoSchema = z.object({
  hash: z.string(), shortHash: z.string(), subject: z.string(), author: z.string(), date: z.string(),
});
export type GitCommitInfo = z.infer<typeof GitCommitInfoSchema>;

export const GitStatusSchema = z.object({
  isRepository: z.boolean(),
  branch: z.string().nullable(),
  branches: z.array(z.string()),
  upstream: z.string().nullable(),
  ahead: z.number().int().nonnegative(),
  behind: z.number().int().nonnegative(),
  entries: z.array(GitEntrySchema),
  operation: z.enum(["merge", "rebase", "cherry-pick"]).nullable().default(null),
  remotes: z.array(GitRemoteSchema).default([]),
});
export type GitStatus = z.infer<typeof GitStatusSchema>;

export const GitOutputSchema = z.object({ output: z.string() });
export type GitOutput = z.infer<typeof GitOutputSchema>;

export const GithubProfileSchema = z.object({
  login: z.string(),
  name: z.string().nullable(),
  avatarUrl: z.string().nullable(),
  email: z.string().nullable(),
  noreplyEmail: z.string(),
});
export type GithubProfile = z.infer<typeof GithubProfileSchema>;

export const AuthStateSchema = z.object({
  configured: z.boolean(),
  signedIn: z.boolean(),
  profile: GithubProfileSchema.nullable(),
  source: z.enum(["velora", "gh"]).nullable(),
  ghAvailable: z.boolean(),
  note: z.string().nullable(),
});
export type AuthState = z.infer<typeof AuthStateSchema>;

export const DeviceStartSchema = z.object({
  userCode: z.string(),
  verificationUri: z.string(),
  expiresIn: z.number().int().nonnegative(),
  interval: z.number().int().positive(),
});
export type DeviceStart = z.infer<typeof DeviceStartSchema>;

export const DevicePollSchema = z.object({
  status: z.enum(["pending", "slow-down", "authorized", "expired", "denied"]),
  profile: GithubProfileSchema.nullable(),
  interval: z.number().int().positive(),
});
export type DevicePoll = z.infer<typeof DevicePollSchema>;

export const GitIdentitySchema = z.object({
  name: z.string().nullable(),
  email: z.string().nullable(),
});
export type GitIdentity = z.infer<typeof GitIdentitySchema>;

export const GitDiffSchema = z.object({
  path: z.string(),
  original: z.string(),
  modified: z.string(),
  language: z.string(),
});
export type GitDiff = z.infer<typeof GitDiffSchema>;

// --- Terminal (PTY) ----------------------------------------------------

export const TerminalSessionSchema = z.object({
  id: z.string(),
  shell: z.string(),
  cwd: z.string(),
  welcome: z.string().default(""),
});
export type TerminalSessionInfo = z.infer<typeof TerminalSessionSchema>;

/** `terminal-data` event: `data` is base64 of the raw PTY bytes. */
export const TerminalDataSchema = z.object({
  id: z.string(),
  data: z.string(),
});

/** `terminal-exit` event. */
export const TerminalExitSchema = z.object({
  id: z.string(),
  code: z.number().nullable(),
});

// --- Run ----------------------------------------------------------------

export const RunPlanSchema = z.object({
  kind: z.enum(["terminal", "browser", "unsupported"]),
  command: z.string().nullable(),
  label: z.string(),
  message: z.string().nullable(),
  banner: z.string().nullable(),
});
export type RunPlan = z.infer<typeof RunPlanSchema>;

// --- Check project -----------------------------------------------------
// Whole-project tsc/cargo diagnostics from the Rust core, in the same
// plain shape the Problems tab already renders for open files.

export const CheckProblemSchema = z.object({
  path: z.string(),
  line: z.number().int().positive(),
  column: z.number().int().positive(),
  endLine: z.number().int().positive(),
  endColumn: z.number().int().positive(),
  severity: z.enum(["error", "warning"]),
  message: z.string(),
  source: z.enum(["tsc", "cargo"]),
  code: z.string().nullable(),
});
export type CheckProblem = z.infer<typeof CheckProblemSchema>;

export const CheckToolSchema = z.object({
  tool: z.enum(["tsc", "cargo"]),
  status: z.enum(["clean", "problems", "skipped", "error", "cancelled"]),
  errors: z.number().int().nonnegative(),
  warnings: z.number().int().nonnegative(),
  note: z.string().nullable(),
});
export type CheckTool = z.infer<typeof CheckToolSchema>;

export const CheckResultSchema = z.object({
  problems: z.array(CheckProblemSchema),
  tools: z.array(CheckToolSchema),
  skippedOutside: z.number().int().nonnegative(),
  truncated: z.boolean(),
  cancelled: z.boolean(),
  elapsedMs: z.number().nonnegative(),
  note: z.string().nullable(),
});
export type CheckResult = z.infer<typeof CheckResultSchema>;

export const CoreInfoSchema = z.object({
  version: z.string(),
  platform: z.string(),
  arch: z.string(),
});
export type CoreInfo = z.infer<typeof CoreInfoSchema>;

// --- Persisted preferences -------------------------------------------

export const AccentSchema = z.enum(["iris", "champagne", "jade", "rose", "custom"]);
export type Accent = z.infer<typeof AccentSchema>;

export const SettingsSchema = z.object({
  theme: z.enum(["dark", "light"]).default("dark"),
  accent: AccentSchema.default("custom"),
  customAccent: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#c8c8c8"),
  customBackground: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#101010"),
  customText: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#f4f4f4"),
  customSurface: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#292929"),
  fontSize: z.number().min(11).max(22).default(14),
  codeFont: z.string().max(64).default("jetbrains-mono"),
  customCodeFont: z.string().max(80).default(""),
  fontLigatures: z.boolean().default(true),
  uiZoom: z.number().int().min(70).max(150).default(100),
  wordWrap: z.boolean().default(false),
  /** Spaces per indent when the project has no .editorconfig rule. */
  tabSize: z.number().int().min(1).max(8).default(2),
  minimap: z.boolean().default(false),
  lineNumbers: z.boolean().default(true),
  inspector: z.boolean().default(true),
  sidebarWidth: z.number().int().min(220).max(520).default(288),
  sidebarOpen: z.boolean().default(true),
  autoSave: z.enum(["off", "afterDelay", "onFocusChange", "onWindowChange"]).default("afterDelay"),
  autoSaveDelayMs: z.number().int().min(200).max(10000).default(1000),
  formatOnSave: z.boolean().default(false),
  trimTrailingWhitespace: z.boolean().default(false),
  insertFinalNewline: z.boolean().default(false),
  trimFinalNewlines: z.boolean().default(false),
  hotExit: z.enum(["restore", "ask"]).default("restore"),
  markdownSyncEditorToPreview: z.boolean().default(true),
  markdownSyncPreviewToEditor: z.boolean().default(true),
  markdownCursorMarker: z.boolean().default(true),
  previewRefresh: z.enum(["onSave", "never"]).default("onSave"),
  disabledExtensions: z.array(z.string()).default([]),
  /** Built-in official extensions the person uninstalled. They move
   * to Available and can be installed again; their files ship with
   * the app, so nothing is deleted from disk. */
  uninstalledExtensions: z.array(z.string()).default([]),
  extensionTheme: z.object({
    id: z.string(), label: z.string(),
    accent: z.string(), background: z.string(), text: z.string(), surface: z.string(),
    editor: z.record(z.string(), z.string()).default({}),
  }).nullable().default(null),
  previewRequestLogs: z.boolean().default(false),
  /** TermTint colours for Velora's own terminal lines, on by default. */
  terminalColors: z.boolean().default(true),
});
export type Settings = z.infer<typeof SettingsSchema>;

export const DEFAULT_SETTINGS: Settings = SettingsSchema.parse({});

export const RecentProjectSchema = z.object({
  name: z.string(),
  path: z.string(),
  openedAt: z.number(),
});
export type RecentProject = z.infer<typeof RecentProjectSchema>;

export const RecentProjectsSchema = z.array(RecentProjectSchema);

/**
 * The last studio session. Paths here are only a reminder of where the
 * person left off: on launch the project still goes through Rust's
 * open_workspace validation, and every restored file is read through
 * the same checked commands as a file opened by hand.
 */
// "scratch" stays in this enum only so sessions saved before 0.3.3
// still parse; those entries are filtered out on restore.
export const SessionDocumentSchema = z.object({
  path: z.string().min(1).max(4096),
  source: z.enum(["disk", "scratch"]),
  kind: z.enum(["text", "image"]).default("text"),
});
export type SessionDocument = z.infer<typeof SessionDocumentSchema>;

export const SessionViewStateSchema = z.object({
  line: z.number().int().min(1).max(10_000_000),
  column: z.number().int().min(1).max(1_000_000),
  scrollTop: z.number().min(0).max(100_000_000),
});
export type SessionViewState = z.infer<typeof SessionViewStateSchema>;

const PreviewModeSchema = z.enum(["source", "split", "preview"]);

export const SessionStateSchema = z.object({
  version: z.literal(1).default(1),
  projectPath: z.string().min(1).max(4096).nullable().default(null),
  documents: z.array(SessionDocumentSchema).max(100).default([]),
  activePath: z.string().min(1).max(4096).nullable().default(null),
  sideView: z.enum(["project", "search", "git", "extensions", "upcoming"]).default("project"),
  sidebarOpen: z.boolean().default(true),
  panelOpen: z.boolean().default(false),
  panelTab: z.enum(["problems", "output", "terminal"]).default("terminal"),
  terminalPlacement: z.enum(["panel", "editor"]).default("panel"),
  terminalEditorOpen: z.boolean().default(false),
  viewStates: z.record(z.string().max(4096), SessionViewStateSchema).default({}),
  markdownModes: z.record(z.string().max(4096), PreviewModeSchema).default({}),
  svgModes: z.record(z.string().max(4096), PreviewModeSchema).default({}),
  licenseModes: z.record(z.string().max(4096), PreviewModeSchema).default({}),
});
export type SessionState = z.infer<typeof SessionStateSchema>;
export const DEFAULT_SESSION: SessionState = SessionStateSchema.parse({});
export const DevAddressSchema = z.string().max(2048).url().refine((value) => /^https?:\/\//i.test(value), "Address must use HTTP or HTTPS.");

// --- In-memory UI shapes ---------------------------------------------

/**
 * Document metadata only. The text itself lives in the document store
 * (lib/documents.ts), outside React state, so a keystroke in the editor
 * never re-renders the tree, the dock, or anything else that did not change.
 * `dirty` flips rarely - first unsaved keystroke, then back on save - which
 * is exactly the pace React state should move at.
 */
export interface OpenDocument {
  /** Absolute disk path. */
  path: string;
  name: string;
  source: "disk";
  dirty: boolean;
  language: string;
  size: number;
  modifiedMs: number | null;
  lineEnding?: "lf" | "crlf";
  /** Images are shown, never edited, saved, or backed up. */
  kind?: "text" | "image";
  imageDataUrl?: string;
  imageMime?: string;
  imageWidth?: number;
  imageHeight?: number;
  saveState?: "conflict" | "missing";
  recoveryPath?: string;
  /** False for a restored inactive tab whose contents are not read yet. */
  loaded?: boolean;
  loadError?: string;
}

export type LogKind = "info" | "success" | "warn" | "error";

export interface LogEntry {
  id: number;
  at: Date;
  kind: LogKind;
  message: string;
}

export type SideView = "project" | "search" | "git" | "extensions" | "upcoming";

export const PreviewServerSchema = z.object({
  baseUrl: z.string(),
  port: z.number().int().positive(),
});
export type PreviewServer = z.infer<typeof PreviewServerSchema>;

export const PreviewRequestLogSchema = z.object({
  id: z.number().int().nonnegative(),
  method: z.string().max(16),
  path: z.string().max(4096),
  status: z.number().int().min(100).max(599),
});
export type PreviewRequestLog = z.infer<typeof PreviewRequestLogSchema>;

// --- Extensions -------------------------------------------------------
export const ExtensionInfoSchema = z.object({
  id: z.string().nullable(),
  name: z.string(),
  publisher: z.string().nullable(),
  version: z.string().nullable(),
  description: z.string(),
  source: z.enum(["builtin", "user"]),
  official: z.boolean(),
  folder: z.string(),
  permissions: z.array(z.string()),
  themes: z.array(z.object({
    id: z.string(), label: z.string(),
    colors: z.object({
      accent: z.string(), background: z.string(), text: z.string(), surface: z.string(),
      editor: z.record(z.string(), z.string()).default({}),
    }),
  })),
  snippets: z.array(z.object({
    language: z.string(),
    items: z.array(z.object({
      prefix: z.string(), label: z.string().nullable().default(null),
      body: z.string(), description: z.string().nullable().default(null),
    })),
  })),
  languages: z.array(z.object({ id: z.string(), extensions: z.array(z.string()) })),
  fonts: z.array(z.object({
    id: z.string(), label: z.string(), family: z.string(),
    note: z.string().default(""), ligatures: z.boolean().default(false),
  })).default([]),
  fileIcons: z.array(z.object({
    id: z.string(), label: z.string(), note: z.string().default(""),
  })).default([]),
  error: z.string().nullable(),
});
export type ExtensionInfo = z.infer<typeof ExtensionInfoSchema>;
