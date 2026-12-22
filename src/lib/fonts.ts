import type { Settings } from "./types";
import { extensionActive, FONTS_EXTENSION_ID } from "./extensions";

/**
 * The code fonts Velora ships, researched from the measured 2026
 * comparisons and bundled from official sources only: Fontsource
 * packages (the Google Fonts files, SIL OFL 1.1) and the official
 * Hack package from Source Foundry (MIT). Licence texts live in
 * docs/font-licences/ and inside each package.
 *
 * Only Latin regular, bold and italic files are imported, and only
 * when a font is chosen or previewed in Preferences, so launch
 * never pays for fonts nobody picked. font-display: swap comes
 * from the packages themselves.
 */
export interface CodeFont {
  id: string;
  label: string;
  /** CSS family name the bundled files register. */
  family: string;
  note: string;
  ligatures: boolean;
  load: () => Promise<unknown>;
}

export const CODE_FONTS: CodeFont[] = [
  {
    id: "jetbrains-mono",
    label: "JetBrains Mono",
    family: "JetBrains Mono Variable",
    note: "Tall, bold and clean. The default.",
    ligatures: true,
    // Already imported by index.css for the whole studio.
    load: () => Promise.resolve(),
  },
  {
    id: "fira-code",
    label: "Fira Code",
    family: "Fira Code",
    note: "The richest ligatures. No italic.",
    ligatures: true,
    load: () =>
      Promise.all([
        import("@fontsource/fira-code/latin-400.css"),
        import("@fontsource/fira-code/latin-700.css"),
      ]),
  },
  {
    id: "cascadia-code",
    label: "Cascadia Code",
    family: "Cascadia Code",
    note: "Microsoft's, narrow, more code on screen.",
    ligatures: true,
    load: () =>
      Promise.all([
        import("@fontsource/cascadia-code/latin-400.css"),
        import("@fontsource/cascadia-code/latin-700.css"),
        import("@fontsource/cascadia-code/latin-400-italic.css"),
        import("@fontsource/cascadia-code/latin-700-italic.css"),
      ]),
  },
  {
    id: "monaspace-neon",
    label: "Monaspace Neon",
    family: "Monaspace Neon",
    note: "GitHub's modern take, premium feel.",
    ligatures: true,
    load: () =>
      Promise.all([
        import("@fontsource/monaspace-neon/latin-400.css"),
        import("@fontsource/monaspace-neon/latin-700.css"),
        import("@fontsource/monaspace-neon/latin-400-italic.css"),
        import("@fontsource/monaspace-neon/latin-700-italic.css"),
      ]),
  },
  {
    id: "geist-mono",
    label: "Geist Mono",
    family: "Geist Mono",
    note: "Vercel's, clean and minimal.",
    ligatures: true,
    load: () =>
      Promise.all([
        import("@fontsource/geist-mono/latin-400.css"),
        import("@fontsource/geist-mono/latin-700.css"),
        import("@fontsource/geist-mono/latin-400-italic.css"),
        import("@fontsource/geist-mono/latin-700-italic.css"),
      ]),
  },
  {
    id: "hack",
    label: "Hack",
    family: "Hack",
    note: "Plain characters, terminal clarity.",
    ligatures: false,
    load: () => import("hack-font/build/web/hack.css"),
  },
  {
    id: "ibm-plex-mono",
    label: "IBM Plex Mono",
    family: "IBM Plex Mono",
    note: "Professional, comments read well.",
    ligatures: false,
    load: () =>
      Promise.all([
        import("@fontsource/ibm-plex-mono/latin-400.css"),
        import("@fontsource/ibm-plex-mono/latin-700.css"),
        import("@fontsource/ibm-plex-mono/latin-400-italic.css"),
        import("@fontsource/ibm-plex-mono/latin-700-italic.css"),
      ]),
  },
  {
    id: "source-code-pro",
    label: "Source Code Pro",
    family: "Source Code Pro Variable",
    note: "Adobe's, quiet and dependable.",
    ligatures: false,
    load: () =>
      Promise.all([
        import("@fontsource-variable/source-code-pro/wght.css"),
        import("@fontsource-variable/source-code-pro/wght-italic.css"),
      ]),
  },
  {
    id: "iosevka",
    label: "Iosevka",
    family: "Iosevka",
    note: "Narrowest, most columns on screen.",
    ligatures: true,
    load: () =>
      Promise.all([
        import("@fontsource/iosevka/latin-400.css"),
        import("@fontsource/iosevka/latin-700.css"),
        import("@fontsource/iosevka/latin-400-italic.css"),
        import("@fontsource/iosevka/latin-700-italic.css"),
      ]),
  },
  {
    id: "victor-mono",
    label: "Victor Mono",
    family: "Victor Mono",
    note: "Cursive italic, lovely comments.",
    ligatures: true,
    load: () =>
      Promise.all([
        import("@fontsource/victor-mono/latin-400.css"),
        import("@fontsource/victor-mono/latin-700.css"),
        import("@fontsource/victor-mono/latin-400-italic.css"),
        import("@fontsource/victor-mono/latin-700-italic.css"),
      ]),
  },
];

const loaded = new Set<string>(["jetbrains-mono"]);

/** Load one bundled font's files, once. Safe to call repeatedly. */
export async function loadCodeFont(id: string): Promise<void> {
  const font = CODE_FONTS.find((item) => item.id === id);
  if (!font || loaded.has(id)) return;
  loaded.add(id);
  try {
    await font.load();
  } catch {
    // A font that fails to load falls back to the stack below;
    // editing never waits on typography.
    loaded.delete(id);
  }
}

/** Load every bundled font, for the Preferences preview lines. */
export async function loadAllCodeFonts(): Promise<void> {
  await Promise.all(CODE_FONTS.map((font) => loadCodeFont(font.id)));
}

const FALLBACK = '"JetBrains Mono Variable", "Cascadia Code", Consolas, monospace';

/**
 * The editor and terminal font stack for the current settings.
 * The user's font choice always wins, including over theme
 * extensions, which never set the font family.
 */
/** Bundled fonts come from the official Fonts extension. When it is
 * disabled or uninstalled, Velora falls back to JetBrains Mono, the
 * built-in default. A custom system font is the person's own and
 * keeps working either way. */
export function bundledFontsAvailable(settings: Settings): boolean {
  return extensionActive(
    FONTS_EXTENSION_ID,
    settings.disabledExtensions,
    settings.uninstalledExtensions,
  );
}

export function codeFontStack(settings: Settings): string {
  if (settings.codeFont === "custom") {
    const name = settings.customCodeFont.trim().replace(/[";{}]/g, "");
    if (name) return `"${name}", ${FALLBACK}`;
    return FALLBACK;
  }
  if (!bundledFontsAvailable(settings)) return FALLBACK;
  const font = CODE_FONTS.find((item) => item.id === settings.codeFont);
  if (!font || font.id === "jetbrains-mono") return FALLBACK;
  return `"${font.family}", ${FALLBACK}`;
}

export function codeFontLabel(settings: Settings): string {
  if (settings.codeFont === "custom") {
    return settings.customCodeFont.trim() || "System font";
  }
  if (!bundledFontsAvailable(settings)) return "JetBrains Mono (Fonts extension off)";
  return CODE_FONTS.find((item) => item.id === settings.codeFont)?.label ?? "JetBrains Mono";
}
