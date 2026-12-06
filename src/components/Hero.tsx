import { ArrowRight, CornerDownRight, Search } from "lucide-react";
import { Kbd } from "./ui";
import type { Note } from "../lib/types";

type HeroProps = {
  notes: Note[];
  linkCount: number;
  inboxCount: number;
  hub?: { note: Note; degree: number };
  onOpenDesk: () => void;
  onSearch: () => void;
};

export function Hero({ notes, linkCount, inboxCount, hub, onOpenDesk, onSearch }: HeroProps) {
  const stats = [
    { label: "To triage", value: String(inboxCount).padStart(2, "0"), accent: inboxCount > 0 },
    { label: "Notes indexed", value: String(notes.length).padStart(2, "0") },
    { label: "Connections", value: String(linkCount).padStart(3, "0") },
    { label: "Biggest hub", value: hub ? hub.note.title : "—", small: true },
  ];

  return (
    <section className="pt-6 pb-5 lg:pt-8 lg:pb-6" aria-labelledby="hero-title">
      <div className="flex flex-col gap-5 xl:flex-row xl:items-end xl:justify-between xl:gap-10">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <span className="h-px w-5 bg-accent/70" aria-hidden="true" />
            <span className="eyebrow text-accent/90">Your knowledge, in view</span>
          </div>
          <h1
            id="hero-title"
            className="display mt-3 text-[34px] leading-[0.98] sm:text-[44px] xl:text-[52px]"
          >
            Every note has
            <br className="hidden sm:block" aria-hidden="true" />{" "}
            a next move.
          </h1>
          <p className="mt-3 max-w-[560px] text-[13.5px] leading-relaxed text-muted sm:text-[14px]">
            A command center for capture, connection, and recall. See what is unread, unlinked, and ready to
            become an argument—without leaving the thought you are in.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 pb-1 xl:pb-1.5">
          <button type="button" className="btn btn-primary h-11 px-5 text-[13.5px]" onClick={onOpenDesk}>
            Open the desk
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onSearch}
            className="hidden items-center gap-2 rounded-lg border border-line px-3 py-2.5 text-[12px] text-muted transition-colors hover:border-line-strong hover:text-ink sm:flex"
          >
            <Search className="h-3.5 w-3.5" aria-hidden="true" />
            Search anything
            <span className="flex items-center gap-1 pl-1">
              <Kbd>⌘</Kbd>
              <Kbd>K</Kbd>
            </span>
          </button>
        </div>
      </div>

      <dl className="mt-6 grid grid-cols-2 gap-px overflow-hidden rounded-[10px] border border-line bg-line sm:mt-7 sm:grid-cols-4">
        {stats.map((stat) => (
          <div key={stat.label} className="bg-[#111b1e]/95 px-3.5 py-3 sm:px-4">
            <dt className="mono text-[9px] uppercase tracking-[0.14em] text-faint">{stat.label}</dt>
            <dd
              className={`mt-1 flex items-center gap-1.5 font-medium tracking-[-0.02em] ${
                stat.small ? "text-[13px] text-ink" : "mono text-[19px]"
              } ${stat.accent ? "text-accent" : "text-ink"}`}
            >
              {stat.small ? <CornerDownRight className="h-3 w-3 shrink-0 text-faint" aria-hidden="true" /> : null}
              <span className="truncate">{stat.value}</span>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
