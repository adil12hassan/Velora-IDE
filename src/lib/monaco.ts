import { loader } from "@monaco-editor/react";
import * as monaco from "monaco-editor";
import editorWorker from "monaco-editor/editor/editor.worker?worker";
import jsonWorker from "monaco-editor/language/json/json.worker?worker";
import cssWorker from "monaco-editor/language/css/css.worker?worker";
import htmlWorker from "monaco-editor/language/html/html.worker?worker";
import tsWorker from "monaco-editor/language/typescript/ts.worker?worker";
import type { Accent, Settings } from "./types";

/**
 * Monaco, bundled rather than fetched. Velora makes no network requests:
 * the editor engine and every language worker ship inside the app, so it
 * works the same on a plane as it does at a desk.
 */

self.MonacoEnvironment = {
  getWorker(_workerId: string, label: string) {
    if (label === "json") return new jsonWorker();
    if (label === "css" || label === "scss" || label === "less")
      return new cssWorker();
    if (label === "html" || label === "handlebars" || label === "razor")
      return new htmlWorker();
    if (label === "typescript" || label === "javascript")
      return new tsWorker();
    return new editorWorker();
  },
};

loader.config({ monaco });

// The TypeScript service has no view of the project on disk yet, so its
// "cannot find module" complaints would be noise rather than help. Syntax
// checking stays on; semantic checking arrives with real language servers.
for (const defaults of [
  monaco.typescript.typescriptDefaults,
  monaco.typescript.javascriptDefaults,
]) {
  defaults.setDiagnosticsOptions({
    noSemanticValidation: true,
    noSyntaxValidation: false,
  });
  defaults.setCompilerOptions({
    target: monaco.typescript.ScriptTarget.ESNext,
    module: monaco.typescript.ModuleKind.ESNext,
    moduleResolution: monaco.typescript.ModuleResolutionKind.NodeJs,
    jsx: monaco.typescript.JsxEmit.ReactJSX,
    allowJs: true,
    strict: true,
    esModuleInterop: true,
    skipLibCheck: true,
  });
}

export const ACCENT_HEX: Record<Accent, { dark: string; light: string }> = {
  iris: { dark: "9d8cff", light: "6a56d6" },
  champagne: { dark: "eec27f", light: "a8761a" },
  jade: { dark: "6fd3bd", light: "0e7c68" },
  rose: { dark: "f0a8bc", light: "c0506f" },
};

/**
 * Velora's own editor themes. The ground colour matches the sheet the
 * editor sits on exactly, so there is no visible seam where the editor
 * begins - the sheet simply becomes code.
 */
