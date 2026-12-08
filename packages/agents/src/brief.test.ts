import { describe, expect, it } from "vitest";
import { createStudioRegistry, generateProject } from "@gamestudio/project";
import {
  agentById,
  answersFor,
  askAboutIdea,
  briefMarkdown,
  chatSystemPrompt,
  docsFromFiles,
  guidePromptLines,
  ideaBriefSchema,
  readBrief,
  runChat,
  writeBrief,
  type GenerateFn,
  type GenerateInput,
  type IdeaBrief,
} from "./index";

const registry = createStudioRegistry();

const brief: IdeaBrief = ideaBriefSchema.parse({
  reply: "I'll make a calm night run along a ridge from the platformer template.",
  template: "platformer-2d",
  fit: "good",
  notPossible: "Online leaderboards.",
  title: "Lantern Ridge",
  description: "A firefly runs along a moonlit ridge collecting lantern seeds.",
  brief: "Deep blue sky, violet hills; the start sign explains the seeds.",
  inspiredBy: "",
  look: "Night blues with warm lantern light.",
  firstMinute: "You read the start sign and collect three seeds on low ledges.",
  challenge: "Thorny vines guard the higher ledges; reach the gate with every seed.",
  features: ["Seeds to collect", "Patrolling beetles", "A checkpoint halfway"],
  later: ["A second level"],
  keep: ["Calm, no time pressure", "Short enough for one sitting"],
  avoid: ["Fighting"],
  guessed: ["Three seeds per section"],
});

