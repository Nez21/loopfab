---
# The full ID of the commit the work starts from. Replace both IDs with your own.
base: 1111111111111111111111111111111111111111
check:
  # Runs on the finished build, in the image of the build check. It must fail at
  # `base` and pass at `files.from`; both are tried before the first trial.
  command: node --test test/empty-input.test.js
  # Files the agent never sees: they are taken from a later commit and replace
  # the agent's own. The agent can fetch no later commit, but do not put the
  # solution in the issue below.
  files:
    from: 2222222222222222222222222222222222222222
    paths: [test/empty-input.test.js]
---

`parse('')` throws a `TypeError`. It should return an empty list.
