import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { z } from "zod";
import {
  CoreInfoSchema,
  CheckResultSchema,
  FileContentSchema,
  AuthStateSchema,
  DevicePollSchema,
  DeviceStartSchema,
  GitCommitInfoSchema,
  GitIdentitySchema,
  GitDiffSchema,
  GitOutputSchema,
  GitStatusSchema,
  ImageContentSchema,
  PreviewServerSchema,
  PreviewRequestLogSchema,
  RunPlanSchema,
  SavedFileSchema,
  SearchResultSchema,
  ReplaceResultSchema,
  TerminalSessionSchema,
  WriteOutcomeSchema,
  FileBaselineSchema,
  BackupEntrySchema,
  WorkspaceSchema,
  FileNodeSchema,
  ExtensionInfoSchema,
  type CoreInfo,
  type CheckResult,
  type FileContent,
  type AuthState,
  type DevicePoll,
  type DeviceStart,
  type GitCommitInfo,
  type GitIdentity,
  type GitDiff,
  type GitOutput,
  type GitStatus,
  type ImageContent,
  type PreviewServer,
  type PreviewRequestLog,
  type RunPlan,
  type SavedFile,
  type SearchResult,
  type ReplaceResult,
  type TerminalSessionInfo,
  type Workspace,
  type FileNode,
  type ExtensionInfo,
  type WriteOutcome,
} from "./types";

/**
 * The bridge to Velora's Rust core.
 *
 * Anything that touches the disk - scanning a project, reading and writing
 * files, searching across a workspace, asking git where things stand - runs
 * natively in Rust, where it is fast and bounded. React never touches the
 * filesystem directly, and every response is Zod-parsed on arrival.
 *
 * The project root is not sent with commands. Rust holds the opened
 * root in its own state and resolves against that, so the interface
 * cannot point a command at a folder the person never opened. The
 * `root` parameters below stay for call-site clarity and are not
 * transmitted; backup commands are the one exception, because their
 * snapshots are keyed by root, and Rust validates that key against
 * the open project. Backup commands also accept the legacy
 * scratch root once, so pre-0.3.3 recovery copies can be cleared.
 */

/** True inside the desktop app, false in a plain browser preview. */
export const isDesktop =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export class BrowserPreviewError extends Error {
  constructor() {
    super(
      "Folder access needs the Velora desktop app. Run `npm run tauri dev` and the Rust core will be there.",
    );
    this.name = "BrowserPreviewError";
  }
}

async function call<T>(
  command: string,
  args: Record<string, unknown>,
  schema: z.ZodType<T>,
): Promise<T> {
  if (!isDesktop) throw new BrowserPreviewError();
  const raw: unknown = await invoke(command, args);
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(
      `The Rust core returned an unexpected shape for ${command}. ${parsed.error.issues[0]?.message ?? ""}`.trim(),
    );
  }
  return parsed.data;
}

/** Rust errors arrive as plain strings; normalise them for the UI. */
export function describeError(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return "Something went wrong, and Velora could not get a clear reason.";
}

export function coreInfo(): Promise<CoreInfo> {
  return call("core_info", {}, CoreInfoSchema);
}

export function openWorkspace(path: string): Promise<Workspace> {
  return call("open_workspace", { path }, WorkspaceSchema);
}

/** Clears Rust's authoritative project root, watcher and preview server. */
/** One level of a lazy folder, loaded when it is expanded. */
export function listDirectory(path: string): Promise<FileNode[]> {
  return call("list_directory", { path }, z.array(FileNodeSchema));
}

/** Root `.editorconfig` text of the open project, or null. */
export function readEditorConfig(): Promise<string | null> {
  return call("read_editorconfig", {}, z.string().nullable());
}

/** Format a Rust buffer through the system rustfmt; disk untouched. */
export function formatRust(path: string, content: string): Promise<string> {
  return call("format_rust", { path, content }, z.string());
}

/**
 * Check the whole open project with its own tsc and cargo check.
 * Runs until it finishes, is cancelled, or hits the Rust timeout;
 * the root is Rust's held project, never sent from here.
 */
export function checkProject(): Promise<CheckResult> {
  return call("check_project", {}, CheckResultSchema);
}

export function cancelCheckProject(): Promise<void> {
  return callVoid("cancel_check_project", {});
}

export function closeWorkspace(): Promise<void> {
  return callVoid("close_workspace", {});
}

export function readFile(_root: string, path: string): Promise<FileContent> {
  return call("read_file", { path }, FileContentSchema);
}

export function readImage(_root: string, path: string): Promise<ImageContent> {
  return call("read_image", { path }, ImageContentSchema);
}

export function writeFile(
  _root: string,
  path: string,
  content: string,
  expectedModifiedMs: number | null,
  expectedSize: number,
  force = false,
): Promise<WriteOutcome> {
  return call("write_file", { path, content, expectedModifiedMs, expectedSize, force }, WriteOutcomeSchema);
}

