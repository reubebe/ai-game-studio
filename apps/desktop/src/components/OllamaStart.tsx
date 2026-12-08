import { useState } from "react";
import { backend } from "../lib/backend";
import { useApp } from "../state/app";
import { useEnv } from "../state/env";
import { Button, Notice } from "./ui";
import { ExternalIcon, PlayIcon } from "./icons";

/**
 * Ollama, the free local model, when it is not ready: a Start Ollama button when it is installed but
 * stopped (its menu-bar app does not start at login unless asked, and quitting it stops the models),
 * or where to get it. Shows nothing while Ollama answers. `onStarted` runs once it answers, for example
 * to send a message again.
 */
export function OllamaStart({ onStarted, compact }: { onStarted?: () => void; compact?: boolean }) {
  const providers = useEnv((s) => s.providers);
  const starting = useEnv((s) => s.startingOllama);
  const startOllama = useEnv((s) => s.startOllama);
  const toast = useApp((s) => s.toast);
  const [problem, setProblem] = useState<string | null>(null);
  const ollama = providers?.find((p) => p.id === "ollama");
  if (!ollama || ollama.available) return null;
  const running = ollama.note?.includes("no local chat models");
  if (running) {
    return <Notice kind="warn">Ollama is running but has no models yet. In Terminal, <span className="mono">ollama pull qwen3:8b</span> downloads a good one (about 5 GB), then press Refresh.</Notice>;
  }
  const start = async () => {
    setProblem(null);
    const outcome = await startOllama();
    if (outcome.running) {
      toast("success", outcome.already ? "Ollama is running" : "Ollama started", "Local models are ready. Nothing you send them leaves this computer.");
      // After the page has drawn the new provider list, so the callback sees Ollama as ready.
      if (onStarted) window.setTimeout(onStarted, 60);
    } else setProblem(outcome.message);
  };
  if (!ollama.canStart) {
    return (
      <Notice kind="info">
        {compact ? "Free local models need Ollama." : "Ollama runs AI models on this computer for free, and nothing you type leaves it. It is not installed yet."}{" "}
        <Button size="small" variant="ghost" icon={<ExternalIcon />} onClick={() => void backend.openExternal("https://ollama.com/download").catch(() => {})}>Get Ollama</Button>
      </Notice>
    );
  }
  return (
    <Notice kind="warn">
      <div className="stack" style={{ gap: 6 }}>
        <span>{compact ? "Ollama, the free local model, is not running." : "Ollama, the free local model, is not running. It stops when its app is quit and does not start by itself after a restart."}</span>
        <span>
          <Button size="small" variant="primary" icon={<PlayIcon />} busy={starting} onClick={() => void start()}>{starting ? "Starting Ollama…" : "Start Ollama"}</Button>
        </span>
        {problem && <span className="xsmall">{problem}</span>}
      </div>
    </Notice>
  );
}
