import { useEffect, useMemo, useRef, useState } from "react";
import type { AssetEntry } from "@gamestudio/project";
import { backend, errorMessage, type CreativeTool, type ImportedFile, type LibraryAsset, type LibraryCharacter, type LibrarySound } from "../../lib/backend";
import { Button, Dialog, Notice, Segmented } from "../../components/ui";
import { BoxIcon, DownloadIcon, ExternalIcon, SearchIcon, WandIcon } from "../../components/icons";
import { characterEntries, libraryCharacters } from "./characters";

export type LibraryKind = "models" | "textures" | "skies" | "characters" | "sounds" | "tools";
type Kind = LibraryKind;
type Resolution = "1k" | "2k" | "4k";

const MODEL_PRESETS = [
  { label: "All", q: "" },
  { label: "Interior & Furniture", q: "furniture" },
  { label: "Chairs & Tables", q: "chair" },
  { label: "Plants", q: "plant" },
  { label: "Lamps & Lights", q: "lamp" },
  { label: "Props", q: "props" },
  { label: "Nature", q: "nature" },
];
const TEXTURE_PRESETS = [
  { label: "All", q: "" },
  { label: "Wood Floors", q: "wood" },
  { label: "Walls & Plaster", q: "plaster" },
  { label: "Brick & Stone", q: "brick" },
  { label: "Fabric", q: "fabric" },
];

/** Lists last while the app runs, so reopening the library is instant. */
const lists = new Map<"models" | "textures" | "hdris", LibraryAsset[]>();

/** The sound effects: fixed CC0 files, each with its length and use. */
function Sounds({ added, busy, onAdd }: { added: string[]; busy: string | null; onAdd: (c: LibrarySound) => void }) {
  const [list, setList] = useState<LibrarySound[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    backend.librarySounds().then(setList, (e) => setError(errorMessage(e)));
  }, []);
  if (error) return <Notice kind="error">{error}</Notice>;
  if (!list) return <div className="row small muted"><span className="spinner" /> Loading…</div>;
  return (
    <div className="stack" style={{ gap: 6 }}>
      {list.map((c) => (
        <div key={c.id} className="row" style={{ gap: 8, padding: "6px 8px", border: "1px solid var(--line)", borderRadius: 8 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="small"><strong>{c.name}</strong> <span className="xsmall muted">{c.file} · {c.seconds.toFixed(2)} s · {Math.round(c.bytes / 1024)} KB</span></div>
            <div className="xsmall muted">{c.description} Licence: {c.license}, by {c.author}.</div>
          </div>
          <Button size="small" variant={added.includes(c.id) ? "ghost" : "primary"} icon={<DownloadIcon />} busy={busy === c.id} disabled={busy !== null && busy !== c.id} onClick={() => onAdd(c)} aria-label={`Add sound ${c.name}`}>
            {added.includes(c.id) ? "Added" : "Add"}
          </Button>
        </div>
      ))}
    </div>
  );
}

/** The animated characters: fixed files from open collections, each with its licence and animations. */
function Characters({ added, busy, onAdd }: { added: string[]; busy: string | null; onAdd: (c: LibraryCharacter) => void }) {
  const [list, setList] = useState<LibraryCharacter[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    libraryCharacters().then(setList, (e) => setError(errorMessage(e)));
  }, []);
  if (error) return <Notice kind="error">{error}</Notice>;
  if (!list) return <div className="row small muted"><span className="spinner" /> Loading…</div>;
  return (
    <div className="stack" style={{ gap: 8 }}>
      {list.map((c) => (
        <div key={c.id} className="proposal">
          <div className="proposal__body">
            <div className="row" style={{ gap: 8 }}>
              <strong>{c.name}</strong>
              <span className="xsmall muted">{c.bytes >= 1_000_000 ? `${Math.round(c.bytes / 1_000_000)} MB` : `${Math.round(c.bytes / 1024)} KB`} · about {c.height} m tall{c.needsGodot ? " · converted with Godot" : ""}</span>
              <span className="spacer" />
              <Button size="small" variant={added.includes(c.id) ? "ghost" : "primary"} icon={<DownloadIcon />} busy={busy === c.id} disabled={busy !== null && busy !== c.id} onClick={() => onAdd(c)} aria-label={`Add ${c.name}`}>
                {added.includes(c.id) ? "Added" : "Add"}
              </Button>
            </div>
            <div className="small">{c.description}</div>
            <div className="xsmall muted">Animations: {c.clips.join(", ")}</div>
            <div className="xsmall muted">Licence: {c.license}. By {c.author}.</div>
          </div>
        </div>
      ))}
    </div>
  );
}
const thumbs = new Map<string, string>();
const PAGE = 48;

