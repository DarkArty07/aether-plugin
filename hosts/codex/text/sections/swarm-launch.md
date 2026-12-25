## 3. Launch

In an autonomous run, `aether-plan compile` refuses a launch when the run is stopped or paused. Start nothing new and act as the `aether:autonomous-runs` skill says.

Launch the run with `aether_flow` `action: start`, `name: run`, and the compiled JSON as `args`, unchanged. The engine refuses it without the owner's approval receipt or an open run, and on a route with design without the approved design on record. It works in a process of its own: follow it with `action: wait` or `status`; `stop` cuts it and `resume` takes it up without repeating finished calls.

While it runs, do not edit the integration worktree and do not run `aether-wt` commands for this run, except `watch`, `deliver` and `decline`.

