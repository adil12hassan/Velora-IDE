import { useCallback, useEffect, useRef } from "react";
import type * as Monaco from "monaco-editor";
import { applyEditorTheme, monaco } from "../lib/monaco";
import { documentContent, setCursorPosition } from "../lib/documents";
import type { OpenDocument, SessionViewState, Settings } from "../lib/types";
import type { Indent } from "../lib/editorconfig";
import type { Problem, ProblemSeverity } from "../lib/problems";
import { codeFontStack, loadSelectedCodeFont, onCodeFontLoaded } from "../lib/fonts";

export type MonacoEditor = Monaco.editor.IStandaloneCodeEditor;

interface EditorPaneProps {
  document: OpenDocument;
  /** Paths still open, so models for closed documents can be disposed. */
  openPaths: string[];
  /**
   * Every open document, so each loaded text file keeps a model - and
   * therefore real markers - even while another document is on the
   * sheet. Restored tabs that have not been read from disk yet are
   * skipped: there is no honest text to check until they load.
   */
  openDocuments: OpenDocument[];
  /** Real Monaco markers across every open model, debounced lightly. */
  onProblems: (problems: Problem[]) => void;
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
  openDocuments,
  onProblems,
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
  const callbacksRef = useRef({ onEdit, onEditor, onBlur, onViewState, onProblems });
  callbacksRef.current = { onEdit, onEditor, onBlur, onViewState, onProblems };
  const initialViewStatesRef = useRef(initialViewStates);
  initialViewStatesRef.current = initialViewStates;
  const openPathsRef = useRef(openPaths);
  openPathsRef.current = openPaths;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const indentRef = useRef(indent);
  indentRef.current = indent;

  const problemsTimer = useRef<number | undefined>(undefined);

  /**
   * Read every marker Monaco holds and hand the studio plain shapes.
   * Only file models that belong to an open document count: the diff
   * sheet's velora-diff models are read-only copies, and their
   * complaints would point at a file nobody can jump to from here.
   * The marker URI is the real file path (models are created with
   * Uri.file), matched back to the document's own spelling of it.
   */
  const publishProblems = useCallback(() => {
    const open = new Map(
      openPathsRef.current.map((path) => [path.replace(/\\/g, "/").toLowerCase(), path]),
    );
    const severityOf = (value: Monaco.MarkerSeverity): ProblemSeverity =>
      value === monaco.MarkerSeverity.Error
        ? "error"
        : value === monaco.MarkerSeverity.Warning
          ? "warning"
          : value === monaco.MarkerSeverity.Info
            ? "info"
            : "hint";
    const seen = new Set<string>();
    const problems: Problem[] = [];
    for (const marker of monaco.editor.getModelMarkers({})) {
      if (marker.resource.scheme !== "file") continue;
      const path = open.get(
        marker.resource.fsPath.replace(/\\/g, "/").toLowerCase(),
      );
      if (!path) continue;
      const problem: Problem = {
        path,
        severity: severityOf(marker.severity),
        message: marker.message,
        line: marker.startLineNumber,
        column: marker.startColumn,
        endLine: marker.endLineNumber,
        endColumn: marker.endColumn,
        source: marker.source ?? null,
        code:
          marker.code === undefined
            ? null
            : typeof marker.code === "string"
              ? marker.code
              : marker.code.value,
      };
      const key = [
        problem.path, problem.severity, problem.message,
        problem.line, problem.column, problem.endLine, problem.endColumn,
      ].join("\n");
      if (seen.has(key)) continue;
      seen.add(key);
      problems.push(problem);
    }
    const rank: Record<ProblemSeverity, number> = {
      error: 0, warning: 1, info: 2, hint: 3,
    };
    problems.sort(
      (a, b) =>
        a.path.localeCompare(b.path) ||
        a.line - b.line ||
        a.column - b.column ||
        rank[a.severity] - rank[b.severity],
    );
    callbacksRef.current.onProblems(problems);
  }, []);

  const scheduleProblems = useCallback(() => {
    window.clearTimeout(problemsTimer.current);
    problemsTimer.current = window.setTimeout(publishProblems, 150);
  }, [publishProblems]);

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
    // Markers land asynchronously from the language workers; a light
    // debounce keeps a burst of typing from re-rendering the panel
    // badge on every keystroke.
    const markers = monaco.editor.onDidChangeMarkers(scheduleProblems);
    scheduleProblems();

    return () => {
      changed.dispose();
      cursor.dispose();
      scroll.dispose();
      blur.dispose();
      markers.dispose();
      window.clearTimeout(problemsTimer.current);
      // The models die with the editor, so their problems die too -
      // no stale badge pointing at files that are no longer open.
      callbacksRef.current.onProblems([]);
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
        // Reuse a model the open-documents pass already made.
        model:
          monaco.editor.getModel(monaco.Uri.file(doc.path)) ??
          monaco.editor.createModel(text, doc.language, monaco.Uri.file(doc.path)),
        view: null,
      };
      // A reused model should already mirror the store; if it does
      // not, the store wins, same as the existing-entry path below.
      if (entry.model.getValue() !== text) {
        applyingRef.current = true;
        entry.model.setValue(text);
        applyingRef.current = false;
      }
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
    scheduleProblems();
  }, [doc.path, doc.language, scheduleProblems]);

  // Keep a model for every loaded open document, not just the one on
  // the sheet, so Problems really covers the open files. A model that
  // already exists follows the document store when it is not the one
  // being edited - a project-wide replace or an external change can
  // rewrite a background buffer, and its markers should follow.
  useEffect(() => {
    const open = new Set(openDocuments.map((item) => item.path));
    for (const item of openDocuments) {
      if (item.kind === "image" || item.loaded === false) continue;
      const text = documentContent(item.path);
      const entry = modelsRef.current.get(item.path);
      if (!entry) {
        // Another surface may have left a model on this URI; reuse it
        // rather than asking Monaco for a second one it will refuse.
        const existing = monaco.editor.getModel(monaco.Uri.file(item.path));
        modelsRef.current.set(item.path, {
          model:
            existing ??
            monaco.editor.createModel(text, item.language, monaco.Uri.file(item.path)),
          view: null,
        });
        const created = modelsRef.current.get(item.path);
        if (created && created.model.getLanguageId() !== item.language) {
          monaco.editor.setModelLanguage(created.model, item.language);
        }
        if (created && created.model.getValue() !== text && currentPathRef.current !== item.path) {
          created.model.setValue(text);
        }
      } else if (entry.model.getLanguageId() !== item.language) {
        monaco.editor.setModelLanguage(entry.model, item.language);
      }
      if (
        entry &&
        currentPathRef.current !== item.path &&
        entry.model.getValue() !== text
      ) {
        entry.model.setValue(text);
      }
    }
    for (const [path, entry] of modelsRef.current) {
      if (!open.has(path) && currentPathRef.current !== path) {
        entry.model.dispose();
        modelsRef.current.delete(path);
      }
    }
    scheduleProblems();
  }, [openDocuments, scheduleProblems]);

  useEffect(() => {
    if (focusNonce > 0) editorRef.current?.focus();
  }, [focusNonce]);

  return <div ref={hostRef} className="h-full w-full" />;
}
