import { create } from "zustand";
import { backend, errorMessage, type AppInfo, type Settings } from "../lib/backend";

export type Route = "home" | "workspace" | "play" | "assets" | "assistant" | "engines" | "plugins" | "settings";
export type Mode = "creator" | "designer" | "developer";
export type Theme = "dark" | "light";

export interface Toast {
  id: number;
  kind: "success" | "error" | "info";
  title: string;
  detail?: string;
}

export type Dialog =
  | { kind: "new-project"; templateId?: string }
  | { kind: "idea"; idea?: string }
  | { kind: "snapshot" }
  | { kind: "check" }
  | { kind: "confirm"; title: string; body: string; details?: string[]; confirmLabel: string; danger?: boolean; onConfirm: () => void | Promise<void>; onCancel?: () => void };

interface AppStore {
  info: AppInfo | null;
  settings: Settings;
  route: Route;
  mode: Mode;
  theme: Theme;
  assistantDrawer: boolean;
  commandPalette: boolean;
  toasts: Toast[];
  dialog: Dialog | null;
  /** A message waiting for the Assistant's box (from "Ask the assistant to fix this" and similar buttons). */
  assistantDraft: string | null;
  /** Opens the Assistant with `text` in its message box, for the person to read and send. */
  askAssistant: (text: string) => void;
  takeAssistantDraft: () => string | null;
  boot: () => Promise<void>;
  setRoute: (r: Route) => void;
  setMode: (m: Mode) => void;
  setTheme: (t: Theme) => void;
  setAssistantDrawer: (open: boolean) => void;
  setCommandPalette: (open: boolean) => void;
  setSetting: (key: string, value: unknown) => Promise<boolean>;
  /** Ticks a first-steps item (played, changed, asked) once; the Workspace's First steps card shows the ticks. */
  markStep: (step: "played" | "changed" | "asked") => void;
  toast: (kind: Toast["kind"], title: string, detail?: string) => void;
  dismiss: (id: number) => void;
  openDialog: (d: Dialog) => void;
  closeDialog: () => void;
}

let toastId = 0;

export const useApp = create<AppStore>((set, get) => ({
  info: null,
  settings: {},
  route: "home",
  mode: "creator",
  theme: "dark",
  assistantDrawer: false,
  commandPalette: false,
  toasts: [],
  dialog: null,
  assistantDraft: null,
  askAssistant: (text) => {
    set({ assistantDraft: text, dialog: null });
    if (get().route === "workspace") {
      set({ assistantDrawer: true });
    } else {
      get().setRoute("assistant");
    }
  },
  takeAssistantDraft: () => {
    const draft = get().assistantDraft;
    if (draft !== null) set({ assistantDraft: null });
    return draft;
  },
  boot: async () => {
    const [info, settings] = await Promise.all([backend.appInfo(), backend.settingsGet()]);
    const saved = settings["ui.mode"];
    const theme: Theme = settings["ui.theme"] === "light" ? "light" : "dark";
    document.documentElement.dataset["theme"] = theme;
    set({ info, settings, mode: saved === "creator" || saved === "designer" || saved === "developer" ? saved : "creator", theme });
  },
  setRoute: (route) => {
    set({ route });
    if (route === "play") get().markStep("played");
  },
  markStep: (step) => {
    const key = `ui.coach.${step}`;
    const { settings } = get();
    if (!settings || settings[key] === true || settings["ui.coach.done"] === true) return;
    void get().setSetting(key, true);
  },
  setMode: (mode) => {
    set({ mode });
    void get().setSetting("ui.mode", mode);
  },
  setTheme: (theme) => {
    document.documentElement.dataset["theme"] = theme;
    set({ theme });
    void get().setSetting("ui.theme", theme);
  },
  setAssistantDrawer: (assistantDrawer) => set({ assistantDrawer }),
  setCommandPalette: (commandPalette) => set({ commandPalette }),
  setSetting: async (key, value) => {
    try {
      const settings = await backend.settingsSet(key, value);
      set({ settings });
      return true;
    } catch (e) {
      get().toast("error", "Setting not saved", errorMessage(e));
      return false;
    }
  },
  toast: (kind, title, detail) => {
    const id = ++toastId;
    set((s) => ({ toasts: [...s.toasts.slice(-3), { id, kind, title, ...(detail ? { detail } : {}) }] }));
    window.setTimeout(() => get().dismiss(id), kind === "error" ? 9000 : kind === "success" ? 3000 : 4500);
  },
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  openDialog: (dialog) => set({ dialog }),
  closeDialog: () => set({ dialog: null }),
}));
