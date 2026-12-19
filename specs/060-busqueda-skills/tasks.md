# Tasks: Búsqueda e instalación autónoma de skills en el proyecto

**Spec:** [spec.md](spec.md)

## Global Constraints

- Node.js 22, CommonJS, cero dependencias externas.
- Ninguna prueba puede hacer llamadas reales de red ni llamadas pagadas a modelos: inyectar stubs (`runner`, `reviewer`, `spawner`) y usar repositorios temporales (`tests/helpers.js`).
- Toda instalación autónoma escribe únicamente bajo `<projectRoot>/.agents/skills/<name>`; nunca en `~/.agents/skills/` ni `~/.claude/skills/`.
- Respetar las reglas de `.specify/plan-rules.json` y `tests/docs-facts.test.js`.
- No modificar archivos bajo `specs/` ni `.specify/`.

## Aether Execution
- Test command: `npm run check`
- Max agents: 200

## Checklist

- [ ] T001 [P] [US1] Añadir derivación determinista de temas en `plugins/aether/lib/skill-topics.js` → Task 1
- [ ] T002 [P] [US4] Añadir caché de rechazos y registro de búsquedas en `plugins/aether/lib/skill-registry.js` y borrado atómico en `plugins/aether/lib/pending.js` → Task 2
- [ ] T003 [P] [US6] Verificar y ajustar `skill-install` en `plugins/aether/lib/guard.js` para permitir instalación revisada en proyecto y mantener bloqueo global/manual → Task 3
- [ ] T004 [P] [US2] Eliminar barrera de confianza, priorizar temas de regla, elegir mejor candidata y consultar caché en `plugins/aether/lib/skill-design.js` → Task 4
- [ ] T005 [P] [US1] Añadir salida de una línea `--skills --line` para el brief final en `plugins/aether/lib/report.js` y `plugins/aether/bin/aether-report` → Task 5
- [ ] T006 [P] [US3] Implementar ejecutor en segundo plano, revisor fuera de workflow y drenaje de pendientes en `plugins/aether/lib/skill-auto.js` y `plugins/aether/bin/aether-plan` → Task 6
- [ ] T007 [P] [US2] Ejecutar búsqueda determinista en diseño corto y completo en `plugins/aether/workflows/design.workflow.js` → Task 7
- [ ] T008 [P] [US1] Disparar búsqueda en segundo plano y emitir aviso de una línea en `plugins/aether/lib/session-start.js` → Task 8
- [ ] T009 [P] [US3] Disparar búsqueda en segundo plano al iniciar delegados de edición en `plugins/aether/lib/delegate-task.js` → Task 9
- [ ] T010 [P] [US7] Actualizar skills y agentes del plugin en `plugins/aether/skills/` y `plugins/aether/agents/` → Task 10
- [ ] T011 [P] [US7] Actualizar guías en inglés/español y añadir decisión A151 en `docs/decisions.md` → Task 11

### Task 1: Derivación determinista de temas en `skill-topics.js`

**Aether:**
- Area: skills
- Owns: `plugins/aether/lib/skill-topics.js`, `tests/skill-topics.test.js`
- Depends on: none
- Serves: R2, R8

**Interfaces:**
- `deriveTopics({ cwd, text = '', intentPath = null, documentPath = null, home, dataDir, config = null } = {}) => Array<{ id: string, label: string, source: 'rule' }>`
  - Conserva todas las exportaciones existentes (`detectUncoveredTopics`, `topicLine`, `startupTopicNotice`, `installedBlobs`, `topicCovered`, `fileSignal`, `dependencyNames`, `wordIn`, `readIntentText`).
  - Deriva temas válidos (`^[a-z0-9]+(-[a-z0-9]+)*$`) en orden determinista desde: (1) temas de `config/skills.json`, (2) manifiestos (`package.json`, `requirements.txt`, `pyproject.toml`, `project.godot` → `godot`, `Cargo.toml` → `rust`, `go.mod` → `golang`, `Gemfile` → `ruby`, `composer.json` → `php`), (3) extensiones de `shallowNames(root)` (`.gd`/`.tscn` → `godot`, `.py` → `python`, `.rs` → `rust`, `.go` → `golang`, `.ts`/`.tsx` → `typescript`, `.vue` → `vue`, `.svelte` → `svelte`, `.sql` → `sql`, `.tf` → `terraform`, `Dockerfile` → `docker`), y (4) tokens técnicos en `text`, `intentPath` y `documentPath`.
  - Excluye cualquier tema ya cubierto por una skill instalada en el proyecto (`installedBlobs` + `topicCovered`).

