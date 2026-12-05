# Tasks

## 1. Station package and agent attempt

- [x] 1.1 Scaffold `@loopfab/build` with private `type:station` metadata, package instructions, and exports. Verify frozen workspace install and Nx dependency builds before station tests and typecheck.
- [x] 1.2 Implement the typed station operation and app-supplied VM-to-Agent factory. Seed a scoped read-only Git source at the fixed base, clone into the agent VM, run one turn, stop remaining guest processes, capture and export the candidate, and close the agent VM. Test that dirty host files are absent, quota and agent failure skip checks, and interruption cleans up.

## 2. Candidate intake and check

- [x] 2.1 Verify and import the single-ref bundle into scratch Git storage, validate exact parent and tree modes, reject protected input changes, and filter only new paths ignored by tracked base rules. Test using temporary Git repos: reject invalid ref, history, and modes; cover protected additions, deletions, edits and renames; ignore host and candidate exclude rules; and return no changes when filtering leaves the base tree.
- [x] 2.2 Clone the validated tree into a fresh offline, credential-free check VM and run the trusted check with a finite deadline and capped output. Test workspace isolation, failure, timeout, cancellation, and that check writes cannot change the selected publication tree.

## 3. Publication and integration

- [x] 3.1 Create the host-authored commit and publish by expected-absent ref update after a pass. Test exact tree, parent and identity, existing branch conflicts, no publication on quota or check failure, and preservation of the caller's checkout, index and unrelated refs. Verify temporary refs and files are removed on success and failure.
- [x] 3.2 Document and run an opt-in real-microVM station smoke using a dependency-free Git fixture, a deterministic Agent, and `node --test`. Verify the checked candidate becomes one local commit on pass, failure leaves the branch absent, and default tests need neither KVM nor network. Run strict OpenSpec validation and `pnpm check`.
