# cli/config Specification

## Purpose

Let a repository keep its loopfab settings in `.loopfab/config.yaml`, read from the run's base commit so uncommitted edits and the agent cannot change them, with flags and environment variables taking precedence.

## Requirements

### Requirement: Read repository settings from the base commit

`loopfab build` and `loopfab spec` SHALL read `.loopfab/config.yaml` from the run's base commit, not the worktree. A missing file SHALL mean built-in defaults. The file SHALL hold `version: 1` and only known keys; any other content SHALL refuse the run with exit code 2 and name the offending path.

#### Scenario: No config file

- **WHEN** the base commit has no `.loopfab/config.yaml`
- **THEN** the run uses flags, environment variables and built-in defaults

#### Scenario: Unknown key

- **WHEN** the config contains `build.check.timeoutSecs`
- **THEN** the run is refused with exit code 2 before any VM starts and the message names `build.check.timeoutSecs`

#### Scenario: Resumed run

- **WHEN** a recorded run continues after the config changed on `HEAD`
- **THEN** the run reads the config at its recorded base

### Requirement: Resolve each setting in a fixed order

Each setting SHALL come from its flag, then its environment variable when it has one, then the config, then a built-in default. Within the config, an agent setting SHALL come from the stage's `agent` section, then the top-level `agent` section. A required setting with no source SHALL refuse the run and name every source that could supply it.

#### Scenario: Check command from the config

- **WHEN** the config sets `build.check.command` and `--check` is not given
- **THEN** the build runs that command as its check

#### Scenario: Flag overrides the config

- **WHEN** the config sets `build.maxRepairs: 2` and the user passes `--max-repairs 0`
- **THEN** the build runs with no repairs

#### Scenario: Missing model

- **WHEN** a build runs and neither `--model`, `LOOPFAB_MODEL`, `build.agent.model` nor `agent.model` is set
- **THEN** the run is refused with exit code 2 and the message names all four

### Requirement: Declare workflows

The config MAY declare `workflows:`, each with a start step, an optional `maxSteps`, and steps that name a stage (`spec`, `build`, `review` or `verify`), an optional `feedback: true` for spec and build steps, an optional positive `maxRuns` for stage steps, and routes from that stage's outcomes to a step, `done` or `stop`, or else with `extends` and only the parts it changes. Workflows `feature` and `fix` SHALL be built in, and a configured workflow with the same name SHALL replace one.

#### Scenario: Override a built-in workflow

- **WHEN** the config defines `fix` with different steps
- **THEN** `loopfab run fix` uses the configured steps

#### Scenario: Full workflow without extends

- **WHEN** the config defines `feature` with `start` and `steps` and no `extends`
- **THEN** `loopfab run feature` uses only the configured steps, and steps of the built-in that the config does not list are not run

### Requirement: Refuse inconsistent workflows

The run SHALL be refused with exit 2, naming the path, when the start or a route target names no step, a step is named `done` or `stop`, a route uses an outcome its stage cannot produce or routes `quota` or `questions`, `feedback` is set on a review or verify step, or a review or verify step is the start step.

#### Scenario: Route to a missing step

- **WHEN** a step routes `published` to `deploy` and no step is called `deploy`
- **THEN** the run is refused and the message names that route

#### Scenario: Review as the start step

- **WHEN** a workflow starts with a review step
- **THEN** the run is refused and the message says a review needs an earlier build

#### Scenario: Verify as the start step

- **WHEN** a workflow starts with a verify step
- **THEN** the run is refused and the message says a verify needs an earlier build

### Requirement: Declare approval gates

A workflow step MAY be `{ gate: approval }` instead of naming a stage, with routes from `approved` and `rejected`. The run SHALL be refused with exit 2, naming the path, when a gate routes another outcome, takes `feedback`, or is the start step.

#### Scenario: Gate as the start step

- **WHEN** a workflow starts at an approval gate
- **THEN** the run is refused and the message names the start

### Requirement: Declare archive steps

A workflow step MAY be `{ tool: archive, on }`. The configuration SHALL be refused when such a step routes an outcome the archive station does not have, takes `feedback`, or is the start step.

