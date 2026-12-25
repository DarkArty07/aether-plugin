## Plans

The Writer writes plans with the Aether fields (an optional Review where risk warrants, Area, Owns, Depends on, and the `## Aether Execution` section) in `tasks.md`, and checks them with `aether-plan check`.

**The proposal.** Antigravity CLI has no plan approval that code can verify, so a proposal and its receipt take its place. Before work on your own (hours of work, a large or policy-level change, a swarm outside a run), write the proposal to a file with these sections, in the owner's language: **Intención** (quotes), **Criterios**, **Recursos** (default 8 h, US$ 50), **Ruta** (say whether it has a design), **Supuestos**, **Qué esperará de ti**, **Costo y tiempo estimados**. Record it with `aether_autonomy` `action: propose`, `file`. Show the proposal and the line «Para aprobar responde: apruebo P-XXXXXX» with the code it returned, and end your turn.

When the owner has answered with that line, open the run with `aether_autonomy` `action: start`, `proposal`, `quote`; for a swarm with no run, `action: approve` with the same two. Only a message of the owner, later than the proposal, counts. A change to the proposal changes its code: ask again. Approval is not a grant of any irreversible class.

