/**
 * Pub/sub queue between the agent loop and the SSE stream.
 *
 * The agent writes memory events whenever it recalls context or writes a run
 * back; the telemetry tick drains them into the dashboard.
 *
 * It is also the one queue for everything else the run produces — sandbox
 * actions, entity merges — so the dashboard reads a single ordered feed
 * instead of one stream per subsystem. `emitMemoryEvent` / `drainMemoryEvents`
 * stay as aliases for the callers that predate the rename.
 */
export const MAX_EVENTS = 50;

export const telemetryQueue = [];

/* Monotonic and never reset by a drain or a trim: a cursor holds the last seq
 * a stream delivered, so it stays comparable with the head after the queue
 * drops its oldest entries. */
let telemetrySeq = 0;

export function telemetryHeadSeq() {
  return telemetrySeq;
}

export function emitTelemetryEvent(event) {
  const base =
    event && typeof event === "object" ? event : { type: "TELEMETRY_EVENT", payload: { value: event } };
  telemetrySeq += 1;
  const entry = { ...base, seq: telemetrySeq };
  telemetryQueue.push(entry);
  if (telemetryQueue.length > MAX_EVENTS) telemetryQueue.shift();
  return entry;
}

export function eventsSince(cursor) {
  const from = Number.isFinite(cursor) ? cursor : 0;
  return telemetryQueue.filter((entry) => entry.seq > from);
}

/**
 * One reader per SSE connection. Each stream owns its cursor, so two open
 * dashboards both receive every event instead of the first tick consuming the
 * queue for everyone. A stream starts at the current head: events emitted
 * before it connected are not replayed.
 */
export function createTelemetryCursor() {
  let cursor = telemetrySeq;
  return function readNewEvents() {
    const events = eventsSince(cursor);
    if (events.length > 0) cursor = events[events.length - 1].seq;
    return events;
  };
}

/* Kept for callers that predate per-stream cursors. Draining removes events
 * from the shared queue, so a stream reading by cursor will not see them. */
export function drainTelemetryEvents() {
  return telemetryQueue.splice(0, telemetryQueue.length);
}

export const memoryEventQueue = telemetryQueue;
export const emitMemoryEvent = emitTelemetryEvent;
export const drainMemoryEvents = drainTelemetryEvents;