#### Scenario: Archive as the start step

- **WHEN** a workflow starts at an archive step
- **THEN** the run is refused and names the path `workflows.<name>.start`

#### Scenario: Unknown archive outcome

- **WHEN** an archive step routes `published`
- **THEN** the run is refused and names the route

### Requirement: Configure review selection

`.loopfab/config.yaml` SHALL accept `review.include` and `review.exclude` as lists of path globs and `review.maxFileLines` as a positive integer, read from the base commit like every other setting, and SHALL pass them to the review plan. Without them no extra files are included or excluded and the file limit is 1500 changed lines.

#### Scenario: Exclude generated code

- **WHEN** `review.exclude` lists `src/generated/**`
- **THEN** files under `src/generated/` are skipped as `excluded`

### Requirement: Configure review rounds

`.loopfab/config.yaml` SHALL accept `review.rounds`, a positive integer number of independent review rounds per group. `loopfab review` SHALL take the rounds from `--rounds`, then `review.rounds`, then 2.

#### Scenario: Rounds from the config

- **GIVEN** a base commit whose config sets `review.rounds: 1`
- **WHEN** the user runs `loopfab review <id>` without `--rounds`
- **THEN** each group is reviewed in at most one round

#### Scenario: Invalid rounds

- **GIVEN** a config that sets `review.rounds: 0`
- **WHEN** the user runs `loopfab review <id>`
- **THEN** the CLI exits 2 and names the setting

### Requirement: Size the agent and check VMs

The repository config SHALL accept positive integer `agent.cpus` and `agent.memoryMib`, applied to every agent and reviewer VM of a run unless the stage's `agent` section sets its own, and `build.check.cpus` and `build.check.memoryMib`, applied to the build check VM. An unset size SHALL leave the microsandbox default.

#### Scenario: Sized check

- **WHEN** the config sets `build.check.memoryMib: 8192` and `build.check.cpus: 4`
- **THEN** the build check VM is created with 4 CPUs and 8192 MiB

#### Scenario: Sized agent

- **WHEN** the config sets `agent.memoryMib: 4096` and no stage sets its own
- **THEN** build agents, spec agents and reviewers run in VMs with 4096 MiB

#### Scenario: Invalid size

- **WHEN** the config sets `agent.cpus: 0`
- **THEN** the command is refused with exit code 2 and names `agent.cpus`

### Requirement: Configure acceptance tests

`.loopfab/config.yaml` SHALL accept a `verify:` section with `acceptance.command` (text), `acceptance.paths` (a list of path globs), `acceptance.timeoutSeconds`, `acceptance.cpus` and `acceptance.memoryMib` (positive integers), `acceptance.image` (text) and `maxRepairs` (an integer of at least 0). Without `acceptance.paths` the tests may be added under `**/__tests__/**`, `**/test/**`, `**/tests/**`, `**/*.test.*`, `**/*.spec.*`, `**/*_test.*` and `**/test_*`.

#### Scenario: Default paths

- **WHEN** the config sets no `verify.acceptance.paths`
- **THEN** the verify agent may add `tests/greet.test.js`

### Requirement: Resolve acceptance settings

`loopfab verify` SHALL take the command from `--acceptance`, then the config, with no default; the timeout from `--acceptance-timeout`, then the config, then 600 seconds; the image from `--check-image`, then `verify.acceptance.image`, then `build.check.image`, then the agent image; and the repair turns from `--max-repairs`, then the config, then 1.

#### Scenario: Command from the config

- **GIVEN** a base commit whose config sets `verify.acceptance.command`
- **WHEN** the user runs `loopfab verify <id>` without `--acceptance`
- **THEN** the acceptance tests run with the configured command

#### Scenario: Image from the build check

- **GIVEN** a config that sets `build.check.image` and no `verify.acceptance.image`
- **WHEN** the user runs `loopfab verify <id>`
- **THEN** the acceptance tests run in the build check image

#### Scenario: Invalid timeout

- **WHEN** the config sets `verify.acceptance.timeoutSeconds: 0`
- **THEN** the command is refused with exit code 2 and names the setting

### Requirement: Configure the dependency cache

