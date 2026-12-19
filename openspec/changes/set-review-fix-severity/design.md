## Decisions

- The threshold lives in the station so that `loopfab review`, the workflow and a resumed review compute the same outcome from the same records. It is an input, not part of the record: a finished review rerun with another threshold recomputes its outcome from the stored findings without a VM.
- Default `medium`: low findings are style and test nits by the review prompt's own definition, so they rarely justify a build turn. A repository that wants them fixed sets `low`.
- Findings below the threshold stay in the outcome and are printed, so nothing is hidden; only the routing changes.
- An incomplete review stays `incomplete` whatever the findings.
