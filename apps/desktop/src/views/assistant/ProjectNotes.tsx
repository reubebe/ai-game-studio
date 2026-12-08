import { useEffect, useMemo, useState } from "react";
import { BRIEF_PATH, GUIDES_DIR, STARTER_GUIDES, readBrief, type DesignBrief, type ProjectNotes } from "@gamestudio/agents";
import { backend, errorMessage } from "../../lib/backend";
import { useApp } from "../../state/app";
import { useProject } from "../../state/project";
import { Button } from "../../components/ui";
import { BookIcon, PlusIcon } from "../../components/icons";

const OFF_KEY = "assistant.guidesOff";
const guideName = (path: string) => path.slice(GUIDES_DIR.length + 1).replace(/\.md$/, "");

/** Text of a project file: the open (possibly unsaved) copy when there is one, else the file on disk. */
async function readText(root: string, path: string): Promise<string> {
  const open = useProject.getState().docs[path];
  return typeof open?.data === "string" ? open.data : backend.projectRead(root, path);
}

/**
 * The game's brief (design/brief.md) and the guides (design/guides/*.md) the assistant keeps to. Guides
 * are on unless the person turned them off here; the choice is remembered per project.
 */
export function useProjectNotes(root: string) {
  const files = useProject((s) => s.files);
  const settings = useApp((s) => s.settings);
  const offByProject = (settings[OFF_KEY] as Record<string, string[]> | undefined) ?? {};
  const off = useMemo(() => new Set(offByProject[root] ?? []), [offByProject, root]);
  const guidePaths = useMemo(() => files.filter((f) => f.kind === "file" && f.path.startsWith(`${GUIDES_DIR}/`) && f.path.endsWith(".md") && !f.path.slice(GUIDES_DIR.length + 1).includes("/")).map((f) => f.path).sort(), [files]);
  const hasBrief = files.some((f) => f.kind === "file" && f.path === BRIEF_PATH);
  const [brief, setBrief] = useState<DesignBrief | null>(null);
  useEffect(() => {
    if (!hasBrief) return setBrief(null);
    let live = true;
    readText(root, BRIEF_PATH).then((t) => live && setBrief(readBrief(t)), () => live && setBrief(null));
    return () => {
      live = false;
    };
  }, [hasBrief, root, files]);

  /** Read fresh for each message, so edits to the brief or a guide count at once. */
  const load = async (): Promise<ProjectNotes> => {
    const b = hasBrief ? readBrief(await readText(root, BRIEF_PATH).catch(() => "")) : null;
    const guides = await Promise.all(guidePaths.filter((p) => !off.has(p)).map(async (p) => ({ name: guideName(p), text: await readText(root, p).catch(() => "") })));
    return { brief: b, guides: guides.filter((g) => g.text.trim()) };
  };
  const toggle = (path: string) => {
    const next = new Set(off);
    if (next.has(path)) next.delete(path);
    else next.add(path);
    void useApp.getState().setSetting(OFF_KEY, { ...offByProject, [root]: [...next] });
  };
  return { hasBrief, brief, guidePaths, off, load, toggle };
}

export function ProjectNotesPanel({ notes }: { notes: ReturnType<typeof useProjectNotes> }) {
  const root = useProject((s) => s.root)!;
  const manifest = useProject((s) => s.manifest)!;
  const files = useProject((s) => s.files);
  const openTab = useProject((s) => s.openTab);
  const refresh = useProject((s) => s.refresh);
  const setRoute = useApp((s) => s.setRoute);
  const toast = useApp((s) => s.toast);
  const [busy, setBusy] = useState(false);
  const open = (path: string) => {
    setRoute("workspace");
    void openTab(path);
  };
  const write = async (path: string, content: string, what: string) => {
    if (files.some((f) => f.path === path)) return open(path);
    setBusy(true);
    try {
      await backend.projectWrite(root, [{ path, content }]);
      await refresh();
      void backend.auditAppend(root, "user", "notes.add", { path });
      toast("success", `${what} added`, "Edit it in the Workspace; the assistant reads it with every message.");
      open(path);
    } catch (e) {
      toast("error", `${what} not added`, errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const b = notes.brief;
  return (
    <div className="stack" style={{ gap: 6 }} data-testid="project-notes">
      <div className="section-label">Keeps to</div>
      {notes.hasBrief ? (
        <div className="notes-item">
          <BookIcon width={14} />
          <span className="xsmall" style={{ flex: 1 }}>
            <span style={{ color: "var(--text-1)" }}>The game's brief</span>
            <br />
            <span className="muted">{b && (b.keep.length || b.avoid.length) ? `${b.keep.length} must stay true, ${b.avoid.length} to avoid. Replies say when a change goes against them.` : "Add items under Must stay true or Avoid for the assistant to keep to."}</span>
          </span>
          <Button size="small" variant="ghost" onClick={() => open(BRIEF_PATH)}>Open</Button>
        </div>
      ) : (
        <div className="notes-item">
          <BookIcon width={14} />
          <span className="xsmall muted" style={{ flex: 1 }}>No brief yet. A brief lists what must stay true, and the assistant keeps to it.</span>
          <Button size="small" variant="ghost" busy={busy} onClick={() => void write(BRIEF_PATH, blankBrief(manifest.title, manifest.description ?? ""), "Brief")}>Write one</Button>
        </div>
      )}
      {notes.guidePaths.map((p) => (
        <label key={p} className="notes-item notes-item--guide">
          <input type="checkbox" checked={!notes.off.has(p)} onChange={() => notes.toggle(p)} />
          <span className="xsmall" style={{ flex: 1 }}>Guide: {guideName(p)}</span>
          <Button size="small" variant="ghost" onClick={(e) => { e.preventDefault(); open(p); }}>Open</Button>
        </label>
      ))}
      <details className="notes-add">
        <summary className="xsmall muted"><PlusIcon width={11} style={{ verticalAlign: -1 }} /> Add a guide</summary>
        <div className="stack" style={{ gap: 4, marginTop: 6 }}>
          <span className="xsmall muted">Guides are your standing instructions for the assistant, kept in {GUIDES_DIR}. Tick or untick them here.</span>
          {STARTER_GUIDES.filter((g) => !notes.guidePaths.includes(`${GUIDES_DIR}/${g.file}`)).map((g) => (
            <Button key={g.file} size="small" disabled={busy} onClick={() => void write(`${GUIDES_DIR}/${g.file}`, g.text, `Guide "${g.title}"`)}>{g.title}</Button>
          ))}
          <Button size="small" disabled={busy} onClick={() => void write(`${GUIDES_DIR}/${freeName(notes.guidePaths)}`, "# My guide\n\n- \n", "Guide")}>Blank guide</Button>
        </div>
      </details>
    </div>
  );
}

function freeName(existing: string[]): string {
  for (let n = 1; ; n++) {
    const name = n === 1 ? "my-guide.md" : `my-guide-${n}.md`;
    if (!existing.includes(`${GUIDES_DIR}/${name}`)) return name;
  }
}

function blankBrief(title: string, description: string): string {
  return `# ${title}\n\n${description.trim() || "What the game is, in a sentence or two."}\n\n## Must stay true\n\n- \n\n## Avoid\n\n- \n\n---\n\nThe assistant reads "Must stay true" and "Avoid" before it changes the game, and tells you when a request goes against them.\n`;
}