`.loopfab/config.yaml` SHALL accept a `dependencies:` section with `key` (path globs), `cache` (absolute guest folders), `fetch.command` (text), `fetch.allow` (a list of `host:port`), `fetch.timeoutSeconds`, `fetch.cpus` and `fetch.memoryMib` (positive integers), `changes` and `agentNetwork` (a boolean, false by default). `key`, `cache`, `fetch.command` and `fetch.allow` SHALL all be set when the section is present. Without the section, no delta is fetched or applied.

#### Scenario: Full section

- **WHEN** the config sets `dependencies: { key: [pnpm-lock.yaml], cache: [/opt/pnpm-store], fetch: { command: pnpm fetch --frozen-lockfile, allow: [registry.npmjs.org:443] } }`
- **THEN** the config is accepted, `changes` is `approve` and `agentNetwork` is false

#### Scenario: Missing fetch command

- **WHEN** the config sets `dependencies.key` and `dependencies.cache` but no `dependencies.fetch.command`
- **THEN** the command is refused with exit code 2 and names `dependencies.fetch.command`

#### Scenario: Relative cache folder

- **WHEN** the config sets `dependencies.cache: [store]`
- **THEN** the command is refused with exit code 2 and names `dependencies.cache`

#### Scenario: No section

- **WHEN** the config has no `dependencies:` section
- **THEN** agent, check and acceptance VMs start without a fetch VM or a delta

### Requirement: Choose how dependency changes are handled

`dependencies.changes` SHALL be `deny`, `approve` or `allow`, and SHALL be `approve` when not set.

#### Scenario: Unknown changes value

- **WHEN** the config sets `dependencies.changes: ask`
- **THEN** the command is refused with exit code 2 and names `dependencies.changes`

### Requirement: Configure protected paths

`.loopfab/config.yaml` SHALL accept `build.protected`, a list of path globs and group references, empty by default.

#### Scenario: Protected globs

- **WHEN** the config sets `build.protected: [nx.json, "**/tsconfig*.json"]`
- **THEN** the config is accepted and the build station protects those paths

#### Scenario: Not a list

- **WHEN** the config sets `build.protected: nx.json`
- **THEN** the command is refused with exit code 2 and names `build.protected`

### Requirement: Configure commit messages

`.loopfab/config.yaml` SHALL accept `commits` with optional `spec`, `build`, `tests` and `archive` templates. Each template SHALL be one line containing `{id}`; loopfab SHALL replace `{id}` with the work item ID and use the result as the message of that kind of commit, in single stages and in workflows. A kind with no template SHALL keep its default message.

#### Scenario: Configured build message

- **GIVEN** the base commit's config sets `commits.build: "chore(loopfab): build {id}"`
- **WHEN** a build for `fix-widget` publishes
- **THEN** its commit message is `chore(loopfab): build fix-widget`

#### Scenario: No template

- **WHEN** the config has no `commits` section
- **THEN** a build for `fix-widget` commits with `loopfab: fix-widget`

#### Scenario: Template without the ID

- **WHEN** the config sets `commits.build: "feat(app): add it"`
- **THEN** the command is refused with exit code 2 and names `commits.build`

#### Scenario: Unknown kind

- **WHEN** the config sets `commits.merge`
- **THEN** the command is refused with exit code 2 and names `commits.merge`

### Requirement: Configure the review fix severity

`.loopfab/config.yaml` SHALL accept `review.fixSeverity`, one of `critical`, `high`, `medium` or `low`. `loopfab review` and workflow review steps SHALL pass it to the review station, or `medium` when it is not set.

#### Scenario: Default fix severity

- **GIVEN** a config without `review.fixSeverity`
- **WHEN** a review keeps only `low` findings
- **THEN** the review is clean

#### Scenario: Invalid fix severity

- **GIVEN** a config that sets `review.fixSeverity: urgent`
- **WHEN** the user runs `loopfab review <id>`
- **THEN** the CLI exits 2 and names the setting

### Requirement: Extend a built-in workflow