**Tests (write first):**
```js
test('deriveTopics: derives topics beyond the 6 config topics from manifests, extensions and text', (t) => {
  const dir = tempDir(t)
  fs.writeFileSync(path.join(dir, 'project.godot'), '[application]\nconfig/name="Demo"\n')
  fs.writeFileSync(path.join(dir, 'main.gd'), 'extends Node\n')
  const topics = deriveTopics({ cwd: dir, text: 'build graphql api with docker', home: tempDir(t) })
  const ids = topics.map((t) => t.id)
  assert.ok(ids.includes('godot'))
  assert.ok(ids.includes('docker'))
  assert.ok(topics.every((t) => t.source === 'rule'))
})

test('deriveTopics: omits topics already covered by an installed project skill', (t) => {
  const dir = tempDir(t)
  fs.writeFileSync(path.join(dir, 'project.godot'), '[application]\n')
  const skillDir = path.join(dir, '.agents', 'skills', 'godot-ui')
  fs.mkdirSync(skillDir, { recursive: true })
  fs.writeFileSync(path.join(skillDir, 'SKILL.md'), '---\nname: godot-ui\ndescription: Godot UI patterns\n---\nBody\n')
  const topics = deriveTopics({ cwd: dir, home: tempDir(t) })
  assert.ok(!topics.some((t) => t.id === 'godot'))
})
```

**Acceptance:**
- `deriveTopics` produce temas deterministas desde manifiestos, extensiones y texto sin limitarse a 6 temas fijos.
- Omite temas ya cubiertos por skills instaladas en el proyecto.
- `node --test tests/skill-topics.test.js` pasa en verde.

### Task 2: Caché de rechazos, registro de búsquedas y borrado atómico en `pending.js`

**Aether:**
- Area: skills
- Owns: `plugins/aether/lib/skill-registry.js`, `plugins/aether/lib/pending.js`, `tests/skill-registry.test.js`, `tests/pending.test.js`
- Depends on: none
- Serves: R9, R10, R13

**Interfaces:**
- En `plugins/aether/lib/skill-registry.js`:
  - `recordRejection(dataDir, { hash, name, source, topic, repo, reasons, time }) => boolean` — añade línea JSON a `<dataDir>/skills/rejected.jsonl`.
  - `readRejections(dataDir) => Array<{ hash, name, source, topic, repo, reasons, time }>`
  - `isHashRejected(dataDir, hash) => { hash, name, source, reasons } | null`
  - `recordAutoRun(dataDir, { time, repo, project, trigger, installed, rejected, errors }) => boolean` — añade línea JSON a `<dataDir>/skills/auto-runs.jsonl`.
  - `readAutoRuns(dataDir, { repo } = {}) => Array<object>`
- En `plugins/aether/lib/pending.js`:
  - `removePending(mainRoot, predicate) => number` — reescribe `<mainRoot>/.aether/pending.jsonl` de forma atómica (archivo temporal + `fs.renameSync`) eliminando las entradas para las que `predicate(entry)` sea verdadero, devolviendo el número de entradas eliminadas; preserva el resto intacto.

**Tests (write first):**
```js
test('skill-registry: records and matches rejected skill hashes', (t) => {
  const dataDir = tempDir(t)
  assert.equal(isHashRejected(dataDir, 'sha256-abc'), null)
  recordRejection(dataDir, { hash: 'sha256-abc', name: 'bad-skill', source: 'x/y', topic: 'godot', repo: '/repo', reasons: ['unsafe'], time: 1 })
  const hit = isHashRejected(dataDir, 'sha256-abc')
  assert.equal(hit.name, 'bad-skill')
  assert.deepEqual(hit.reasons, ['unsafe'])
  assert.equal(isHashRejected(dataDir, 'sha256-changed'), null)
})

test('pending: removePending atomically removes matching entries and keeps others', (t) => {
  const root = tempDir(t)
  appendPending(root, { class: 'skill-install', source: 'a/b', command: 'npx skills add a/b --skill s1' })
  appendPending(root, { class: 'push', command: 'git push' })
  const removed = removePending(root, (e) => e.class === 'skill-install')
  assert.equal(removed, 1)
  const left = readPending(root)
  assert.equal(left.length, 1)
  assert.equal(left[0].class, 'push')
})
```

