import { useEffect, useState } from "react";
import type { MemoryTab } from "./memory";
import type { RecallTab } from "./types";

export type Route =
  | { name: "desk"; anchor?: string }
  | { name: "library" }
  | { name: "note"; id: string }
  | { name: "inbox" }
  | { name: "graph" }
  | { name: "memory"; tab: MemoryTab }
  | { name: "recall"; tab: RecallTab }
  | { name: "librarian" }
  | { name: "wiki" };

const MEMORY_TABS: MemoryTab[] = ["memories", "entities", "timeline", "graph"];

export function parseHash(hash: string): Route {
  const clean = hash.replace(/^#\/?/, "");
  if (clean.startsWith("note/")) {
    const id = clean.slice(5);
    if (id) return { name: "note", id };
  }
  if (clean === "library") return { name: "library" };
  if (clean === "inbox") return { name: "inbox" };
  if (clean === "graph") return { name: "graph" };
  if (clean === "memory") return { name: "memory", tab: "memories" };
  if (clean.startsWith("memory/")) {
    const tab = clean.slice(7);
    return { name: "memory", tab: MEMORY_TABS.includes(tab as MemoryTab) ? (tab as MemoryTab) : "memories" };
  }
  if (clean === "recall") return { name: "recall", tab: "ask" };
  if (clean === "librarian") return { name: "librarian" };
  if (clean === "wiki") return { name: "wiki" };
  if (clean.startsWith("recall/")) {
    const tab = clean.slice(7);
    if (tab === "threads" || tab === "review" || tab === "ask") return { name: "recall", tab };
    return { name: "recall", tab: "ask" };
  }
  return { name: "desk" };
}

export function useRoute(): [Route, (href: string) => void] {
  const [route, setRoute] = useState<Route>(() => parseHash(window.location.hash));

  useEffect(() => {
    const onChange = () => setRoute(parseHash(window.location.hash));
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);

  const navigate = (href: string) => {
    if (window.location.hash === href) {
      setRoute(parseHash(href));
      return;
    }
    window.location.hash = href;
  };

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "auto" });
  }, [route]);

  return [route, navigate];
}
