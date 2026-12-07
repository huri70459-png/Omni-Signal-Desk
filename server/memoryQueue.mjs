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

export function emitTelemetryEvent(event) {
  const entry =
    event && typeof event === "object" ? event : { type: "TELEMETRY_EVENT", payload: { value: event } };
  telemetryQueue.push(entry);
  if (telemetryQueue.length > MAX_EVENTS) telemetryQueue.shift();
  return entry;
}

export function drainTelemetryEvents() {
  return telemetryQueue.splice(0, telemetryQueue.length);
}

export const memoryEventQueue = telemetryQueue;
export const emitMemoryEvent = emitTelemetryEvent;
export const drainMemoryEvents = drainTelemetryEvents;
