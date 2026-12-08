import { useEffect, useState } from "react";
import { checkGame, PLAY_CHECK_NOTE, reportSummary, type PlayCheck, type PlayReport, type ProjectDocs } from "@gamestudio/agents";
import { registry } from "../../lib/registry";
import { useApp } from "../../state/app";
import { useProject } from "../../state/project";
import { Button, Dialog, Notice } from "../../components/ui";
import { AssistantIcon, ErrorIcon, InfoIcon, OkIcon, PlayIcon, RefreshIcon, WarnIcon } from "../../components/icons";

/** Whether a project has a level, map or match the automatic player can play. */
export function canCheck(docs: { data: { kind: string }[] } | null | undefined): boolean {
  return Boolean(docs?.data.some((d) => ["explore-world", "platformer-level", "farm-sim", "football-match"].includes(d.kind)));
}

const ICON = { pass: <OkIcon />, warn: <WarnIcon />, fail: <ErrorIcon />, info: <InfoIcon /> };
const SAID = { pass: "passed", warn: "worth a look", fail: "problem", info: "note" };

/** The checks as a list: what passed, what to look at, and a way to ask the assistant for a fix. */
export function CheckList({ checks, onFix }: { checks: PlayCheck[]; onFix?: (request: string) => void }) {
  return (
    <ul className="checks" aria-label="Checks">
      {checks.map((c) => (
        <li key={c.id} className={`check check--${c.status}`} aria-label={`${c.title}: ${SAID[c.status]}`}>
          <span className="check__icon" aria-hidden="true">{ICON[c.status]}</span>
          <span className="check__body">
            <strong>{c.title}</strong>
            <span className="small">{c.detail}</span>
            {c.fix && onFix && (c.status === "fail" || c.status === "warn") && (
              <span><Button size="small" variant="ghost" icon={<AssistantIcon />} onClick={() => onFix(c.fix!)}>Ask the assistant to fix this</Button></span>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Runs the automatic player on the project as it is now (unsaved edits included). */
export async function checkOpenProject(): Promise<{ report: PlayReport; docs: ProjectDocs } | null> {
  const docs = await useProject.getState().collectDocs();
  return docs ? { report: checkGame(docs, registry), docs } : null;
}

/**
 * Check my game: the automatic player plays the rules against the level, then plain checks say whether the
 * game can be won, whether newcomers are told what to do, whether actions are answered and whether the
 * rules (not doing nothing) decide the ending. Anything wrong can go to the assistant as a request.
 */
export function CheckDialog() {
  const close = useApp((s) => s.closeDialog);
  const setRoute = useApp((s) => s.setRoute);
  const askAssistant = useApp((s) => s.askAssistant);
  const [report, setReport] = useState<PlayReport | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const run = () => {
    setReport(null);
    setProblem(null);
    checkOpenProject().then(
      (r) => (r ? setReport(r.report) : setProblem("The project's documents could not be read. Fix the items under Problems first.")),
      (e) => setProblem(e instanceof Error ? e.message : String(e)),
    );
  };
  useEffect(run, []);
  return (
    <Dialog
      wide
      title="Check my game"
      onClose={close}
      footer={
        <>
          <span className="xsmall muted" style={{ marginRight: "auto", maxWidth: 420 }}>{PLAY_CHECK_NOTE}</span>
          <Button icon={<RefreshIcon />} onClick={run}>Check again</Button>
          <Button icon={<PlayIcon />} onClick={() => { close(); setRoute("play"); }}>Play it yourself</Button>
          <Button variant="primary" onClick={close}>Done</Button>
        </>
      }
    >
      <div className="stack" style={{ gap: 12 }} data-testid="check-report">
        {problem && <Notice kind="error">{problem}</Notice>}
        {!report && !problem && <div className="row small"><span className="spinner" /> Playing your game…</div>}
        {report?.kind === "none" && <Notice kind="info">Board games are checked by playing them on the board in Play. The automatic player plays levels, maps, farms and matches.</Notice>}
        {report && report.kind !== "none" && (
          <>
            <div className={`check-summary ${report.checks.some((c) => c.status === "fail") ? "check-summary--bad" : ""}`}>
              <strong>{reportSummary(report)}</strong>
              <span className="small muted">{report.won ? `The automatic player finished it: ${report.ending}` : `How it ended: ${report.ending}`}</span>
            </div>
            <CheckList checks={report.checks} onFix={(request) => askAssistant(request)} />
            {report.playthrough.length > 0 && (
              <details>
                <summary className="small muted">What the automatic player did ({report.playthrough.length} steps)</summary>
                <ol className="playthrough small">
                  {report.playthrough.map((s, i) => <li key={i}>{s}</li>)}
                </ol>
              </details>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
