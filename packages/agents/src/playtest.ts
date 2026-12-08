import { compileGraph, RuleRuntime, type NodeRegistry, type RuleGraph, type RuleHost, type RuleProgram, type Scalar } from "@gamestudio/rules-core";
import { ExploreSimHost, type SimEvent, type World } from "@gamestudio/explore";
import { PlatformerSimHost, reachWarnings, type Level } from "@gamestudio/platformer";
import { FarmSimHost, type Farm } from "@gamestudio/farm";
import { FootballSimHost, type Match } from "@gamestudio/football";
import type { ProjectDocs } from "./apply";

/**
 * "Check my game": an automatic player plays the project's compiled rules against the studio's model of
 * the level (the same simulator hosts the Simulator tab uses), then a few plain checks read what happened.
 * The idea comes from checks that ask more than "does it run": can it be won, does a newcomer know what to
 * do, do players hear back when they act, do the rules (and not luck or doing nothing) decide the ending.
 * It models game state, not physics: it does not jump, steer or dodge, so a person still has to play.
 */

export type CheckStatus = "pass" | "warn" | "fail" | "info";

export interface PlayCheck {
  id: "winnable" | "goal-shown" | "first-step" | "feedback" | "rules-used" | "fair" | "outcome" | "rule-errors";
  title: string;
  status: CheckStatus;
  detail: string;
  /** A request for the assistant that would fix this, when something is wrong. */
  fix?: string;
}

export interface PlayReport {
  kind: "explore" | "platformer" | "farm" | "football" | "none";
  checks: PlayCheck[];
  /** What the automatic player did, in order, in words. */
  playthrough: string[];
  won: boolean | null;
  /** How the playthrough ended, in the game's own words when it has them. */
  ending: string;
}

/** What every report says about the automatic player, for the person reading it. */
export const PLAY_CHECK_NOTE = "Played by the studio's automatic player against your rules and layout, not in the engine: it does not jump, steer or dodge. Play it yourself too.";

const MAX_STEPS = 400;

interface Rules {
  programs: RuleProgram[];
  graphs: RuleGraph[];
  problems: string[];
}

function compileDomain(docs: ProjectDocs, domain: string, registry: NodeRegistry): Rules {
  const programs: RuleProgram[] = [];
  const graphs: RuleGraph[] = [];
  const problems: string[] = [];
  for (const [id, r] of Object.entries(docs.rules)) {
    if (r.graph.domain !== domain) continue;
    graphs.push(r.graph);
    const c = compileGraph(r.graph, registry);
    if (c.ok && c.program) programs.push(c.program);
    else problems.push(`${id}: ${c.diagnostics.find((d) => d.severity === "error")?.message ?? "does not compile"}`);
  }
  return { programs, graphs, problems };
}

/** Runs events through every program, the way the games do, and keeps what happened. */
class Driver<H extends RuleHost & { effects: unknown[] }> {
  readonly runtimes: RuleRuntime[];
  readonly fired = new Map<string, number>();
  readonly errors: string[] = [];
  steps = 0;

  constructor(
    programs: RuleProgram[],
    readonly host: H,
    readonly pending?: () => SimEvent[],
  ) {
    this.runtimes = programs.map((p) => new RuleRuntime(p));
  }

  /** Fires an event (and any events the game raises because of it). Returns the effects it caused. */
  fire(event: string, payload: Record<string, Scalar>): unknown[] {
    const before = this.host.effects.length;
    const queue: SimEvent[] = [{ event, payload }];
    for (let n = 0; queue.length > 0 && n < 32; n++) {
      const next = queue.shift()!;
      this.steps += 1;
      for (const rt of this.runtimes) {
        const r = rt.run(next.event, next.payload, this.host);
        if (r.handled) this.fired.set(next.event, (this.fired.get(next.event) ?? 0) + 1);
        if (r.error && !this.errors.includes(r.error.message)) this.errors.push(r.error.message);
      }
      if (this.pending) queue.push(...this.pending());
    }
    return this.host.effects.slice(before);
  }