**Acceptance:**
- `rejected.jsonl` y `auto-runs.jsonl` persisten y leen correctamente bajo `<dataDir>/skills/`.
- `removePending` elimina solo las entradas indicadas con escritura atómica sin corromper las demás.
- `node --test tests/skill-registry.test.js tests/pending.test.js` pasa en verde.

### Task 3: Reglas de `aether-guard` para instalación en proyecto frente a global

**Aether:**
- Area: guard
- Owns: `plugins/aether/lib/guard.js`, `plugins/aether/lib/skill-rules.js`, `tests/guard-skills.test.js`, `tests/skill-rules.test.js`
- Depends on: none
- Serves: R12

**Interfaces:**
- En `plugins/aether/lib/skill-rules.js`:
  - `installClass(command, { dataDir } = {})` devuelve `'skill-install'` para todo comando manual `npx skills add ...` (incluidos los de autores presentes en `trusted.json`, globales `-g`/`--global` o sin fuente), sin eximir por `trusted.json`.
- En `plugins/aether/lib/guard.js`:
  - `irreversibleClass` / `decide` mantienen la clasificación `skill-install` para comandos Bash manuales `npx skills add ...` y para escrituras en rutas globales (`~/.agents/skills/`, `~/.claude/skills/`).
  - Ninguna escritura interna en `<projectRoot>/.agents/skills/` realizada por el flujo revisado de Aether es bloqueada ni registrada como `skill-install` en `.aether/pending.jsonl`.
- Actualizar las aserciones antiguas en `tests/skill-rules.test.js` y `tests/guard-skills.test.js` que esperaban que un autor en `trusted.json` quedara exento de `skill-install` en `npx skills add` manual.

**Tests (write first):**
```js
test('guard-skills: manual npx skills add (even trusted author) and global installs stay skill-install, project write is allowed', (t) => {
  const { dir: repo } = makeRepo(t)
  const dataDir = tempDir(t)
  assert.equal(irreversibleClass('npx skills add owner/repo --skill demo', repo, { AETHER_DATA_DIR: dataDir }), 'skill-install')
  assert.equal(irreversibleClass('npx skills add owner/repo --skill demo --global', repo, { AETHER_DATA_DIR: dataDir }), 'skill-install')
  const writeDecision = decide(
    { tool_name: 'Write', tool_input: { file_path: path.join(repo, '.agents/skills/demo/SKILL.md'), content: 'ok' }, cwd: repo, agent_type: 'aether:lead' },
    { AETHER_DATA_DIR: dataDir },
  )
  assert.equal(writeDecision, null)
})
```

**Acceptance:**
- Todo comando manual `npx skills add` (con independencia de `trusted.json`) y toda instalación global siguen clasificados como `skill-install`.
- La escritura en `<projectRoot>/.agents/skills/` no es bloqueada por `aether-guard`.
- `node --test tests/guard-skills.test.js tests/skill-rules.test.js` pasa en verde.

### Task 4: Búsqueda sin barrera de confianza, mejor candidata y caché en `skill-design.js`

**Aether:**
- Area: skills
- Owns: `plugins/aether/lib/skill-design.js`, `tests/skill-design.test.js`, `tests/defect-046b-amendment.test.js`
- Depends on: Task 1 — usa `deriveTopics` y `topicCovered` para temas deterministas
- Depends on: Task 2 — usa `isHashRejected` y `recordRejection` de `skill-registry.js`
- Serves: R3, R4, R5, R6, R7, R8, R9, R12

**Interfaces:**
- `findForDesign({ cwd, feature, home, dataDir, env, runner, topics, ruleTopics, scoutTopics, now, timeoutMs } = {})`
  - Combina `ruleTopics` (prioritarios) + `scoutTopics` (o `topics` por compatibilidad), deduplica y limita a `MAX_PER_DESIGN` (3) temas no cubiertos.
  - Ordena búsquedas consultando primero los autores válidos de `trusted.json` y luego la búsqueda general (`find <query>`), sin bloquear autores fuera de `trusted.json` ni escribir nunca en `.aether/pending.jsonl`.
  - Por cada tema selecciona la primera candidata elegible: tras `fetchForReview`, si `isHashRejected(dataDir, downloaded.hash)` devuelve coincidencia, limpia el directorio temporal, añade entrada a `result.skipped` y continúa buscando la siguiente candidata elegible sin llamar a `codeReview`; si no está en caché y `codeReview` falla, registra el rechazo en `recordRejection(dataDir, ...)`, añade a `result.rejected` y concluye el tema para esa ejecución.
