import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { backend } from "../lib/backend";
import { useApp, type Mode, type Route } from "../state/app";
import { useEnv } from "../state/env";
import { dirtyCount, useProject } from "../state/project";
import { canCheck } from "../views/check/CheckDialog";
import {
  AssetsIcon,
  AssistantIcon,
  ChecklistIcon,
  EnginesIcon,
  HistoryIcon,
  HomeIcon,
  LocalIcon,
  OpenIcon,
  PlayIcon,
  PluginsIcon,
  PlusIcon,
  SaveIcon,
  SearchIcon,
  SettingsIcon,
  SlidersIcon,
  SunIcon,
  WandIcon,
  WorkspaceIcon,
} from "./icons";

interface CommandItem {
  id: string;
  group: string;
  label: string;
  keywords?: string;
  shortcut?: string;
  icon: ReactNode;
  run: () => void;
}

export function CommandPalette() {
  const open = useApp((s) => s.commandPalette);
  const setOpen = useApp((s) => s.setCommandPalette);
  const route = useApp((s) => s.route);
  const setRoute = useApp((s) => s.setRoute);
  const mode = useApp((s) => s.mode);
  const setMode = useApp((s) => s.setMode);
  const theme = useApp((s) => s.theme);
  const setTheme = useApp((s) => s.setTheme);
  const assistantDrawer = useApp((s) => s.assistantDrawer);
  const setAssistantDrawer = useApp((s) => s.setAssistantDrawer);
  const openDialog = useApp((s) => s.openDialog);
  const toast = useApp((s) => s.toast);

  const root = useProject((s) => s.root);
  const manifest = useProject((s) => s.manifest);
  const docs = useProject((s) => s.docs);
  const save = useProject((s) => s.save);

  const providers = useEnv((s) => s.providers);
  const startOllama = useEnv((s) => s.startOllama);

  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setSelected(0);
    const t = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(t);
  }, [open]);

  const commands = useMemo<CommandItem[]>(() => {
    const closeAnd = (fn: () => void) => () => {
      setOpen(false);
      fn();
    };
    const go = (r: Route) => closeAnd(() => setRoute(r));
    const dirty = dirtyCount(docs);
    const ollama = providers?.find((p) => p.id === "ollama");
    const items: CommandItem[] = [];

    if (root && manifest) {
      items.push(
        { id: "play", group: "Project", label: "Play and run", keywords: "run launch game", shortcut: "⌘↵", icon: <PlayIcon />, run: go("play") },
        { id: "save", group: "Project", label: dirty > 0 ? `Save changes (${dirty})` : "Save project", keywords: "write disk", shortcut: "⌘S", icon: <SaveIcon />, run: closeAnd(() => void save()) },
        { id: "snapshot", group: "Project", label: "Snapshots & history", keywords: "git backup restore", shortcut: "⌘⇧S", icon: <HistoryIcon />, run: closeAnd(() => openDialog({ kind: "snapshot" })) },
        {
          id: "drawer",
          group: "Project",
          label: assistantDrawer && route === "workspace" ? "Hide Workspace Assistant drawer" : "Open Workspace Assistant drawer",
          keywords: "ai chat side panel split",
          icon: <AssistantIcon />,
          run: closeAnd(() => {
            if (route !== "workspace") {
              setRoute("workspace");
              setAssistantDrawer(true);
            } else {
              setAssistantDrawer(!assistantDrawer);
            }
          }),
        },
      );
      if (canCheck(manifest)) {
        items.push({ id: "check", group: "Project", label: "Check game (automatic player)", keywords: "playtest verify test", icon: <ChecklistIcon />, run: closeAnd(() => openDialog({ kind: "check" })) });
      }
      if (backend.kind === "tauri") {
        items.push({ id: "reveal", group: "Project", label: "Show project folder in Finder", keywords: "reveal explorer", icon: <OpenIcon />, run: closeAnd(() => void backend.revealPath(root)) });
      }
    }

    items.push(
      { id: "idea", group: "Create", label: "Start from an idea", keywords: "ai generate brief template", icon: <WandIcon />, run: closeAnd(() => openDialog({ kind: "idea" })) },
      { id: "new", group: "Create", label: "New project", keywords: "template create", icon: <PlusIcon />, run: closeAnd(() => openDialog({ kind: "new-project" })) },
      { id: "nav-home", group: "Navigate", label: "Go to Home", shortcut: "⌘1", icon: <HomeIcon />, run: go("home") },
      { id: "nav-workspace", group: "Navigate", label: "Go to Workspace", keywords: "editor rules world level", shortcut: "⌘2", icon: <WorkspaceIcon />, run: go("workspace") },
      { id: "nav-play", group: "Navigate", label: "Go to Play and run", shortcut: "⌘3", icon: <PlayIcon />, run: go("play") },
      { id: "nav-assets", group: "Navigate", label: "Go to Asset library", keywords: "models textures skies audio", shortcut: "⌘4", icon: <AssetsIcon />, run: go("assets") },
      { id: "nav-assistant", group: "Navigate", label: "Go to AI assistant", keywords: "chat full screen", shortcut: "⌘5", icon: <AssistantIcon />, run: go("assistant") },
      { id: "nav-engines", group: "Navigate", label: "Go to Engines", keywords: "godot unity unreal", icon: <EnginesIcon />, run: go("engines") },
      { id: "nav-plugins", group: "Navigate", label: "Go to Plugins and modules", icon: <PluginsIcon />, run: go("plugins") },
      { id: "nav-settings", group: "Navigate", label: "Go to Settings", keywords: "preferences theme providers", icon: <SettingsIcon />, run: go("settings") },
    );

    if (ollama && !ollama.available && ollama.canStart) {
      items.push({
        id: "start-ollama",
        group: "AI",
        label: "Start Ollama (local AI)",
        keywords: "local model llm",
        icon: <LocalIcon />,
        run: closeAnd(() => {
          toast("info", "Starting Ollama…");
          void startOllama().then((o) => toast(o.running ? "success" : "error", o.running ? "Ollama is running" : "Ollama did not start", o.message));
        }),
      });
    }

    const modes: [Mode, string][] = [["creator", "Creator"], ["designer", "Designer"], ["developer", "Developer"]];
    for (const [m, label] of modes) {
      if (m !== mode) {
        items.push({ id: `mode-${m}`, group: "Preferences", label: `Switch to ${label} mode`, keywords: "work mode", icon: <SlidersIcon />, run: closeAnd(() => setMode(m)) });
      }
    }
    items.push({
      id: "theme-toggle",
      group: "Preferences",
      label: theme === "dark" ? "Switch to Light theme" : "Switch to Dark theme",
      keywords: "appearance color light dark",
      icon: <SunIcon />,
      run: closeAnd(() => setTheme(theme === "dark" ? "light" : "dark")),
    });

    return items;
  }, [root, manifest, docs, providers, assistantDrawer, route, mode, theme, setOpen, setRoute, save, openDialog, setAssistantDrawer, startOllama, toast, setMode, setTheme]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter((c) => `${c.group} ${c.label} ${c.keywords ?? ""}`.toLowerCase().includes(q));
  }, [commands, query]);

  useEffect(() => {
    setSelected(0);
  }, [query]);

  if (!open) return null;

  const activeIndex = Math.min(selected, Math.max(0, filtered.length - 1));
  const runActive = () => filtered[activeIndex]?.run();

  return (
    <div className="scrim scrim--top" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}>
      <div className="cmdk" role="dialog" aria-modal="true" aria-label="Command palette">
        <div className="cmdk__input-row">
          <SearchIcon />
          <input
            ref={inputRef}
            className="cmdk__input"
            placeholder="Type a command or screen…"
            aria-label="Filter commands"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                setOpen(false);
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                setSelected((i) => (filtered.length ? (i + 1) % filtered.length : 0));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setSelected((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0));
              } else if (e.key === "Enter") {
                e.preventDefault();
                runActive();
              }
            }}
          />
          <kbd>Esc</kbd>
        </div>
        <div className="cmdk__list" role="listbox" aria-label="Commands">
          {filtered.length === 0 ? (
            <div className="cmdk__empty">No matching commands.</div>
          ) : (
            filtered.map((item, i) => (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={i === activeIndex}
                className="cmdk__item"
                onMouseEnter={() => setSelected(i)}
                onClick={item.run}
              >
                {item.icon}
                <span className="cmdk__label">{item.label}</span>
                <span className="cmdk__group">{item.group}</span>
                {item.shortcut && <kbd>{item.shortcut}</kbd>}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
