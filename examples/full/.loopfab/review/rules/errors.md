---
# Required. Path globs of the files this rule applies to (at least one).
paths:
  - 'src/**/*.ts'
# Optional. Path globs the rule skips even when `paths` matches.
exclude:
  - 'src/**/__tests__/**'
# Optional. In led reviews the rule also goes to the whole-change reviewer
# (lens) of each tag: contracts, tests, security or performance. A tag on a
# rule that matches a changed file starts that lens. Without tags the rule
# reaches only the reviewers of the matching files.
tags:
  - security
# Optional. One line of at most 200 characters that tells the lead reviewer
# what the rule checks, so it can attach the rule to other reviewers.
description: Errors carry context and never include secrets.
---

The rule id is the file path below .loopfab/review/rules/ without `.md`, so
this rule is `errors`. Everything after the frontmatter is the rule text the
reviewer receives for the matching files. Rules are read from the review's base
commit; at most 100 rules of 16 KiB each, and a malformed rule refuses the
review.

Failures a caller might handle are tagged errors that carry what the caller
needs to act on. Flag a `throw` or a plain `Error` in these files, and flag
error messages that include secrets or whole request bodies.