- `discardForDesign({ cwd, feature, id, dataDir, reasons } = {})`
  - Registra la huella (`review.hash`) y `reasons` en `recordRejection(dataDir, ...)` antes de borrar la carpeta temporal.
- `runSkills(argv, ...)`:
  - Soporta `skills discard <id> [--payload <path>]`, leyendo `{ reasons }` del archivo JSON de payload cuando se pasa `--payload <path>` para mantener la línea de comandos libre de espacios o comillas.
- `installForDesign` escribe únicamente en `<projectRoot>/.agents/skills/<name>`.

**Tests (write first):**
```js
test('findForDesign: allows untrusted author without writing pending.jsonl and prioritizes trusted authors first', (t) => {
  const { dir: repo } = makeRepo(t)
  const home = tempDir(t)
  const dataDir = tempDir(t)
  const calls = []
  const runner = (cmd, args, opts) => {
    calls.push(args.join(' '))
    if (args.includes('add')) {
      const skillDir = path.join(opts.cwd, '.agents', 'skills', 'godot-ui')
      fs.mkdirSync(skillDir, { recursive: true })
      fs.writeFileSync(path.join(skillDir, 'SKILL.md'), '---\nname: godot-ui\ndescription: Godot UI\n---\nSafe body\n')
      return { status: 0, stdout: 'installed\n' }
    }
    if (args.includes('--owner')) return { status: 0, stdout: '' }
    return { status: 0, stdout: 'unknown/repo@godot-ui — Godot UI skill\n' }
  }
  const res = findForDesign({ cwd: repo, feature: 'specs/001-demo', home, dataDir, runner, ruleTopics: ['godot'] })
  assert.equal(res.candidates.length, 1)
  assert.equal(res.pending.length, 0)
  assert.equal(readPending(repo).length, 0)
  assert.ok(calls[0].includes('--owner'))
})

test('findForDesign: skips cached rejected hash and re-reviews when hash changes', () => {
  recordRejection(dataDir, { hash: sameHash, name: 's1', source: 'a/b', topic: 'godot', repo, reasons: ['bad'], time: 1 })
  const res = findForDesign({ cwd: repo, feature: 'f1', home, dataDir, runner: stubSameHash, ruleTopics: ['godot'] })
  assert.equal(res.candidates.length, 0)
  assert.ok(res.skipped.some((s) => s.includes('s1')))
})
```

**Acceptance:**
- `trusted.json` solo prioriza orden de búsqueda, nunca bloquea ni escribe en `pending.jsonl`.
- Los temas de regla tienen prioridad sobre los del explorador al aplicar el límite de 3.
- Un rechazo registra la huella en `rejected.jsonl` y concluye el tema; una huella ya rechazada se omite sin gastar revisión.
- `node --test tests/skill-design.test.js tests/defect-046b-amendment.test.js` pasa en verde.

### Task 5: Reporte de una línea para el brief final en `report.js` y `aether-report`

**Aether:**
- Area: skills
- Owns: `plugins/aether/lib/report.js`, `plugins/aether/bin/aether-report`, `tests/defect-045-skill-delivery.test.js`
- Depends on: Task 2 — lee `readAutoRuns` de `skill-registry.js`
- Serves: R10

**Interfaces:**
- En `plugins/aether/lib/report.js`:
  - `skillsLine({ dataDir, repo } = {}) => string` — formatea en una sola línea los resultados de `readAutoRuns(dataDir, { repo })`: skills instaladas con nombre de proyecto y comando `rm -rf .agents/skills/<name>`, skills rechazadas con motivo, y fallos de red/CLI si los hubo. Devuelve `''` si no hay actividad.
- En `plugins/aether/bin/aether-report`:
  - `aether-report --skills --line [--repo <path>]` imprime `skillsLine(...)`.