describe("the game's brief", () => {
  it("is written as Markdown a person can read, and read back for the assistant", () => {
    const md = briefMarkdown(brief, { idea: "A firefly collects lantern seeds\non a moonlit ridge", templateTitle: "2D platformer: Sunset Cliffs", answers: [{ question: "How hard?", answer: "Gentle", suggested: true }] });
    expect(md).toMatch(/^# Lantern Ridge\n\nA firefly runs along a moonlit ridge/);
    expect(md).toContain("> A firefly collects lantern seeds\n> on a moonlit ridge");
    expect(md).toContain("- How hard? Gentle (suggested)");
    expect(md).toContain("## Must stay true\n\n- Calm, no time pressure\n- Short enough for one sitting");
    expect(md).toContain("Not possible with this template yet: Online leaderboards.");
    expect(md).not.toContain("—");
    const read = readBrief(md);
    expect(read).toEqual({ title: "Lantern Ridge", summary: "A firefly runs along a moonlit ridge collecting lantern seeds.", keep: ["Calm, no time pressure", "Short enough for one sitting"], avoid: ["Fighting"] });
  });

  it("reads hand-edited briefs leniently", () => {
    const read = readBrief("# My Game\n\nA tiny game.\n\n### Keep\n* Cosy\n+ Bright colours\n\n## Not this game\n- No timers\n\n## Later\n- Boss fight\n");
    expect(read.keep).toEqual(["Cosy", "Bright colours"]);
    expect(read.avoid).toEqual(["No timers"]);
    expect(readBrief("no headings at all").keep).toEqual([]);
  });

  it("makes the assistant compare each request with the brief and list clashes", async () => {
    const g = generateProject("platformer-2d", { title: "Lantern Ridge" });
    const docs = docsFromFiles(g.manifest, g.files);
    const agent = agentById("level-designer");
    const notes = { brief: readBrief(briefMarkdown(brief, { idea: "x", templateTitle: "t" })) };
    expect(chatSystemPrompt(agent, notes)).toMatch(/must stay true: Calm, no time pressure; Short enough for one sitting\./);
    expect(chatSystemPrompt(agent, notes)).toMatch(/should avoid: Fighting\./);
    expect(chatSystemPrompt(agent)).not.toMatch(/conflicts/);
    const seen: GenerateInput[] = [];
    const generate: GenerateFn = async (req) => {
      seen.push(req);
      return { text: JSON.stringify({ summary: "Added a timer sign.", operations: [{ op: "level.set", id: "sign_start", name: "text", value: "Hurry! 60 seconds." }], conflicts: ["This adds time pressure, which the brief says must not be there."] }), provider: "test", model: "m" };
    };
    const run = await runChat({ agent, history: [], message: "Add a countdown", docs, registry, generate, author: "t", notes });
    expect((seen[0]!.schema as { required: string[] }).required).toContain("conflicts");
    expect(run.status).toBe("ready");
    expect(run.proposal?.conflicts).toEqual(["This adds time pressure, which the brief says must not be there."]);
    // Without a brief the answer has no conflicts field, and one given anyway still parses.
    const plain = await runChat({ agent, history: [], message: "Add a countdown", docs, registry, generate, author: "t" });
    expect((seen[1]!.schema as { required: string[] }).required).not.toContain("conflicts");
    expect(plain.status).toBe("ready");
  });

  it("passes the guides the user turned on, shortened to fit", () => {
    const lines = guidePromptLines([{ name: "Tone", text: "Be kind." }, { name: "Huge", text: "x".repeat(9000) }]);
    expect(lines[0]).toMatch(/turned them on/);
    expect(lines[1]).toBe('Guide "Tone":\nBe kind.');
    expect(lines[2]!.length).toBeLessThan(6200);
    expect(lines[2]).toMatch(/\[Guide shortened\.\]$/);
    expect(guidePromptLines([])).toEqual([]);
  });
});

describe("the Producer's questions", () => {
  const answer = (value: unknown): GenerateFn => async () => ({ text: JSON.stringify(value), provider: "test", model: "m" });

  it("keeps up to three questions with two to four answers and a suggestion in range", async () => {
    const r = await askAboutIdea({
      input: { idea: "a game about a fox" },
      generate: answer({
        reply: "A few quick questions before I plan it.",
        pitches: [],
        questions: [
          { question: "Where does the fox live?", options: ["Autumn forest", "Snowy hills", " "], suggested: 7 },
          { question: "Only one answer?", options: ["Yes"], suggested: 0 },
          { question: "How hard should it be?", options: ["Gentle", "Tricky", "Hard", "Very hard", "Impossible"], suggested: 1 },
          { question: "Fourth?", options: ["a", "b"], suggested: 0 },
          { question: "Fifth?", options: ["a", "b"], suggested: 0 },
        ],
      }),
    });
    expect(r.questions?.questions.map((q) => q.question)).toEqual(["Where does the fox live?", "How hard should it be?", "Fourth?"]);
    expect(r.questions?.questions[0]).toMatchObject({ options: ["Autumn forest", "Snowy hills"], suggested: 0 });
    expect(r.questions?.questions[1]!.options).toHaveLength(4);
    const answers = answersFor(r.questions!.questions, { 1: "Tricky", 2: "  " });
    expect(answers).toEqual([
      { question: "Where does the fox live?", answer: "Autumn forest", suggested: true },
      { question: "How hard should it be?", answer: "Tricky", suggested: false },
      { question: "Fourth?", answer: "a", suggested: true },
    ]);
  });

  it("offers pitches for a vague idea, and asks again once when the reply is not a message", async () => {
    let calls = 0;
    const generate: GenerateFn = async () => {
      calls += 1;
      return {
        text: JSON.stringify({
          reply: calls === 1 ? "reply" : "Here are three directions to pick from.",
          pitches: [
            { title: "Ember Climb", pitch: "Climb a volcano at night.", template: "platformer-2d" },
            { title: "Mist Isle", pitch: "Explore a misty island.", template: "exploration-3d" },
            { title: "Harvest Moon Market", pitch: "Grow and sell.", template: "farm-sim" },
            { title: "Fourth", pitch: "Too many.", template: "ludo" },
          ],
          questions: [],
        }),
        provider: "test",
        model: "m",
      };
    };
    const r = await askAboutIdea({ input: { idea: "something fun" }, generate });
    expect(calls).toBe(2);
    expect(r.questions?.reply).toBe("Here are three directions to pick from.");
    expect(r.questions?.pitches.map((p) => p.template)).toEqual(["platformer-2d", "exploration-3d", "farm-sim"]);
  });

  it("writes the brief from the answers, listing answers left to the suggestion as guesses", async () => {
    const seen: GenerateInput[] = [];
    const generate: GenerateFn = async (req) => {
      seen.push(req);
      return { text: JSON.stringify({ ...brief, guessed: ["A violet sky"] }), provider: "test", model: "m" };
    };
    const r = await writeBrief({
      input: { idea: "a firefly game" },
      answers: [{ question: "How hard?", answer: "Gentle", suggested: true }, { question: "Where?", answer: "A ridge", suggested: false }],
      pitch: { title: "Lantern Ridge", pitch: "Run a ridge at night.", template: "platformer-2d" },
      generate,
    });
    expect(seen[0]!.messages[0]!.content).toMatch(/The user chose this pitch: "Lantern Ridge"/);
    expect(seen[0]!.messages[0]!.content).toMatch(/- How hard\? Gentle \(the user left this to your suggestion\)\n- Where\? A ridge$/m);
    expect(r.brief?.guessed).toEqual(["How hard? Gentle", "A violet sky"]);
    expect(r.brief?.keep).toEqual(["Calm, no time pressure", "Short enough for one sitting"]);
  });

  it("accepts a brief without the one-page fields from an older or smaller model", () => {
    const { look, firstMinute, challenge, features, later, keep, avoid, guessed, ...old } = brief;
    void [look, firstMinute, challenge, features, later, keep, avoid, guessed];
    const parsed = ideaBriefSchema.parse(old);
    expect(parsed.features).toEqual([]);
    expect(parsed.look).toBe("");
  });
});