export function statFiles(_root: string, paths: string[]) { return call("stat_files", { paths }, z.array(FileBaselineSchema)); }
export function backupList(root: string) { return call("backup_list", { root }, z.array(BackupEntrySchema)); }
export function backupRead(root: string, path: string) { return call("backup_read", { root, path }, z.string()); }
export function backupWrite(root: string, path: string, content: string, modifiedMs: number | null, size: number) { return callVoid("backup_write", { root, path, content, modifiedMs, size }); }
export function backupDiscard(root: string, path: string) { return callVoid("backup_discard", { root, path }); }
export function backupClear(root: string) { return callVoid("backup_clear", { root }); }

export function createEntry(
  _root: string,
  relativePath: string,
  kind: "file" | "directory",
): Promise<SavedFile> {
  return call(
    "create_entry",
    { relativePath, kind },
    SavedFileSchema,
  );
}

export interface SearchOptions {
  caseSensitive: boolean;
  wholeWord: boolean;
  useRegex: boolean;
}

export function searchWorkspace(
  _root: string,
  query: string,
  options: SearchOptions,
): Promise<SearchResult> {
  return call(
    "search_workspace",
    { query, ...options },
    SearchResultSchema,
  );
}

export function replaceWorkspace(
  _root: string,
  query: string,
  replacement: string,
  options: SearchOptions,
  paths: string[],
  allFiles: boolean,
  excludePaths: string[],
): Promise<ReplaceResult> {
  return call(
    "replace_workspace",
    { query, replacement, ...options, paths, allFiles, excludePaths },
    ReplaceResultSchema,
  );
}

// --- GitHub sign-in -------------------------------------------------------
// The token never reaches this side of the bridge. Rust holds it in the
// OS credential store; the interface only ever sees the profile.

export function authState(): Promise<AuthState> {
  return call("auth_state", {}, AuthStateSchema);
}
export function authDeviceStart(): Promise<DeviceStart> {
  return call("auth_device_start", {}, DeviceStartSchema);
}
export function authDevicePoll(): Promise<DevicePoll> {
  return call("auth_device_poll", {}, DevicePollSchema);
}
export function authDeviceCancel(): Promise<void> {
  return callVoid("auth_device_cancel", {});
}
export function authSignOut(): Promise<AuthState> {
  return call("auth_sign_out", {}, AuthStateSchema);
}
export function gitIdentity(_root: string): Promise<GitIdentity> {
  return call("git_identity", {}, GitIdentitySchema);
}
export function gitIdentitySetLocal(_root: string, name: string, email: string): Promise<GitIdentity> {
  return call("git_identity_set_local", { name, email }, GitIdentitySchema);
}

export function gitStatus(_root: string): Promise<GitStatus> {
  return call("git_status", {}, GitStatusSchema);
}

/** Native folder picker. Resolves to null when the person cancels. */
export async function pickFolder(): Promise<string | null> {
  if (!isDesktop) throw new BrowserPreviewError();
  const chosen = await open({
    directory: true,
    multiple: false,
    title: "Open a project in Velora",
  });
  return typeof chosen === "string" ? chosen : null;
}

// --- Files that change shape -------------------------------------------

export function renameEntry(
  _root: string,
  path: string,
  newName: string,
): Promise<SavedFile> {
  return call("rename_entry", { path, newName }, SavedFileSchema);
}

export function deleteEntry(_root: string, path: string): Promise<SavedFile> {
  return call("delete_entry", { path }, SavedFileSchema);
}

// --- Terminal ------------------------------------------------------------
// Output doesn't come back through these calls - it streams as
// `terminal-data` / `terminal-exit` events, which TerminalCard listens to.

async function callVoid(
  command: string,
  args: Record<string, unknown>,
): Promise<void> {
  if (!isDesktop) throw new BrowserPreviewError();
  await invoke(command, args);
}

export function terminalCreate(
  cwd: string | null,
  cols: number,
  rows: number,
  colorsEnabled = true,
  accentHex: string | null = null,
): Promise<TerminalSessionInfo> {
  return call(
    "terminal_create",
    { args: { cwd, cols, rows, colorsEnabled, accentHex } },
    TerminalSessionSchema,
  );
}

/** Style a Velora-owned terminal line in the Rust TermTint core. */
export function terminalStyleMessage(
  kind: string,
  text: string,
  colorsEnabled = true,
  accentHex: string | null = null,
): Promise<string> {
  return call(
    "terminal_style_message",
    {
      kind,
      text,
      timestamp: new Date().toLocaleTimeString(undefined, { hour12: false }),
      colorsEnabled,
      accentHex,
    },
    z.string(),
  );
}

export function terminalWrite(id: string, data: string): Promise<void> {
  return callVoid("terminal_write", { id, data });
}

export function terminalResize(
  id: string,
  cols: number,
  rows: number,
): Promise<void> {
  return callVoid("terminal_resize", { id, cols, rows });
}

export function terminalClose(id: string): Promise<void> {
  return callVoid("terminal_close", { id });
}