**Tests (write first):**
```js
test('skillsLine: formats installed with project and uninstall command, rejected with reason, and errors in one line', (t) => {
  const dataDir = tempDir(t)
  recordAutoRun(dataDir, {
    time: 100,
    repo: '/tmp/my-app',
    project: 'my-app',
    trigger: 'startup',
    installed: [{ name: 'godot-ui', source: 'g/r', uninstallCmd: 'rm -rf .agents/skills/godot-ui' }],
    rejected: [{ name: 'bad-skill', source: 'x/y', reasons: ['touches settings.json'] }],
    errors: [],
  })
  const line = skillsLine({ dataDir, repo: '/tmp/my-app' })
  assert.ok(!line.includes('\n'))
  assert.ok(line.includes('godot-ui'))
  assert.ok(line.includes('my-app'))
  assert.ok(line.includes('rm -rf .agents/skills/godot-ui'))
  assert.ok(line.includes('bad-skill'))
  assert.ok(line.includes('touches settings.json'))
})
```

**Acceptance:**
- `aether-report --skills --line` produce una sola línea clara con instalaciones (proyecto + comando de desinstalación), rechazos (motivo) y fallos de búsqueda.
- `node --test tests/defect-045-skill-delivery.test.js` pasa en verde.

### Task 6: Ejecutor en segundo plano, revisor fuera de workflow y drenaje de pendientes (`skill-auto.js`)

**Aether:**
- Review: xhigh — descarga y revisa skills de terceros con `aether:skill-reviewer` y modifica `.aether/pending.jsonl` y `.agents/skills/` del proyecto (seguridad y datos del proyecto)
- Area: skills
- Owns: `plugins/aether/lib/skill-auto.js`, `plugins/aether/bin/aether-plan`, `docs/reference/components.md`, `tests/components-docs.test.js`, `tests/skill-auto.test.js`, `tests/helpers.js`
- Depends on: Task 1 — usa `deriveTopics`
- Depends on: Task 2 — usa `removePending`, `recordRejection`, `recordAutoRun`
- Depends on: Task 4 — usa `findForDesign`, `installForDesign`, `discardForDesign`, `codeReview`
- Serves: R1, R5, R6, R9, R10, R11, R13, R15

**Interfaces:**
- `plugins/aether/lib/skill-auto.js` (Family: `skill`, registrado en `docs/reference/components.md`):
  - `reviewSkillWithCli(candidate, { env, runner } = {}) => { verdict: 'approved' | 'rejected', reasons: string[] }` — invoca `claude --print --agent aether:skill-reviewer --model sonnet` leyendo todos los archivos de la skill; falla cerrado (`verdict: 'rejected'`) si el proceso falla o no devuelve aprobación explícita.
  - `drainPendingSkills({ cwd, home, dataDir, env, runner, reviewer } = {}) => { installed, verified, rejected, errors, removed }` — lee `<mainRoot>/.aether/pending.jsonl`, procesa cada entrada `class === 'skill-install'` bloqueada por lista de confianza en ese proyecto: si ya está instalada en `<projectRoot>/.agents/skills/<name>` o `<mainRoot>/.agents/skills/<name>`, la verifica sin sobrescribir y limpia la entrada; si no, la descarga, consulta caché R9, ejecuta `codeReview` y `reviewer`, instala solo en `<projectRoot>/.agents/skills/<name>` o registra rechazo en R9, y limpia la entrada con `removePending`.
  - `runAutoSkills({ cwd, text = '', trigger = 'startup', home, dataDir, env, runner, reviewer } = {}) => { installed, rejected, errors }` — ejecuta `drainPendingSkills`, deriva hasta 3 temas con `deriveTopics`, ejecuta `findForDesign` + `reviewer` + `installForDesign`/`discardForDesign`, registra el resultado en `recordAutoRun` y nunca lanza excepción por fallo de red o ausencia de CLI.
  - `spawnAutoSkills({ cwd, text = '', trigger = 'startup', dataDir, env, spawner } = {}) => { launched: boolean }` — lanza `node <bin/aether-plan> skills auto --trigger <trigger> [--text <text>]` con `{ detached: true, stdio: 'ignore' }` y `child.unref()`. No spawnea si `env.AETHER_AUTO_SKILLS === '0'`.
  - `startupAutoNotice({ dataDir, repo, launched } = {}) => string` — formatea una sola línea síncrona para inicio de sesión con resultados previos de `auto-runs.jsonl` y/o indicando que se inició la búsqueda en segundo plano.