export function applyEditorTheme(settings: Settings): string {
  const dark = settings.theme === "dark";
  const accent = ACCENT_HEX[settings.accent][settings.theme];
  const name = dark ? "velora-dark" : "velora-light";

  monaco.editor.defineTheme(name, {
    base: dark ? "vs-dark" : "vs",
    inherit: true,
    rules: dark
      ? [
          { token: "", foreground: "e6e4f2" },
          { token: "comment", foreground: "6f6b8c", fontStyle: "italic" },
          { token: "keyword", foreground: "b8a6ff" },
          { token: "keyword.control", foreground: "b8a6ff" },
          { token: "string", foreground: "a8dcb8" },
          { token: "string.escape", foreground: "7fd1c0" },
          { token: "number", foreground: "f0c98a" },
          { token: "regexp", foreground: "f0a8bc" },
          { token: "type", foreground: "8fd4d9" },
          { token: "type.identifier", foreground: "8fd4d9" },
          { token: "class", foreground: "8fd4d9" },
          { token: "interface", foreground: "8fd4d9" },
          { token: "function", foreground: "a8c8ff" },
          { token: "variable", foreground: "e6e4f2" },
          { token: "variable.parameter", foreground: "d8c8f0" },
          { token: "constant", foreground: "f0c98a" },
          { token: "tag", foreground: "f0a8a0" },
          { token: "attribute.name", foreground: "d8c8a8" },
          { token: "attribute.value", foreground: "a8dcb8" },
          { token: "delimiter", foreground: "9a95b8" },
          { token: "operator", foreground: "b8b2d4" },
          { token: "key", foreground: "a8c8ff" },
          { token: "metatag", foreground: "b8a6ff" },
          { token: "annotation", foreground: "f0c98a" },
        ]
      : [
          { token: "", foreground: "2c2a3a" },
          { token: "comment", foreground: "9a94ae", fontStyle: "italic" },
          { token: "keyword", foreground: "6a4fd0" },
          { token: "keyword.control", foreground: "6a4fd0" },
          { token: "string", foreground: "1e7a4a" },
          { token: "string.escape", foreground: "0e7c68" },
          { token: "number", foreground: "a86a10" },
          { token: "regexp", foreground: "c0506f" },
          { token: "type", foreground: "0e7490" },
          { token: "type.identifier", foreground: "0e7490" },
          { token: "class", foreground: "0e7490" },
          { token: "interface", foreground: "0e7490" },
          { token: "function", foreground: "2456b8" },
          { token: "variable", foreground: "2c2a3a" },
          { token: "variable.parameter", foreground: "5a4a80" },
          { token: "constant", foreground: "a86a10" },
          { token: "tag", foreground: "b8402e" },
          { token: "attribute.name", foreground: "8a6210" },
          { token: "attribute.value", foreground: "1e7a4a" },
          { token: "delimiter", foreground: "7a7494" },
          { token: "operator", foreground: "5a5474" },
          { token: "key", foreground: "2456b8" },
          { token: "metatag", foreground: "6a4fd0" },
          { token: "annotation", foreground: "a86a10" },
        ],
    colors: dark
      ? {
          "editor.background": "#151827",
          "editor.foreground": "#e6e4f2",
          "editor.lineHighlightBackground": "#ffffff07",
          "editorLineNumber.foreground": "#4d4870",
          "editorLineNumber.activeForeground": "#a49cc8",
          "editorCursor.foreground": `#${accent}`,
          "editor.selectionBackground": `#${accent}33`,
          "editor.inactiveSelectionBackground": `#${accent}1f`,
          "editor.selectionHighlightBackground": "#ffffff10",
          "editor.wordHighlightBackground": "#ffffff0d",
          "editor.findMatchBackground": `#${accent}55`,
          "editor.findMatchHighlightBackground": `#${accent}2a`,
          "editorIndentGuide.background1": "#ffffff0d",
          "editorIndentGuide.activeBackground1": "#ffffff26",
          "editorBracketMatch.background": "#ffffff14",
          "editorBracketMatch.border": "#00000000",
          "editorGutter.background": "#151827",
          "editorWidget.background": "#22263e",
          "editorWidget.border": "#ffffff1a",
          "editorSuggestWidget.background": "#22263e",
          "editorSuggestWidget.border": "#ffffff1a",
          "editorSuggestWidget.selectedBackground": `#${accent}33`,
          "editorHoverWidget.background": "#22263e",
          "editorHoverWidget.border": "#ffffff1a",
          "scrollbar.shadow": "#00000000",
          "scrollbarSlider.background": "#ffffff1c",
          "scrollbarSlider.hoverBackground": "#ffffff30",
          "scrollbarSlider.activeBackground": "#ffffff40",
          "minimap.background": "#151827",
          "editorStickyScroll.background": "#191c2e",
          "editorStickyScrollHover.background": "#1f2338",
          "editorError.foreground": "#f09090",
          "editorWarning.foreground": "#eec27f",
          focusBorder: "#00000000",
        }
      : {
          "editor.background": "#fdfcf8",
          "editor.foreground": "#2c2a3a",
          "editor.lineHighlightBackground": "#2c2a3a07",
          "editorLineNumber.foreground": "#c2bccd",
          "editorLineNumber.activeForeground": "#7a7494",
          "editorCursor.foreground": `#${accent}`,
          "editor.selectionBackground": `#${accent}2e`,
          "editor.inactiveSelectionBackground": `#${accent}1a`,
          "editor.selectionHighlightBackground": "#2c2a3a0d",
          "editor.wordHighlightBackground": "#2c2a3a0a",
          "editor.findMatchBackground": `#${accent}4d`,
          "editor.findMatchHighlightBackground": `#${accent}24`,
          "editorIndentGuide.background1": "#2c2a3a0f",
          "editorIndentGuide.activeBackground1": "#2c2a3a2b",
          "editorBracketMatch.background": "#2c2a3a12",
          "editorBracketMatch.border": "#00000000",
          "editorGutter.background": "#fdfcf8",
          "editorWidget.background": "#ffffff",
          "editorWidget.border": "#2c2a3a1a",
          "editorSuggestWidget.background": "#ffffff",
          "editorSuggestWidget.border": "#2c2a3a1a",
          "editorSuggestWidget.selectedBackground": `#${accent}24`,
          "editorHoverWidget.background": "#ffffff",
          "editorHoverWidget.border": "#2c2a3a1a",
          "scrollbar.shadow": "#00000000",
          "scrollbarSlider.background": "#2c2a3a1f",
          "scrollbarSlider.hoverBackground": "#2c2a3a33",
          "scrollbarSlider.activeBackground": "#2c2a3a45",
          "minimap.background": "#fdfcf8",
          "editorStickyScroll.background": "#f7f5ee",
          "editorStickyScrollHover.background": "#f1eee4",
          "editorError.foreground": "#c0392b",
          "editorWarning.foreground": "#a8761a",
          focusBorder: "#00000000",
        },
  });

  monaco.editor.setTheme(name);
  return name;
}

export { monaco };