  variables(): string {
    return JSON.stringify(this.runtimes.map((r) => r.variables));
  }

  handlers(): string[] {
    return [...new Set(this.runtimes.flatMap((r) => Object.keys(r.program.handlers)))];
  }
}

type Effect = { type: string; text?: string };
const said = (effects: unknown[]): string[] => (effects as Effect[]).filter((e) => (e.type === "message" || e.type === "objective" || e.type === "goal" || e.type === "caption") && e.text).map((e) => e.text!);
const answered = (effects: unknown[]): boolean => (effects as Effect[]).some((e) => e.type === "message" || e.type === "sound" || e.type === "objective" || e.type === "goal" || e.type === "caption");
const clip = (s: string, n = 120) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Events the automatic player never causes, so their rules are expected to stay unused in a playthrough. */
const FAILURE_EVENTS = new Set(["playerHurt", "playerDefeated", "hurt", "timer"]);
const EVENT_NAMES: Record<string, string> = {
  start: "On Start", collect: "On Item Collected", interact: "On Interact", enterZone: "On Enter Zone", enemyDefeated: "On Enemy Defeated", blockInZone: "On Block In Zone",
  playerHurt: "On Player Hurt", playerDefeated: "On Player Defeated", timer: "On Timer", checkpoint: "On Checkpoint Reached", goal: "On Goal", stomp: "On Enemy Stomped", hurt: "On Player Hurt",
  minute: "On Minute", fullTime: "On Full Time", newDay: "On New Day", planted: "On Planted", harvested: "On Harvest", sold: "On Sold",
};

function commonChecks<H extends RuleHost & { effects: unknown[] }>(driver: Driver<H>, compileProblems: string[]): PlayCheck[] {
  const checks: PlayCheck[] = [];
  const unused = driver.handlers().filter((h) => !driver.fired.has(h) && !FAILURE_EVENTS.has(h));
  checks.push(
    unused.length === 0
      ? { id: "rules-used", title: "Every rule takes part", status: "pass", detail: "Each event your rules listen for happened in the playthrough." }
      : { id: "rules-used", title: "Every rule takes part", status: "info", detail: `The playthrough never caused ${unused.map((h) => EVENT_NAMES[h] ?? h).join(", ")}. That can be fine (a rule for something optional), or a sign of a rule nobody can reach.` },
  );
  const problems = [...compileProblems, ...driver.errors];
  if (problems.length) {
    checks.push({ id: "rule-errors", title: "Rules run without errors", status: "fail", detail: problems.slice(0, 3).join(" · "), fix: `The rules stop with an error while playing: ${problems.slice(0, 2).join("; ")}. Fix the rules so they only name things that are in the level.` });
  }
  return checks;
}

// ---- 3D exploration and adventure ---------------------------------------------------------------

