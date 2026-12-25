# Examples

Copy a folder's `.loopfab/` into the root of your repository and commit it: loopfab reads settings from the run's base commit, not the worktree.

| Folder                 | Shows                                                                                                                                                                           |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`minimal/`](minimal/) | the three settings most repositories need: model, agent image and build check                                                                                                   |
| [`full/`](full/)       | every key of `.loopfab/config.yaml` with its flag, environment variable and default, a custom workflow with an approval gate, a review rule, two scorers, and a benchmark suite |

The spec stage (`loopfab spec` and the `feature` workflow) also needs an OpenSpec project: run `openspec init` in the repository and commit `openspec/`. Without one the run exits 2 before any VM starts.

The task in `full/.loopfab/benchmarks/` starts from placeholder commits; put your own commit IDs there, or leave the folder out.

The comments in [`full/.loopfab/config.yaml`](full/.loopfab/config.yaml) are the reference for each field. Replace the image digests with the one `images/agent-codex/build.sh` prints.
