/**
 * One EventSource for the whole app.
 *
 * The gateway drains its telemetry queue inside each connection's tick, so a
 * second SSE connection would steal events from the first. Everything that
 * needs the live feed subscribes here instead of opening its own stream.
 */
import { useEffect, useState } from "react";
import { baseUrl } from "./base";

export type TelemetryEvent = { type: string; payload: unknown };
type Listener = (event: TelemetryEvent) => void;

let source: EventSource | null = null;
const listeners = new Set<Listener>();
let status: BusStatus = "offline";
const statusListeners = new Set<(status: BusStatus) => void>();

export type BusStatus = "connecting" | "live" | "offline";

function ensureSource(): void {
  if (source || typeof window === "undefined") return;
  source = new EventSource(baseUrl("/telemetry"));
  status = "connecting";
  source.onopen = () => {
    status = "live";
    for (const listener of statusListeners) listener(status);
  };
  source.onmessage = (event) => {
    status = "live";
    for (const listener of statusListeners) listener(status);
    let parsed: TelemetryEvent;
    try {
      parsed = JSON.parse(event.data) as TelemetryEvent;
    } catch {
      return;
    }
    if (!parsed || typeof parsed.type !== "string") return;
    for (const listener of [...listeners]) {
      try {
        listener(parsed);
      } catch {
        /* one bad subscriber must not starve the others */
      }
    }
  };
  source.onerror = () => {
    status = "offline";
    for (const listener of statusListeners) listener(status);
  };
}

export function subscribeTelemetry(listener: Listener): () => void {
  ensureSource();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function telemetryStatus(): BusStatus {
  ensureSource();
  return status;
}

export function useTelemetryStatus(): BusStatus {
  const [current, setCurrent] = useState<BusStatus>(() => (source ? status : "offline"));
  useEffect(() => {
    const notify = (next: BusStatus) => setCurrent(next);
    statusListeners.add(notify);
    ensureSource();
    setCurrent(status);
    return () => {
      statusListeners.delete(notify);
    };
  }, []);
  return current;
}