function checkExplore(world: World, rules: Rules): PlayReport {
  const host = new ExploreSimHost(world);
  const d = new Driver(rules.programs, host, () => host.pending.splice(0));
  const steps: string[] = [];
  const start = d.fire("start", {});
  const opening = said(start);
  if (opening.length) steps.push(`The game starts: ${clip(opening.join(" "))}`);
  const name = (id: string) => {
    const o = world.objects.find((x) => x.id === id);
    return o && "name" in o && o.name ? `${o.name}` : o && "label" in o && o.label ? `${o.label} (${id})` : id;
  };
  let firstCollect: unknown[] | null = null;
  const progress = () => `${host.effects.length}|${host.openGates.size}|${host.collected.size}|${host.defeated.size}|${host.blockZones.size}|${d.variables()}`;
  const npcs = world.objects.filter((o) => o.type === "npc" || o.type === "sign");
  // Zones the rules count blocks in (Blocks In Zone settings): where blocks are meant to go.
  const plates = new Set(rules.graphs.flatMap((g) => g.nodes.filter((n) => /block/i.test(n.type) && typeof n.params["zoneId"] === "string").map((n) => n.params["zoneId"] as string)));
  const zones = world.objects.filter((o) => o.type === "zone");
  const talked = new Set<string>();
  for (let round = 1; round <= 4 && !host.won && d.steps < MAX_STEPS; round++) {
    const before = progress();
    for (const o of npcs) {
      if (host.won) break;
      // Talk to everyone once, and again in later rounds only to people whose rules answered.
      if (talked.has(o.id) && round > 2) continue;
      const fx = d.fire("interact", { targetId: o.id });
      if (!talked.has(o.id) && said(fx).length) steps.push(`Talked to ${name(o.id)}: ${clip(said(fx)[0]!)}`);
      talked.add(o.id);
    }
    for (const o of world.objects) {
      if (host.won) break;
      if (o.type === "collectible" && !host.collected.has(o.id)) {
        const { kind } = host.collect(o.id);
        const fx = d.fire("collect", { itemId: o.id, kind });
        firstCollect ??= fx;
        steps.push(`Collected ${name(o.id)}${said(fx).length ? `: ${clip(said(fx).at(-1)!)}` : ""}`);
      } else if (o.type === "enemy" && !host.defeated.has(o.id)) {
        const { kind } = host.defeat(o.id);
        const fx = d.fire("enemyDefeated", { enemyId: o.id, kind });
        steps.push(`Defeated ${name(o.id)}${said(fx).length ? `: ${clip(said(fx).at(-1)!)}` : ""}`);
      }
    }
    // Each block onto the nearest free zone the rules count blocks in (its plate), or any zone when they name none.
    for (const b of world.objects.filter((o) => o.type === "crate")) {
      if (host.won || host.blockZones.has(b.id)) continue;
      const taken = new Set(host.blockZones.values());
      const target = zones.filter((z) => !taken.has(z.id) && (plates.size === 0 || plates.has(z.id))).sort((p, q) => Math.hypot(p.x - b.x, p.z - b.z) - Math.hypot(q.x - b.x, q.z - b.z))[0];
      if (!target) continue;
      host.push(b.id, target.id);
      const fx = d.fire("blockInZone", { blockId: b.id, zoneId: target.id });
      steps.push(`Pushed ${name(b.id)} onto ${name(target.id)}${said(fx).length ? `: ${clip(said(fx).at(-1)!)}` : ""}`);
    }
    for (const z of zones) {
      if (host.won) break;
      const fx = d.fire("enterZone", { zoneId: z.id });
      if (said(fx).length || host.won) steps.push(`Walked into ${name(z.id)}${said(fx).length ? `: ${clip(said(fx).at(-1)!)}` : ""}`);
    }
    if (progress() === before) break;
  }
  const won = Boolean(host.won);
  const checks: PlayCheck[] = [];
  checks.push(
    won
      ? { id: "winnable", title: "It can be won", status: "pass", detail: `Completed in ${steps.length} steps: "${clip(host.won!, 90)}"` }
      : {
          id: "winnable",
          title: "It can be won",
          status: "fail",
          detail: `After talking to everyone, collecting everything, defeating every enemy, pushing the blocks and walking into every zone, the level was still not complete.${host.objective ? ` The last goal shown: "${clip(host.objective, 90)}".` : ""}`,
          fix: `My game cannot be completed: after collecting everything, defeating every enemy, pushing the blocks and walking into every zone, no rule completes the level${host.objective ? ` (the goal shown last is "${clip(host.objective, 90)}")` : ""}. Make it possible to win.`,
        },
  );
  const goal = start.find((e) => (e as Effect).type === "objective") as Effect | undefined;
  checks.push(
    goal
      ? { id: "goal-shown", title: "The goal is shown at the start", status: "pass", detail: `"${clip(goal.text ?? "", 90)}"` }
      : { id: "goal-shown", title: "The goal is shown at the start", status: "warn", detail: "When the game starts, no objective tells players what to do.", fix: "When the game starts, show an objective that tells players what to do to win." },
  );
  const spawn = world.player.spawn;
  const doable = world.objects.filter((o) => ["collectible", "npc", "sign", "enemy", "zone", "crate"].includes(o.type)).map((o) => ({ o, dist: Math.hypot(o.x - spawn.x, o.z - spawn.z) })).sort((a, b) => a.dist - b.dist);
  const nearest = doable[0];
  checks.push(
    !nearest
      ? { id: "first-step", title: "Something to do near the start", status: "warn", detail: "The level has nothing to collect, talk to or reach.", fix: "Add something for players to do near where they start: a sign, a villager or something to collect." }
      : nearest.dist <= 25
        ? { id: "first-step", title: "Something to do near the start", status: "pass", detail: `${name(nearest.o.id)} is ${Math.round(nearest.dist)} m from where players start.` }
        : { id: "first-step", title: "Something to do near the start", status: "warn", detail: `The nearest thing to do (${name(nearest.o.id)}) is ${Math.round(nearest.dist)} m from where players start, so a newcomer may wander.`, fix: `Players start ${Math.round(nearest.dist)} m from anything to do. Put a sign or something to collect within 20 m of the player's start, pointing the way.` },
  );
  if (world.objects.some((o) => o.type === "collectible")) {
    checks.push(
      firstCollect && answered(firstCollect)
        ? { id: "feedback", title: "Players hear back when they act", status: "pass", detail: "Collecting something plays a sound or shows a message." }
        : { id: "feedback", title: "Players hear back when they act", status: "warn", detail: "Collecting something neither plays a sound nor shows a message, so players may not notice it counted.", fix: "When the player collects something, play a sound and show how many they have found." },
    );
  }
  const near = world.objects.filter((o) => o.type === "enemy" && Math.hypot(o.x - spawn.x, o.z - spawn.z) <= o.sight);
  if (world.objects.some((o) => o.type === "enemy")) {
    checks.push(
      near.length === 0
        ? { id: "fair", title: "Fair from the first second", status: "pass", detail: "No enemy can see the player's start." }
        : { id: "fair", title: "Fair from the first second", status: "warn", detail: `${near.map((o) => name(o.id)).join(", ")} can see players where they start and chase them at once.`, fix: `Move ${near.map((o) => o.id).join(", ")} further from the player's start, beyond ${near.length === 1 ? "its" : "their"} sight.` },
    );
  }
  checks.push({
    id: "outcome",
    title: "Playing decides the ending",
    status: start.some((e) => (e as Effect).type === "win") ? "fail" : "pass",
    detail: start.some((e) => (e as Effect).type === "win") ? "The level is complete as soon as it starts." : "Doing nothing does not complete the level.",
    ...(start.some((e) => (e as Effect).type === "win") ? { fix: "The level completes as soon as it starts. Make the win depend on what the player does." } : {}),
  });
  checks.push(...commonChecks(d, rules.problems));
  return { kind: "explore", checks, playthrough: steps, won, ending: host.won ?? (host.objective ? `Still: ${host.objective}` : "Not complete") };
}

