import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import type { z } from "zod";
import {
  CoreInfoSchema,
  FileContentSchema,
  GitStatusSchema,
  SavedFileSchema,
  SearchResultSchema,
  WorkspaceSchema,
  type CoreInfo,
  type FileContent,
  type GitStatus,
  type SavedFile,
  type SearchResult,
  type Workspace,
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

export function writeFile(
  root: string,
  path: string,
  content: string,
): Promise<SavedFile> {
  return call("write_file", { root, path, content }, SavedFileSchema);
}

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

export function searchWorkspace(
  root: string,
  query: string,
  caseSensitive: boolean,
): Promise<SearchResult> {
  return call(
    "search_workspace",
    { root, query, caseSensitive },
    SearchResultSchema,
  );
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
