## Context

`mermaidLines` in `apps/cli/src/workflow-tools.ts` prints one node per step and one arrow per route. Two hand-written layouts of a workflow that extends `feature` were rendered with Mermaid. Only styling the arrows left the long arrows back to `build` and `review` in place. Replacing those arrows with small nodes made the diagram clearly easier to read.

## Goals / Non-Goals

**Goals:** a diagram whose main path is visible at a glance, in every place that renders Mermaid.

**Non-Goals:** new kinds of steps in the config, rendering images, custom colours in the config, changes to the text output.

## Decisions

- **Main path:** follow the successful outcome of each step. If that path ends without `done` or repeats a step, use breadth-first search from the start to `done`. Always using the shortest path was rejected, because a shortcut such as `incomplete: done` would push inserted steps off the main path.
- **One table of step kinds** in `workflow.ts`: successful outcome and whether the kind can ask the user; the colours are a second table in the drawing file. Both are typed as `Record<Kind, …>`, so a new kind of step does not compile until it has its entries. The drawing code compares neither step names nor kinds.
- **Routes back:** a depth-first walk from the start that follows the main path first. A route to a step still on the walk's current path is a route back. Removing exactly those routes leaves no loops. Steps that cannot be reached are walked afterwards.
- **One return node per step and target**, with a numbered ID (`back_1`), so it cannot clash with a step's ID.
- **Questions:** a run pauses on `questions` outside the routes, so the diagram adds them itself. Only the first drafting step gets a node for the user; giving `revise` and `clarify` one as well was rendered and made the diagram crowded. The drawing function therefore also takes the question limit from the config.
- **Labels:** the label is dropped only if all routes of the step share one target. The text output keeps every outcome.
- **Escaping:** in gate paths, characters outside letters, digits, space and `./_*-` become Mermaid character codes (`#34;`).
- **Themes:** node colours use `classDef`, which works in every theme. `light` and `dark` add a frontmatter `config` with `theme: base` and `themeVariables`. `auto` leaves it out, because GitHub picks light or dark for each reader.
- **File:** the drawing code moves to `apps/cli/src/workflow-diagram.ts`, as a pure function of the workflow, the question limit and the theme.

## Risks / Trade-offs

- Loops are no longer visible as closed loops → the `↩` node names the step to continue from.
- Mermaid does not paint the page background → the help text and the docs say that `dark` expects a dark one.
- A Mermaid version may lay the diagram out differently → tests check the text, and a manual check renders it once.
