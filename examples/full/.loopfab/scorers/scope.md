---
description: Whether the change stays within what was asked
labels:
  - value: minimal
    score: 1
    description: Every changed line serves the request.
  - value: extra
    score: 0.5
    description: The request is met, with small changes that nobody asked for.
  - value: scattered
    score: 0
    description: Unrelated refactoring, features or files take up a real part of the change.
passingScore: 1
---

Judge whether the change stays within what was asked.

Compare the diff with the issue and the spec change. Tests and docs for the requested behaviour belong to the request. Count as extra: renames, reformatting, new options and new abstractions that the request does not need.

Do not judge whether the code is correct. In your reason, name the file of each change that was not asked for.