function Thumb({ id }: { id: string }) {
  const [src, setSrc] = useState(thumbs.get(id) ?? null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (src || !ref.current) return;
    let cancelled = false;
    // Fetched through the app (the page itself never loads pictures from the internet), once visible.
    const io = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      io.disconnect();
      backend.libraryThumbnail(id).then((url) => {
        thumbs.set(id, url);
        if (!cancelled) setSrc(url);
      }, () => {});
    });
    io.observe(ref.current);
    return () => {
      cancelled = true;
      io.disconnect();
    };
  }, [id, src]);
  return <div ref={ref} className="asset-tile__thumb">{src ? <img src={src} alt="" /> : <BoxIcon />}</div>;
}

/** Free 3D & art tools: detects local Blender / VRoid Studio / Tripo CLI and connects free CC0 libraries. */
function FreeTools({ root, baseDir, onImported }: { root: string; baseDir: string; onImported: (entries: AssetEntry[]) => Promise<void> }) {
  const [tools, setTools] = useState<CreativeTool[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [prompt, setPrompt] = useState("");
  const [modelName, setModelName] = useState("");
  const [generating, setGenerating] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    backend.toolsDiscover().then(setTools, (e) => setError(errorMessage(e)));
  }, []);

  const generateTripo = async () => {
    if (!prompt.trim() || generating) return;
    setGenerating(true);
    setError(null);
    try {
      const f = await backend.toolTripoGenerate(root, `${baseDir}/models`, prompt.trim(), modelName.trim());
      const now = new Date().toISOString();
      await onImported([
        {
          path: f.path,
          kind: "model",
          bytes: f.bytes,
          sha256: f.sha256,
          importedAt: now,
          source: "Tripo3D CLI",
          license: "Tripo3D Terms",
          author: "Generated with Tripo3D CLI",
          notes: `Prompt: ${prompt.trim()}`,
          tags: ["tripo", "ai-3d"],
        },
      ]);
      setPrompt("");
      setModelName("");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setGenerating(false);
    }
  };

  const openApp = async (id: string) => {
    setError(null);
    try {
      await backend.toolOpen(id);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const openSite = async (url: string) => {
    setError(null);
    try {
      await backend.openExternal(url);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const copyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(id);
      window.setTimeout(() => setCopied((c) => (c === id ? null : c)), 1800);
    } catch {
      /* clipboard blocked */
    }
  };

  if (!tools) return error ? <Notice kind="error">{error}</Notice> : <div className="row small muted"><span className="spinner" /> Checking installed free 3D tools…</div>;
  const tripo = tools.find((t) => t.id === "tripo-cli");

  return (
    <div className="stack" style={{ gap: 10, maxHeight: "56vh", overflow: "auto", paddingRight: 2 }}>
      {error && <Notice kind="error">{error}</Notice>}
      {tripo && (
        <div className="proposal" style={{ borderColor: tripo.installed ? "var(--accent)" : undefined }}>
          <div className="proposal__body">
            <div className="row" style={{ gap: 8, alignItems: "center" }}>
              <WandIcon width={15} height={15} />
              <strong>{tripo.name}</strong>
              <span className={`badge ${tripo.installed ? "badge--teal" : ""}`}>{tripo.installed ? "Installed" : "Not installed"}</span>
              <span className="xsmall muted">{tripo.pricing}</span>
              <span className="spacer" />
              <Button size="small" variant="ghost" icon={<ExternalIcon />} onClick={() => void openSite(tripo.website)}>Setup guide</Button>
            </div>
            <p className="small muted" style={{ margin: 0 }}>{tripo.description}</p>
            {tripo.installed ? (
              <div className="stack" style={{ gap: 6, marginTop: 4 }}>
                <div className="row" style={{ gap: 6 }}>
                  <input className="input" style={{ flex: 2 }} placeholder="Describe a 3D model, e.g. stylized cyberpunk desk lamp, potted monstera…" value={prompt} disabled={generating} onChange={(e) => setPrompt(e.target.value)} />
                  <input className="input" style={{ flex: 1 }} placeholder="File name (optional)" value={modelName} disabled={generating} onChange={(e) => setModelName(e.target.value)} />
                  <Button size="small" variant="primary" busy={generating} disabled={!prompt.trim() || generating} onClick={() => void generateTripo()}>
                    {generating ? "Generating…" : "Generate .glb"}
                  </Button>
                </div>
              </div>
            ) : (
              tripo.setupHint && (
                <div className="row" style={{ gap: 8, marginTop: 4, alignItems: "center", flexWrap: "wrap" }}>
                  <code className="xsmall mono" style={{ padding: "4px 8px", borderRadius: 6, background: "var(--surface-2)", border: "1px solid var(--line)" }}>{tripo.setupHint}</code>
                  <Button size="small" variant="ghost" onClick={() => void copyText(tripo.id, tripo.setupHint!)}>
                    {copied === tripo.id ? "Copied" : "Copy command"}
                  </Button>
                </div>
              )
            )}
          </div>
        </div>
      )}
      <div className="stack" style={{ gap: 8 }}>
        {tools.filter((t) => t.id !== "tripo-cli").map((t) => (
          <div key={t.id} className="row" style={{ gap: 10, padding: "10px 12px", border: "1px solid var(--line)", borderRadius: 10, background: "var(--surface-2)", alignItems: "flex-start" }}>
            <div className="stack" style={{ gap: 3, flex: 1, minWidth: 0 }}>
              <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <strong className="small">{t.name}</strong>
                <span className="badge">{t.category}</span>
                {t.installed && <span className="badge badge--teal">Installed</span>}
                <span className="xsmall muted">{t.pricing} · {t.formats}</span>
              </div>
              <div className="xsmall muted" style={{ lineHeight: 1.45 }}>{t.description}</div>
            </div>
            <div className="row" style={{ gap: 6, flexShrink: 0 }}>
              {t.installed && t.launchable && (
                <Button size="small" variant="primary" onClick={() => void openApp(t.id)}>Open app</Button>
              )}
              <Button size="small" variant="ghost" icon={<ExternalIcon />} onClick={() => void openSite(t.website)}>
                {t.installed ? "Website" : "Get free"}
              </Button>
            </div>
          </div>
        ))}
      </div>
      <p className="xsmall muted" style={{ margin: 0 }}>
        Tip: Drag and drop any exported <code>.glb</code>, <code>.gltf</code>, or <code>.vrm</code> file straight onto the Assets window to import it, then assign it to your player, Character Select roster, or furniture in the World editor.
      </p>
    </div>
  );
}

/**
 * Poly Haven's free models and textures (CC0: no attribution needed, commercial use allowed). A
 * download lands in the project's assets folder with its licence, author and source recorded.
 */
export function LibraryBrowser({ root, baseDir, initialKind = "models", onClose, onAdded }: { root: string; baseDir: string; initialKind?: Kind; onClose: () => void; onAdded: (entries: AssetEntry[], kind: Kind) => Promise<void> }) {
  const [kind, setKind] = useState<Kind>(initialKind);
  const [list, setList] = useState<LibraryAsset[] | null>(initialKind === "models" || initialKind === "textures" ? lists.get(initialKind) ?? null : null);
  // Poly Haven calls its photographed skies "hdris".
  const listKind = kind === "characters" || kind === "sounds" || kind === "tools" ? null : kind === "skies" ? "hdris" : kind;
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [resolution, setResolution] = useState<Resolution>("1k");
  const [busy, setBusy] = useState<string | null>(null);
  const [added, setAdded] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    setShown(PAGE);
    if (!listKind) return;
    const cached = lists.get(listKind);
    if (cached) {
      setList(cached);
      return;
    }
    setList(null);
    setError(null);
    backend.libraryList(listKind).then(
      (l) => {
        lists.set(listKind, l);
        if (!cancelled) setList(l);
      },
      (e) => !cancelled && setError(errorMessage(e)),
    );
    return () => {
      cancelled = true;
    };
  }, [listKind]);

  const filtered = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!list) return [];
    return words.length === 0 ? list : list.filter((a) => words.every((w) => a.name.toLowerCase().includes(w) || a.tags.some((t) => t.includes(w)) || a.categories.some((c) => c.includes(w))));
  }, [list, query]);

  const addCharacter = async (c: LibraryCharacter) => {
    setBusy(c.id);
    setError(null);
    try {
      const files = await backend.libraryDownload(root, "characters", c.id, "1k", `${baseDir}/characters`);
      await onAdded(characterEntries(files, c), "characters");
      setAdded((x) => [...x, c.id]);
    } catch (e) {
      setError(`${c.name}: ${errorMessage(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const addSound = async (c: LibrarySound) => {
    setBusy(c.id);
    setError(null);
    try {
      const files = await backend.libraryDownload(root, "sounds", c.id, "1k", `${baseDir}/audio/kenney`);
      const now = new Date().toISOString();
      await onAdded(files.map((f) => ({ path: f.path, kind: "audio" as const, bytes: f.bytes, sha256: f.sha256, importedAt: now, source: f.sourceName, license: c.license, author: c.author, notes: `${c.name}: ${c.description}`, tags: ["sound"] })), "sounds");
      setAdded((x) => [...x, c.id]);
    } catch (e) {
      setError(`${c.name}: ${errorMessage(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const add = async (a: LibraryAsset) => {
    setBusy(a.id);
    setError(null);
    try {
      if (!listKind) return;
      const files: ImportedFile[] = await backend.libraryDownload(root, listKind, a.id, resolution, `${baseDir}/${kind}`);
      const now = new Date().toISOString();
      const entries: AssetEntry[] = files.map((f) => ({
        path: f.path,
        kind: /\.(gltf|glb)$/i.test(f.path) ? "model" : /\.(png|jpe?g|webp|hdr)$/i.test(f.path) ? "image" : "data",
        bytes: f.bytes,
        sha256: f.sha256,
        importedAt: now,
        source: f.sourceName,
        license: "CC0 1.0",
        author: a.authors.join(", "),
        notes: `${a.name} from Poly Haven (${resolution}).`,
        tags: [...(kind === "skies" ? ["sky"] : []), ...a.tags].slice(0, 20),
      }));
      await onAdded(entries, kind);
      setAdded((x) => [...x, a.id]);
    } catch (e) {
      setError(`${a.name}: ${errorMessage(e)}`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog
      wide
      title={kind === "tools" ? "Free 3D & art tools" : "Free library: Poly Haven"}
      onClose={onClose}
      footer={<Button onClick={onClose}>Done</Button>}
    >
      <div className="stack" style={{ gap: 10 }}>
        <p className="small muted" style={{ margin: 0 }}>
          {kind === "tools"
            ? "Connect free 3D character makers, interior asset kits and AI model generators. Export .glb, .gltf or .vrm and drop them straight into your project's Assets."
            : kind === "sounds"
            ? "Sound effects from Kenney's 3D platformer kit, released as CC0. Each file is checked against a fixed checksum before it is saved. Use them in a level's Sound settings, in place of the template's built-in sounds, or as looping background music."
            : kind === "characters"
            ? "Animated characters from open collections. Each file is checked against a fixed checksum before it is saved, and its licence is recorded; CC BY parts need credit in your game. Use one as the player (World settings, Character) or on a villager."
            : kind === "skies"
            ? "Photographed skies (HDRIs) from Poly Haven, released as CC0 (public domain): free for any use, no credit required. A sky lights the level the way the real one did and fills the background. Files are checked against Poly Haven's checksums before they are saved. Use one in World settings, Sky; set the sun's height and heading to match the photo's sun."
            : <>Photo-scanned models and textures from Poly Haven, released as CC0 (public domain): free for any use, no credit required. Files are checked against Poly Haven's checksums before they are saved. {kind === "models" ? "Place models from the World editor's 3D model button or attach them to Furniture pieces." : "Use textures as the ground, walls or poster artwork in World settings."}</>}
        </p>
        <div className="row row--wrap" style={{ gap: 8 }}>
          <Segmented
            ariaLabel="Library section"
            value={kind}
            onChange={(k) => {
              setKind(k);
              setQuery("");
              // A sky needs at least 2k to look sharp behind the level; objects and textures start at 1k.
              setResolution(k === "skies" ? "2k" : "1k");
            }}
            options={[
              { value: "models", label: "Models" },
              { value: "textures", label: "Textures" },
              { value: "skies", label: "Skies" },
              { value: "characters", label: "Characters" },
              { value: "sounds", label: "Sounds" },
              { value: "tools", label: "Free 3D Tools" },
            ]}
          />
          {kind !== "characters" && kind !== "sounds" && kind !== "tools" && (
            <>
          <div className="row" style={{ gap: 6, flex: 1, minWidth: 180 }}>
            <SearchIcon style={{ width: 14, height: 14, color: "var(--text-3)" }} />
            <input className="input" placeholder={kind === "skies" ? "Search: sunset, cloudy, meadow…" : kind === "models" ? "Search: furniture, chair, lamp, plant, desk…" : "Search: wood, plaster, brick, fabric…"} aria-label="Search the library" value={query} onChange={(e) => { setQuery(e.target.value); setShown(PAGE); }} />
          </div>
          {kind === "skies" ? (
            <Segmented ariaLabel="Sky resolution" value={resolution} onChange={setResolution} options={[{ value: "2k", label: "2k", tip: "About 5 MB; lights the level well, a little soft behind it" }, { value: "4k", label: "4k", tip: "About 20 MB; sharp behind the level" }]} />
          ) : (
            <Segmented ariaLabel="Texture resolution" value={resolution} onChange={setResolution} options={[{ value: "1k", label: "1k", tip: "Smaller files, fine for most objects" }, { value: "2k", label: "2k", tip: "Sharper close up, about four times the size" }]} />
          )}
            </>
          )}
        </div>
        {(kind === "models" || kind === "textures") && (
          <div className="row row--wrap" style={{ gap: 6 }}>
            {(kind === "models" ? MODEL_PRESETS : TEXTURE_PRESETS).map((preset) => (
              <Button
                key={preset.label}
                size="small"
                variant={query.trim().toLowerCase() === preset.q ? "primary" : "ghost"}
                onClick={() => { setQuery(preset.q); setShown(PAGE); }}
              >
                {preset.label}
              </Button>
            ))}
          </div>
        )}
        {error && <Notice kind="error">{error}</Notice>}
        {kind === "characters" && <Characters added={added} busy={busy} onAdd={(c) => void addCharacter(c)} />}
        {kind === "sounds" && <Sounds added={added} busy={busy} onAdd={(c) => void addSound(c)} />}
        {kind === "tools" && <FreeTools root={root} baseDir={baseDir} onImported={(entries) => onAdded(entries, "models")} />}
        {listKind && !list && !error && <div className="row small muted"><span className="spinner" /> Loading the {kind} list…</div>}
        {listKind && list && (
          <>
            <div className="xsmall muted">{filtered.length} {kind}{query ? ` matching "${query}"` : ""}</div>
            <div className="asset-grid" style={{ maxHeight: "52vh", overflow: "auto" }}>
              {filtered.slice(0, shown).map((a) => (
                <div key={a.id} className="asset-tile" style={{ cursor: "default" }}>
                  <Thumb id={a.id} />
                  <div className="asset-tile__meta">
                    <span className="small truncate" title={a.description || a.name}>{a.name}</span>
                    <span className="row xsmall muted" style={{ gap: 6 }}>
                      {a.dimensions ? `${(a.dimensions[0] / 1000).toFixed(1)} × ${(a.dimensions[1] / 1000).toFixed(1)} × ${(a.dimensions[2] / 1000).toFixed(1)} m` : a.categories.slice(0, 2).join(", ")}
                    </span>
                    <div className="row" style={{ gap: 4, marginTop: 4 }}>
                      <Button size="small" variant={added.includes(a.id) ? "ghost" : "primary"} icon={<DownloadIcon />} busy={busy === a.id} disabled={busy !== null && busy !== a.id} onClick={() => void add(a)}>
                        {added.includes(a.id) ? "Added" : "Add"}
                      </Button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
            {filtered.length > shown && <Button size="small" onClick={() => setShown((n) => n + PAGE)}>Show more</Button>}
          </>
        )}
      </div>
    </Dialog>
  );
}
