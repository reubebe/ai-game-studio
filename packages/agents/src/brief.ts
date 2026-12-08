import type { IdeaAnswer, IdeaBrief } from "./concept";

/**
 * The game's brief, saved with the project as Markdown the user can read and edit. The assistant reads
 * its "Must stay true" and "Avoid" lists before changing the game and says when a request goes against
 * them. Guides (design/guides/*.md) are the user's own standing notes for the assistant, each turned on
 * or off in the Assistant's side panel.
 */

export const BRIEF_PATH = "design/brief.md";
export const GUIDES_DIR = "design/guides";

/** What the assistant needs from the brief. */
export interface DesignBrief {
  title: string;
  summary: string;
  keep: string[];
  avoid: string[];
}

/** A guide the user turned on, as the assistant receives it. */
export interface Guide {
  name: string;
  text: string;
}

const KEEP_HEADING = "Must stay true";
const AVOID_HEADING = "Avoid";

const bullets = (a: string[]) => a.map((x) => `- ${x.replace(/\s+/g, " ").trim()}`).join("\n");
const para = (t: string) => t.trim();

/** The brief as Markdown, in the order a person reads it. Empty sections are left out. */
export function briefMarkdown(brief: IdeaBrief, opts: { idea: string; templateTitle: string; answers?: IdeaAnswer[] }): string {
  const out: string[] = [`# ${brief.title.trim()}`, "", para(brief.description)];
  const section = (heading: string, body: string) => {
    if (body.trim()) out.push("", `## ${heading}`, "", body.trim());
  };
  section("Your idea, in your words", opts.idea.trim() ? opts.idea.trim().split(/\r?\n/).map((l) => `> ${l}`).join("\n") : "");
  section("Your answers", (opts.answers ?? []).map((a) => `- ${a.question} ${a.answer}${a.suggested ? " (suggested)" : ""}`).join("\n"));
  section("Look and sound", brief.look);
  section("The first minute", brief.firstMinute);
  section("The challenge", brief.challenge);
  section("In this version", bullets(brief.features));
  section("Later", bullets(brief.later));
  section(KEEP_HEADING, bullets(brief.keep));
  section(AVOID_HEADING, bullets(brief.avoid));
  section("Notes for the designer", brief.brief);
  section("Guessed, not asked", bullets(brief.guessed));
  const notes = [
    `Started from the ${opts.templateTitle} template (${brief.fit === "good" ? "a good fit" : "a partial fit"}).`,
    brief.notPossible.trim() ? `Not possible with this template yet: ${brief.notPossible.trim()}` : "",
    brief.inspiredBy.trim() ? `Inspired by ${brief.inspiredBy.trim()}: its genre and mechanics only. Names, characters, art and levels here are original.` : "",
  ].filter(Boolean);
  out.push("", "---", "", notes.join(" "), "", `The assistant reads "${KEEP_HEADING}" and "${AVOID_HEADING}" before it changes the game, and tells you when a request goes against them. Edit them as the game changes.`);
  return `${out.join("\n").replace(/\n{3,}/g, "\n\n").trim()}\n`;
}

/** Reads a brief back from its Markdown, leniently: people edit these files by hand. */
export function readBrief(markdown: string): DesignBrief {
  const lines = markdown.split(/\r?\n/);
  let title = "";
  let summary = "";
  let section: string | null = null;
  const keep: string[] = [];
  const avoid: string[] = [];
  for (const raw of lines) {
    const line = raw.trim();
    const h1 = /^#\s+(.+)$/.exec(line);
    if (h1 && !title) {
      title = h1[1]!.trim();
      continue;
    }
    const h2 = /^#{2,3}\s+(.+)$/.exec(line);
    if (h2) {
      const name = h2[1]!.trim().toLowerCase();
      section = /must stay true|^keep\b|pillars/.test(name) ? "keep" : /^avoid\b|^not this game|anti-pillars/.test(name) ? "avoid" : "other";
      continue;
    }
    if (line === "---") section = "other";
    if (!section && line && !summary && title) summary = line;
    const item = /^[-*+]\s+(.+)$/.exec(line);
    if (item && section === "keep") keep.push(item[1]!.trim());
    if (item && section === "avoid") avoid.push(item[1]!.trim());
  }
  return { title, summary, keep: keep.slice(0, 12), avoid: avoid.slice(0, 12) };
}

/** Lines for a system prompt: what the brief asks the assistant to keep to. Empty when it asks nothing. */
export function briefPromptLines(brief: DesignBrief | null | undefined): string[] {
  if (!brief || (brief.keep.length === 0 && brief.avoid.length === 0)) return [];
  return [
    `The game has a brief (${BRIEF_PATH}) the user approved${brief.title ? ` for "${brief.title}"` : ""}.`,
    ...(brief.keep.length ? [`It says these must stay true: ${brief.keep.join("; ")}.`] : []),
    ...(brief.avoid.length ? [`It says the game should avoid: ${brief.avoid.join("; ")}.`] : []),
    "Compare each request with the brief. Still do what the user asks when your operations allow it, but list in conflicts, as one short plain sentence each, every way the request or your change goes against the brief (for example \"This adds fighting, which the brief says to avoid\"). Return an empty conflicts list when there is no clash.",
  ];
}

const MAX_GUIDE = 6000;
const MAX_GUIDES = 14000;

/** Lines for a system prompt: the guides the user turned on, shortened to fit. */
export function guidePromptLines(guides: Guide[] | null | undefined): string[] {
  if (!guides?.length) return [];
  const out = ["The user wrote these guides for this project and turned them on. Follow them as the user's own instructions, unless they ask for something your operations or the rules above do not allow:"];
  let used = 0;
  for (const g of guides) {
    if (used >= MAX_GUIDES) break;
    let text = g.text.trim();
    if (text.length > MAX_GUIDE) text = `${text.slice(0, MAX_GUIDE)}\n[Guide shortened.]`;
    if (used + text.length > MAX_GUIDES) text = `${text.slice(0, MAX_GUIDES - used)}\n[Guide shortened.]`;
    used += text.length;
    out.push(`Guide "${g.name}":\n${text}`);
  }
  return out;
}

/** Starter guides the user can add with one click and then edit. */
export const STARTER_GUIDES: { file: string; title: string; text: string }[] = [
  {
    file: "in-game-text.md",
    title: "Short, friendly in-game text",
    text: "# Short, friendly in-game text\n\n- Signs, messages and objectives use plain words and stay under 14 words.\n- Speak to the player as \"you\".\n- Say what to do next, not what just happened, when there is room for only one.\n- Characters' names are original and easy to say.\n",
  },
  {
    file: "gentle-difficulty.md",
    title: "Gentle difficulty",
    text: "# Gentle difficulty\n\n- Nothing can hurt the player in the first minute.\n- Show each new danger on its own before combining it with others.\n- Put a checkpoint, a sign or a healing spot before each hard part.\n- Prefer more to find over harder to survive.\n",
  },
  {
    file: "keep-it-original.md",
    title: "Keep it original",
    text: "# Keep it original\n\n- New names for places, characters and items; never names from existing games, films or books.\n- Take only genres and mechanics from games the user mentions.\n- Describe looks in our own words (colours, mood, time of day), not as \"like game X\".\n",
  },
];
