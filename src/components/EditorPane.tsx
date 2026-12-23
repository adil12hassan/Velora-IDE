import { useEffect, useRef } from "react";
import type * as Monaco from "monaco-editor";
import { applyEditorTheme, monaco } from "../lib/monaco";
import { documentContent, setCursorPosition } from "../lib/documents";
import type { OpenDocument, SessionViewState, Settings } from "../lib/types";
import type { Indent } from "../lib/editorconfig";
import { codeFontStack, loadSelectedCodeFont, onCodeFontLoaded } from "../lib/fonts";

export type MonacoEditor = Monaco.editor.IStandaloneCodeEditor;

interface EditorPaneProps {
  document: OpenDocument;
  /** Paths still open, so models for closed documents can be disposed. */
  openPaths: string[];
  settings: Settings;
  /** Resolved indentation for the active document: the project's
   *  .editorconfig where it speaks, the tab size setting elsewhere. */
  indent: Indent;
  /** Bump to pull focus into the code (palette, search, new file). */
  focusNonce: number;
  onEdit: (path: string, content: string) => void;
  onBlur: (path: string) => void;
  /** Cursor/scroll remembered for session restore, by document path. */
  initialViewStates: Record<string, SessionViewState>;
  onViewState: (path: string, state: SessionViewState) => void;
  onEditor: (editor: MonacoEditor | null) => void;
}

export function editorOptions(
  settings: Settings,
  indent: Indent = { tabSize: settings.tabSize, insertSpaces: true },
): Monaco.editor.IStandaloneEditorConstructionOptions {
  return {
    fontFamily: codeFontStack(settings),
    fontSize: settings.fontSize,
    lineHeight: 1.65,
    fontLigatures: settings.fontLigatures,
    wordWrap: settings.wordWrap ? "on" : "off",
    minimap: { enabled: settings.minimap, scale: 1, renderCharacters: false },
    lineNumbers: settings.lineNumbers ? "on" : "off",
    lineNumbersMinChars: 3,
    glyphMargin: false,
    folding: true,
    foldingHighlight: false,
    renderLineHighlight: "line",
    renderWhitespace: "selection",
    smoothScrolling: true,
    cursorBlinking: "smooth",
    cursorSmoothCaretAnimation: "on",
    cursorWidth: 2,
    roundedSelection: true,
    scrollBeyondLastLine: false,
    automaticLayout: true,
    padding: { top: 16, bottom: 28 },
    tabSize: indent.tabSize,
    insertSpaces: indent.insertSpaces,
    // Indentation is decided - .editorconfig or the person's setting -
    // so Monaco must not second-guess it from the file's contents.
    // Formatting reads these same model options.
    detectIndentation: false,
    bracketPairColorization: {
      enabled: true,
      independentColorPoolPerBracketType: true,
    },
    guides: { indentation: true, bracketPairs: "active" },
    stickyScroll: { enabled: true },
    suggest: { showWords: true },
    quickSuggestions: { other: true, comments: false, strings: true },
    scrollbar: {
      verticalScrollbarSize: 11,
      horizontalScrollbarSize: 11,
      useShadows: false,
      alwaysConsumeMouseWheel: false,
    },
    overviewRulerBorder: false,
    hideCursorInOverviewRuler: true,
    links: true,
    contextmenu: true,
  };
}

/**
 * Monaco, loaded only when there is code to show.
 *
 * The editor engine is by far the heaviest thing Velora ships, and the
 * welcome screen has no use for it, so this component is a lazy chunk:
 * startup paints glass and type, and Monaco arrives with the first
 * document. Models are managed here directly - one per open document,
 * disposed on close - which also means a reopened or renamed file can
 * never resurrect a stale buffer from somebody's cache.
 */
