## Why

`loopfab workflow show <name> --mermaid` draws every route as the same arrow. In `feature`, the routes that go back to an earlier step run across the whole diagram, so the normal path from `spec` to `done` is hard to find. The diagram also has no colours.

## What Changes

- The main path, which follows the successful outcome of each step from the start to `done`, is drawn with thick arrows. Other routes are dotted.
- A route back to an earlier step ends in a small `↩ <step>` node instead of a long arrow.
- Routes from one step to the same target share one arrow. The label is left out when all routes of a step go to one target.
- A `start` node leads to the first step, and spec steps show that they can ask the user questions and continue with the answers.
- Node labels are shorter, and a conditional gate names its paths.
- Nodes are coloured by kind: spec, build, review, verify, gate, and archive with `done`.
- New option `--theme auto|light|dark` for the diagram. `auto`, the default, colours only the nodes, so the page that shows the diagram decides the arrows and the background.

The text output does not change and still lists every route.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `cli/workflow-tools`: "Draw a workflow" changes, and themes are added.

## Impact

- `apps/cli`: the drawing code moves from `workflow-tools.ts` to its own file; `command.ts` gets `--theme`.
- The Mermaid text differs from before for every workflow.
- No new dependency.