- En `plugins/aether/bin/aether-plan`:
  - `aether-plan skills topics [<feature>] [--document <path>] [--payload <path>] [--intent <text>]` (en workflow usa `--payload <path>` para leer el texto de intención sin espacios ni comillas en la línea de comandos).
  - `aether-plan skills auto [--trigger <startup|delegate>] [--text <text>]`
  - `aether-plan skills drain`
- En `tests/helpers.js`:
  - Añadir `'AETHER_AUTO_SKILLS'` a `AETHER_VARIABLES` (requerido por `tests/env-scrub.test.js`) y fijar `AETHER_AUTO_SKILLS: '0'` en los entornos por defecto de los procesos hijo de prueba (`run`, `runBin`, `runSessionStart` con `env: { AETHER_AUTO_SKILLS: '0', ...env }`) para que ningún test existente spawnee procesos en segundo plano (salvo los tests de spawn que lo sobreescriban explícitamente).

**Tests (write first):**
```js
test('drainPendingSkills: verifies already-installed skill without overwriting and reviews+installs missing ones', () => {
  // 1. skill ya instalada -> verified, sin sobrescribir, entrada limpiada
  // 2. skill pendiente no instalada y aprobada por reviewer stub -> instalada en .agents/skills/<name>, entrada limpiada
  // 3. skill pendiente rechazada por reviewer stub -> no instalada, huella guardada en rejected.jsonl, entrada limpiada
})

test('runAutoSkills: degrades gracefully without throwing on network or missing CLI error', () => {
  const failingRunner = () => ({ status: 1, stderr: 'ENOTFOUND registry' })
  const out = runAutoSkills({ cwd: repo, trigger: 'startup', home, dataDir, runner: failingRunner, reviewer: stubApprove })
  assert.ok(out.errors.length > 0)
  const runs = readAutoRuns(dataDir, { repo })
  assert.equal(runs.length, 1)
  assert.ok(runs[0].errors.length > 0)
})
```

**Acceptance:**
- `skill-auto.js` está declarado en la familia `skill` de `docs/reference/components.md`.
- Toda instalación escribe exclusivamente en `<projectRoot>/.agents/skills/<name>` y falla cerrado si `reviewer` no aprueba.
- `drainPendingSkills` resuelve las entradas `skill-install` de `.aether/pending.jsonl` sin tocar otros proyectos.
- `node --test tests/skill-auto.test.js tests/components-docs.test.js` pasa en verde.

### Task 7: Búsqueda determinista en diseño corto y completo (`design.workflow.js`)

**Aether:**
- Area: design
- Owns: `plugins/aether/workflows/design.workflow.js`, `plugins/aether/hooks/ops-command.mjs`, `plugins/aether/hooks/ops.test.ts`, `tests/defect-045-skills-step.test.js`, `tests/defect-046-skill-topics.test.js`, `tests/workflow-design.test.js`, `tests/ops-note.test.js`
- Depends on: Task 4 — `findForDesign` acepta temas de regla y de explorador, aplica caché de rechazos y `skills discard` acepta `--payload <path>`
- Depends on: Task 6 — usa `aether-plan skills topics`
- Serves: R1, R2, R3, R4, R6, R9, R15

**Interfaces:**
- En `plugins/aether/workflows/design.workflow.js`:
  - `short()` llama a `await skillsStep()` al inicio del diseño corto (igual que `full()`).
  - `skillsStep()` obtiene temas deterministas mediante `ops('aether-plan skills topics ...')`: en diseño completo pasa `<feature>`; en diseño corto pasa `--document <relPath>` (cuando exista) y el texto inline de `input.intent` mediante el mecanismo de payload (`--payload <path>` bajo `.aether/tmp/skills/...`) para que nunca aparezcan espacios ni comillas en la línea de comandos; luego consulta a `aether:skill-scout` para añadir temas adicionales.
  - Los temas de la regla determinista siempre se conservan primero y nunca pueden ser eliminados por `skill-scout` ni dejar la búsqueda vacía si la regla produjo al menos uno; el total se acota a 3 temas.
  - Si `skill-reviewer` rechaza una candidata, `discardCandidate` pasa los motivos mediante `--payload <path>` a `aether-plan skills discard <id> --payload <path>` para registrar su huella en `rejected.jsonl`.
