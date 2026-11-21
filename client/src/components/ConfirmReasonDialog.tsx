import { useEffect, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, X } from "lucide-react";

/**
 * Confirmation for a destructive action: a short explanation, a required reason (stored and
 * written to the audit log), and optionally the school's name typed exactly. Render it with a
 * `key` so each use starts empty.
 */
export default function ConfirmReasonDialog({
  title,
  children,
  confirmLabel,
  busyLabel = "Working...",
  typeToConfirm,
  onConfirm,
  onClose,
}: {
  title: string;
  children: ReactNode;
  confirmLabel: string;
  busyLabel?: string;
  /** When given, the user must type this text exactly (e.g. the school name). */
  typeToConfirm?: string;
  /** Throw to show the error in the dialog; resolve to close it. */
  onConfirm: (input: { reason: string; typed: string }) => Promise<void>;
  onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    reasonRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busyRef.current) onCloseRef.current();
    };
    document.addEventListener("keydown", onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      previouslyFocused?.focus();
    };
  }, []);

  const reasonOk = reason.trim().length >= 3;
  const typedOk = typeToConfirm === undefined || typed.trim() === typeToConfirm.trim();
  const close = () => {
    if (!busy) onClose();
  };

  async function confirm() {
    if (!reasonOk || !typedOk) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm({ reason: reason.trim(), typed: typed.trim() });
    } catch (err: any) {
      setError(err?.response?.data?.error?.message ?? err?.message ?? "Something went wrong. Nothing was changed.");
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[80] flex items-end justify-center bg-cx-night/70 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={close}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-reason-title"
        onClick={(event) => event.stopPropagation()}
        className="w-full max-w-md overflow-hidden rounded-t-3xl bg-white shadow-[0_30px_80px_-20px_rgba(4,21,20,0.6)] sm:rounded-3xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-cx-border px-5 py-4">
          <div className="flex min-w-0 items-center gap-3">
            <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-red-600 text-white">
              <AlertTriangle size={18} aria-hidden="true" />
            </span>
            <h2 id="confirm-reason-title" className="text-lg font-semibold">
              {title}
            </h2>
          </div>
          <button
            type="button"
            onClick={close}
            aria-label="Close"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-cx-muted transition-colors hover:bg-cx-tint hover:text-cx-text"
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-4 px-5 py-5">
          <div className="space-y-2 text-sm text-cx-muted">{children}</div>

          <div>
            <label htmlFor="confirm-reason" className="cx-label">
              Reason (required)
            </label>
            <textarea
              id="confirm-reason"
              ref={reasonRef}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={500}
              rows={2}
              placeholder="For example, the student left the school"
              className="cx-input mt-1 w-full"
            />
          </div>

          {typeToConfirm !== undefined && (
            <div>
              <label htmlFor="confirm-typed" className="cx-label">
                Type the school name to confirm: <span className="font-semibold text-cx-heading">{typeToConfirm}</span>
              </label>
              <input
                id="confirm-typed"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                autoComplete="off"
                className="cx-input mt-1 w-full"
              />
            </div>
          )}

          {error && <p role="alert" className="cx-alert-error">{error}</p>}

          <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <button type="button" onClick={close} disabled={busy} className="cx-btn-secondary w-full sm:w-auto">
              Cancel
            </button>
            <button
              type="button"
              onClick={confirm}
              disabled={busy || !reasonOk || !typedOk}
              className="cx-btn-danger w-full sm:w-auto"
            >
              {busy ? busyLabel : confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
