import { setExtensionLanguages } from "./files";
import type { ExtensionInfo } from "./types";

/**
 * The live registry of enabled declarative contributions. App loads
 * extensions from the Rust core, filters out disabled ones, and
 * publishes the result here; Monaco snippet providers and language
 * detection read from it. No extension code ever runs.
 */

export interface SnippetItem {
  prefix: string;
  label: string | null;
  body: string;
  description: string | null;
}

let snippetsByLanguage: Record<string, SnippetItem[]> = {};

/** Stable identity for one discovered extension folder. */
export function extensionKey(ext: ExtensionInfo): string {
  return `${ext.source}-${ext.folder}`;
}

export const FONTS_EXTENSION_ID = "arqyon.fonts";
export const THEMES_EXTENSION_ID = "arqyon.themes";
export const VS_ICONS_EXTENSION_ID = "arqyon.vs-icons";

/**
 * VS Icons is installed and enabled by default, for new and
 * existing settings alike: it is a built-in official extension, and
 * the disabled and uninstalled lists start empty, so no migration
 * key is needed. Reading the lists directly - the way bundled
 * fonts do - also means the tree shows icons at first paint,
 * before the Rust core has answered with the extension list.
 */
export function fileIconsEnabled(
  disabledIds: string[],
  uninstalledIds: string[],
): boolean {
  return extensionActive(VS_ICONS_EXTENSION_ID, disabledIds, uninstalledIds);
}

/** Installed and enabled: the only state whose contributions apply. */
export function extensionActive(
  id: string,
  disabledIds: string[],
  uninstalledIds: string[],
): boolean {
  return !disabledIds.includes(id) && !uninstalledIds.includes(id);
}

export function publishExtensions(
  extensions: ExtensionInfo[],
  disabledIds: string[],
  uninstalledIds: string[] = [],
): void {
  const enabled = extensions.filter(
    (ext) =>
      !ext.error &&
      ext.id &&
      extensionActive(ext.id, disabledIds, uninstalledIds),
  );
  const languages: Record<string, string> = {};
  const snippets: Record<string, SnippetItem[]> = {};
  for (const ext of enabled) {
    for (const language of ext.languages) {
      for (const extName of language.extensions) {
        languages[extName] = language.id;
      }
    }
    for (const group of ext.snippets) {
      snippets[group.language] = [
        ...(snippets[group.language] ?? []),
        ...group.items,
      ];
    }
  }
  setExtensionLanguages(languages);
  snippetsByLanguage = snippets;
}

export function snippetsFor(language: string): SnippetItem[] {
  return snippetsByLanguage[language] ?? [];
}

export function contributionSummary(ext: ExtensionInfo): string {
  const parts: string[] = [];
  if (ext.themes.length) parts.push(`${ext.themes.length} theme${ext.themes.length > 1 ? "s" : ""}`);
  const snippetCount = ext.snippets.reduce((n, g) => n + g.items.length, 0);
  if (snippetCount) parts.push(`${snippetCount} snippets`);
  if (ext.fonts.length) parts.push(`${ext.fonts.length} code fonts`);
  if (ext.fileIcons.length) parts.push("file and folder icons");
  if (ext.languages.length) {
    const exts = ext.languages.flatMap((l) => l.extensions.map((e) => `.${e}`));
    parts.push(`file types ${exts.join(" ")}`);
  }
  return parts.join(" · ") || "No contributions";
}
