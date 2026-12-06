import { useEffect, useId, useState, type FormEvent } from "react";
import { PenLine, X } from "lucide-react";
import { NOTE_TYPES, type NoteType } from "../lib/types";

type CaptureDialogProps = {
  open: boolean;
  onClose: () => void;
  onSave: (input: { title: string; body: string; type: NoteType }) => void;
};

export function CaptureDialog({ open, onClose, onSave }: CaptureDialogProps) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [type, setType] = useState<NoteType>("concept");
  const [error, setError] = useState<string | null>(null);
  const bodyId = useId();
  const typeId = useId();
  const errorId = useId();

  useEffect(() => {
    if (!open) return;
    setTitle("");
    setBody("");
    setType("concept");
    setError(null);
    const input = document.getElementById("capture-title");
    const timer = window.setTimeout(() => input?.focus(), 30);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!title.trim()) {
      setError("Give the capture a title so it can be found later.");
      return;
    }
    onSave({ title: title.trim(), body: body.trim() || title.trim(), type });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center px-3 pt-[8vh] sm:px-4 sm:pt-[12vh]">
      <button
        type="button"
        aria-label="Close capture"
        tabIndex={-1}
        className="absolute inset-0 animate-fade bg-black/65 backdrop-blur-sm"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="capture-heading"
        className="animate-in relative w-full max-w-[520px] overflow-hidden rounded-xl border border-line-strong bg-[#101a1d] shadow-[0_30px_80px_-20px_rgba(0,0,0,0.9)]"
      >
        <div className="flex items-start justify-between border-b border-line px-5 py-4">
          <div>
            <div className="flex items-center gap-2">
              <PenLine className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
              <span className="eyebrow text-accent/90">Quick capture</span>
            </div>
            <h2 id="capture-heading" className="mt-1 text-[17px] font-semibold tracking-[-0.02em]">
              Catch it before it evaporates.
            </h2>
          </div>
          <button type="button" className="icon-btn h-8 w-8" onClick={onClose} aria-label="Close capture">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={submit} className="px-5 py-4">
          <label htmlFor="capture-title" className="label">
            Title
          </label>
          <input
            id="capture-title"
            className="field"
            value={title}
            onChange={(event) => {
              setTitle(event.target.value);
              if (error) setError(null);
            }}
            placeholder="e.g. Apex — dispatch text copy"
            aria-invalid={Boolean(error)}
            aria-describedby={error ? errorId : undefined}
            autoComplete="off"
          />
          {error ? (
            <p id={errorId} className="mt-1.5 text-[11.5px] text-coral">
              {error}
            </p>
          ) : null}

          <div className="mt-3.5">
            <label htmlFor={bodyId} className="label">
              The thought <span className="normal-case tracking-normal text-faint">(optional)</span>
            </label>
            <textarea
              id={bodyId}
              className="field min-h-[104px]"
              value={body}
              onChange={(event) => setBody(event.target.value)}
              placeholder="One paragraph is enough. Links get suggested when you triage."
            />
          </div>

          <div className="mt-3.5">
            <label htmlFor={typeId} className="label">
              Looks like a
            </label>
            <select
              id={typeId}
              className="field"
              value={type}
              onChange={(event) => setType(event.target.value as NoteType)}
            >
              {NOTE_TYPES.map((option) => (
                <option key={option.id} value={option.id} className="bg-surface text-ink">
                  {option.label}
                </option>
              ))}
            </select>
          </div>

          <div className="mt-5 flex items-center justify-between gap-2 border-t border-line pt-4">
            <p className="mono hidden text-[9.5px] text-faint sm:block">lands in inbox/ first</p>
            <div className="flex flex-1 items-center justify-end gap-2">
              <button type="button" className="btn btn-quiet" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary">
                Add to inbox
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