// --- Run ------------------------------------------------------------------

export function planRun(
  _root: string,
  path: string,
  colorsEnabled = true,
  accentHex: string | null = null,
): Promise<RunPlan> {
  return call("plan_run", { path, colorsEnabled, accentHex }, RunPlanSchema);
}

export function openInBrowser(_root: string, path: string): Promise<SavedFile> {
  return call("open_in_browser", { path }, SavedFileSchema);
}

// --- Git writes -------------------------------------------------------------
// Every one of these returns git's real output, and failures arrive as
// errors carrying git's own words. Velora shows both rather than
// paraphrasing them into something vaguer.

export function gitInit(_root: string): Promise<GitOutput> {
  return call("git_init", {}, GitOutputSchema);
}

export function gitStage(
  _root: string,
  paths: string[],
  all: boolean,
): Promise<GitOutput> {
  return call("git_stage", { paths, all }, GitOutputSchema);
}

export function gitUnstage(
  _root: string,
  paths: string[],
  all: boolean,
): Promise<GitOutput> {
  return call("git_unstage", { paths, all }, GitOutputSchema);
}

export function gitDiscard(_root: string, path: string): Promise<GitOutput> {
  return call("git_discard", { path }, GitOutputSchema);
}

export function gitCommit(_root: string, message: string): Promise<GitOutput> {
  return call("git_commit", { message }, GitOutputSchema);
}

export function gitBranchSwitch(_root: string, name: string): Promise<GitOutput> {
  return call("git_branch_switch", { name }, GitOutputSchema);
}

export function gitBranchCreate(_root: string, name: string): Promise<GitOutput> {
  return call("git_branch_create", { name }, GitOutputSchema);
}

export function gitPull(_root: string): Promise<GitOutput> {
  return call("git_pull", {}, GitOutputSchema);
}

export function gitPush(_root: string): Promise<GitOutput> {
  return call("git_push", {}, GitOutputSchema);
}

export function gitDiff(
  _root: string,
  path: string,
  staged: boolean,
): Promise<GitDiff> {
  return call("git_diff", { path, staged }, GitDiffSchema);
}

export function gitFetch(_root: string): Promise<GitOutput> { return call("git_fetch", {}, GitOutputSchema); }
export function gitPushForce(_root: string): Promise<GitOutput> { return call("git_push_force", {}, GitOutputSchema); }
export function gitBranchDelete(_root: string, name: string, force: boolean): Promise<GitOutput> { return call("git_branch_delete", { name, force }, GitOutputSchema); }
export function gitMerge(_root: string, branch: string): Promise<GitOutput> { return call("git_merge", { branch }, GitOutputSchema); }
export function gitRebase(_root: string, branch: string): Promise<GitOutput> { return call("git_rebase", { branch }, GitOutputSchema); }
export function gitOperation(_root: string, action: "continue" | "abort"): Promise<GitOutput> { return call("git_operation", { action }, GitOutputSchema); }
export function gitStash(_root: string, action: "push" | "pop" | "list", message = ""): Promise<GitOutput> { return call("git_stash", { action, message }, GitOutputSchema); }
export function gitLog(_root: string, limit = 30): Promise<GitCommitInfo[]> { return call("git_log", { limit }, z.array(GitCommitInfoSchema)); }
export function gitRemoteAdd(_root: string, name: string, url: string): Promise<GitOutput> { return call("git_remote_add", { name, url }, GitOutputSchema); }
export function gitRemoteRemove(_root: string, name: string): Promise<GitOutput> { return call("git_remote_remove", { name }, GitOutputSchema); }
export function gitGithubUrl(_root: string, path: string | null): Promise<string | null> { return call("git_github_url", { path }, z.string().nullable()); }

// --- Preview server & external links ---------------------------------------

export function previewServerStart(_root: string): Promise<PreviewServer> {
  return call("preview_server_start", {}, PreviewServerSchema);
}

export function previewServerStop(): Promise<void> {
  return callVoid("preview_server_stop", {});
}

export function previewServerReload(): Promise<void> { return callVoid("preview_server_reload", {}); }

export function previewServerLogs(since: number): Promise<PreviewRequestLog[]> {
  return call("preview_server_logs", { since }, z.array(PreviewRequestLogSchema).max(200));
}

export function watchFiles(_root: string, paths: string[]): Promise<void> {
  return callVoid("watch_files", { paths });
}
export function watchStop(): Promise<void> {
  return callVoid("watch_stop", {});
}

export function openExternalUrl(url: string): Promise<void> {
  return callVoid("open_external_url", { url });
}

export function listExtensions(): Promise<ExtensionInfo[]> {
  return call("list_extensions", {}, z.array(ExtensionInfoSchema));
}
export function openExtensionsFolder(): Promise<string> {
  return call("open_extensions_folder", {}, z.string());
}

/** Uninstall a user extension folder (Recycle Bin, in Rust). */
export function uninstallExtension(folder: string): Promise<void> {
  return callVoid("uninstall_extension", { folder });
}
