# Design

## Context

- `runAgentTurn` in `packages/attempt` is the only caller of `agent.run`. It already reports messages, commands and output as events, and `runWithOutput` already redacts them before printing.
- Verify also saves the Codex session so that it can continue. That file belongs to one provider, exists only for some runs, and is not redacted, so it is no base for transcripts.
- Telemetry must hold no run content. That stays true.

## Goals / Non-Goals

**Goals:** read any turn of a finished run; give scorers the turns of a stage; lose at most the turn that was running when loopfab was killed.

**Non-Goals:** resuming a run from a transcript, agent reasoning, live viewing, automatic deletion.

## Decisions

- **Record in the event reporter, not in the stations.** One place covers every stage and every later kind of agent step.
- **The prompt travels on `turn.started` inside the process** and is removed before printing. Prompts show what the agent was asked, including review feedback, and hold the issue text, which a run does not keep today.
- **One file per turn.** One growing log like telemetry would write the whole history again for each turn.
- **Store at the end of each turn.** Waiting for the end of the command would lose everything when the process is killed.
- **Within one command, additions run one after another**; the compare-and-swap retry handles other processes.
- **On by default.** A transcript is needed after something went wrong, when it is too late to turn it on. The refs are local; a normal `git push` does not send them.
- **`transcripts` is a boolean.** Limits are fixed until someone needs others.

## Risks / Trade-offs

- Command output can hold secrets that loopfab does not know, such as a token in a tracked file → the config comment says so, names `git push --mirror` as a way they could leave the machine, and shows how to turn it off and how to delete the ref.
- The repository grows → the limits bound each turn, Git compresses the files, and deleting the ref lets `git gc` remove them. The real run in task 3.2 measures it.
