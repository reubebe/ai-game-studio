import { describe, expect, it } from "vitest";
import { afterPlayAsks, afterPlayFits, afterPlayRequest, playSeconds, ruleEvents, spokenLength } from "./afterPlayAsks";
import type { RunRecord } from "../../state/runs";

const rule = (event: string) => ({ t: 0, program: "main", event, payload: {}, trace: [], logs: [], error: null });

function session(over: Partial<RunRecord> = {}): RunRecord {
  return {
    id: "r1",
    action: "play-here",
    label: "Play here",
    startedAt: 1_000,
    steps: [],
    lines: [],
    perf: [],
    rules: [],
    chats: [],
    smoke: null,
    status: "stopped",
    exit: { code: null, failedStep: null, durationMs: 150_000 },
    ...over,
  };
}

describe("after playing", () => {
  it("asks only about finished play sessions long enough to be a playtest", () => {
    expect(afterPlayFits(session())).toBe(true);
    expect(afterPlayFits(session({ action: "play", status: "passed" }))).toBe(true);
    expect(afterPlayFits(session({ status: "running", exit: null }))).toBe(false);
    expect(afterPlayFits(session({ exit: { code: null, failedStep: null, durationMs: 8_000 } }))).toBe(false);
    expect(afterPlayFits(session({ action: "smoke", status: "passed" }))).toBe(false);
    expect(afterPlayFits(session({ action: "web", status: "passed" }))).toBe(false);
    expect(afterPlayFits(undefined)).toBe(false);
  });

  it("measures the session by its exit, or by its last frame report while it has none", () => {
    expect(playSeconds(session())).toBe(150);
    const perf = { fps: 60, processMs: 1, physicsMs: 1, nodes: 10, drawCalls: 30, memoryMb: 40 };
    expect(playSeconds(session({ exit: null, perf: [{ t: 31_000, ...perf }] }))).toBe(30);
    expect(playSeconds(session({ exit: null }))).toBe(0);
  });

  it("says lengths the way people do", () => {
    expect(spokenLength(3)).toBe("10 seconds");
    expect(spokenLength(44)).toBe("40 seconds");
    expect(spokenLength(89)).toBe("90 seconds");
    expect(spokenLength(150)).toBe("about 3 minutes");
  });

  it("names what the rules saw, most frequent first, leaving out the start", () => {
    const run = session({ rules: [rule("start"), rule("collect"), rule("zone"), rule("collect"), rule("talk"), rule("collect"), rule("zone")] });
    expect(ruleEvents(run)).toBe("collect ×3, zone ×2, talk ×1");
    expect(ruleEvents(session())).toBe("");
  });

  it("turns each answer into a request with the session's evidence", () => {
    const run = session({ rules: [rule("collect"), rule("collect"), rule("hurt")] });
    const asks = afterPlayAsks(run);
    expect(asks.map((a) => a.label)).toEqual(["Too easy", "Too hard", "Add more to do"]);
    expect(asks[0]!.request).toBe("I just played the game for about 3 minutes. It felt too easy. Make it a little harder in a fair way, and keep it winnable. While I played, the game's rules saw: collect ×2, hurt ×1.");
    expect(afterPlayRequest(session(), "  The jump over the river is too long.  ")).toBe("I just played the game for about 3 minutes. The jump over the river is too long.");
  });
});
