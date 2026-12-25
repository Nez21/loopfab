---
description: Whether the build agent tested its work before it finished
target: build
labels:
  - value: tested
    score: 1
    description: The agent ran the tests that cover the change after its last edit.
  - value: partly
    score: 0.5
    description: The agent ran tests, but not after its last edit or not for the changed behaviour.
  - value: untested
    score: 0
    description: The agent finished without running a test.
passingScore: 0.5
---

Judge how the build agent checked its own work, from the commands and edits in its turns.

Look for test commands, their exit codes and what the agent did after a failure. A message that claims the tests pass counts for nothing without the command that shows it. When there are several turns, judge the last one that changed code.