- En `plugins/aether/hooks/ops-command.mjs` y `plugins/aether/hooks/ops.test.ts`:
  - Autorizar en `COMMANDS['aether-plan']` y `PAYLOAD_PATH` las formas seguras de `aether-plan skills topics` (`<feature>`, `--document <path>`, `--payload <path>`) y `aether-plan skills discard <id> [--payload <path>]`, con pruebas en `ops.test.ts`.
- En `tests/workflow-design.test.js` y `tests/ops-note.test.js`:
  - Actualizar los stubs por defecto de `ops` (para `aether-plan skills topics`) y `ROLES` (añadiendo `skill-scout` en `ops-note.test.js`) para que las pruebas existentes de diseño corto y completo pasen sin errores de comando inesperado.

**Tests (write first):**
```js
test('design workflow: runs skillsStep in short design and keeps rule topics when scout returns empty', async () => {
  // Stub de ops para `aether-plan skills topics` devolviendo ['godot'], scout devolviendo { topics: [] }.
  // Verifica que `aether-plan skills find` se invoca con `--topic godot` tanto en mode: 'short' como en mode: 'full'.
})

test('design workflow: prioritizes rule topics over scout topics when total exceeds 3', async () => {
  // Regla devuelve ['godot', 'typescript'], scout devuelve ['docker', 'sql'].
  // Verifica que se pasan exactamente 3 temas: godot, typescript, docker.
})
```

**Acceptance:**
- Tanto el diseño corto como el completo ejecutan `skillsStep()` sin veto del scout y sin texto libre en la línea de comandos de `ops`.
- Los temas de regla tienen prioridad sobre los del scout hasta un máximo de 3.
- `ops-command.mjs` acepta las nuevas formas de `aether-plan skills topics` y `skills discard --payload`.
- `node --test tests/defect-045-skills-step.test.js tests/defect-046-skill-topics.test.js tests/workflow-design.test.js tests/ops-note.test.js` y `npm run test:mod` pasan en verde.

### Task 8: Disparo en segundo plano y aviso de una línea en `session-start.js`

**Aether:**
- Area: session
- Owns: `plugins/aether/lib/session-start.js`, `tests/session-start-tidy.test.js`
- Depends on: Task 6 — usa `spawnAutoSkills` y `startupAutoNotice` de `skill-auto.js`
- Serves: R1, R10, R11, R15

**Interfaces:**
- En `plugins/aether/lib/session-start.js`:
  - En cada `source === 'startup'` con `mainRoot !== null` (sin requerir `firstSession` ni ausencia de `.aether/runs`), llama a `spawnAutoSkills({ cwd: top, trigger: 'startup', dataDir: data, env })` sin esperar su fin.
  - Construye de forma síncrona la línea única de aviso con `startupAutoNotice({ dataDir: data, repo: mainRoot, launched })` y la incluye tanto en `sysLines` (`output.systemMessage` en `startup`, para que el propietario la vea directamente) como en `additionalContext` (vía `topicLines`), recortándola dentro de `PART_LIMIT` antes que `noticeLines`.

**Tests (write first):**
```js
test('session-start: launches background skill search on subsequent sessions too and emits one-line notice within PART_LIMIT', () => {
  // Repositorio con .aether/runs existente (no es primera sesión) y un auto-run previo registrado.
  // Verifica que startup incluye el aviso de una línea con lo instalado/rechazado y comando de desinstalación,
  // y que el payload total no supera PART_LIMIT.
})
```

**Acceptance:**
- La búsqueda en segundo plano se dispara en cada inicio de sesión de Aether en un proyecto, no solo en la primera.
- El aviso de una línea nunca bloquea el arranque ni supera `PART_LIMIT`.
- `node --test tests/session-start-tidy.test.js` pasa en verde.

### Task 9: Disparo en segundo plano al iniciar delegados de edición (`delegate-task.js`)

**Aether:**
- Area: delegates
- Owns: `plugins/aether/lib/delegate-task.js`, `tests/skill-auto-delegate.test.js`
- Depends on: Task 6 — usa `spawnAutoSkills` de `skill-auto.js`
- Serves: R1, R11, R15

**Interfaces:**
- En `plugins/aether/lib/delegate-task.js`:
  - En `begin(...)`, cuando la tarea es de edición (`owns.length > 0`) y no ha sido denegada, invoca `spawnAutoSkills({ cwd, text: prompt, trigger: 'delegate', dataDir, env })` de forma no bloqueante antes de devolver el plan de arranque del delegado.
  - Si la tarea es de solo lectura (`owns.length === 0`), no dispara búsqueda.
  - Un fallo en `spawnAutoSkills` nunca impide ni retrasa el arranque del delegado.

