import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { z } from "zod";
import {
  CoreInfoSchema,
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
  type CoreInfo,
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
  type WriteOutcome,
} from "./types";

/**
 * The bridge to Velora's Rust core.
 *
 * Anything that touches the disk - scanning a project, reading and writing
 * files, searching across a workspace, asking git where things stand - runs
 * natively in Rust, where it is fast and bounded. React never touches the
 * filesystem directly, and every response is Zod-parsed on arrival.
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

export function readFile(root: string, path: string): Promise<FileContent> {
  return call("read_file", { root, path }, FileContentSchema);
}

export function readImage(root: string, path: string): Promise<ImageContent> {
  return call("read_image", { root, path }, ImageContentSchema);
}

export function writeFile(
  root: string,
  path: string,
  content: string,
  expectedModifiedMs: number | null,
  expectedSize: number,
  force = false,
): Promise<WriteOutcome> {
  return call("write_file", { root, path, content, expectedModifiedMs, expectedSize, force }, WriteOutcomeSchema);
}

export function statFiles(root: string, paths: string[]) { return call("stat_files", { root, paths }, z.array(FileBaselineSchema)); }
export function backupList(root: string) { return call("backup_list", { root }, z.array(BackupEntrySchema)); }
export function backupRead(root: string, path: string) { return call("backup_read", { root, path }, z.string()); }
export function backupWrite(root: string, path: string, content: string, modifiedMs: number | null, size: number) { return callVoid("backup_write", { root, path, content, modifiedMs, size }); }
export function backupDiscard(root: string, path: string) { return callVoid("backup_discard", { root, path }); }
export function backupClear(root: string) { return callVoid("backup_clear", { root }); }

export function createEntry(
  root: string,
  relativePath: string,
  kind: "file" | "directory",
): Promise<SavedFile> {
  return call(
    "create_entry",
    { root, relativePath, kind },
    SavedFileSchema,
  );
}

export interface SearchOptions {
  caseSensitive: boolean;
  wholeWord: boolean;
  useRegex: boolean;
}

export function searchWorkspace(
  root: string,
  query: string,
  options: SearchOptions,
): Promise<SearchResult> {
  return call(
    "search_workspace",
    { root, query, ...options },
    SearchResultSchema,
  );
}

export function replaceWorkspace(
  root: string,
  query: string,
  replacement: string,
  options: SearchOptions,
  paths: string[],
  allFiles: boolean,
  excludePaths: string[],
): Promise<ReplaceResult> {
  return call(
    "replace_workspace",
    { root, query, replacement, ...options, paths, allFiles, excludePaths },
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
export function gitIdentity(root: string): Promise<GitIdentity> {
  return call("git_identity", { root }, GitIdentitySchema);
}
export function gitIdentitySetLocal(root: string, name: string, email: string): Promise<GitIdentity> {
  return call("git_identity_set_local", { root, name, email }, GitIdentitySchema);
}

export function gitStatus(root: string): Promise<GitStatus> {
  return call("git_status", { root }, GitStatusSchema);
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
  root: string,
  path: string,
  newName: string,
): Promise<SavedFile> {
  return call("rename_entry", { root, path, newName }, SavedFileSchema);
}

export function deleteEntry(root: string, path: string): Promise<SavedFile> {
  return call("delete_entry", { root, path }, SavedFileSchema);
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
): Promise<TerminalSessionInfo> {
  return call("terminal_create", { cwd, cols, rows }, TerminalSessionSchema);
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

export function planRun(root: string, path: string): Promise<RunPlan> {
  return call("plan_run", { root, path }, RunPlanSchema);
}

export function openInBrowser(root: string, path: string): Promise<SavedFile> {
  return call("open_in_browser", { root, path }, SavedFileSchema);
}

// --- Git writes -------------------------------------------------------------
// Every one of these returns git's real output, and failures arrive as
// errors carrying git's own words. Velora shows both rather than
// paraphrasing them into something vaguer.

export function gitInit(root: string): Promise<GitOutput> {
  return call("git_init", { root }, GitOutputSchema);
}

export function gitStage(
  root: string,
  paths: string[],
  all: boolean,
): Promise<GitOutput> {
  return call("git_stage", { root, paths, all }, GitOutputSchema);
}

export function gitUnstage(
  root: string,
  paths: string[],
  all: boolean,
): Promise<GitOutput> {
  return call("git_unstage", { root, paths, all }, GitOutputSchema);
}

export function gitDiscard(root: string, path: string): Promise<GitOutput> {
  return call("git_discard", { root, path }, GitOutputSchema);
}

export function gitCommit(root: string, message: string): Promise<GitOutput> {
  return call("git_commit", { root, message }, GitOutputSchema);
}

export function gitBranchSwitch(root: string, name: string): Promise<GitOutput> {
  return call("git_branch_switch", { root, name }, GitOutputSchema);
}

export function gitBranchCreate(root: string, name: string): Promise<GitOutput> {
  return call("git_branch_create", { root, name }, GitOutputSchema);
}

export function gitPull(root: string): Promise<GitOutput> {
  return call("git_pull", { root }, GitOutputSchema);
}

export function gitPush(root: string): Promise<GitOutput> {
  return call("git_push", { root }, GitOutputSchema);
}

export function gitDiff(
  root: string,
  path: string,
  staged: boolean,
): Promise<GitDiff> {
  return call("git_diff", { root, path, staged }, GitDiffSchema);
}

export function gitFetch(root: string): Promise<GitOutput> { return call("git_fetch", { root }, GitOutputSchema); }
export function gitPushForce(root: string): Promise<GitOutput> { return call("git_push_force", { root }, GitOutputSchema); }
export function gitBranchDelete(root: string, name: string, force: boolean): Promise<GitOutput> { return call("git_branch_delete", { root, name, force }, GitOutputSchema); }
export function gitMerge(root: string, branch: string): Promise<GitOutput> { return call("git_merge", { root, branch }, GitOutputSchema); }
export function gitRebase(root: string, branch: string): Promise<GitOutput> { return call("git_rebase", { root, branch }, GitOutputSchema); }
export function gitOperation(root: string, action: "continue" | "abort"): Promise<GitOutput> { return call("git_operation", { root, action }, GitOutputSchema); }
export function gitStash(root: string, action: "push" | "pop" | "list", message = ""): Promise<GitOutput> { return call("git_stash", { root, action, message }, GitOutputSchema); }
export function gitLog(root: string, limit = 30): Promise<GitCommitInfo[]> { return call("git_log", { root, limit }, z.array(GitCommitInfoSchema)); }
export function gitRemoteAdd(root: string, name: string, url: string): Promise<GitOutput> { return call("git_remote_add", { root, name, url }, GitOutputSchema); }
export function gitRemoteRemove(root: string, name: string): Promise<GitOutput> { return call("git_remote_remove", { root, name }, GitOutputSchema); }
export function gitGithubUrl(root: string, path: string | null): Promise<string | null> { return call("git_github_url", { root, path }, z.string().nullable()); }

// --- Preview server & external links ---------------------------------------

export function previewServerStart(root: string): Promise<PreviewServer> {
  return call("preview_server_start", { root }, PreviewServerSchema);
}

export function previewServerStop(): Promise<void> {
  return callVoid("preview_server_stop", {});
}

export function previewServerReload(): Promise<void> { return callVoid("preview_server_reload", {}); }

export function previewServerLogs(since: number): Promise<PreviewRequestLog[]> {
  return call("preview_server_logs", { since }, z.array(PreviewRequestLogSchema).max(200));
}

export function watchFiles(root: string, paths: string[]): Promise<void> {
  return callVoid("watch_files", { root, paths });
}
export function watchStop(): Promise<void> {
  return callVoid("watch_stop", {});
}

export function openExternalUrl(url: string): Promise<void> {
  return callVoid("open_external_url", { url });
}
