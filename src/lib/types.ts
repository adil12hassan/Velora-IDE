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
}

export const FileNodeSchema: z.ZodType<FileNode> = z.lazy(() =>
  z.object({
    name: z.string(),
    path: z.string(),
    kind: z.enum(["file", "directory"]),
    children: z.array(FileNodeSchema),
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
});
export type FileContent = z.infer<typeof FileContentSchema>;

export const SavedFileSchema = z.object({
  path: z.string(),
  size: z.number().nonnegative(),
});
export type SavedFile = z.infer<typeof SavedFileSchema>;

export const SearchHitSchema = z.object({
  path: z.string(),
  line: z.number().int().positive(),
  column: z.number().int().positive(),
  preview: z.string(),
});
export type SearchHit = z.infer<typeof SearchHitSchema>;

export const SearchResultSchema = z.object({
  hits: z.array(SearchHitSchema),
  filesSearched: z.number().int().nonnegative(),
  truncated: z.boolean(),
  elapsedMs: z.number().nonnegative(),
});
export type SearchResult = z.infer<typeof SearchResultSchema>;

export const GitEntrySchema = z.object({
  status: z.string(),
  path: z.string(),
});
export type GitEntry = z.infer<typeof GitEntrySchema>;

export const GitStatusSchema = z.object({
  isRepository: z.boolean(),
  branch: z.string().nullable(),
  entries: z.array(GitEntrySchema),
});
export type GitStatus = z.infer<typeof GitStatusSchema>;

export const CoreInfoSchema = z.object({
  version: z.string(),
  platform: z.string(),
  arch: z.string(),
});
export type CoreInfo = z.infer<typeof CoreInfoSchema>;

// --- Persisted preferences -------------------------------------------

export const AccentSchema = z.enum(["iris", "champagne", "jade", "rose"]);
export type Accent = z.infer<typeof AccentSchema>;

export const SettingsSchema = z.object({
  theme: z.enum(["dark", "light"]).default("dark"),
  accent: AccentSchema.default("iris"),
  fontSize: z.number().min(11).max(22).default(14),
  wordWrap: z.boolean().default(false),
  minimap: z.boolean().default(false),
  lineNumbers: z.boolean().default(true),
  inspector: z.boolean().default(true),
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

// --- In-memory UI shapes ---------------------------------------------

export interface OpenDocument {
  /** Absolute disk path, or a velora:// id for the scratch note. */
  path: string;
  name: string;
  source: "disk" | "scratch";
  content: string;
  savedContent: string;
  language: string;
  size: number;
  modifiedMs: number | null;
}

export type LogKind = "info" | "success" | "warn" | "error";

export interface LogEntry {
  id: number;
  at: Date;
  kind: LogKind;
  message: string;
}

export type SideView = "project" | "search" | "git";