// ---- 2D platformer -----------------------------------------------------------------------------

function checkPlatformer(level: Level, rules: Rules): PlayReport {
  const host = new PlatformerSimHost(level);
  const d = new Driver(rules.programs, host);
  const steps: string[] = [];
  const start = d.fire("start", {});
  if (said(start).length) steps.push(`The game starts: ${clip(said(start).join(" "))}`);
  let firstCoin: unknown[] | null = null;
  // The player runs right: things in the order of their x, and a closed door stops the run.
  const along = level.objects.filter((o) => ["coin", "checkpoint", "enemy", "door", "goal", "sign"].includes(o.type) && o.x >= level.player.spawn.x - 4).sort((a, b) => a.x - b.x);
  const behind = level.objects.filter((o) => o.type === "coin" && o.x < level.player.spawn.x - 4);
  for (const o of behind) {
    const { kind } = host.collect(o.id);
    firstCoin ??= d.fire("collect", { itemId: o.id, kind });
    steps.push(`Ran back for ${o.id}`);
  }
  let blocked: string | null = null;
  for (const o of along) {
    if (host.won || d.steps > MAX_STEPS) break;
    if (o.type === "coin") {
      const { kind } = host.collect(o.id);
      const fx = d.fire("collect", { itemId: o.id, kind });
      firstCoin ??= fx;
      steps.push(`Collected ${o.id}${said(fx).length ? `: ${clip(said(fx).at(-1)!)}` : ""}`);
    } else if (o.type === "checkpoint") {
      const fx = d.fire("checkpoint", { checkpointId: o.id });
      steps.push(`Reached ${o.label || o.id}${said(fx).length ? `: ${clip(said(fx).at(-1)!)}` : ""}`);
    } else if (o.type === "enemy") {
      const fx = d.fire("stomp", { enemyId: o.id });
      steps.push(`Stomped ${o.id}${said(fx).length ? `: ${clip(said(fx).at(-1)!)}` : ""}`);
    } else if (o.type === "sign") {
      steps.push(`Read the sign: ${clip(o.text)}`);
    } else if (o.type === "door") {
      if (!host.openDoors.has(o.id)) {
        blocked = o.id;
        steps.push(`Stopped at ${o.id}: it is still shut`);
        break;
      }
      steps.push(`Went through ${o.id}`);
    } else if (o.type === "goal") {
      const fx = d.fire("goal", { goalId: o.id });
      steps.push(`Reached ${o.label || o.id}${said(fx).length ? `: ${clip(said(fx).at(-1)!)}` : ""}`);
    }
  }
  const won = Boolean(host.won);
  const total = level.objects.filter((o) => o.type === "coin").length;
  const checks: PlayCheck[] = [];
  const goal = level.objects.find((o) => o.type === "goal");
  checks.push(
    won
      ? { id: "winnable", title: "It can be won", status: "pass", detail: `Completed running left to right: "${clip(host.won!, 90)}"` }
      : blocked
        ? {
            id: "winnable",
            title: "It can be won",
            status: "fail",
            detail: `Running left to right, ${blocked} was still shut after collecting ${host.collected.size} of ${total} coins.${level.objects.some((o) => o.type === "coin" && o.x > (level.objects.find((x) => x.id === blocked)?.x ?? 0)) ? " Some coins are beyond it, so they cannot be reached first." : ""}`,
            fix: `In my platformer, running left to right the door ${blocked} is still shut after collecting ${host.collected.size} of ${total} coins. Make sure players can open it with what lies before it.`,
          }
        : {
            id: "winnable",
            title: "It can be won",
            status: "fail",
            detail: goal ? "Reaching the goal flag did not complete the level." : "The level has no goal flag.",
            fix: goal ? "Reaching the goal flag does not complete my level. Make reaching it (after the coins, if they matter) complete the level." : "My level has no goal flag. Add one at the end of the level.",
          },
  );
  const objective = start.find((e) => (e as Effect).type === "objective") as Effect | undefined;
  checks.push(
    objective
      ? { id: "goal-shown", title: "The goal is shown at the start", status: "pass", detail: `"${clip(objective.text ?? "", 90)}"` }
      : { id: "goal-shown", title: "The goal is shown at the start", status: "warn", detail: "When the game starts, no objective tells players what to do.", fix: "When the game starts, show an objective that tells players what to do to finish the level." },
  );
  const sx = level.player.spawn.x;
  const first = level.objects.filter((o) => ["coin", "sign", "checkpoint"].includes(o.type) && o.x >= sx).sort((a, b) => a.x - b.x)[0];
  checks.push(
    first && first.x - sx <= 15
      ? { id: "first-step", title: "Something to do near the start", status: "pass", detail: `${first.id} is ${Math.round(first.x - sx)} tiles from the start.` }
      : { id: "first-step", title: "Something to do near the start", status: "warn", detail: first ? `The first coin or sign is ${Math.round(first.x - sx)} tiles from the start.` : "There is nothing to collect or read ahead of the start.", fix: "Put a sign and a few coins within the first 10 tiles of my level so newcomers see what to do." },
  );
  if (total > 0) {
    checks.push(
      firstCoin && answered(firstCoin)
        ? { id: "feedback", title: "Players hear back when they act", status: "pass", detail: "Collecting a coin plays a sound or shows a message." }
        : { id: "feedback", title: "Players hear back when they act", status: "warn", detail: "Collecting a coin neither plays a sound nor shows a message.", fix: "When the player collects a coin, play a sound and show how many they have." },
    );
  }
  const reach = reachWarnings(level);
  checks.push(
    reach.length === 0
      ? { id: "fair", title: "Every jump can be made", status: "pass", detail: "Every platform, coin and the goal are within jumping reach." }
      : { id: "fair", title: "Every jump can be made", status: "warn", detail: reach.slice(0, 3).join(" · "), fix: `Some jumps in my level look too far or too high: ${reach.slice(0, 2).join("; ")}. Move platforms so every jump can be made.` },
  );
  checks.push({
    id: "outcome",
    title: "Playing decides the ending",
    status: start.some((e) => (e as Effect).type === "win") ? "fail" : "pass",
    detail: start.some((e) => (e as Effect).type === "win") ? "The level is complete as soon as it starts." : "Doing nothing does not complete the level.",
  });
  checks.push(...commonChecks(d, rules.problems));
  return { kind: "platformer", checks, playthrough: steps, won, ending: host.won ?? (blocked ? `Stopped at ${blocked}` : "Not complete") };
}