export default function EditorPane({
  document: doc,
  openPaths,
  settings,
  indent,
  focusNonce,
  onEdit,
  onBlur,
  initialViewStates,
  onViewState,
  onEditor,
}: EditorPaneProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<MonacoEditor | null>(null);
  const modelsRef = useRef(
    new Map<string, { model: Monaco.editor.ITextModel; view: Monaco.editor.ICodeEditorViewState | null }>(),
  );
  const currentPathRef = useRef<string | null>(null);
  const applyingRef = useRef(false);
  const callbacksRef = useRef({ onEdit, onEditor, onBlur, onViewState });
  callbacksRef.current = { onEdit, onEditor, onBlur, onViewState };
  const initialViewStatesRef = useRef(initialViewStates);
  initialViewStatesRef.current = initialViewStates;
  const openPathsRef = useRef(openPaths);
  openPathsRef.current = openPaths;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const indentRef = useRef(indent);
  indentRef.current = indent;

  // Create the editor once; documents come and go as models.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    applyEditorTheme(settingsRef.current);
    const editor = monaco.editor.create(host, editorOptions(settingsRef.current, indentRef.current));
    editorRef.current = editor;
    callbacksRef.current.onEditor(editor);

    const changed = editor.onDidChangeModelContent(() => {
      if (applyingRef.current) return;
      const path = currentPathRef.current;
      if (path) callbacksRef.current.onEdit(path, editor.getValue());
    });
    const rememberView = () => {
      const path = currentPathRef.current;
      const position = editor.getPosition();
      if (!path || !position) return;
      callbacksRef.current.onViewState(path, {
        line: position.lineNumber,
        column: position.column,
        scrollTop: editor.getScrollTop(),
      });
    };
    const cursor = editor.onDidChangeCursorPosition((event) => {
      setCursorPosition(event.position.lineNumber, event.position.column);
      rememberView();
    });
    const scroll = editor.onDidScrollChange(rememberView);
    const blur = editor.onDidBlurEditorText(() => {
      const path = currentPathRef.current;
      if (path) callbacksRef.current.onBlur(path);
    });

    return () => {
      changed.dispose();
      cursor.dispose();
      scroll.dispose();
      blur.dispose();
      callbacksRef.current.onEditor(null);
      editor.dispose();
      for (const { model } of modelsRef.current.values()) model.dispose();
      modelsRef.current.clear();
      editorRef.current = null;
      currentPathRef.current = null;
    };
  }, []);

  useEffect(() => {
    applyEditorTheme(settings);
    editorRef.current?.updateOptions(editorOptions(settings, indent));
    // The model carries the options formatting actually reads.
    editorRef.current?.getModel()?.updateOptions({
      tabSize: indent.tabSize,
      insertSpaces: indent.insertSpaces,
    });
    // The chosen webfont loads lazily, after Monaco has already
    // measured the fallback. When it lands, measure again and
    // re-apply the options so the new font really shows.
    void loadSelectedCodeFont(settings);
  }, [settings, indent]);

  useEffect(
    () =>
      onCodeFontLoaded(() => {
        const editor = editorRef.current;
        if (!editor) return;
        monaco.editor.remeasureFonts();
        editor.updateOptions(editorOptions(settingsRef.current, indentRef.current));
        editor.layout();
      }),
    [],
  );

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    if (currentPathRef.current && currentPathRef.current !== doc.path) {
      const leaving = modelsRef.current.get(currentPathRef.current);
      if (leaving) leaving.view = editor.saveViewState();
    }
    let entry = modelsRef.current.get(doc.path);
    const text = documentContent(doc.path);
    if (!entry) {
      entry = {
        // A real file URI, or Monaco's TypeScript worker can't find the
        // source it's being asked about and says so in the console.
        model: monaco.editor.createModel(
          text,
          doc.language,
          monaco.Uri.file(doc.path),
        ),
        view: null,
      };
      modelsRef.current.set(doc.path, entry);
    } else {
      if (entry.model.getLanguageId() !== doc.language) {
        monaco.editor.setModelLanguage(entry.model, doc.language);
      }
      // The store mirrors every edit, so a mismatch means the text
      // changed behind the model - a reopen after disk changed, say.
      if (entry.model.getValue() !== text) {
        applyingRef.current = true;
        entry.model.setValue(text);
        applyingRef.current = false;
      }
    }
    currentPathRef.current = doc.path;
    if (editor.getModel() !== entry.model) {
      editor.setModel(entry.model);
      if (entry.view) editor.restoreViewState(entry.view);
      else {
        const remembered = initialViewStatesRef.current[doc.path];
        if (remembered) {
          editor.setPosition({ lineNumber: remembered.line, column: remembered.column });
          editor.setScrollTop(remembered.scrollTop);
        }
      }
      const position = editor.getPosition();
      if (position) setCursorPosition(position.lineNumber, position.column);
    }
    entry.model.updateOptions({
      tabSize: indentRef.current.tabSize,
      insertSpaces: indentRef.current.insertSpaces,
    });
    // Dispose models whose documents closed or were renamed away, now
    // that the editor is safely standing on a live one.
    const open = new Set(openPathsRef.current);
    for (const [path, model] of modelsRef.current) {
      if (!open.has(path)) {
        model.model.dispose();
        modelsRef.current.delete(path);
      }
    }
  }, [doc.path, doc.language]);

  useEffect(() => {
    if (focusNonce > 0) editorRef.current?.focus();
  }, [focusNonce]);

  return <div ref={hostRef} className="h-full w-full" />;
}
