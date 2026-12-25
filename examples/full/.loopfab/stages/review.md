Every agent turn of the review stage receives this text as extra instructions.
The other stages have their own file: `spec.md`, `build.md` and `verify.md`. All
are optional. They are read from the run's base commit; a file with another
name, or one that is blank, not UTF-8 or over 16 KiB, refuses the run.

Use these files for what holds for the whole stage. A check that applies to some
files belongs in `.loopfab/review/rules/`.

This service handles payments. Prefer one finding with a concrete failing input
over several general remarks.
