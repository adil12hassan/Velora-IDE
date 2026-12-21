import { useState } from "react";
import { CircleAlert, LoaderCircle, Trash2 } from "lucide-react";

export interface ConfirmState {
  title: string;
  body: string;
  primaryLabel: string;
  onPrimary: () => void | Promise<void>;
  secondaryLabel?: string;
  onSecondary?: () => void | Promise<void>;
  tertiaryLabel?: string;
  onTertiary?: () => void | Promise<void>;
  /** Destructive decisions wear rose, not the accent. */
  danger?: boolean;
  onCancel?: () => void;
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
          style={
            confirm.danger
              ? {
                  background: "color-mix(in srgb, var(--rose) 16%, transparent)",
                  color: "var(--rose)",
                }
              : { background: "var(--accent-soft)", color: "var(--accent)" }
          }
        >
          {confirm.danger ? <Trash2 size={18} /> : <CircleAlert size={19} />}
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
            style={
              confirm.danger
                ? {
                    background:
                      "linear-gradient(180deg, var(--rose), color-mix(in srgb, var(--rose) 72%, #7a2438))",
                    color: "#fff5f7",
                  }
                : undefined
            }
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
          {confirm.tertiaryLabel && (
            <button type="button" className="btn-quiet" disabled={busy} onClick={() => void run(confirm.onTertiary)}>
              {confirm.tertiaryLabel}
            </button>
          )}
          <button
            type="button"
            className="rounded-full px-3 py-2 text-[13px] font-[550] text-ink3 transition-colors hover:text-ink"
            disabled={busy}
            onClick={() => {
              confirm.onCancel?.();
              onCancel();
            }}
          >
            Cancel
          </button>
        </div>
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
