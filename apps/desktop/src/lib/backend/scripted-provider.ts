import type { GenerateRequest } from "./types";

/**
 * Deterministic stand-in for a model, available only in the browser preview so interface tests
 * can exercise the proposal → review → apply flow. It is labelled as not being an AI model.
 */
export function scriptedProposal(request: GenerateRequest): unknown {
  if (request.schemaName === "game_idea_questions") {
    const idea = request.messages[0]?.content ?? "";
    // A vague idea gets pitches to pick from; any other idea gets two questions with suggested answers.
    if (/something fun/i.test(idea)) {
      return {
        reply: "Scripted pitches: three directions to pick from.",
        pitches: [
          { title: "Lantern Ridge", pitch: "A firefly runs a moonlit ridge collecting lantern seeds.", template: "platformer-2d" },
          { title: "Mist Isle", pitch: "Explore a misty island and find three compass pieces.", template: "exploration-3d" },
        ],
        questions: [],
      };
    }
    return {
      reply: "Scripted questions: two quick choices before the plan.",
      pitches: [],
      questions: [
        { question: "What should the firefly collect?", options: ["Lantern seeds", "Star shards"], suggested: 0 },
        { question: "How hard should it be?", options: ["Gentle", "Tricky"], suggested: 0 },
      ],
    };
  }
  if (request.schemaName === "game_idea_brief") {
    return {
      reply: "Scripted plan: a night-time 2D platformer suits this idea.",
      template: "platformer-2d",
      fit: "good",
      notPossible: "",
      title: "Lantern Ridge",
      description: "A firefly runs and jumps along a moonlit ridge collecting lantern seeds.",
      brief: "Night theme with a deep blue sky and violet hills. Rename the level to Lantern Ridge and change the start sign.",
      inspiredBy: "",
      look: "Deep blue night sky, violet hills, warm lantern light.",
      firstMinute: "You read the start sign and collect the first seeds on low ledges.",
      challenge: "Beetles patrol the higher ledges; reach the gate with every seed.",
      features: ["Lantern seeds to collect", "Patrolling beetles", "A gate that opens when every seed is found"],
      later: ["A second ridge"],
      keep: ["Calm, no time pressure"],
      avoid: ["Fighting"],
      guessed: [],
    };
  }
  // The newest message carries the request and the current project context (earlier chat turns come first).
  const text = request.messages.filter((m) => m.role === "user").at(-1)?.content ?? "";
  const ask = /Request: (.*)/.exec(text)?.[1]?.toLowerCase() ?? "";
  // With a brief, every answer says whether the request goes against it.
  const conflicts = Array.isArray((request.schema as { required?: string[] }).required) && (request.schema as { required: string[] }).required.includes("conflicts");
  if (conflicts && /fight|sword|battle/.test(ask)) {
    return { summary: "Scripted answer: I can describe a fight, but no change is made in this test.", operations: [], conflicts: ["This adds fighting, which the brief says to avoid."] };
  }
  if (ask.trim().endsWith("?")) {
    return { summary: "Scripted answer: a question gets a reply and no changes. Ask me to add a tree, or to change Oware captures, to see a proposal.", operations: [], ...(conflicts ? { conflicts: [] } : {}) };
  }
  const allowed = JSON.stringify(request.schema);
  if (/tree/.test(ask) && allowed.includes("world.add")) {
    return { summary: "Add one round tree near the player start.", operations: [{ op: "world.add", objectType: "tree", id: "tree_scripted", x: 8, z: 26, attributes: [{ name: "variant", value: "round" }] }] };
  }
  if (/brand-new project called/.test(text) && allowed.includes("level.settings")) {
    return {
      summary: "Scripted design: renamed the level, made the sky night-blue and rewrote the start sign.",
      operations: [
        { op: "level.settings", name: "name", value: "Lantern Ridge" },
        { op: "level.settings", name: "skyTop", value: "#0d1b3d" },
        { op: "level.settings", name: "hills", value: "#4b3a78" },
        { op: "level.set", id: "sign_start", name: "text", value: "Gather every lantern seed to light the gate." },
      ],
    };
  }
  if (/farmer/.test(ask) && allowed.includes("farm.set")) {
    return { summary: "Renamed the farmer to Kojo.", operations: [{ op: "farm.set", name: "farmerName", value: "Kojo" }] };
  }
  if (/team name/.test(ask) && allowed.includes("match.team")) {
    return { summary: "Renamed the home team to Ridge Rovers.", operations: [{ op: "match.team", team: "home", name: "name", value: "Ridge Rovers" }] };
  }
  const graph = /Graph "([a-z0-9-]+)"/.exec(text)?.[1];
  if (/captur/.test(ask) && allowed.includes("rules.setParam") && graph && /- capture: oware\.action\.capture/.test(text)) {
    return { summary: "Also capture pits that hold four seeds.", operations: [{ op: "rules.setParam", graph, node: "capture", name: "counts", value: [2, 3, 4] }] };
  }
  return { summary: "The scripted test provider only answers a few requests: add a tree, change Oware captures, rename the farmer, or change the team name.", operations: [] };
}