A configured workflow MAY declare `extends` with the name of a built-in workflow. It SHALL inherit the built-in's `start`, `maxSteps` and steps, and its own `start` and `maxSteps` SHALL replace the inherited ones. `extends` SHALL name the built-in even when the workflow has the same name, so a workflow named `feature` that extends `feature` replaces the built-in with the patched copy. The resulting workflow SHALL be checked like a full workflow, with paths under `workflows.<name>`.

#### Scenario: Inherit the step budget

- **GIVEN** a workflow with `extends: feature` and no `maxSteps`
- **WHEN** it has used 12 stage runs and another step is due
- **THEN** it ends `budget-exhausted` and exits 4

#### Scenario: Later built-in changes

- **GIVEN** a workflow that extends `feature` and patches only `repair`
- **WHEN** a later loopfab version changes a route of `feature` that the patch does not touch
- **THEN** the workflow uses the new route

### Requirement: Patch inherited steps

Each entry under `steps` of an extending workflow SHALL be one of: a full step, which adds a step or replaces the inherited step of that name; a patch with only `feedback`, `maxRuns` or `on`, which changes an inherited step; or `null`, which removes the inherited step. In a patch, `feedback` and `maxRuns` SHALL replace the inherited value, and each route under `on` SHALL replace the inherited route of that outcome while other inherited routes stay.

#### Scenario: Add an approval gate to feature

- **GIVEN** the config defines `feature` with `extends: feature`, a patch `spec: { on: { published: approve } }` and a full step `approve: { gate: approval, on: { approved: build, rejected: revise } }`
- **WHEN** the user runs `loopfab run feature issue.md` and the spec step publishes
- **THEN** the run waits at the `approve` gate, and every other step and route is the built-in's

#### Scenario: Patch one route

- **GIVEN** a workflow with `extends: feature` and the patch `review: { on: { incomplete: stop } }`
- **WHEN** its review step ends `incomplete`
- **THEN** the workflow stops, and a review that ends `clean` still goes to verify

#### Scenario: Remove a step

- **GIVEN** a workflow with `extends: feature`, `clarify: null` and the patch `verify: { on: { plan-disputed: stop } }`
- **WHEN** the config is read
- **THEN** the workflow has no `clarify` step and is accepted

### Requirement: Refuse patches that do not fit the built-in

The run SHALL be refused with exit 2, naming the path, when `extends` names no built-in workflow, a patch or `null` names a step the built-in does not have, or a patch sets `feedback` or `maxRuns` on an inherited approval gate or archive step. A route left pointing to a removed step SHALL be refused as a route to a missing step.

#### Scenario: Unknown built-in

- **WHEN** a workflow declares `extends: release`
- **THEN** the run is refused, the message names `workflows.<name>.extends` and lists `feature` and `fix`

#### Scenario: Patch a missing step

- **WHEN** a workflow extends `fix` and patches `verify: { maxRuns: 3 }`
- **THEN** the run is refused, the message names `workflows.<name>.steps.verify` and says `fix` has no such step to patch

#### Scenario: Route to a removed step

- **WHEN** a workflow extends `feature` and sets `repair: null` without changing the `failed` route of `verify`
- **THEN** the run is refused and the message names `workflows.<name>.steps.verify.on.failed`

#### Scenario: maxRuns on an archive step

- **WHEN** a workflow extends `fix` and patches `archive: { maxRuns: 1 }`
- **THEN** the run is refused and the message names `workflows.<name>.steps.archive.maxRuns`

### Requirement: Configure the agent of a stage

`spec`, `build`, `review` and `verify` SHALL each accept an `agent` section with the keys of the top-level `agent` section. It SHALL apply to every agent turn of that stage, including reviewers, and to every workflow step that runs the stage. A key the stage does not set SHALL inherit the top-level value.

#### Scenario: Review uses another model

- **GIVEN** the config sets `agent.model: model-a` and `review.agent.model: model-b`
- **WHEN** a `feature` workflow runs without `--model` or `LOOPFAB_MODEL`
- **THEN** every review turn uses `model-b` and the spec, build and verify turns use `model-a`

#### Scenario: Other keys are inherited

