# stations/build Specification

## Purpose

Turn one agent attempt into a checked local Git candidate without letting the agent publish or run candidate code on the host.

## Requirements

### Requirement: Capture one build attempt from a fixed base

The station SHALL use a caller-selected local Git commit as the base, prepare a writable agent checkout from a read-only source, and run one Agent turn for the work item. It SHALL NOT use the host checkout or index as a source of candidate changes. Quota, agent failure, or no changes SHALL end the attempt without starting a check or publishing a branch.

#### Scenario: The host has uncommitted files

- **GIVEN** a fixed base commit and uncommitted files in the host checkout
- **WHEN** the station prepares the agent workspace
- **THEN** the checkout starts from the base commit and excludes the host's uncommitted files

#### Scenario: The agent exhausts quota

- **WHEN** the turn fails with `quota`
- **THEN** the station reports quota without a check or a branch update

#### Scenario: The agent leaves no changes

- **WHEN** the turn succeeds without any publishable changes
- **THEN** the station reports no changes without starting a check

### Requirement: Validate the candidate against the base

The station SHALL validate the incoming Git bundle and require one candidate commit with the fixed base as its only parent. It SHALL reject unsupported tree entries and additions, deletions, or modifications of protected check inputs. Test files SHALL NOT be protected inputs unless they are configured as protected. It SHALL omit newly added paths ignored by the base's tracked ignore rules, not by candidate or host-local rules.

#### Scenario: The bundle does not describe a single child

- **WHEN** a malformed bundle or a bundle with an unexpected ref or parent is submitted
- **THEN** the station rejects it before starting a check or updating a branch

#### Scenario: The candidate adds a submodule

- **WHEN** the candidate contains a Git link instead of an ordinary file, executable, or symlink
- **THEN** the station rejects the candidate before starting a check

#### Scenario: The candidate changes a protected input

- **WHEN** the candidate adds, deletes, or modifies a protected input
- **THEN** the station reports `gate-changed` naming the path without running the check

#### Scenario: The candidate changes an existing test

- **WHEN** the candidate modifies, deletes, or renames a test file present in the base and changes no protected input
- **THEN** the station validates the candidate and runs the check

#### Scenario: The candidate adds a test

- **WHEN** the candidate adds a new test file and changes no protected input
- **THEN** the station validates the candidate and runs the check

#### Scenario: An addition is ignored by the base

- **WHEN** a candidate adds a path ignored by the base and changes its own ignore rules to allow that path
- **THEN** the new path is omitted from the candidate that will be checked and published

### Requirement: Check the publishable tree in a fresh VM

The station SHALL run the caller's trusted check command against the validated, filtered tree in a fresh microVM with no agent credential or network access. It SHALL use a finite deadline and retain only bounded check output. A nonzero exit or timeout SHALL prevent publication. Check-time changes SHALL NOT change the candidate tree to be published.

#### Scenario: The workspace writes during the check

- **WHEN** the check exits zero after modifying files in its own workspace
- **THEN** any published commit still contains exactly the tree that entered the check, not the check's modifications

#### Scenario: The check does not pass

- **WHEN** the check exits nonzero or exceeds its deadline
- **THEN** the station reports that failure without publishing a branch

### Requirement: Publish one local host-authored commit

Only after the check exits zero SHALL the station create `loopfab/build/<id>` at one host-authored commit using the checked tree and the fixed base as its only parent. Branch creation SHALL be atomic and SHALL NOT overwrite an existing branch, except for a revision or a build that names the commit it replaces. The station SHALL NOT modify the host checkout, index, or other branches, or push refs.

#### Scenario: The check passes and the target branch is absent

- **WHEN** the station publishes the checked candidate
- **THEN** `loopfab/build/<id>` points to a host-authored child of the base and the outcome identifies the branch and commit

#### Scenario: A concurrent writer creates the target branch

- **WHEN** the target branch already exists at the time of publication
- **THEN** the station reports a branch conflict and leaves that branch unchanged

### Requirement: Return a bounded outcome and clean up attempt resources

The station SHALL return a structured result identifying the work item, base, and outcome, plus every check that ran, in order. It SHALL release all VMs, temporary files, and temporary refs on success, failure, or interruption. Caller interruption SHALL remain interruption. The result SHALL NOT expose agent prompts, transcripts, or credentials.

#### Scenario: The caller interrupts a running check

- **WHEN** the caller interrupts before publication
- **THEN** the caller observes interruption, the station releases attempt resources, and no branch is created

### Requirement: Report failures with diagnostics

An `agent-error` outcome SHALL carry the agent failure reason and exit code. A station failure SHALL identify its phase and operation and SHALL carry the exit code and a bounded, sanitized detail when the underlying Git, file-system or sandbox step provides them. Detail SHALL NOT contain control characters other than newline and tab, and SHALL NOT expose agent prompts, transcripts, or credentials.

