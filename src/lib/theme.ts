import type { Accent } from "./types";

/**
 * Accent hex values shared by surfaces that can't read CSS variables -
 * Monaco themes and the terminal. This lives apart from lib/monaco.ts so
 * the terminal doesn't drag the whole editor engine into its chunk just
 * to colour a cursor.
 */
export const ACCENT_HEX: Record<Accent, { dark: string; light: string }> = {
  iris: { dark: "9d8cff", light: "6a56d6" },
  champagne: { dark: "eec27f", light: "a8761a" },
  jade: { dark: "6fd3bd", light: "0e7c68" },
  rose: { dark: "f0a8bc", light: "c0506f" },
  custom: { dark: "c8c8c8", light: "555555" },
};

/** Accent as a hex string for the Rust TermTint core. */
export function accentHex(settings: {
  accent: Accent;
  theme: "dark" | "light";
  customAccent: string;
  extensionTheme: { accent: string } | null;
}): string {
  if (settings.extensionTheme?.accent) return settings.extensionTheme.accent;
  if (settings.accent === "custom") return settings.customAccent;
  return `#${ACCENT_HEX[settings.accent][settings.theme]}`;
}
