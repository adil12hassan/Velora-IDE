import { useSyncExternalStore } from "react";

/**
 * The text of every open document, kept outside React state on purpose.
 *
 * In 0.1.0 a keystroke replaced the documents array in App, which
 * re-rendered the whole studio - tree, dock, islands, all of it - and a
 * cursor move did the same. Typing felt like typing through the entire
 * interface. Now Monaco owns the model, this store mirrors the text for
 * saving and inspection, and only the surfaces that actually read text
 * (the context card, debounced) subscribe to changes.
 */

interface DocumentText {
  content: string;
  savedContent: string;
  /** Bumped on every edit, so subscribers get a stable primitive. */
  version: number;
}

const texts = new Map<string, DocumentText>();
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

export function subscribeDocuments(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setDocumentText(path: string, content: string): void {
  texts.set(path, { content, savedContent: content, version: 0 });
  emit();
}

export function documentContent(path: string): string {
  return texts.get(path)?.content ?? "";
}

export function documentSavedContent(path: string): string {
  return texts.get(path)?.savedContent ?? "";
}

/**
 * Records an edit. Returns true when the document's dirty flag flipped,
 * which is the one moment the rest of the interface needs to hear about.
 */
export function editDocument(path: string, content: string): boolean {
  const entry = texts.get(path);
  if (!entry || entry.content === content) return false;
  const wasDirty = entry.content !== entry.savedContent;
  entry.content = content;
  entry.version += 1;
  emit();
  return wasDirty !== (content !== entry.savedContent);
}

export function markDocumentSaved(path: string, content: string): void {
  const entry = texts.get(path);
  if (!entry) return;
  entry.savedContent = content;
  entry.version += 1;
  emit();
}

/** Applies a save participant to the shared buffer without changing its saved baseline. */
export function replaceDocumentContent(path: string, content: string): void {
  const entry = texts.get(path);
  if (!entry || entry.content === content) return;
  entry.content = content;
  entry.version += 1;
  emit();
}

export function isDocumentDirty(path: string): boolean {
  const entry = texts.get(path);
  return entry ? entry.content !== entry.savedContent : false;
}

/** Moves a document's text after a rename, unsaved edits included. */
export function moveDocumentText(from: string, to: string): void {
  const entry = texts.get(from);
  if (!entry) return;
  texts.delete(from);
  texts.set(to, entry);
  emit();
}

export function forgetDocument(path: string): void {
  if (texts.delete(path)) emit();
}

/** Re-renders the caller when this one document's text changes. */
export function useDocumentVersion(path: string | null): number {
  return useSyncExternalStore(subscribeDocuments, () =>
    path ? (texts.get(path)?.version ?? 0) : 0,
  );
}

// --- Cursor -------------------------------------------------------------
// Same reasoning, smaller payload: the cursor moves on every keystroke
// and click, and only two capsules care.

let cursor = { line: 1, column: 1 };
const cursorListeners = new Set<() => void>();

export function setCursorPosition(line: number, column: number): void {
  if (cursor.line === line && cursor.column === column) return;
  cursor = { line, column };
  for (const listener of cursorListeners) listener();
}

function subscribeCursor(listener: () => void): () => void {
  cursorListeners.add(listener);
  return () => cursorListeners.delete(listener);
}

export function useCursorLine(): number {
  return useSyncExternalStore(subscribeCursor, () => cursor.line);
}

export function useCursor(): { line: number; column: number } {
  return useSyncExternalStore(subscribeCursor, () => cursor);
}
