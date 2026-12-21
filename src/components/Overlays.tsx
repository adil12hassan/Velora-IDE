import { useEffect, useRef, useState } from "react";
import { CircleAlert, FilePlus2, FolderPlus, LoaderCircle } from "lucide-react";

export interface ConfirmState {
  title: string;
  body: string;
  primaryLabel: string;
  onPrimary: () => void | Promise<void>;
  secondaryLabel?: string;
  onSecondary?: () => void | Promise<void>;
}

/** A centred sheet for decisions that deserve a moment of attention. */
export function ConfirmSheet({
  confirm,
  onCancel,
}: {
  confirm: ConfirmState;
  onCancel: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const run = async (action?: () => void | Promise<void>) => {
    if (!action) return;
    setBusy(true);
    try {
      await action();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="scrim anim-fade fixed inset-0 z-[60] flex items-center justify-center p-6">
      <div className="glass-island anim-sheet w-full max-w-[440px] rounded-[32px] p-7">
        <span
          className="flex h-11 w-11 items-center justify-center rounded-full"
          style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
        >
          <CircleAlert size={19} />
        </span>
        <h2
          className="font-display mt-4 text-ink"
          style={{ fontSize: 24, fontWeight: 550, lineHeight: 1.15 }}
        >
          {confirm.title}
        </h2>
        <p className="mt-2.5 text-[13.5px] leading-relaxed text-ink2">{confirm.body}</p>
        <div className="mt-6 flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            className="btn-primary"
            disabled={busy}
            onClick={() => void run(confirm.onPrimary)}
          >
            {busy && <LoaderCircle size={14} className="animate-spin" />}
            {confirm.primaryLabel}
          </button>
          {confirm.secondaryLabel && (
            <button
              type="button"
              className="btn-quiet"
              disabled={busy}
              onClick={() => void run(confirm.onSecondary)}
            >
              {confirm.secondaryLabel}
            </button>
          )}
          <button
            type="button"
            className="rounded-full px-3 py-2 text-[13px] font-[550] text-ink3 transition-colors hover:text-ink"
            disabled={busy}
            onClick={onCancel}
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

export function NewEntrySheet({
  kind,
  projectName,
  onClose,
  onCreate,
}: {
  kind: "file" | "directory";
  projectName: string;
  onClose: () => void;
  onCreate: (relativePath: string) => Promise<string | null>;
}) {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const submit = async () => {
    const relative = value.trim().replace(/^[\\/]+/, "");
    if (!relative) {
      setError("Give it a name first.");
      return;
    }
    if (relative.split(/[\\/]/).includes("..")) {
      setError("Paths stay inside the project - no “..” here.");
      return;
    }
    setBusy(true);
    const problem = await onCreate(relative);
    setBusy(false);
    if (problem) setError(problem);
  };

  return (
    <div
      className="scrim anim-fade fixed inset-0 z-[60] flex items-start justify-center px-6 pt-[16vh]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="glass-island anim-settle w-full max-w-[480px] rounded-[32px] p-6">
        <div className="flex items-center gap-3.5">
          <span
            className="flex h-10 w-10 flex-none items-center justify-center rounded-full"
            style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
          >
            {kind === "file" ? <FilePlus2 size={17} /> : <FolderPlus size={17} />}
          </span>
          <div>
            <h2 className="font-display text-[20px] font-[560] text-ink">
              New {kind === "file" ? "file" : "folder"}
            </h2>
            <p className="text-[12px] text-ink3">in {projectName}</p>
          </div>
        </div>

        <form
          className="mt-5"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <input
            ref={inputRef}
            value={value}
            onChange={(event) => {
              setValue(event.target.value);
              setError(null);
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") onClose();
            }}
            placeholder={kind === "file" ? "src/components/Card.tsx" : "src/components"}
            className="field !rounded-2xl !px-4 !py-3 font-mono !text-[13px]"
          />
          <p className="mt-2 px-1 text-[11.5px] text-ink3">
            Folders in the path are created for you. The Rust core refuses
            anything that would land outside the project.
          </p>
          {error && (
            <p className="mt-3 rounded-2xl border border-line bg-glass-soft px-4 py-2.5 text-[12.5px] text-ink2">
              {error}
            </p>
          )}
          <div className="mt-5 flex items-center gap-2.5">
            <button type="submit" className="btn-primary" disabled={busy}>
              {busy && <LoaderCircle size={14} className="animate-spin" />}
              Create {kind === "file" ? "file" : "folder"}
            </button>
            <button type="button" className="btn-quiet" onClick={onClose}>
              Cancel
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export interface Notice {
  id: number;
  message: string;
  kind: "success" | "error" | "info";
}

/** A quiet pill that appears above the dock and leaves on its own. */
export function NoticePill({ notice }: { notice: Notice }) {
  const colour =
    notice.kind === "error"
      ? "var(--rose)"
      : notice.kind === "success"
        ? "var(--jade)"
        : "var(--accent)";
  return (
    <div className="anim-sheet pointer-events-none fixed right-6 bottom-24 z-[70] max-w-[380px]">
      <div className="glass-island flex items-start gap-3 rounded-[22px] px-4.5 py-3.5">
        <span
          aria-hidden
          className="mt-[5px] h-2 w-2 flex-none rounded-full"
          style={{ background: colour, boxShadow: `0 0 10px ${colour}` }}
        />
        <p className="text-[12.5px] leading-relaxed text-ink">{notice.message}</p>
      </div>
    </div>
  );
}