- **GIVEN** the config sets `agent: { model: model-a, cpus: 4 }` and `build.agent.memoryMib: 16384`
- **WHEN** a build runs
- **THEN** its agent uses `model-a` in a VM with 4 CPUs and 16384 MiB

#### Scenario: Flag covers every stage

- **GIVEN** the config sets `review.agent.model: model-b`
- **WHEN** the user runs a workflow with `--model model-c`
- **THEN** every stage uses `model-c`

#### Scenario: Unknown key in a stage agent

- **WHEN** the config sets `review.agent.judge`
- **THEN** the command is refused with exit code 2 and names `review.agent.judge`

### Requirement: Limit the network of agent VMs

`agent.allow` and `<stage>.agent.allow` SHALL accept a list of `host:port`, which may be empty. The agent VMs of a stage SHALL reach the model endpoint and the first list set of the stage's `allow`, the top-level `allow`, and `dependencies.fetch.allow` when `dependencies.agentNetwork` is true. With none set they SHALL reach only the model endpoint. Lists SHALL replace each other, not merge.

#### Scenario: Close one stage

- **GIVEN** `dependencies.agentNetwork: true` with `fetch.allow: [registry.npmjs.org:443]`, and `review.agent.allow: []`
- **WHEN** a workflow runs a build and a review
- **THEN** build agents reach the registry and reviewers reach only the model endpoint

#### Scenario: Stage list replaces the shared list

- **GIVEN** `agent.allow: [a.example:443]` and `spec.agent.allow: [b.example:443]`
- **WHEN** a spec agent starts
- **THEN** it reaches `b.example:443` and the model endpoint, and not `a.example:443`

#### Scenario: Invalid entry

- **WHEN** the config sets `build.agent.allow: [registry.npmjs.org]`
- **THEN** the command is refused with exit code 2 and names `build.agent.allow`

### Requirement: Give a stage extra instructions

The text of `.loopfab/stages/<stage>.md` at the run's base commit, for `spec`, `build`, `review` or `verify`, SHALL be given as instructions to every agent turn of that stage and of no other stage. Worktree edits SHALL have no effect. Without the file the stage runs as before.

#### Scenario: Build instructions

- **GIVEN** the base commit has `.loopfab/stages/build.md`
- **WHEN** a workflow builds, repairs and reviews
- **THEN** the build and repair turns get its text and the review turns do not

#### Scenario: Uncommitted instructions

- **WHEN** `.loopfab/stages/review.md` exists only in the worktree
- **THEN** a review runs without it

### Requirement: Refuse invalid instruction files

A run SHALL be refused with exit code 2 before any VM starts, naming the path, when `.loopfab/stages/` at the base commit holds an entry not named after a stage, or a file that is not a regular file, is not UTF-8 text, is blank, or is larger than 16 KiB.

#### Scenario: Misspelled stage

- **WHEN** the base commit has `.loopfab/stages/reveiw.md`
- **THEN** the run is refused with exit code 2 and the message names `.loopfab/stages/reveiw.md` and the known stages

#### Scenario: File too large

- **WHEN** `.loopfab/stages/build.md` is 20 KiB
- **THEN** the run is refused with exit code 2 and the message names the file and the limit

### Requirement: Name groups of paths

`.loopfab/config.yaml` SHALL accept `paths`, a map from a group name to a list of path globs. A name SHALL consist of lowercase letters, digits and single hyphens. An entry of `build.protected` that starts with `@` and has no `/` SHALL stand for the globs of the group with that name.

#### Scenario: Group and glob together

- **WHEN** the config sets `paths.ci: [".github/", "nx.json"]` and `build.protected: ["@ci", "**/.npmrc"]`
- **THEN** a build protects `.github/`, `nx.json` and `**/.npmrc`

#### Scenario: Path that starts with an at sign

- **WHEN** the config sets `build.protected: ["@types/**"]`
- **THEN** the entry is used as a glob

### Requirement: Refuse invalid path groups

A command SHALL be refused with exit code 2, before any VM starts, when `build.protected` names an unknown group, a group contains a reference, or a group name is invalid. The message SHALL name the setting, and for an unknown group list the known ones.

#### Scenario: Unknown group

