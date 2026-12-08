import type { RunRecord } from "../../state/runs";

/**
 * After a play session: how it felt, turned into a request for the assistant. The request lands in the
 * assistant's box for the person to read and send; the assistant then shows its plan before anything
 * changes. Sessions shorter than MIN_PLAY_SECONDS get no card (a quick look is not a playtest).
 */
export const MIN_PLAY_SECONDS = 20;

type PlayRun = Pick<RunRecord, "action" | "status" | "startedAt" | "exit" | "perf" | "rules">;

/** How long the session ran, in seconds. */
export function playSeconds(run: Pick<RunRecord, "startedAt" | "exit" | "perf">): number {
  if (run.exit) return run.exit.durationMs / 1000;
  const last = run.perf.at(-1);
  return last ? Math.max(0, (last.t - run.startedAt) / 1000) : 0;
}

/** A length the way people say it: "40 seconds", "about 3 minutes". */
export function spokenLength(seconds: number): string {
  if (seconds < 90) return `${Math.max(10, Math.round(seconds / 10) * 10)} seconds`;
  const minutes = Math.round(seconds / 60);
  return `about ${minutes} minutes`;
}

/** What the game's rules saw while it played, most frequent first: "collect ×6, zone ×2". */
export function ruleEvents(run: Pick<RunRecord, "rules">, kinds = 5): string {
  const counts = new Map<string, number>();
  for (const r of run.rules) if (r.event && r.event !== "start") counts.set(r.event, (counts.get(r.event) ?? 0) + 1);
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, kinds)
    .map(([event, n]) => `${event} ×${n}`)
    .join(", ");
}

/** A finished game session (Play here or the engine's own window) long enough to ask about. */
export function afterPlayFits(run: PlayRun | undefined): run is PlayRun {
  return Boolean(run && (run.action === "play-here" || run.action === "play") && run.status !== "running" && playSeconds(run) >= MIN_PLAY_SECONDS);
}

/** The request for what the person said about the session, with what the run shows as evidence. */
export function afterPlayRequest(run: PlayRun, said: string): string {
  const events = ruleEvents(run);
  const facts = events ? ` While I played, the game's rules saw: ${events}.` : "";
  return `I just played the game for ${spokenLength(playSeconds(run))}. ${said.trim()}${facts}`;
}

export interface AfterPlayAsk {
  label: string;
  request: string;
}

/** The ready-made answers to "How did that play?". */
export function afterPlayAsks(run: PlayRun): AfterPlayAsk[] {
  return [
    { label: "Too easy", request: afterPlayRequest(run, "It felt too easy. Make it a little harder in a fair way, and keep it winnable.") },
    { label: "Too hard", request: afterPlayRequest(run, "It felt too hard. Make it a little easier, keeping the same goal.") },
    { label: "Add more to do", request: afterPlayRequest(run, "Add one or two more things to do along the way, without changing the goal.") },
  ];
}