#### Scenario: The agent turn fails

- **WHEN** the turn fails as `agent-error`
- **THEN** the outcome reports the failure reason and any exit code without starting a check

#### Scenario: A host Git step fails

- **WHEN** a host Git command exits nonzero
- **THEN** the failure carries its exit code and the end of its error output with control characters replaced

### Requirement: Repair a failed check in the same session

The station SHALL keep one agent VM and Agent binding for the whole run. When a check fails and fewer than `maxRepairs` repairs have run, it SHALL send the agent a repair prompt naming the check command, its exit code or timeout, and the last 8 KiB of its stdout and stderr, then capture, validate and check the new candidate as a new attempt in a fresh check VM. Only a failed check or a candidate whose only gated paths are existing tests SHALL start a repair.

#### Scenario: A repair passes the check

- **GIVEN** `maxRepairs` is 2 and the first check fails
- **WHEN** the repaired candidate passes its check
- **THEN** the station publishes it and reports both checks in order

#### Scenario: Repairs run out

- **GIVEN** `maxRepairs` is 1
- **WHEN** both checks fail
- **THEN** the station reports `check-failed` with both checks and creates no branch

#### Scenario: A repair turn hits quota

- **WHEN** the agent reports `quota` during a repair
- **THEN** the station reports `quota` with the checks that already ran

### Requirement: Record run progress

The station SHALL save the run in `RunState` under the work item ID: `running` before the first turn, `running` with a new checkpoint commit and agent session after a turn whose check failed with repairs left, `paused` when a turn ends with quota, and `finished` with the outcome otherwise. Each save SHALL hold every check's output and the prompt still to send. A failed compare-and-swap SHALL fail the build in phase `state`.

#### Scenario: Quota on a repair turn

- **GIVEN** a first check that failed and one repair allowed
- **WHEN** the repair turn ends with quota
- **THEN** the run is `paused`, keeps the checkpoint and session from the first turn, and the repair prompt is pending

#### Scenario: Build failure keeps the last save

- **WHEN** the build fails after the run was saved as `running`
- **THEN** the record is unchanged

### Requirement: Resume a recorded run

When a `paused` or `running` record exists, the station SHALL use its base, rebuild the agent workspace from its checkpoint as uncommitted changes against the base, restore its agent session, send its pending prompt and keep its checks. It SHALL fail in phase `input` when the record is finished, its base differs from the input or the issue body changed.

#### Scenario: Resume after quota

- **GIVEN** a run paused on its first turn
- **WHEN** the build runs again and the check passes
- **THEN** the original issue body is sent again and the run publishes and is `finished`

#### Scenario: Resume a repair

- **GIVEN** a run paused during a repair
- **WHEN** the build runs again
- **THEN** the new agent VM holds the checkpoint's changes, the session is restored, the repair prompt is sent and the earlier check is kept

### Requirement: Keep a fixed folder unchanged

When the build input names a fixed directory, the build SHALL treat every path inside it, apart from the listed editable file names directly in it, as a protected check input: a candidate that adds, changes or deletes such a path SHALL end as `gate-changed` naming the path.

#### Scenario: The candidate edits the spec

- **GIVEN** the fixed directory `openspec/changes/add-farewell` with editable `tasks.md`
- **WHEN** the candidate changes `openspec/changes/add-farewell/proposal.md`
- **THEN** the outcome is `gate-changed` for that path

#### Scenario: The candidate ticks tasks

- **GIVEN** the same fixed directory
- **WHEN** the candidate changes only `openspec/changes/add-farewell/tasks.md` and source files
- **THEN** the build checks the candidate as usual

#### Scenario: The candidate adds a file to the spec

- **GIVEN** the same fixed directory
- **WHEN** the candidate adds `openspec/changes/add-farewell/specs/extra/spec.md`
- **THEN** the outcome is `gate-changed` for that path

### Requirement: Protect the loopfab configuration

The station SHALL treat every path under `.loopfab/` as a protected check input: a candidate that adds, changes or deletes one SHALL end as `gate-changed`.

#### Scenario: The candidate edits the config

- **WHEN** the candidate changes `.loopfab/config.yaml`
- **THEN** the outcome is `gate-changed` naming that path and no check runs

### Requirement: Revise a published build

When the input marks the build as a revision, its base SHALL be the current commit of `loopfab/build/<id>`, and a passing build SHALL move that branch from the base to the new commit with a compare-and-swap update instead of creating it. A branch that no longer points at the base SHALL end as `branch-conflict`.

#### Scenario: Revision published

- **GIVEN** `loopfab/build/<id>` points at the base
- **WHEN** a revision build passes its check
- **THEN** the branch points at a new commit whose parent is the base

#### Scenario: Branch moved during the revision

