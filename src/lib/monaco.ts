import * as monaco from "monaco-editor";
import editorWorker from "monaco-editor/esm/vs/editor/editor.worker?worker";
import jsonWorker from "monaco-editor/esm/vs/language/json/json.worker?worker";
import cssWorker from "monaco-editor/esm/vs/language/css/css.worker?worker";
import htmlWorker from "monaco-editor/esm/vs/language/html/html.worker?worker";
import tsWorker from "monaco-editor/esm/vs/language/typescript/ts.worker?worker";
import type { Settings } from "./types";
import { ACCENT_HEX } from "./theme";
import { snippetsFor } from "./extensions";

/**
 * Monaco, bundled rather than fetched. Velora makes no network requests:
 * the editor engine and every language worker ship inside the app, so it
 * works the same on a plane as it does at a desk.
 */

window.MonacoEnvironment = {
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


// The TypeScript service has no view of the project on disk yet, so its
// "cannot find module" complaints would be noise rather than help. Syntax
// checking stays on; semantic checking arrives with real language servers.
for (const defaults of [
  monaco.languages.typescript.typescriptDefaults,
  monaco.languages.typescript.javascriptDefaults,
]) {
  defaults.setDiagnosticsOptions({
    noSemanticValidation: true,
    noSyntaxValidation: false,
  });
  defaults.setCompilerOptions({
    target: monaco.languages.typescript.ScriptTarget.ESNext,
    module: monaco.languages.typescript.ModuleKind.ESNext,
    moduleResolution: monaco.languages.typescript.ModuleResolutionKind.NodeJs,
    jsx: monaco.languages.typescript.JsxEmit.ReactJSX,
    allowJs: true,
    strict: true,
    esModuleInterop: true,
    skipLibCheck: true,
  });
}

/**
 * Declarative extension snippets, offered in completion for their
 * language. Providers read the live registry, so enabling or
 * disabling an extension takes effect without a restart.
 */
for (const language of [
  "typescript", "javascript", "rust", "python", "go", "java", "cpp", "c",
  "csharp", "php", "html", "css", "markdown", "json", "yaml", "toml",
  "shell", "powershell", "sql", "lua", "ruby", "kotlin", "swift", "dart",
]) {
  monaco.languages.registerCompletionItemProvider(language, {
    provideCompletionItems(model, position) {
      const word = model.getWordUntilPosition(position);
      const range = {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endColumn: word.endColumn,
      };
      return {
        suggestions: snippetsFor(language).map((item) => ({
          label: item.label ?? item.prefix,
          kind: monaco.languages.CompletionItemKind.Snippet,
          insertText: item.body,
          insertTextRules:
            monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
          detail: item.description ?? "Extension snippet",
          filterText: item.prefix,
          range,
        })),
      };
    },
  });
}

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
          "diffEditor.insertedTextBackground": "#7fd1c026",
          "diffEditor.removedTextBackground": "#e8a2b426",
          "diffEditor.insertedLineBackground": "#7fd1c014",
          "diffEditor.removedLineBackground": "#e8a2b414",
          "diffEditorGutter.insertedLineBackground": "#7fd1c01f",
          "diffEditorGutter.removedLineBackground": "#e8a2b41f",
          "diffEditorOverview.insertedForeground": "#7fd1c099",
          "diffEditorOverview.removedForeground": "#e8a2b499",
          "diffEditor.border": "#ffffff14",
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
          "diffEditor.insertedTextBackground": "#147a6826",
          "diffEditor.removedTextBackground": "#c45c7826",
          "diffEditor.insertedLineBackground": "#147a6812",
          "diffEditor.removedLineBackground": "#c45c7812",
          "diffEditorGutter.insertedLineBackground": "#147a681c",
          "diffEditorGutter.removedLineBackground": "#c45c781c",
          "diffEditorOverview.insertedForeground": "#147a6899",
          "diffEditorOverview.removedForeground": "#c45c7899",
          "diffEditor.border": "#2c2a3a14",
          focusBorder: "#00000000",
        },
  });

  const extTheme = settings.extensionTheme;
  if (extTheme) {
    const token = (key: string, fallback: string) =>
      (extTheme.editor[key] ?? fallback).replace(/^#/, "");
    monaco.editor.defineTheme("velora-extension", {
      base: dark ? "vs-dark" : "vs",
      inherit: true,
      rules: [
        { token: "", foreground: extTheme.text.replace(/^#/, "") },
        { token: "comment", foreground: token("comment", "6f6b8c"), fontStyle: "italic" },
        { token: "keyword", foreground: token("keyword", "b8a6ff") },
        { token: "string", foreground: token("string", "a8dcb8") },
        { token: "number", foreground: token("number", "f0c98a") },
        { token: "function", foreground: token("function", "a8c8ff") },
        { token: "type", foreground: token("type", "8fd4d9") },
      ],
      colors: {
        "editor.background": extTheme.surface,
        "editor.foreground": extTheme.text,
        "editorCursor.foreground": extTheme.accent,
        "editor.selectionBackground": `${extTheme.accent}33`,
        "minimap.background": extTheme.surface,
        "editorGutter.background": extTheme.surface,
      },
    });
    monaco.editor.setTheme("velora-extension");
    return "velora-extension";
  }

  monaco.editor.setTheme(name);
  return name;
}

export { monaco };