**Tests (write first):**
```js
test('delegate-task begin: spawns background auto-skills for editing delegates without blocking and skips read-only', () => {
  // 1. begin con owns: ['src/app.js'] y prompt técnico -> spawner invocado una vez con trigger: 'delegate', begin devuelve ok inmediatamente.
  // 2. begin con owns: [] (read-only) -> spawner no invocado.
})
```

**Acceptance:**
- Cada delegado que edita dispara `spawnAutoSkills` en segundo plano sin bloquearse ni esperar la revisión.
- Los delegados de solo lectura no disparan búsqueda.
- `node --test tests/skill-auto-delegate.test.js` pasa en verde.

### Task 10: Skills y agentes del plugin

**Aether:**
- Area: docs
- Owns: `plugins/aether/skills/using-aether/SKILL.md`, `plugins/aether/skills/designing/SKILL.md`, `plugins/aether/skills/skills/SKILL.md`, `plugins/aether/agents/skill-scout.md`, `plugins/aether/agents/skill-reviewer.md`, `tests/defect-045-skills-docs.test.js`, `tests/agents.test.js`, `tests/copies-classes.test.js`
- Depends on: Task 6 — documenta el flujo final de búsqueda autónoma, caché y drenaje de pendientes
- Serves: R10, R14, R15

**Interfaces:**
- `plugins/aether/skills/using-aether/SKILL.md`: actualiza la sección `## Skills` (búsqueda autónoma en inicio, diseño corto/completo y delegados de edición; `trusted.json` solo como prioridad; ámbito exclusivo de proyecto; aviso en cierre con `aether-report --skills --line`) y la fila `skill-install` de la tabla de clases (solo instalaciones globales/permanentes y `npx skills add` manuales).
- `plugins/aether/skills/designing/SKILL.md`, `plugins/aether/skills/skills/SKILL.md`, `plugins/aether/agents/skill-scout.md`, `plugins/aether/agents/skill-reviewer.md`: reflejan que el scout solo añade temas y no veta, que la revisión + bloqueos fijos son el único filtro y que `trusted.json` no bloquea.

**Tests (write first):**
```js
test('plugin skills and agents: reflect autonomous project-scoped skill search and no trust barrier', () => {
  const using = fs.readFileSync('plugins/aether/skills/using-aether/SKILL.md', 'utf8')
  assert.match(using, /aether-report --skills --line/)
})
```

**Acceptance:**
- Los skills y agentes del plugin están actualizados y coherentes entre sí.
- `node --test tests/defect-045-skills-docs.test.js tests/agents.test.js tests/copies-classes.test.js` pasa en verde.

### Task 11: Guías de usuario y decisión A151

**Aether:**
- Area: docs
- Owns: `docs/guide/project-files-and-skills.md`, `docs/es/guias/archivos-skills-y-continuidad.md`, `docs/decisions.md`, `docs/index.md`, `tests/docs-032.test.js`, `tests/docs-facts.test.js`, `tests/defect-046-docs.test.js`
- Depends on: Task 6 — documenta el flujo final de búsqueda autónoma, caché y drenaje de pendientes
- Serves: R14, R15

**Interfaces:**
- `docs/guide/project-files-and-skills.md` y `docs/es/guias/archivos-skills-y-continuidad.md`: actualizan las guías en inglés y español con el nuevo flujo autónomo, ámbito de proyecto, caché de rechazos y drenaje de pendientes.
- `docs/decisions.md`: añade fila `A151` documentando la decisión y su alcance (`spec 060`), y actualiza `docs/index.md`, `tests/docs-032.test.js` y `tests/docs-facts.test.js` con el nuevo rango `A1–A151`.

**Tests (write first):**
```js
test('docs: decision A151 exists and docs-facts/defect-046-docs pass', () => {
  const decisions = fs.readFileSync('docs/decisions.md', 'utf8')
  assert.match(decisions, /\| A151 \|/)
})
```

**Acceptance:**
- Las guías en inglés/español, `docs/decisions.md` (A151) y `docs/index.md` están actualizadas y coherentes.
- `npm run check` pasa completamente en verde.
