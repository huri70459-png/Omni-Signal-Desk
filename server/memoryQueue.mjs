/**
 * Pub/sub queue between the agent loop and the SSE stream.
 *
 * The agent writes memory events whenever it recalls context or writes a run
 * back; the telemetry tick drains them into the dashboard.
 */
export const memoryEventQueue = [];

export function emitMemoryEvent(event) {
  memoryEventQueue.push(event);
  if (memoryEventQueue.length > 50) memoryEventQueue.shift();
  return event;
}

export function drainMemoryEvents() {
  const events = memoryEventQueue.splice(0, memoryEventQueue.length);
  return events;
}