- **GIVEN** `loopfab/build/<id>` was moved after the revision started
- **WHEN** the revision passes its check
- **THEN** the outcome is `branch-conflict` and the branch is unchanged

### Requirement: Size the check VM

The build station SHALL create the check VM with the CPU and memory sizes given in its check input, and with the sandbox default when none are given.

#### Scenario: Requested size

- **WHEN** the build input check asks for 4 CPUs and 8192 MiB
- **THEN** the check VM is created with those sizes

#### Scenario: No size

- **WHEN** the build input check gives no size
- **THEN** the check VM is created without CPU or memory settings

### Requirement: Report changed existing tests

The station SHALL list the test files present in the base that the last validated candidate modified or deleted, in its outcome and run record.

#### Scenario: Published with a changed test

- **WHEN** a candidate modifies one existing test and passes its check
- **THEN** the outcome is `published` and lists that test as changed

#### Scenario: Only new tests

- **WHEN** a candidate only adds test files
- **THEN** the outcome lists no changed tests

### Requirement: Keep every candidate

The station SHALL fetch each captured candidate commit into the host repository at `refs/loopfab/candidates/build/<id>/<commit>`, list the candidates in order in the run record and outcome, and SHALL NOT delete these refs.

#### Scenario: Gate changed

- **WHEN** a candidate changes a protected input
- **THEN** the outcome is `gate-changed` and the candidate commit remains reachable from its candidate ref

#### Scenario: Several attempts

- **WHEN** a run makes a repair and finishes `check-failed`
- **THEN** both candidates have refs and the run record lists them in order

### Requirement: Protect configured paths

The station SHALL treat as protected check inputs the paths matching the base config's `build.protected` globs and, when `dependencies.changes` is `deny`, the paths matching `dependencies.key`, in addition to `.loopfab/` and the fixed folder. It SHALL NOT protect any other path by its name.

#### Scenario: Configured path changed

- **GIVEN** `build.protected: [nx.json]`
- **WHEN** the candidate adds, deletes, or modifies `nx.json`
- **THEN** the station reports `gate-changed` naming `nx.json` without running the check

#### Scenario: A manifest that is not configured

- **GIVEN** no `build.protected` and no `dependencies:` section
- **WHEN** the candidate modifies `package.json`
- **THEN** the station validates the candidate and runs the check

#### Scenario: Dependency changes denied

- **GIVEN** `dependencies.changes: deny` and `dependencies.key: [Cargo.lock]`
- **WHEN** the candidate modifies `Cargo.lock`
- **THEN** the station reports `gate-changed` naming `Cargo.lock` without running the check

### Requirement: Report changed dependency files

When `dependencies.changes` is `approve` or `allow`, the station SHALL check and publish a candidate that changes paths matching `dependencies.key` like any other, and SHALL list those paths in its outcome and run record.

#### Scenario: Lockfile changed

- **GIVEN** `dependencies.changes: approve` and `key: [pnpm-lock.yaml, "**/package.json"]`
- **WHEN** a candidate that changes `pnpm-lock.yaml` and `apps/cli/package.json` passes its check
- **THEN** the outcome is `published` and lists both paths as changed dependency files

#### Scenario: No dependency change

- **WHEN** a published candidate changes no key file
- **THEN** the outcome lists no changed dependency files

### Requirement: Name the protected paths in prompts

The build and repair prompts SHALL list the `build.protected` globs and, when `dependencies.changes` is `deny`, the `dependencies.key` globs, as files the agent must not change. They SHALL NOT forbid other manifests or lockfiles.

#### Scenario: Dependencies allowed

- **GIVEN** `build.protected: [nx.json]` and `dependencies.changes: approve`
- **WHEN** a repair prompt is built
- **THEN** it names `nx.json` as protected and does not forbid changing lockfiles

### Requirement: Fetch the candidate's dependencies before the check

When the repository config has a `dependencies:` section, the station SHALL get the delta for the check image and the candidate tree's key before the check VM starts, and SHALL unpack it into the check VM before the check command. A fetch failure SHALL count as a failed check: it SHALL prevent publication, and its bounded output SHALL be the diagnostics given to the repair turn. The check VM SHALL stay without network access.

#### Scenario: Candidate adds a library

- **GIVEN** a candidate whose lockfile adds `kleur@4.1.5`, and a check image built from the base
- **WHEN** the check runs `pnpm install --offline --frozen-lockfile --trust-lockfile && pnpm check`
- **THEN** the install finds `kleur` and the check VM made no network request

#### Scenario: The registry check refuses a package

- **WHEN** the fetch command fails because a package is newer than the release-age limit
- **THEN** nothing is published, and the repair turn gets the fetch output

#### Scenario: Lockfile unchanged

- **GIVEN** a candidate with the base's key files, and a cached delta for that image and key
- **WHEN** the check runs
- **THEN** no fetch VM starts

