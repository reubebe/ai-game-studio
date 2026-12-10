import { useEffect, useMemo, useRef, useState } from "react";
import {
  BRIEF_PATH,
  IDEA_TEMPLATES,
  agentById,
  allowedOperations,
  answersFor,
  applyProposal,
  askAboutIdea,
  briefMarkdown,
  buildFromBrief,
  checkGame,
  partialJsonString,
  reportSummary,
  writeBrief,
  type GenerateFn,
  type IdeaAnswer,
  type IdeaBrief,
  type IdeaPlan,
  type IdeaQuestions,
  type IdeaTemplate,
} from "@gamestudio/agents";
import { TEMPLATES, folderNameFor } from "@gamestudio/project";
import { backend, errorMessage, type PageText, type ProviderStatus } from "../../lib/backend";
import { streamGenerate } from "../../lib/backend/stream";
import { registry } from "../../lib/registry";
import { useApp } from "../../state/app";
import { ollamaUnreachable, useEnv } from "../../state/env";
import { useProject } from "../../state/project";
import { Button, Dialog, Field, Notice } from "../../components/ui";
import { OllamaStart } from "../../components/OllamaStart";
import { CheckList } from "../check/CheckDialog";
import { ArrowRightIcon, CheckIcon, FolderIcon, LinkIcon, RefreshIcon, StopIcon, WandIcon } from "../../components/icons";

/**
 * idle → (asking) → questions → (briefing) → brief → (design) → done → creating. The words in brackets
 * are model calls; every other step waits for the person.
 */
type Stage = "idle" | "page" | "asking" | "questions" | "briefing" | "brief" | "design" | "done" | "creating";

const EXAMPLES = [
  "A cosy night-time platformer where a firefly collects lantern seeds and avoids thorny vines",
  "Explore a misty island, find three lost compass pieces and talk to the lighthouse keeper",
  "Ludo where a 1 also brings a token out and captures give an extra roll",
];

const templateTitle = (id: string) => TEMPLATES.find((t) => t.id === id)?.title ?? id;

/** The brief's lists are edited as text, one item per line. */
type ListField = "features" | "later" | "keep" | "avoid";
const LISTS: { key: ListField; label: string; help: string }[] = [
  { key: "features", label: "In this version", help: "One per line. Only what the template can do." },
  { key: "later", label: "Later", help: "Good ideas that wait for a later version." },
  { key: "keep", label: "Must stay true", help: "The assistant keeps to these and tells you when a change goes against them." },
  { key: "avoid", label: "Avoid", help: "What this game is not." },
];
const toLines = (a: string[]) => a.join("\n");
const fromLines = (t: string) => t.split("\n").map((x) => x.trim()).filter(Boolean);

/**
 * Start a new game from a description, a link to a game, or both. The Producer asks the questions that
 * would change the game most (with suggested answers, and pitches when the idea is vague), writes a
 * one-page brief the person can edit, and the template's specialist builds the first version from the
 * approved brief. The handover shows every change, the automatic player's checks and what was guessed;
 * nothing is created until the person presses Create, and the brief is saved with the game.
 */
