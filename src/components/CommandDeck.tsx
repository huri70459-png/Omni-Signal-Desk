import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ExternalLink, MonitorPlay, X } from "lucide-react";

const DECK_SRC = "/CORTEX-ULTRON.html";

export function CommandDeck({
  open,
  onOpen,
  onClose,
}: {
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
}) {
  const toggleRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [loaded, setLoaded] = useState(false);
  const [feed, setFeed] = useState<"connecting" | "live" | "offline">("offline");

  useEffect(() => {
    if (!open) return;
    const source = new EventSource("/telemetry");
    setFeed("connecting");
    const post = (message: unknown) => {
      try {
        frameRef.current?.contentWindow?.postMessage(message, window.location.origin);
      } catch {
        /* frame not mounted yet */
      }
    };
    source.onopen = () => setFeed("live");
    source.onmessage = (event) => {
      setFeed("live");
      let parsed: unknown;
      try {
        parsed = JSON.parse(event.data);
      } catch {
        return;
      }
      post({ type: "CONNECTED" });
      post(parsed);
    };
    source.onerror = () => setFeed("offline");
    return () => {
      source.close();
      setFeed("offline");
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.documentElement.dataset.deck = "open";
    closeRef.current?.focus();
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
      delete document.documentElement.dataset.deck;
      toggleRef.current?.focus();
    };
  }, [open, onClose]);

  return (
    <>
      <button
        ref={toggleRef}
        type="button"
        aria-expanded={open}
        aria-controls="command-deck"
        aria-label="Open CORTEX mission control"
        onClick={open ? onClose : onOpen}
        className="fixed bottom-3 left-3 z-40 hidden items-center gap-2 rounded-lg border border-accent/35 bg-[#0b1a17] px-3 py-2 text-[11.5px] font-medium text-accent shadow-[0_10px_30px_-12px_rgba(0,0,0,0.8)] transition hover:border-accent/60 hover:bg-[#10241f] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent lg:bottom-5 lg:left-[268px] lg:flex"
      >
        <MonitorPlay className="h-3.5 w-3.5" aria-hidden="true" />
        Mission control
      </button>

      {open
        ? createPortal(
            <div className="fixed inset-0 z-50 flex justify-end">
          <button
            type="button"
            aria-label="Close mission control"
            tabIndex={-1}
            className="absolute inset-0 animate-fade bg-black/65 backdrop-blur-sm"
            onClick={onClose}
          />
          <section
            id="command-deck"
            role="dialog"
            aria-modal="true"
            aria-label="CORTEX ULTRON mission control"
            className="animate-in relative flex h-full w-full max-w-[1120px] flex-col border-l border-line-strong bg-[#0e1518] shadow-[0_30px_80px_-20px_rgba(0,0,0,0.9)]"
          >
            <header className="flex shrink-0 items-center gap-3 border-b border-line px-3 py-2 sm:px-4">
              <MonitorPlay className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <div className="eyebrow text-accent">CORTEX ULTRON</div>
                <div className="truncate text-[12.5px] font-medium">Mission control deck</div>
              </div>
              <span className="mono flex items-center gap-1.5 text-[10px] uppercase tracking-[0.14em] text-muted" aria-live="polite">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${feed === "live" ? "bg-accent" : feed === "connecting" ? "bg-amber-400" : "bg-muted"}`}
                  aria-hidden="true"
                />
                {feed === "live" ? "live" : feed === "connecting" ? "linking" : "offline"}
              </span>
              <a
                href={DECK_SRC}
                target="_blank"
                rel="noreferrer"
                className="btn btn-secondary btn-sm hidden sm:inline-flex"
              >
                <ExternalLink size={12} aria-hidden="true" />
                Open standalone
              </a>
              <button
                ref={closeRef}
                type="button"
                className="icon-btn h-8 w-8"
                onClick={onClose}
                aria-label="Close mission control"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </header>

            <div className="relative min-h-0 flex-1">
              {loaded ? null : (
                <div className="absolute inset-0 grid place-items-center text-[11.5px] text-muted">
                  Loading mission control…
                </div>
              )}
              <iframe
                ref={frameRef}
                src={DECK_SRC}
                title="CORTEX ULTRON mission control"
                onLoad={(event) => {
                  setLoaded(true);
                  const frame = event.currentTarget.contentWindow;
                  try {
                    frame?.postMessage({ type: "CONNECTED" }, window.location.origin);
                  } catch {
                    /* frame not reachable */
                  }
                  frame?.addEventListener("keydown", (keyEvent: KeyboardEvent) => {
                    if (keyEvent.key === "Escape") onClose();
                  });
                }}
                sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
                className="h-full w-full border-0 bg-[#0e1518]"
              />
            </div>
          </section>
        </div>,
            document.body,
          )
        : null}
    </>
  );
}
