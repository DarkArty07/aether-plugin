# Plan: Aether 2.0 en un monorepo

[Especificación](spec.md) · [Tareas](tasks.md#checklist) · [Evidencia por anfitrión](../../docs/guide/hosts.md#evidence-matrix)

**Plan implementado.** La sección 2 conserva el diagnóstico de los repositorios anteriores. La sección 9 vincula las siete fases con sus commits. La validación en vivo se registra por separado.

## 1. Resumen

El método vive una sola vez, en `plugins/aether/`, que se queda donde está y sigue siendo el plugin de Claude. Codex y `agy` dejan de ser repositorios que copian y reescriben: pasan a ser **adaptadores delgados** en `hosts/`. Un ensamblador combina núcleo y adaptador en un artefacto instalable en `dist/`. Los dos anfitriones sin herramienta Workflow ejecutan **los mismos** `design.workflow.js` y `run.workflow.js` en un motor pequeño de Node.

```
plugins/aether/        núcleo canónico + adaptador Claude (no se mueve)
  lib/host/            NUEVO: puerto de anfitrión; claude.js por defecto
plugins/aether-ext/    sin cambios
hosts/core.json        NUEVO: qué archivos de plugins/aether son núcleo
hosts/shared/flow/     NUEVO: motor de workflows para Codex y agy
hosts/agy/             NUEVO: solo adaptador agy
hosts/codex/           NUEVO: solo adaptador Codex
scripts/assemble.js    NUEVO: arma dist/<anfitrión>/
tests/host-*.test.js   NUEVO: contratos de capa 1 (planos: npm test solo mira tests/*.test.js)
tests/hosts/           NUEVO: arnés, CLIs falsas y muestras
dist/                  ignorado por git
```

**Por qué no mover el núcleo a `core/`:** unas 500 pruebas y el marketplace apuntan a `plugins/aether/`. Claude instala solo la carpeta del plugin, así que un `core/` externo obligaría a construir también el plugin de Claude. Moverlo arriesga lo que funciona sin dar ninguna garantía extra.

## 2. Diagnóstico previo a la integración

Leído el 24 de diciembre de 2026. Base: `aether-plugin` 1.1.3 (`69bfede`), `npm test` 6401 de 6401 en verde. `aether-agy` `67bc838`. `aether-codex` `7d189a8`, con cambios sin commit (14 archivos rastreados y otros sin rastrear). CLIs instaladas: claude 2.1.358, codex 0.180.0, agy 1.6.4.

**Confirmado en el código de `aether-agy`:**

| Id | Fallo | Evidencia |
|---|---|---|
| D1 | Deriva del núcleo | De `lib/`: 89 archivos iguales, 54 distintos, 7 ausentes. `using-aether` tiene 72 líneas contra 231 |
| D2 | Superdelegación del swarm muerta | `workflows/run.py:439-441` escribe en `calls/<id>/`; `lib/lane-calls.js:150` y `:318` leen `lanes/<id>/`; `run.py:433-437` cuenta antes de arrancar |
| D3 | `design.md` rechazado | `workflows/design.py:158` omite `design.md`; `lib/plan-design.js:13` lo incluye |
| D4 | Revisión final repetida | `plan-compile.js` no emite `planTasks`; `run.py:783` revisa aun con `review: false` |
| D5 | Corrida autónoma bloqueada | `lib/autonomy.js:674-676` exige `exit_plan_mode`, que §4 prueba ausente bajo `--agent` |
| D6 | Delegado sobre el repo principal | `lib/mcp-tools.js`: `edits` sale solo de `args.owns`; lanza `agy -p` sin `--agent` y con `--dangerously-skip-permissions` |
| D7 | Escalera colapsada | `run.py:105-110` reduce 7 peldaños a `flash`, `inherit`, `pro` |

**Codex:**

| Id | Fallo | Estado de la comprobación |
|---|---|---|
| C1 | Aprobar el plan nativo puede saltarse el diseño | Reportado; no reproducido |
| C2 | No hay diseño breve con Judge | Confirmado: `lib/design.js` no tiene modo breve |
| C3 | Al límite aconseja revisar el alcance, no delegar | Confirmado: `lib/continuity.js:60-61` |
| C4 | Escalera de 3 esfuerzos | Confirmado: `lib/swarm.js:18` |
| C5 | La aprobación de la corrida depende del diario del Lead | Confirmado en `skills/aether/SKILL.md` (el diario «no acredita consentimiento» y aun así abre el trabajo) |
| C6 | Falsos positivos al leer | Reportado (6 consultas); no reproducido. El árbol sin commit reescribe `lib/private-paths.js` |

El núcleo de Claude que Codex trae está fijado en 1.1.3 y lleva tres parches por sustitución de texto (`scripts/import-core.js`: `common.js`, `wt-gate.js`, `git.js`).

**Ventaja que ya existe:** `plugins/aether/lib/voice.js` ya lee los mensajes del dueño en transcripts de Claude, `agy` y Codex (`ownerMessages`, `findTranscript`). El recibo de aprobación reutiliza eso.

## 3. Frontera entre núcleo y adaptador

| | Núcleo (una sola copia) | Adaptador (por anfitrión) |
|---|---|---|
| Política | escalera, presupuesto, STUCK, rutas de diseño, clases irreversibles, aprobación, documentos admitidos, rutas de los archivos de una corrida | nada |
| Código | `lib/`, `bin/`, `workflows/`, `hooks/ops-command.mjs` | `lib/host/<anfitrión>.js`, traductor de hooks, servidor MCP, trabajador de la CLI, lanzador, instalador |
| Textos | skills, roles, plantillas | secciones sustituidas y mapa de términos |
| Datos | `config/*.json` comunes | tabla peldaño → modelo y esfuerzo, manifiesto |

### Puerto de anfitrión

```js
// plugins/aether/lib/host/index.js: elige por host.json del artefacto; sin él, claude.
module.exports = {
  id, productName, nativePlanApproval,          // 'claude', 'Claude Code', true
  dataDir(env), sessionId(env, hookInput),
  transcriptHarness,                             // 'claude' | 'agy' | 'codex' (lib/voice.js)
  protectedPaths(),                              // configuración que ningún agente escribe
  hookInput(raw), hookOutput(decision),
  runShell(command, options),                    // Codex lo usa para su sandbox
  gitOptions(), normalizeTapPath(dir, location), // sustituyen los 3 parches de Codex
  externalHarnesses()                            // todos menos el propio
}
```

El [adaptador de Claude](../../plugins/aether/lib/harness/claude.js) pasó de la implementación anterior de agy al núcleo. Con `superdelegation` activo, agy y Codex pueden usarlo como carril externo.

El puerto de Claude devuelve exactamente la conducta actual. Los bins nunca preguntan «¿soy agy?»; preguntan al puerto.

## 4. Ensamblado y validación anti-deriva

`hosts/core.json` lista lo que es núcleo (`lib/**`, `bin/**`, `config/**`, `workflows/**`, `agents/**`, `skills/**`, `speckit/**`, `hooks/ops-command.mjs`, licencias). Cada `hosts/<id>/host.json` declara versión, manifiesto, archivos propios, qué configuración reemplaza y los textos sustituidos.

`node scripts/assemble.js agy|codex [--out dir]` copia el núcleo, añade el adaptador, genera los textos y escribe `core.lock.json`.

**Textos:** se parte del original de Claude. Una sustitución nombra la sección (`## Tools`) y el hash de la sección original. Si el original cambia, la validación falla y pide revisar la sustitución. El mapa de términos traduce nombres de herramientas y productos. El texto de Claude no se toca.

`scripts/validate.js` conserva `claude plugin validate --strict` y añade, sobre un ensamblado temporal:

- V1. Cada archivo de núcleo del artefacto es idéntico a su fuente.
- V2. Un adaptador no tiene archivos con la ruta de uno del núcleo, salvo los declarados como reemplazo (solo datos).
- V3. Un adaptador no contiene workflows ni archivos `.py` de orquestación.
- V4. Cada sustitución apunta a una sección existente con el hash vigente.
- V5. Cierre: cada `require` relativo y cada comando de hook resuelve dentro del artefacto, desde el directorio real en que se ejecuta.
- V6. Manifiestos: claves permitidas para `agy`; `plugin.json` y marketplace coherentes para Codex.
- V7. Términos de otro anfitrión prohibidos, con lista de excepciones justificadas.
- V8. `core.lock.json` coincide con versión y contenido.

No se usan enlaces simbólicos (no está comprobado que los instaladores los sigan) ni copias confirmadas en git.

## 5. Motor de workflows (`aether-flow`)

Las pruebas actuales ya cargan `run.workflow.js` en Node con `AsyncFunction` (`tests/run-workflow-paths.test.js:19-24`). El motor hace lo mismo en producción:

- Da `agent`, `parallel`, `pipeline`, `phase`, `log` y `args`, con las mismas restricciones que la herramienta de Claude.
- `agentType: 'aether:ops'` se ejecuta directo, validado por `ops-command.mjs`, como ya hace el mod de Claude. Cero llamadas a modelos.
- Cualquier otro rol va al **trabajador** del anfitrión: construye `agy -p --agent aether-<rol> --model <exacto> --output-format json` o `codex exec --output-schema`, valida la respuesta con `lib/harness/structured.js` y la reintenta una vez.
- Un rol que edita corre con `cwd` en el worktree que el propio motor obtuvo de `aether-wt`. Si no lo puede determinar, la llamada falla.
- Guarda cada llamada en `.aether/runs/<id>/flow.jsonl` para reanudar por repetición, como la herramienta de Claude.
- `start`, `wait`, `status`, `stop`, `resume`. Se expone por el servidor MCP del anfitrión, en un proceso separado, para que las corridas largas no dependan del límite de tiempo de una herramienta.

El [flujo de diseño](../../plugins/aether/workflows/design.workflow.js) toma de `args.host` los niveles y los modelos por rol. El [flujo de construcción](../../plugins/aether/workflows/run.workflow.js) usa `args.host.models` para la revisión final y admite identificadores de modelo con puntos. Sin esas opciones conserva las referencias de Claude. Las [trazas de referencia](../../tests/golden-claude.test.js) comprueban los dos flujos.

**Alternativa descartada:** dejar `run.py` como puente hacia `agent()` nativo de `agy`. Conserva el árbol de subagentes en la interfaz, pero obliga a elegir entre `inherit`, `flash` y `pro` (fallo D7) y mantiene dos lenguajes. El costo de la decisión: en `agy` se pierde ese árbol; el avance se ve con `status` y con los avisos.

## 6. Propuesta y aprobación

Para Codex y `agy` (y cualquier anfitrión con `nativePlanApproval: false`):

1. `aether-autonomy propose <archivo>` exige las secciones Intención, Criterios, Recursos, Ruta, Supuestos, Qué esperará de ti y Costo y tiempo estimados. Registra contenido, sesión y hora, y devuelve `P-` más 6 caracteres del hash del contenido, el repositorio y la sesión.
2. El Lead muestra la propuesta y la línea «Para aprobar responde: apruebo P-XXXXXX», y termina el turno.
3. `aether-autonomy start --proposal P-XXXXXX --quote "apruebo P-XXXXXX"` (o `approve` para un swarm sin corrida) comprueba: la cita está en un mensaje **del dueño** posterior a la propuesta, contiene el código, no está negada, el archivo no cambió y el código no se usó. Los techos salen del archivo aprobado.
4. Si algo cambia en la propuesta, el código cambia y hay que aprobar de nuevo.

Claude sigue con `ExitPlanMode`, sin cambios. El motor no lanza un swarm en Codex o `agy` sin recibo o corrida abierta, y en una ruta con diseño exige además el registro de diseño aprobado, que escribe el propio motor.

Si la compuerta en vivo demuestra que `ask_question` de `agy` deja la respuesta del dueño en el transcript, se añade como forma de aprobar con un toque. No es requisito.

Descartado: un Lead de `agy` sin agente propio (el dueño ya lo rechazó, §4), confiar en el diario y el reto en una terminal aparte de Codex (el dueño trabaja remoto).

## 7. Solución de cada fallo

| Fallo | Solución | Contrato (capa 1) |
|---|---|---|
| D1 deriva | Ensamblador; se elimina toda copia de `lib/` | V1, V4, V7 |
| D2 prompt y presupuesto | Mismo workflow de Claude, que ya escribe en `lanes/<id>/`; desaparece la segunda definición; un contrato la compara con `lib/lane-calls.js` | Swarm con `codex` falso: el externo responde en los 3 roles; si no arranca, respaldo y contadores en cero |
| D3 `design.md` | Desaparece `design.py`; una sola lista de documentos | Diseño breve con `design.md` llega al Judge |
| D4 revisión doble | Mismo `plan-compile.js` y workflow | Dos tandas `--only`: exactamente una revisión final |
| D5 autonomía | Recibo (§6) | `SessionStart` y luego `start`: sin aprobación se niega; con ella abre |
| D6 delegado | Un solo lector del contrato (`lib/mcp-tools.js:411` hoy lee `OWNS` solo de argumentos); worktree obligatorio; `--agent` del rol | `OWNS` solo en el mensaje: se usa worktree y el principal queda intacto |
| D7 escalera | CLI con modelo exacto | Recorrer los 7 peldaños produce 7 invocaciones distintas |
| Restos de texto y `.claude` sin `.gemini` | Sustituciones y rutas protegidas del puerto | V7 y contrato del guard |
| C1 plan nativo salta diseño | La propuesta declara la ruta; en ruta con diseño, el swarm exige el registro de diseño aprobado | Aprobar sin diseño y lanzar: se niega |
| C2 diseño breve | Mismo `design.workflow.js` en modo breve | Igual que D3, en Codex |
| C3 límite | Texto de continuidad del núcleo | Tercera edición: ordena delegar |
| C4 escalera | Escalera del núcleo, al menos 5 peldaños | Argumentos de cada peldaño |
| C5 aprobación | Recibo (§6) | Diario sin mensaje del dueño: se niega |
| C6 falsos positivos | Guard del núcleo; en Codex solo queda la protección de credenciales, sobre rutas resueltas y nunca sobre el patrón buscado | Las 6 consultas y sus pares dan la misma decisión; leer `.env` sigue negado |

## 8. Eval

**Capa 0, trazas de oro (antes de tocar nada).** Escenarios con agentes falsos registran la secuencia de llamadas de los dos workflows de Claude (rol, modelo, esfuerzo, hash del mensaje) y la salida de los hooks. Cada fase debe reproducirlas.

**Capa 1, sin red.** Ensambla cada artefacto y lo ejercita en repositorios temporales. Todo es real salvo las CLIs de modelos: `tests/hosts/fakes/{agy,codex,claude}` registran argumentos, carpeta y entorno, y rechazan lo que no figure en la ayuda capturada de la versión real. Las muestras de transcript y de hooks llevan la marca `recorded` o `synthetic`. Cada contrato de la tabla se corre primero contra el port actual y debe fallar; el resultado rojo queda anotado en el commit.

**Capa 2, en vivo.** [Lead Eval](../../scripts/lead-eval.js) normaliza las trazas de cada anfitrión. Los [seis casos de paridad](../../scripts/lead-eval/parity.js) se puntúan aparte del piloto y la reserva. `regrade` trabaja sin red sobre trazas guardadas. La [guía de anfitriones](../../docs/guide/hosts.md) documenta el alcance de cada resultado y los permisos de las sesiones reales.

**Alcance previsto de la verificación en vivo, sujeto a aprobación de gasto.** El plan original pide comprobar los hooks y las herramientas bajo `-p --agent`, el mensaje del dueño en el registro de la sesión, `ask_question`, un enjambre de dos unidades y una corrida corta completa. Para Claude incluye Haiku, Sonnet y Opus.

## 9. Fases integradas

Los números de tarea corresponden a los encabezados de [tasks.md](tasks.md). En F2 el recibo se implementó antes del motor que lo consulta.

| Fase | Tarea y commit | Qué se puede comprobar |
|---|---|---|
| F0 | 1 · `41a3e1d`, 2 · `57fd80f` | [Trazas de Claude](../../tests/golden-claude.test.js) y [CLI simuladas](../../tests/host-harness.test.js) |
| F1 | 3 · `2c073af`, 4 · `a0f0f92` | [Interfaz del anfitrión](../../tests/host-port.test.js) y [validación del ensamblado](../../tests/assemble.test.js) |
| F2 | 6 · `c9f2446`, 5 · `f9bc941` | [Recibo](../../tests/approval.test.js) y [motor de workflows](../../tests/host-flow.test.js) |
| F3 | 7 · `caa1c8a`, 8 · `49543e8`, 9 · `a9521b0` | [Adaptador de agy](../../tests/host-agy-adapter.test.js), [delegación](../../tests/host-agy-delegate.test.js) y [flujos](../../tests/host-agy-flow.test.js) |
| F4 | 10 · `3dd31dd`, 11 · `af3a595` | [Adaptador de Codex](../../tests/host-codex-adapter.test.js), [diseño](../../tests/host-codex-design.test.js) y [permisos](../../tests/host-codex-guard.test.js) |
| F5 | 12 · `7566968` | [Evaluación de trazas de los tres anfitriones](../../tests/lead-eval-hosts.test.js) |
| F6 | 13 · `ba1eabc` | [Instaladores, versiones, paquete y evidencia](../../tests/host-dist.test.js) |

Los commits documentan qué fallos se reprodujeron en las versiones anteriores. Por ejemplo, D7 afectaba al enjambre de agy. El delegado ya producía siete modelos distintos. En Codex, D2, D4 y D6 se probaron en el artefacto nuevo porque el anterior carecía de esas rutas.

Después de F6 se ajustaron la integración de las pruebas y el empaquetado (`03eb5b6`), el gasto aproximado de agy (`5ec4327`) y la activación de los hooks y herramientas MCP de Codex (`c76391c`, `4cc3a7d`). El primer registro de sesiones reales se incorporó en `7c3ef37`.

## 10. Verificación

- `npm run check` (pruebas, `claude plugin test` de los dos plugins, validación) en cada fase.
- `node scripts/assemble.js agy --out <tmp>` y `codex`, más `agy plugin validate --strict <tmp>` cuando la CLI esté disponible.
- La [matriz de evidencia](../../docs/guide/hosts.md#evidence-matrix) recoge por separado la instalación y las capacidades comprobadas con modelos reales.

## 11. Riesgos identificados en el diseño

1. **Las CLIs cambian.** `agy` pasó de 1.5 a 1.6 desde las mediciones. Las falsas pueden quedar verdes con una CLI real distinta. Mitigación: ayuda capturada con versión, `doctor` que avisa de una versión no verificada y compuerta en vivo.
2. **Un anfitrión no permite algo** (por ejemplo, hooks bajo `--agent` en modo sin interfaz). Mitigación: el aislamiento por worktree y los sandboxes no dependen de hooks; si falla, se reporta y la capacidad queda «no verificada».
3. **Tocar `lib/` para el puerto puede alterar Claude.** Mitigación: trazas de oro primero y cambios mecánicos.
4. **Trabajo sin commit en `aether-codex`.** El registro de la sección 12 documenta cómo se aisló el contenido de `7d189a8`.
5. **Obra grande.** 13 tareas; las fases permiten parar con Claude intacto en cualquier punto.

## 12. Procedencia de los adaptadores

El [registro de agy](port-ledger-agy.md) clasifica los archivos de `67bc838`. La reanudación del enjambre usa el diario de `aether-flow` y el historial de lecciones procede del núcleo.

Para Codex se leyó `7d189a8` con `git show`. El [registro de Codex](port-ledger-codex.md) confirma que los cambios sin commit del repositorio anterior quedaron fuera de la integración. El adaptador usa el núcleo compartido y el puerto de anfitrión reemplaza los tres parches de texto del antiguo importador.
