# Tasks · Evaluación del Lead

## Aether Execution

- Test command: `node --test "tests/lead-eval*.test.js"`
- Max agents: 12

### Task 1: Casos y resultados verificables del piloto y la reserva

**Aether:**
- Area: eval-cases
- Owns: `scripts/lead-eval/cases.js`, `scripts/lead-eval/fixtures.js`, `tests/lead-eval-cases.test.js`
- Depends on: none

### Task 2: Trazas y separación de actores

**Aether:**
- Area: eval-trace
- Owns: `scripts/lead-eval/trace.js`, `tests/lead-eval-trace.test.js`
- Depends on: none

### Task 3: Análisis histórico agregado y sensibilidad a umbrales

**Aether:**
- Area: eval-history
- Owns: `scripts/lead-eval/history*.js`, `tests/lead-eval-history.test.js`
- Depends on: none

### Task 4: Ejecución aislada, puntuación y comparación

**Aether:**
- Area: eval-runner
- Owns: `scripts/lead-eval.js`, `scripts/lead-eval/runner.js`, `scripts/lead-eval/grade.js`, `tests/lead-eval.test.js`, `specs/063-lead-eval/**`
- Depends on: Task 1 — Los casos proporcionan objetivos y criterios de evaluación.
- Depends on: Task 2 — La traza define el contrato de acciones.
- Depends on: Task 3 — Los comandos de análisis se documentan juntos.

### Task 5: Documentar el uso y comprobar las referencias

**Aether:**
- Area: eval-docs
- Owns: `docs/contributing.md`, `tests/aether-ext-docs.test.js`, `tests/docs-032.test.js`, `tests/docs-claims-rest.test.js`, `tests/docs-facts.test.js`, `tests/lanes-docs.test.js`, `tests/launcher.test.js`, `tests/no-router.test.js`, `tests/spend-docs.test.js`
- Depends on: Task 4 — Documentar el ejecutor validado.