// ---- Farm simulation ---------------------------------------------------------------------------

interface FarmRun {
  ended: string | null;
  money: number;
  day: number;
  steps: string[];
  driver: Driver<FarmSimHost>;
  start: unknown[];
  firstSale: unknown[] | null;
  /** The crop the farmer grew ("" for the one who only sleeps). */
  crop: string;
}

/** Plays a season: a steady farmer who grows one crop (plants every free tile it can pay for, waters, harvests and sells each day), or, with no crop, one who only sleeps. */
function playFarm(farm: Farm, rules: Rules, crop: Farm["crops"][number] | null): FarmRun {
  const host = new FarmSimHost(farm);
  const d = new Driver(rules.programs, host);
  const steps: string[] = [];
  const start = d.fire("start", {});
  let firstSale: unknown[] | null = null;
  for (let day = 1; day <= 40 && host.ended === null && d.steps < MAX_STEPS * 4; day++) {
    if (crop) {
      let sold = 0;
      for (const c of farm.crops) {
        while (host.ready(c.id) > 0) d.fire("harvested", host.harvest(c.id));
        if ((host.inventory[c.id] ?? 0) > 0) {
          const sale = host.sell(c.id);
          sold += sale.coins;
          const fx = d.fire("sold", sale);
          firstSale ??= fx;
        }
      }
      let planted = 0;
      while (host.money >= crop.seedCost && host.plots.length < host.soilTiles) {
        d.fire("planted", host.plant(crop.id));
        planted += 1;
      }
      if (host.plots.length) host.waterAll();
      if (planted || sold) steps.push(`Day ${host.day}: ${planted ? `planted ${planted} ${crop.name}` : ""}${planted && sold ? ", " : ""}${sold ? `sold for ${sold} ${farm.currency}` : ""} (${host.money} ${farm.currency} left)`);
    }
    if (host.ended !== null) break;
    d.fire("newDay", host.newDay(false));
  }
  if (!crop) steps.push(`Slept every day without planting (${host.money} ${farm.currency})`);
  return { ended: host.ended, money: host.money, day: host.day, steps, driver: d, start, firstSale, crop: crop?.name ?? "" };
}