export function IdeaDialog() {
  const info = useApp((s) => s.info);
  const settings = useApp((s) => s.settings);
  const close = useApp((s) => s.closeDialog);
  const setRoute = useApp((s) => s.setRoute);
  const toast = useApp((s) => s.toast);
  const create = useProject((s) => s.create);
  const providers = useEnv((s) => s.providers);
  const refreshProviders = useEnv((s) => s.refreshProviders);
  const usable = useMemo(() => (providers ?? []).filter((p) => p.allowed && p.available), [providers]);
  const [providerId, setProviderId] = useState("");
  const [model, setModel] = useState("");
  const startIdea = useApp((s) => (s.dialog?.kind === "idea" ? s.dialog.idea : undefined));
  const [idea, setIdea] = useState(startIdea ?? "");
  const [link, setLink] = useState("");
  const [parent, setParent] = useState(info?.defaultProjectsDir ?? "");
  const [stage, setStage] = useState<Stage>("idle");
  const [streamed, setStreamed] = useState("");
  const [page, setPage] = useState<PageText | null>(null);
  const [questions, setQuestions] = useState<IdeaQuestions | null>(null);
  const [chosen, setChosen] = useState<Record<number, string>>({});
  const [pitch, setPitch] = useState<number | null>(null);
  const [answers, setAnswers] = useState<IdeaAnswer[]>([]);
  const [draft, setDraft] = useState<IdeaBrief | null>(null);
  /** The template the Producer chose: its fit rating says nothing about one the person picks instead. */
  const [producerTemplate, setProducerTemplate] = useState<string | null>(null);
  const [lists, setLists] = useState<Record<ListField, string>>({ features: "", later: "", keep: "", avoid: "" });
  const [plan, setPlan] = useState<IdeaPlan | null>(null);
  const [usedModel, setUsedModel] = useState("");
  const [error, setError] = useState<string | null>(null);
  const stopRef = useRef<(() => void) | null>(null);
  const cancelled = useRef(false);

  useEffect(() => {
    if (providers === null) void refreshProviders();
  }, [providers, refreshProviders]);
  useEffect(() => {
    if (usable.some((p) => p.id === providerId) || usable.length === 0) return;
    const preferred = usable.find((p) => p.id === settings["ai.defaultProvider"]) ?? usable.find((p) => p.kind === "local" || p.kind === "test") ?? usable[0]!;
    setProviderId(preferred.id);
  }, [usable, providerId, settings]);
  const provider: ProviderStatus | undefined = usable.find((p) => p.id === providerId);
  useEffect(() => {
    if (!provider) return;
    const saved = settings["ai.defaultModel"];
    const options = [...provider.suggestedModels, ...provider.models];
    setModel(typeof saved === "string" && options.includes(saved) ? saved : provider.models.find((m) => m.startsWith("qwen3")) ?? options[0] ?? "");
  }, [provider, settings]);

  const linkError = link.trim() && !/^https?:\/\/[^\s/]+\.[^\s]+$/i.test(link.trim()) ? "Paste a full web address starting with https://" : null;
  const working = stage === "page" || stage === "asking" || stage === "briefing" || stage === "design";
  const blocked = !provider ? "Connect a model first: start Ollama, or allow a cloud provider in Settings" : !model ? "Choose a model first" : !idea.trim() && !link.trim() ? "Describe your game or paste a link" : linkError;

  const makeGenerate = (): GenerateFn => async (req) => {
    // Only the Producer's calls stream into view (they are given onText), so only their text is cleared when a cloud model is asked again.
    const stream = streamGenerate({ provider: provider!.id, model, system: req.system, messages: req.messages, schema: req.schema, schemaName: req.schemaName, maxTokens: 12000 }, null, (piece) => req.onText?.(piece), req.onText ? () => setStreamed("") : undefined);
    stopRef.current = stream.stop;
    try {
      const r = await stream.result;
      return { text: r.text, provider: r.provider, model: r.servedBy ?? r.model, inputTokens: r.inputTokens, outputTokens: r.outputTokens, notes: r.notes };
    } finally {
      stopRef.current = null;
    }
  };
  const streaming = { onText: (p: string) => setStreamed((t) => t + p), onRetry: () => setStreamed("") };
  const input = () => ({ idea, page });

  /** Step 1: read the link, then ask the Producer what it needs to know. */
  const ask = async () => {
    if (blocked || !provider) return;
    cancelled.current = false;
    setError(null);
    setPlan(null);
    setDraft(null);
    setQuestions(null);
    setChosen({});
    setPitch(null);
    setStreamed("");
    let pageText: PageText | null = null;
    if (link.trim()) {
      setStage("page");
      try {
        pageText = await backend.pageFetch(link.trim());
      } catch (e) {
        setStage("idle");
        setError(`The link could not be read: ${errorMessage(e)}`);
        return;
      }
    }
    setPage(pageText);
    if (cancelled.current) return setStage("idle");
    setStage("asking");
    const r = await askAboutIdea({ input: { idea, page: pageText }, generate: makeGenerate(), ...streaming });
    if (cancelled.current) return setStage("idle");
    setUsedModel(r.model);
    if (!r.questions) {
      setStage("idle");
      setError(r.message);
      if (provider && ollamaUnreachable(provider.id, r.message)) void refreshProviders();
      return;
    }
    setQuestions(r.questions);
    // A clear idea needs no questions: go straight on to the brief.
    if (r.questions.questions.length === 0 && r.questions.pitches.length === 0) return void writeTheBrief(r.questions, { idea, page: pageText });
    setStage("questions");
  };

  /** Step 2: the brief, from the idea, the chosen pitch and the answers (suggestions for anything left). */
  const writeTheBrief = async (q: IdeaQuestions | null = questions, given = input()) => {
    cancelled.current = false;
    setError(null);
    setStreamed("");
    const picked = q?.pitches.length ? q.pitches[pitch ?? 0]! : null;
    const all = [
      ...(picked && q!.pitches.length > 1 ? [{ question: "Which direction?", answer: picked.title, suggested: pitch === null }] : []),
      ...answersFor(q?.questions ?? [], chosen),
    ];
    setAnswers(all);
    setStage("briefing");
    const r = await writeBrief({ input: given, answers: all, pitch: picked, generate: makeGenerate(), ...streaming });
    if (cancelled.current) return setStage(q && (q.questions.length || q.pitches.length) ? "questions" : "idle");
    setUsedModel(r.model);
    if (!r.brief) {
      setStage(q && (q.questions.length || q.pitches.length) ? "questions" : "idle");
      setError(r.message);
      if (provider && ollamaUnreachable(provider.id, r.message)) void refreshProviders();
      return;
    }
    setDraft(r.brief);
    setProducerTemplate(r.brief.template);
    setLists({ features: toLines(r.brief.features), later: toLines(r.brief.later), keep: toLines(r.brief.keep), avoid: toLines(r.brief.avoid) });
    setStage("brief");
  };

  /** The brief as the person left it. */
  const approved = (): IdeaBrief | null => (draft ? { ...draft, title: draft.title.trim() || "New Game", features: fromLines(lists.features), later: fromLines(lists.later), keep: fromLines(lists.keep), avoid: fromLines(lists.avoid) } : null);

  /** Step 3: the specialist builds the first version from the approved brief. */
  const build = async () => {
    const brief = approved();
    if (!brief) return;
    cancelled.current = false;
    setError(null);
    setPlan(null);
    setStage("design");
    const result = await buildFromBrief({ brief, generate: makeGenerate(), registry, model: usedModel });
    if (cancelled.current) return setStage("brief");
    if (result.status === "failed" && provider && ollamaUnreachable(provider.id, result.message)) void refreshProviders();
    setPlan(result);
    setStage("done");
  };

  const createGame = async () => {
    if (!plan?.brief || !plan.agent || !plan.run?.proposal) return;
    const brief = plan.brief;
    setStage("creating");
    if (!(await create(brief.template, brief.title, parent))) return setStage("done");
    // The project is open: save the brief with it, then apply the same changes to its real documents, with the description.
    const project = useProject.getState();
    const root = project.root!;
    await backend.projectWrite(root, [{ path: BRIEF_PATH, content: briefMarkdown(brief, { idea, templateTitle: templateTitle(brief.template), answers }) }]).catch((e) => toast("error", "The brief was not saved", errorMessage(e)));
    const docs = await project.collectDocs();
    if (!docs) return close();
    const operations = [...plan.run.proposal.operations, { op: "project.describe" as const, description: brief.description }];
    const result = applyProposal(docs, { summary: plan.run.proposal.summary, operations }, registry, { allowed: [...allowedOperations(plan.agent), "project.describe"], author: `AI assistant (${plan.model})` });
    if (!result.ok) {
      await project.refresh();
      toast("info", "Created from the template only", `The planned changes no longer apply: ${[...result.errors.map((e) => e.message), ...result.diagnostics.filter((d) => d.severity === "error").map((d) => d.message)].slice(0, 3).join("; ")}`);
      return close();
    }
    if (await project.applyAgentChanges(result.docs, result.touched, `New game from an idea: ${brief.title}`)) {
      void backend.auditAppend(root, "assistant", "idea.created", { template: brief.template, provider: provider?.id ?? "", model: plan.model, inspiredBy: brief.inspiredBy, link: page?.url ?? null, changes: result.changes.length, questions: answers.length, guessed: brief.guessed.length });
      toast("success", `${brief.title} is ready`, "Its brief is under Documents. Play it, then tell the assistant what felt wrong.");
    }
    close();
  };

  const stop = () => {
    cancelled.current = true;
    stopRef.current?.();
  };

  const grouped = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const c of plan?.run?.result?.changes ?? []) m.set(c.doc, [...(m.get(c.doc) ?? []), c.text]);
    return [...m.entries()];
  }, [plan]);
  const report = useMemo(() => {
    const docs = plan?.run?.result?.docs;
    if (!docs || !plan || (plan.status !== "ready" && plan.status !== "no-change")) return null;
    try {
      const r = checkGame(docs, registry);
      return r.kind === "none" ? null : r;
    } catch {
      return null;
    }
  }, [plan]);
  const warnings = plan?.run?.result?.diagnostics.filter((d) => d.severity === "warning") ?? [];
  const usablePlan = plan?.brief && (plan.status === "ready" || plan.status === "no-change");
  const liveReply = partialJsonString(streamed, "reply");
  const hadQuestions = Boolean(questions && (questions.questions.length || questions.pitches.length));
  const specialist = agentById(IDEA_TEMPLATES.find((t) => t.id === draft?.template)?.agent ?? "level-designer").name;
  const setField = <K extends keyof IdeaBrief>(key: K, value: IdeaBrief[K]) => setDraft((d) => (d ? { ...d, [key]: value } : d));

  const footer = working ? (
    <Button icon={<StopIcon />} onClick={stop}>Stop</Button>
  ) : stage === "questions" ? (
    <>
      <Button onClick={() => setStage("idle")}>Back</Button>
      <Button variant="primary" icon={<ArrowRightIcon />} onClick={() => void writeTheBrief()}>Write the brief</Button>
    </>
  ) : stage === "brief" ? (
    <>
      <Button onClick={() => setStage(hadQuestions ? "questions" : "idle")}>Back</Button>
      <Button icon={<RefreshIcon />} onClick={() => void writeTheBrief()}>Write again</Button>
      <Button variant="primary" icon={<WandIcon />} disabled={!draft?.title.trim()} tip={!draft?.title.trim() ? "Give the game a title" : undefined} onClick={() => void build()}>Build it</Button>
    </>
  ) : stage === "done" || stage === "creating" ? (
    <>
      <Button disabled={stage === "creating"} onClick={() => setStage("brief")}>Edit the brief</Button>
      {usablePlan && <Button variant="primary" icon={<CheckIcon />} busy={stage === "creating"} disabled={!parent} onClick={() => void createGame()}>Create this game</Button>}
    </>
  ) : (
    <>
      <Button onClick={close}>Cancel</Button>
      <Button variant="primary" icon={<WandIcon />} disabled={Boolean(blocked)} tip={blocked ?? undefined} onClick={() => void ask()}>Plan my game</Button>
    </>
  );

  return (
    <Dialog
      wide
      keepOnEscape
      title="Start from an idea"
      onClose={() => {
        stop();
        close();
      }}
      footer={
        <>
          <span className="xsmall muted" style={{ marginRight: "auto" }}>{usablePlan && (stage === "done" || stage === "creating") ? `Creates ${parent}/${folderNameFor(plan!.brief!.title)}` : "Nothing is created until you approve it."}</span>
          {footer}
        </>
      }
    >
      <div className="stack" style={{ gap: 12 }}>
        <ol className="stepper" aria-label="Idea steps">
          {(
            [
              { label: "Idea", target: "idle" as const, idx: 0 },
              { label: "Questions", target: "questions" as const, idx: 1 },
              { label: "Brief", target: "brief" as const, idx: 2 },
              { label: "Build", target: "done" as const, idx: 3 },
            ] as const
          ).map((step) => {
            const currentIdx = stage === "idle" || stage === "page" || stage === "asking" ? 0 : stage === "questions" || stage === "briefing" ? 1 : stage === "brief" || stage === "design" ? 2 : 3;
            const done = step.idx < currentIdx;
            const active = step.idx === currentIdx;
            const canJump = done && !working && stage !== "creating" && (step.target !== "questions" || hadQuestions);
            return (
              <li key={step.label} className={`stepper__item ${active ? "stepper__item--active" : done ? "stepper__item--done" : ""}`} aria-current={active ? "step" : undefined}>
                {canJump ? (
                  <button type="button" className="stepper__btn" onClick={() => setStage(step.target)}>
                    <span className="stepper__num"><CheckIcon width={11} /></span>
                    <span>{step.label}</span>
                  </button>
                ) : (
                  <span className="stepper__btn">
                    <span className="stepper__num">{done ? <CheckIcon width={11} /> : step.idx + 1}</span>
                    <span>{step.label}</span>
                  </span>
                )}
              </li>
            );
          })}
        </ol>
        {stage === "idle" || stage === "page" || stage === "asking" ? (
          <>
            <Field label="Describe your game" htmlFor="idea-text" help="What you do, where it happens, how it should feel. Mention a game you like if it helps: the plan keeps the idea, not its name, characters or art.">
              <textarea id="idea-text" className="textarea" rows={4} maxLength={4000} value={idea} disabled={working} placeholder={EXAMPLES[0]} onChange={(e) => setIdea(e.target.value)} />
            </Field>
            {!idea && stage === "idle" && (
              <div className="row row--wrap" style={{ gap: 6 }}>
                {EXAMPLES.map((x) => <Button key={x} size="small" onClick={() => setIdea(x)}>{x}</Button>)}
              </div>
            )}
            <Field label={<><LinkIcon width={12} /> Link to a game or a page about it (optional)</>} htmlFor="idea-link" error={linkError} help={backend.kind === "browser" ? "Reading links needs the desktop app." : "The studio reads the page's title and visible text (public sites only) and gives them to the model as information."}>
              <input id="idea-link" className="input" value={link} disabled={working || backend.kind === "browser"} placeholder="https://…" onChange={(e) => setLink(e.target.value)} />
            </Field>
            <div className="row row--wrap" style={{ gap: 8 }}>
              <Field label="Model" htmlFor="idea-provider">
                <div className="row" style={{ gap: 6 }}>
                  <select id="idea-provider" className="select" style={{ width: 200 }} value={providerId} disabled={working || usable.length === 0} onChange={(e) => setProviderId(e.target.value)}>
                    {usable.length === 0 && <option value="">No model connected</option>}
                    {usable.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                  </select>
                  <select className="select" aria-label="Model name" style={{ width: 200 }} value={model} disabled={working || !provider} onChange={(e) => setModel(e.target.value)}>
                    {[...new Set([...(provider?.suggestedModels ?? []), ...(provider?.models ?? [])])].map((m) => <option key={m} value={m}>{m}</option>)}
                  </select>
                </div>
              </Field>
              <Field label="Location" htmlFor="idea-parent">
                <div className="row" style={{ gap: 6 }}>
                  <input id="idea-parent" className="input input--mono" style={{ width: 260 }} value={parent} readOnly />
                  <Button icon={<FolderIcon />} disabled={backend.kind === "browser" || working} tip={backend.kind === "browser" ? "The browser preview stores projects in this browser" : undefined} onClick={async () => { const p = await backend.pickDirectory("Choose where to create the project"); if (p) setParent(p); }}>Change</Button>
                </div>
              </Field>
            </div>
            <OllamaStart />
            {usable.length === 0 && providers !== null && (
              <Notice kind="warn">No model is connected. Start Ollama above, or allow Gemini or OpenAI in Settings. <a href="#" onClick={(e) => { e.preventDefault(); close(); setRoute("settings"); }}>Open Settings</a></Notice>
            )}
          </>
        ) : (
          <div className="idea-recap small muted">
            <strong>Your idea:</strong> {idea.trim() || page?.title || link}
          </div>
        )}
        {error && <Notice kind="error">{error}</Notice>}
        {stage !== "idle" && stage !== "page" && stage !== "asking" && (error || plan?.status === "failed") && <OllamaStart compact />}
        {working && (
          <div className="stack" style={{ gap: 6 }} aria-live="polite">
            <div className="row small"><span className="spinner" /> {stage === "page" ? "Reading the link…" : stage === "asking" ? "Reading your idea…" : stage === "briefing" ? "Choosing a template and writing the brief…" : `${specialist} is building the first version from your brief…`}</div>
            {liveReply && (stage === "asking" || stage === "briefing") && <div className="chat-msg__text small">{liveReply}</div>}
          </div>
        )}
        {page && stage !== "idle" && !working && <div className="xsmall muted">Read {page.title || page.url}: {page.text.length.toLocaleString()} characters of text.</div>}

        {stage === "questions" && questions && (
          <div className="proposal" data-testid="idea-questions">
            <div className="proposal__body">
              <div className="chat-msg__text">{questions.reply}</div>
              {questions.pitches.length > 0 && (
                <div className="stack" style={{ gap: 6 }}>
                  <div className="section-label">Pick a direction</div>
                  <div className="pitches" role="group" aria-label="Directions">
                    {questions.pitches.map((p, i) => (
                      <button key={i} type="button" className="pitch" aria-pressed={pitch === i} onClick={() => setPitch(pitch === i ? null : i)}>
                        <strong>{p.title}</strong>
                        <span className="small">{p.pitch}</span>
                        <span className="badge">{templateTitle(p.template)}</span>
                        {i === 0 && pitch === null && <span className="xsmall muted">Suggested</span>}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {questions.questions.map((q, i) => (
                <div key={i} className="stack" style={{ gap: 6 }} role="group" aria-label={q.question}>
                  <div className="small"><strong>{q.question}</strong></div>
                  <div className="row row--wrap" style={{ gap: 6 }}>
                    {q.options.map((o, j) => (
                      <button key={j} type="button" className="chip" aria-pressed={chosen[i] === o} onClick={() => setChosen((c) => ({ ...c, [i]: c[i] === o ? "" : o }))}>
                        {o}
                        {j === q.suggested && <span className="chip__tag">suggested</span>}
                      </button>
                    ))}
                    <input className="input input--small" style={{ width: 220 }} aria-label={`Your own answer: ${q.question}`} placeholder="Or your own answer" maxLength={160} value={chosen[i] && !q.options.includes(chosen[i]!) ? chosen[i] : ""} onChange={(e) => setChosen((c) => ({ ...c, [i]: e.target.value }))} />
                  </div>
                </div>
              ))}
              <div className="xsmall muted">Answer what you like. Anything you leave goes with the suggestion, and the brief lists it under Guessed so you can check it.</div>
            </div>
          </div>
        )}

        {stage === "brief" && draft && (
          <div className="proposal" data-testid="idea-brief">
            <div className="proposal__body">
              <div className="chat-msg__text">{draft.reply}</div>
              <div className="row row--wrap" style={{ gap: 8, alignItems: "flex-end" }}>
                <Field label="Title" htmlFor="brief-title">
                  <input id="brief-title" className="input" style={{ width: 260 }} maxLength={80} value={draft.title} onChange={(e) => setField("title", e.target.value)} />
                </Field>
                <Field label="Starts from" htmlFor="brief-template">
                  <select id="brief-template" className="select" style={{ width: 260 }} value={draft.template} onChange={(e) => setField("template", e.target.value as IdeaTemplate)}>
                    {IDEA_TEMPLATES.map((t) => <option key={t.id} value={t.id}>{templateTitle(t.id)}</option>)}
                  </select>
                </Field>
                {draft.template === producerTemplate && <span className={`badge ${draft.fit === "good" ? "badge--green" : "badge--amber"}`} style={{ marginBottom: 8 }}>{draft.fit === "good" ? "Good fit" : "Partial fit"}</span>}
              </div>
              {draft.notPossible && <Notice kind="warn">Not possible with this template yet: {draft.notPossible}</Notice>}
              {draft.inspiredBy && <div className="xsmall muted">Inspired by {draft.inspiredBy}: the plan takes its genre and mechanics, with an original name, layout and look.</div>}
              <Field label="About" htmlFor="brief-about">
                <textarea id="brief-about" className="textarea" rows={2} maxLength={600} value={draft.description} onChange={(e) => setField("description", e.target.value)} />
              </Field>
              <div className="brief-grid">
                <Field label="Look and sound" htmlFor="brief-look">
                  <textarea id="brief-look" className="textarea" rows={3} maxLength={800} value={draft.look} onChange={(e) => setField("look", e.target.value)} />
                </Field>
                <Field label="The first minute" htmlFor="brief-first">
                  <textarea id="brief-first" className="textarea" rows={3} maxLength={800} value={draft.firstMinute} onChange={(e) => setField("firstMinute", e.target.value)} />
                </Field>
                <Field label="The challenge" htmlFor="brief-challenge">
                  <textarea id="brief-challenge" className="textarea" rows={3} maxLength={800} value={draft.challenge} onChange={(e) => setField("challenge", e.target.value)} />
                </Field>
                {LISTS.map((l) => (
                  <Field key={l.key} label={l.label} htmlFor={`brief-${l.key}`} help={l.help}>
                    <textarea id={`brief-${l.key}`} className="textarea" rows={3} value={lists[l.key]} onChange={(e) => setLists((x) => ({ ...x, [l.key]: e.target.value }))} />
                  </Field>
                ))}
              </div>
              <details>
                <summary className="small muted">Notes for the designer</summary>
                <textarea className="textarea" aria-label="Notes for the designer" rows={4} maxLength={3000} value={draft.brief} onChange={(e) => setField("brief", e.target.value)} />
              </details>
              {draft.guessed.length > 0 && (
                <div className="stack" style={{ gap: 4 }} data-testid="brief-guessed">
                  <div className="section-label">Guessed, not asked</div>
                  <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>{draft.guessed.map((g, i) => <li key={i}>{g}</li>)}</ul>
                  <div className="xsmall muted">Change anything above that guessed wrong, then build it.</div>
                </div>
              )}
              <div className="xsmall muted">{provider?.label} · {usedModel}</div>
            </div>
          </div>
        )}

        {(stage === "done" || stage === "creating") && plan?.brief && (
          <div className="proposal" data-testid="idea-plan">
            <div className="proposal__body">
              <div className="row row--wrap" style={{ gap: 8 }}>
                <strong>{plan.brief.title}</strong>
                <span className="badge">{templateTitle(plan.brief.template)}</span>
              </div>
              <div className="small muted">{plan.brief.description}</div>
              {plan.run?.proposal && <div className="small"><strong>{plan.agent?.name}:</strong> {plan.run.proposal.summary}</div>}
              {grouped.map(([doc, lines]) => (
                <div key={doc}>
                  <div className="mono xsmall muted" style={{ marginBottom: 4 }}>{doc}</div>
                  {lines.map((l, i) => <div key={i} className="change-line">{l}</div>)}
                </div>
              ))}
              {plan.skipped && plan.skipped.length > 0 && (
                <Notice kind="warn">
                  Left out {plan.skipped.length === 1 ? "a change" : "changes"} the template cannot make: {plan.skipped.slice(0, 3).map(plainReason).join(" · ")}
                </Notice>
              )}
              {warnings.length > 0 && <Notice kind="warn">Check after creating: {warnings.map((w) => w.message).join(" · ")}</Notice>}
              {report && (
                <div className="stack" style={{ gap: 6 }} data-testid="idea-checks">
                  <div className="section-label">The automatic player's checks: {reportSummary(report).toLowerCase()}</div>
                  <CheckList checks={report.checks} />
                </div>
              )}
              {plan.brief.guessed.length > 0 && (
                <div className="small"><strong>Guessed, not asked:</strong> {plan.brief.guessed.join(" · ")}</div>
              )}
              {usablePlan && <Notice kind="info">Not yet played by a person. Play it after creating, then tell the assistant what felt wrong.</Notice>}
              {plan.status === "invalid" && <Notice kind="error">The specialist's changes did not validate ({plan.run?.attempts.at(-1)?.problems.slice(0, 3).join(" · ")}). Edit the brief and build it again, or create the game from the plain template with New project.</Notice>}
              {plan.status === "failed" && <Notice kind="error">{plan.message}</Notice>}
              <div className="xsmall muted">{provider?.label} · {plan.model}</div>
            </div>
          </div>
        )}
        {stage === "idle" && (
          <p className="xsmall muted" style={{ margin: 0 }}>
            Ideas start from one of these templates: {IDEA_TEMPLATES.map((t) => templateTitle(t.id)).join(", ")}. The assistant changes their levels, colours, texts and rule settings; it does not write new engine code or make art.
          </p>
        )}
      </div>
    </Dialog>
  );
}

/** Validation messages written for the assistant, reworded for the person reading the plan. */
function plainReason(message: string): string {
  const model = /^There is no model '([^']+)'/.exec(message);
  if (model) return `a 3D model called "${model[1]}" (this project has none yet; you can import models in Assets after creating the game)`;
  return message;
}
