import { useState } from "react";
import { useApp } from "../../state/app";
import { useProject } from "../../state/project";
import type { RunRecord } from "../../state/runs";
import { Button } from "../../components/ui";
import { ChecklistIcon } from "../../components/icons";
import { canCheck } from "../check/CheckDialog";
import { afterPlayAsks, afterPlayFits, afterPlayRequest, playSeconds, spokenLength } from "./afterPlayAsks";

/** "How did that play?" in the Run panel after a play session (see afterPlayAsks.ts). */
export function AfterPlay({ run }: { run: RunRecord | undefined }) {
  const askAssistant = useApp((s) => s.askAssistant);
  const openDialog = useApp((s) => s.openDialog);
  const manifest = useProject((s) => s.manifest);
  const [said, setSaid] = useState("");
  if (!afterPlayFits(run)) return null;
  const send = () => {
    if (said.trim()) askAssistant(afterPlayRequest(run, said));
  };
  return (
    <div className="after-play stack" data-testid="after-play" style={{ gap: 8 }}>
      <div className="section-label">How did that play?</div>
      <div className="xsmall muted">
        You played for {spokenLength(playSeconds(run))}. Your answer goes to the AI assistant as a request you can read first; it shows its plan before
        anything changes.
      </div>
      <div className="row row--wrap" role="group" aria-label="How did that play?" style={{ gap: 6 }}>
        {afterPlayAsks(run).map((a) => (
          <button key={a.label} type="button" className="chip" data-tip={a.request} onClick={() => askAssistant(a.request)}>
            {a.label}
          </button>
        ))}
      </div>
      <form
        className="row"
        style={{ gap: 6 }}
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <input className="input" style={{ flex: 1, minWidth: 0 }} maxLength={400} aria-label="Something else about how it played" placeholder="Something else felt off…" value={said} onChange={(e) => setSaid(e.target.value)} />
        <Button size="small" type="submit" disabled={!said.trim()} tip={said.trim() ? undefined : "Write what felt off first"}>
          Ask
        </Button>
      </form>
      {canCheck(manifest) && (
        <Button size="small" icon={<ChecklistIcon />} tip="An automatic player plays the game through and lists what it found" onClick={() => openDialog({ kind: "check" })}>
          Check game
        </Button>
      )}
    </div>
  );
}