function checkFarm(farm: Farm, rules: Rules): PlayReport {
  const idle = playFarm(farm, rules, null);
  // One steady farmer per crop; the best is the one whose season ends differently from doing nothing, with the most money.
  const runs = farm.crops.map((c) => playFarm(farm, rules, c));
  const good = [...runs].sort((a, b) => Number(b.ended !== null && b.ended !== idle.ended) - Number(a.ended !== null && a.ended !== idle.ended) || b.money - a.money)[0]!;
  const checks: PlayCheck[] = [];
  const endsDiffer = good.ended !== null && good.ended !== idle.ended;
  checks.push(
    good.ended === null
      ? { id: "winnable", title: "The season ends", status: "fail", detail: "After 40 days of steady farming no rule ended the season.", fix: "My farm's season never ends. End the season on a set day, saying whether the money goal was reached." }
      : endsDiffer
        ? { id: "winnable", title: "It can be won", status: "pass", detail: `A steady farmer growing ${good.crop} ends day ${good.day} with ${good.money} ${farm.currency}: "${clip(good.ended, 90)}"` }
        : { id: "winnable", title: "It can be won", status: "fail", detail: `Even the best steady farmer (growing ${good.crop}) ends day ${good.day} with ${good.money} ${farm.currency} and reads "${clip(good.ended, 90)}", the same as a farmer who only sleeps.`, fix: `On my farm, a steady farmer growing ${good.crop} every day ends the season with ${good.money} ${farm.currency}, the same ending as someone who does nothing: "${clip(good.ended, 90)}". Make the goal reachable by playing well (cheaper seeds, better prices, a longer season or a lower goal).` },
  );
  const goal = good.start.find((e) => (e as Effect).type === "goal") as Effect | undefined;
  checks.push(
    goal
      ? { id: "goal-shown", title: "The goal is shown at the start", status: "pass", detail: `"${clip(goal.text ?? "", 90)}"` }
      : { id: "goal-shown", title: "The goal is shown at the start", status: "warn", detail: "When the season starts, no goal tells players what to aim for.", fix: "When the game starts, show the season's money goal." },
  );
  checks.push(
    good.firstSale && answered(good.firstSale)
      ? { id: "feedback", title: "Players hear back when they act", status: "pass", detail: "Selling at the stall plays a sound or shows a message." }
      : { id: "feedback", title: "Players hear back when they act", status: "info", detail: "Selling at the stall shows no message from the rules (the game still shows the money)." },
  );
  checks.push(
    idle.ended !== null && idle.ended === good.ended
      ? { id: "outcome", title: "Playing decides the ending", status: "warn", detail: "Farming well and doing nothing end the season the same way." }
      : { id: "outcome", title: "Playing decides the ending", status: "pass", detail: idle.ended ? `Doing nothing ends differently: "${clip(idle.ended, 90)}"` : "Doing nothing does not reach the ending." },
  );
  checks.push(...commonChecks(good.driver, rules.problems));
  return { kind: "farm", checks, playthrough: good.steps, won: endsDiffer, ending: good.ended ?? "The season did not end" };
}

