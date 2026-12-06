## Context

The spec station's `questions.ts` and the interview parts of its `runSpec` and journal have nothing spec-specific apart from two sentences of prompt: when to ask, and what to do when no rounds are left.

## Goals / Non-Goals

**Goals:** one protocol, one record format and one set of prompts for every station; a station adopts it with a policy and a few calls.

**Non-Goals:** adopting it in the build station (a separate change, since it changes the build's outcomes and CLI); structured answers per question.

## Decisions

- **Policy, not callbacks.** `InterviewPolicy { maxRounds, whenToAsk, withoutQuestions }`. The two sentences are the only stage-specific text; the file format, limits and correction prompt are fixed so the CLI can rely on them.
- **Interview state is a value.** `Interview { rounds, pending }`. `answerInterview` turns a recorded interview plus optional answers into `waiting` (pending questions, no answers: no VM), `answered` (new round recorded, prompt to send) or `idle`; answers with nothing pending fail in phase `input`.
- **The station keeps the turn loop.** `collectQuestions` runs after the capture and returns `none`, `correct` with the correction prompt, `protocol-error` after a failed correction, or `asked`. The station pauses with `keepCheckpoint`, moved into `@loopfab/attempt` from the two stations that duplicate it.
- **Separate record file.** `interview.json` holds `{ version, pending, rounds }`, written and read by the record helpers. A record without it has an empty interview, so build records stay valid.

## Risks / Trade-offs

- [The fixed prompt text may not suit every stage] → stations add their own guidance through the policy; the format text stays fixed on purpose.

## Migration Plan

Nothing is released or committed with the old layout; spec run records written before this change are not read.