- **GIVEN** the only configured group is `ci`
- **WHEN** the config sets `build.protected: ["@cd"]`
- **THEN** the command is refused naming `build.protected`, `@cd`, `agent-skills` and `ci`

#### Scenario: Group in a group

- **WHEN** the config sets `paths.all: ["@ci"]`
- **THEN** the command is refused naming `paths.all`

#### Scenario: Invalid name

- **WHEN** the config sets `paths.CI`
- **THEN** the command is refused naming `paths.CI`

### Requirement: Protect the agent skill folders by default

The built-in group `agent-skills` SHALL hold `.agents`, `.agents/skills/`, `.codex` and `.codex/skills/`. A build SHALL protect the paths of this group whether or not `build.protected` is set or names it. A group of the same name under `paths` SHALL replace it, and an empty list SHALL protect nothing by default.

#### Scenario: No configuration

- **GIVEN** the base has no `.loopfab/config.yaml`
- **WHEN** a build runs
- **THEN** it protects the four built-in paths and its prompt names them

#### Scenario: Other protected paths

- **WHEN** the config sets `build.protected: [nx.json]`
- **THEN** a build protects `nx.json` and the four built-in paths

#### Scenario: Turned off

- **WHEN** the config sets `paths.agent-skills: []`
- **THEN** a build may change `.agents/skills/testing/SKILL.md`

### Requirement: Limit a gate to paths

An approval gate MAY set `when.paths`, a non-empty list of path globs and group references with the meaning they have in `build.protected`. The run SHALL be refused with exit 2, naming the setting, when the list is empty or names an unknown group.

#### Scenario: Unknown group

- **WHEN** the gate `approve` of the workflow `gated` sets `when.paths: ["@db"]` and no group is called `db`
- **THEN** the run is refused and the message names `workflows.gated.steps.approve.when.paths` and `@db`

#### Scenario: Empty list

- **WHEN** a gate sets `when.paths: []`
- **THEN** the run is refused and the message names that setting

### Requirement: Refuse loops that run no stage

The run SHALL be refused with exit 2, naming the steps, when a workflow has a loop made only of archive steps, along any of their routes, and gates with `when`, along their `approved` route.

#### Scenario: Two conditional gates

- **WHEN** two gates with `when` route `approved` to each other
- **THEN** the run is refused and the message names both steps

#### Scenario: A stage in the loop

- **WHEN** a gate with `when` routes `approved` to a build step that routes `published` back to the gate
- **THEN** the config is accepted

#### Scenario: A gate that always waits

- **WHEN** a gate without `when` routes `rejected` to itself
- **THEN** the config is accepted

### Requirement: Declare script steps

A workflow step MAY be `{ script, on }`, where `script` is a non-empty shell command, with the optional keys `maxRuns`, `timeoutSeconds`, `image`, `cpus`, `memoryMib` and `allow`, a list of `host:port`. Its outcomes SHALL be `passed` and `failed`. The timeout SHALL default to 600 seconds, the image to the image of the build check, and `allow` to no host.

#### Scenario: Audit step

- **WHEN** a workflow has the step `audit: { script: pnpm audit, allow: ["registry.npmjs.org:443"], on: { passed: verify, failed: repair } }`
- **THEN** the config is accepted

#### Scenario: Defaults

- **GIVEN** `build.check.image` is set
- **WHEN** a step sets only `script`
- **THEN** it runs in that image for at most 600 seconds, without network access

### Requirement: Refuse invalid script steps

The run SHALL be refused with exit 2, naming the path, when a script step is the start step, routes an outcome other than `passed` or `failed`, has an empty `script`, or sets a key that script steps do not have, such as `feedback`. A step with both `script` and another kind's key SHALL be refused too.

#### Scenario: Script as the start step

- **WHEN** a workflow starts at a script step
- **THEN** the run is refused and the message names `workflows.<name>.start` and says a script needs an earlier build

#### Scenario: Unknown outcome

- **WHEN** a script step routes `published`
- **THEN** the run is refused and the message names the route

#### Scenario: Feedback on a script

- **WHEN** a script step sets `feedback: true`
- **THEN** the run is refused