// ---- Football ----------------------------------------------------------------------------------

function checkFootball(match: Match, rules: Rules): PlayReport {
  const host = new FootballSimHost(match);
  const d = new Driver(rules.programs, host);
  const steps: string[] = [];
  const start = d.fire("start", {});
  if (said(start).length) steps.push(`Kick-off: ${clip(said(start).join(" "))}`);
  let firstGoal: unknown[] | null = null;
  const score = () => `${host.score.home}–${host.score.away}`;
  for (let guard = 0; host.ended === null && guard < 60; guard++) {
    if (host.minutesPlayed === 1 && host.score.home === 0) {
      const fx = d.fire("goal", host.goal("home"));
      firstGoal ??= fx;
      steps.push(`${match.home.name} score (${score()})${said(fx).length ? `: ${clip(said(fx).at(-1)!)}` : ""}`);
    }
    const minute = host.nextMinute();
    if (minute !== null) {
      d.fire("minute", { minute });
      continue;
    }
    host.runOut();
    const fx = d.fire("fullTime", {});
    steps.push(`Full time at ${score()}${said(fx).length ? `: ${clip(said(fx).at(-1)!)}` : ""}`);
    if (host.ended === null && host.secondsLeft <= 0) host.ended = host.defaultResult();
    if (host.ended === null) {
      // Time was added (a golden goal, say): the player's team scores again.
      const g = d.fire("goal", host.goal("home"));
      steps.push(`${match.home.name} score in added time (${score()})${said(g).length ? `: ${clip(said(g).at(-1)!)}` : ""}`);
    }
  }
  const won = host.ended !== null && host.score.home > host.score.away;
  const checks: PlayCheck[] = [
    host.ended !== null
      ? { id: "winnable", title: "The match ends with a result", status: "pass", detail: `Scoring once and playing on ends with "${clip(host.ended, 90)}"` }
      : { id: "winnable", title: "The match ends with a result", status: "fail", detail: "The match never ended: time kept being added.", fix: "My football match never ends: rules keep adding time. Make sure it ends." },
    { id: "goal-shown", title: "The goal is shown at the start", status: "pass", detail: "Football explains itself: the score and clock are always on screen." },
  ];
  if (firstGoal) {
    checks.push(
      answered(firstGoal)
        ? { id: "feedback", title: "Players hear back when they act", status: "pass", detail: "A goal plays a sound or shows a message." }
        : { id: "feedback", title: "Players hear back when they act", status: "info", detail: "A goal shows no message from the rules (the game still shows the score)." },
    );
  }
  checks.push(...commonChecks(d, rules.problems));
  return { kind: "football", checks, playthrough: steps, won, ending: host.ended ?? "The match did not end" };
}

