## Context

The build station already runs the agent/capture/check/repair/record loop. The spec stage needs the same loop with a different selection rule (only the draft directory is published), a check whose output the `Spec` port reads, and a way to ask the user questions. Codex cannot talk to the user during `codex exec`, and the agent VM has no channel to the host other than files the station reads.

## Goals / Non-Goals

**Goals:** share the loop without sharing stage policy; let the agent interview the user over any number of process restarts; keep every guest-produced input bounded and strictly decoded.

**Non-Goals:** the `loopfab spec` command and how the user types answers (next change); live chat during a turn; questions in the build stage.

## Decisions

- **Shared library, not a base station.** `@loopfab/attempt` exports small functions (`openSession`, `captureCandidate`, `fetchCandidate`, `runCheck`, `publishTree`, record reader/writer). Each station keeps its own loop, outcome types and `progress.json` schema. A generic station would need to be parameterized by every policy that differs.
- **Questions are a file, not an agent feature.** The station tells the agent to write `/tmp/loopfab-questions.json` (`{"questions":[{"question","context"?,"options"?}]}`, 1–10 questions) and end the turn. It works with any agent that can write a file, and it keeps the agent port unchanged. The station removes the file before every turn and reads it through `exportFile` with a 64 KiB cap.
- **Questions pause the run.** A turn that asks keeps its workspace as the checkpoint and saves the agent session, then the run is saved `paused` with the questions and ends with outcome `questions`. Answers arrive as a new call with `answers` text; the station records the round and resumes the restored session with the answers as the prompt. Pausing reuses the resume path, survives a closed terminal, and lets the user answer later or from a file. A call without answers while questions are pending returns the same `questions` outcome without creating a VM; answers without pending questions are an input failure.
- **Bounded interview.** `maxQuestionRounds` (non-negative) limits rounds. The prompt says how many rounds remain; with none left it tells the agent to decide open points itself and record them in the spec, and a questions file written anyway is ignored.
- **One correction for a malformed questions file.** The station tells the agent what is wrong once in the same attempt; a second malformed file ends the run as `agent-error` with reason `protocol`. It does not use the repair budget, which is for spec problems.
- **Publish only the draft directory.** The publish tree is the base tree with the draft directory replaced by the candidate's version of it; everything else the agent changed is dropped. Entries in the directory must be regular files (`100644`/`100755`), otherwise `invalid-candidate`. An unchanged directory is `no-changes`.
- **Problems come from the port.** The check command is `Spec.check`, run in a fresh offline VM with the check image. Its output is read by `Spec.problems`; a timeout becomes a single problem. Problems are stored with each check and drive `Spec.repairPrompt`. Unreadable output is a `StageFailure` in phase `check`.
- **Branch `loopfab/spec/<id>`.** The build branch keeps its name until stage namespaces land.

## Risks / Trade-offs

- An agent may skip questions it should ask → the prompt asks it to check scope, behaviour and naming first; a human reviews the published spec anyway.
- Spec and build runs share `refs/loopfab/runs/<id>` until `add-spec-cli` gives each stage its own namespace; the station only sees the `RunState` port, so that change needs no station work.

## Migration Plan

Code that caught `BuildFailure` catches `StageFailure`; the fields are unchanged.
