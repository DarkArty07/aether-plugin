## 1. Prepare

- **The plan.** It is approved, every task has Aether fields, and `aether-plan check <tasks.md>` passes; read its warnings before launching.
- **The approval.** A swarm needs the owner's receipt or an open run: "Plans" in `using-aether`.
- **The integration worktree.** Create it with `git worktree add <path> -b <feature branch>`, never on `main`, apart from the main checkout. Commit the plan there and leave it clean: a merge refuses to start with uncommitted changes.
- **Lanes.** With `superdelegation` on, calls that are not the Lead's go to the harnesses the `harnesses` option enables, while their quota lasts; `aether-lane quota` shows it.