/**
 * Plays the project's rules with the automatic player and checks the result. Board games and projects
 * without a level have no playthrough (kind "none"): their boards and rule editors test them.
 */
export function checkGame(docs: ProjectDocs, registry: NodeRegistry): PlayReport {
  if (docs.world) return checkExplore(docs.world.world, compileDomain(docs, "explore", registry));
  if (docs.level) return checkPlatformer(docs.level.level, compileDomain(docs, "platformer", registry));
  if (docs.farm) return checkFarm(docs.farm.farm, compileDomain(docs, "farm", registry));
  if (docs.match) return checkFootball(docs.match.match, compileDomain(docs, "football", registry));
  return { kind: "none", checks: [], playthrough: [], won: null, ending: "" };
}

/** Checks that passed before a change and do not after it, to show before the change is applied. */
export function newProblems(before: PlayReport, after: PlayReport): PlayCheck[] {
  const was = new Map(before.checks.map((c) => [c.id, c.status]));
  return after.checks.filter((c) => (c.status === "fail" || c.status === "warn") && (was.get(c.id) === "pass" || (was.get(c.id) === "warn" && c.status === "fail") || (!was.has(c.id) && c.status === "fail")));
}

/** One line for the whole report: how many checks need a look. */
export function reportSummary(report: PlayReport): string {
  if (report.kind === "none") return "No playthrough for this kind of project.";
  const bad = report.checks.filter((c) => c.status === "fail").length;
  const look = report.checks.filter((c) => c.status === "warn").length;
  if (!bad && !look) return report.won ? "Every check passed, and the automatic player finished the game." : "Every check passed.";
  return [bad ? `${bad} problem${bad === 1 ? "" : "s"}` : "", look ? `${look} thing${look === 1 ? "" : "s"} to look at` : ""].filter(Boolean).join(" and ");
}