### Requirement: Give the agent the base's dependencies

When the repository config has a `dependencies:` section, the station SHALL unpack the delta for the agent image and the base tree's key into the agent VM before the agent session starts. When `dependencies.agentNetwork` is true, the agent VM SHALL also allow the `dependencies.fetch.allow` hosts. The agent VM SHALL NOT get those hosts otherwise.

#### Scenario: Agent adds a library

- **GIVEN** `dependencies.agentNetwork: true` and `fetch.allow: [registry.npmjs.org:443]`
- **WHEN** the agent runs `pnpm add kleur`
- **THEN** the install reaches the registry, and the candidate's lockfile adds `kleur`

#### Scenario: Agent network off

- **GIVEN** `dependencies.agentNetwork` is false
- **WHEN** the agent requests `https://registry.npmjs.org`
- **THEN** the request fails

### Requirement: Take disputes out of the candidate

A candidate MAY add `.loopfab-build/disputes.md`. The build station SHALL remove that file from the tree it checks and publishes and keep its text with the candidate. The published outcome and the run record SHALL carry the text of the last candidate's file. A file larger than 16 KiB SHALL end the build `invalid-candidate`.

#### Scenario: Disputes stay off the branch

- **WHEN** a candidate changes `src/greet.ts` and adds `.loopfab-build/disputes.md`
- **THEN** `loopfab/build/<id>` has the change to `src/greet.ts` but no `.loopfab-build/disputes.md`, and the published outcome carries the file's text

#### Scenario: Only a disputes file

- **WHEN** a candidate adds only `.loopfab-build/disputes.md`
- **THEN** the build ends `no-changes`

#### Scenario: Oversized disputes file

- **WHEN** a candidate adds a 20 KiB `.loopfab-build/disputes.md`
- **THEN** the build ends `invalid-candidate`

### Requirement: Match whole folders in path rules

A path rule that ends in `/` SHALL match every path in that folder at any depth, including names that start with a dot, and a file or symbolic link at the folder's own path. Other path rules SHALL keep their meaning.

#### Scenario: Hidden file in a protected folder

- **GIVEN** the protected path `.agents/skills/`
- **WHEN** the candidate adds `.agents/skills/.x/SKILL.md`
- **THEN** the outcome is `gate-changed` naming that path and no check runs

#### Scenario: The folder becomes a link

- **GIVEN** the protected path `.agents/skills/`
- **WHEN** the candidate adds `.agents/skills` as a symbolic link
- **THEN** the outcome is `gate-changed` naming `.agents/skills` and no check runs

#### Scenario: Similar name

- **GIVEN** the protected path `.agents/skills/`
- **WHEN** a candidate that adds `.agents/skills-notes.md` passes its check
- **THEN** the outcome is `published`

### Requirement: Replace an earlier build

When the input names the commit it replaces, a passing build SHALL move `loopfab/build/<id>` from that commit to the new commit with a compare-and-swap update, keeping the fixed base as the new commit's only parent. A branch that no longer points at the named commit, or no longer exists, SHALL end as `branch-conflict` and stay unchanged.

#### Scenario: Earlier build replaced

- **GIVEN** `loopfab/build/<id>` points at an earlier build that is not the base
- **WHEN** a build that names that commit passes its check
- **THEN** the branch points at a new commit whose parent is the base

#### Scenario: Branch moved meanwhile

- **GIVEN** `loopfab/build/<id>` was moved after the build started
- **WHEN** the build passes its check
- **THEN** the outcome is `branch-conflict` and the branch is unchanged

### Requirement: Judge a candidate without its ignored additions

The station SHALL remove the additions ignored by the base's tracked ignore rules before it judges the candidate. A removed path SHALL NOT count as a protected input or as a changed dependency file, and the dependencies SHALL be fetched for the tree without it.

#### Scenario: Ignored addition under a protected path

- **GIVEN** a base that ignores `node_modules/` and `build.protected: ["**/package.json"]`
- **WHEN** a candidate stops ignoring `node_modules/`, adds `node_modules/a/package.json` and changes `src/a.ts`
- **THEN** the station checks and publishes the candidate without `node_modules/a/package.json`

#### Scenario: Ignored addition that matches a dependency key

- **GIVEN** a base that ignores `node_modules/`, `dependencies.changes: approve` and `key: ["**/package.json"]`
- **WHEN** a candidate adds `node_modules/a/package.json` to Git and changes no other key file
- **THEN** the outcome lists no changed dependency files, and the delta is the one for the base's key files

#### Scenario: Protected addition that is not ignored

- **GIVEN** a base that ignores `node_modules/` and `build.protected: ["**/package.json"]`
- **WHEN** a candidate adds `node_modules/a/package.json` and `packages/b/package.json`
- **THEN** the station reports `gate-changed` naming `packages/b/package.json` without running the check
