import { describe, expect, it } from "vitest";
import { createStudioRegistry } from "@gamestudio/project";
import { checkGame, newProblems, reportSummary, type PlayReport } from "./playtest";
import { docsFromTemplate } from "./test-docs";
import type { ProjectDocs } from "./apply";

const registry = createStudioRegistry();
const status = (r: PlayReport, id: string) => r.checks.find((c) => c.id === id)?.status;

describe("automatic play checks", () => {
  it("finishes every ready template's game and passes its checks", () => {
    for (const t of ["exploration-3d", "adventure-3d", "platformer-2d", "farm-sim", "football"]) {
      const r = checkGame(docsFromTemplate(t), registry);
      expect(r.won, `${t}: ${r.ending}\n${r.playthrough.join("\n")}`).toBe(true);
      const bad = r.checks.filter((c) => c.status === "fail" || c.status === "warn");
      expect(bad, `${t}: ${JSON.stringify(bad)}`).toEqual([]);
      expect(reportSummary(r)).toMatch(/passed/);
    }
  });

  it("says in words what the automatic player did in the valley", () => {
    const r = checkGame(docsFromTemplate("exploration-3d"), registry);
    expect(r.kind).toBe("explore");
    expect(r.playthrough[0]).toMatch(/^The game starts: Find the 3 sun crystals/);
    expect(r.playthrough.some((s) => s.startsWith("Talked to Elder Ama"))).toBe(true);
    expect(r.playthrough.filter((s) => s.startsWith("Collected"))).toHaveLength(3);
    expect(r.ending).toMatch(/sun shrine/);
  });

  it("pushes the ruins' blocks onto the plates the rules count, then lights the beacon", () => {
    const r = checkGame(docsFromTemplate("adventure-3d"), registry);
    expect(r.playthrough.filter((s) => s.startsWith("Pushed"))).toEqual([expect.stringMatching(/onto .*plate/i), expect.stringMatching(/onto .*plate/i)]);
    expect(r.ending).toMatch(/beacon/);
  });

  it("finds a level that cannot be won: a coin beyond the shut door", () => {
    const docs = docsFromTemplate("platformer-2d");
    const level = docs.level!.level;
    const door = level.objects.find((o) => o.type === "door")!;
    const coin = level.objects.find((o) => o.type === "coin")!;
    coin.x = door.x + 3;
    const r = checkGame(docs, registry);
    expect(r.won).toBe(false);
    const winnable = r.checks.find((c) => c.id === "winnable")!;
    expect(winnable.status).toBe("fail");
    expect(winnable.detail).toMatch(/still shut .* Some coins are beyond it/);
    expect(winnable.fix).toMatch(/door .* still shut/);
  });

  it("notices a missing goal message, silent collecting and nothing to do near the start", () => {
    const docs = docsFromTemplate("exploration-3d");
    const graph = Object.values(docs.rules)[0]!.graph;
    // Unhook On Start and the chime/message after collecting.
    graph.edges = graph.edges.filter((e) => !["start", "collect"].includes(e.source));
    docs.world!.world.player.spawn = { x: docs.world!.world.size.width / 2 - 1, z: -docs.world!.world.size.depth / 2 + 1 };
    const r = checkGame(docs, registry);
    expect(status(r, "goal-shown")).toBe("warn");
    expect(status(r, "feedback")).toBe("warn");
    expect(status(r, "first-step")).toBe("warn");
    expect(r.checks.find((c) => c.id === "goal-shown")!.fix).toMatch(/objective/);
  });

  it("warns when an enemy can see the player's start", () => {
    const docs = docsFromTemplate("adventure-3d");
    const w = docs.world!.world;
    const beetle = w.objects.find((o) => o.type === "enemy")!;
    beetle.x = w.player.spawn.x + 2;
    beetle.z = w.player.spawn.z;
    const r = checkGame(docs, registry);
    expect(status(r, "fair")).toBe("warn");
  });

  it("on the farm, compares a steady farmer with one who only sleeps", () => {
    const docs = docsFromTemplate("farm-sim");
    const ok = checkGame(docs, registry);
    expect(ok.playthrough[0]).toMatch(/^Day 1: planted/);
    expect(status(ok, "outcome")).toBe("pass");
    // Seeds so dear nobody can profit: playing well ends like doing nothing.
    for (const c of docs.farm!.farm.crops) c.seedCost = 999;
    const broke = checkGame(docs, registry);
    expect(status(broke, "winnable")).toBe("fail");
    expect(broke.checks.find((c) => c.id === "winnable")!.fix).toMatch(/same ending as someone who does nothing/);
  });

  it("lists rule errors the playthrough runs into, such as a gate the level does not have", () => {
    const docs = docsFromTemplate("exploration-3d");
    const graph = Object.values(docs.rules)[0]!.graph;
    graph.nodes.find((n) => n.id === "open")!.params["gateId"] = "gate_missing";
    const r = checkGame(docs, registry);
    expect(status(r, "rule-errors")).toBe("fail");
    expect(r.checks.find((c) => c.id === "rule-errors")!.detail).toMatch(/gate_missing/);
    expect(r.won).toBe(false);
  });

  it("reports what a change breaks, comparing before with after", () => {
    const before = checkGame(docsFromTemplate("platformer-2d"), registry);
    const docs: ProjectDocs = docsFromTemplate("platformer-2d");
    docs.level!.level.objects = docs.level!.level.objects.filter((o) => o.type !== "goal");
    const after = checkGame(docs, registry);
    expect(newProblems(before, after).map((c) => c.id)).toContain("winnable");
    expect(newProblems(before, before)).toEqual([]);
  });

  it("has no playthrough for board games", () => {
    const r = checkGame(docsFromTemplate("oware-abapa"), registry);
    expect(r.kind).toBe("none");
    expect(r.checks).toEqual([]);
  });
});
