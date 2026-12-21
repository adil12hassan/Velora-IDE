import { useEffect, useRef } from "react";
import type * as Monaco from "monaco-editor";
import { applyEditorTheme, monaco } from "../lib/monaco";
import { editorOptions } from "./EditorPane";
import type { GitDiff, Settings } from "../lib/types";

interface DiffPaneProps {
  diff: GitDiff;
  language: string;
  settings: Settings;
}

/**
 * A real side-by-side diff on the editor sheet, read-only on both sides.
 * The text comes from git through the Rust core; nothing here can edit
 * the working tree by accident, and the way back to the code is the
 * button App keeps above it.
 */
export default function DiffPane({ diff, language, settings }: DiffPaneProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<Monaco.editor.IStandaloneDiffEditor | null>(null);
  const counter = useRef(0);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    applyEditorTheme(settingsRef.current);
    const editor = monaco.editor.createDiffEditor(host, {
      ...editorOptions(settingsRef.current),
      readOnly: true,
      originalEditable: false,
      renderSideBySide: true,
      renderSideBySideInlineBreakpoint: 720,
      enableSplitViewResizing: true,
      renderIndicators: true,
      renderOverviewRuler: true,
      minimap: { enabled: false },
      stickyScroll: { enabled: false },
      diffWordWrap: settingsRef.current.wordWrap ? "on" : "off",
      hideUnchangedRegions: { enabled: false },
    });
    editorRef.current = editor;
    return () => {
      const model = editor.getModel();
      editor.dispose();
      model?.original.dispose();
      model?.modified.dispose();
      editorRef.current = null;
    };
  }, []);

  useEffect(() => {
    applyEditorTheme(settings);
    editorRef.current?.updateOptions({
      ...editorOptions(settings),
      readOnly: true,
      minimap: { enabled: false },
      stickyScroll: { enabled: false },
      diffWordWrap: settings.wordWrap ? "on" : "off",
    });
  }, [settings]);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    const previous = editor.getModel();
    const stamp = ++counter.current;
    const name = diff.path.split("/").pop() ?? "file";
    editor.setModel({
      original: monaco.editor.createModel(
        diff.original,
        language,
        monaco.Uri.parse(`velora-diff:///${stamp}/original/${name}`),
      ),
      modified: monaco.editor.createModel(
        diff.modified,
        language,
        monaco.Uri.parse(`velora-diff:///${stamp}/modified/${name}`),
      ),
    });
    previous?.original.dispose();
    previous?.modified.dispose();
  }, [diff, language]);

  return <div ref={hostRef} className="h-full w-full" />;
}
