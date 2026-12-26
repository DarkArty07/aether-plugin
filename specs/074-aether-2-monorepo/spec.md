# Aether 2.0: un solo método, tres anfitriones

**Implementación integrada en `main`.** Las [trece tareas](tasks.md#checklist) cubren el núcleo, los adaptadores, el motor, los instaladores y el evaluador. La [matriz por anfitrión](../../docs/guide/hosts.md#evidence-matrix) distingue lo verificado en vivo, lo probado sin red y lo que falta por comprobar.

## Alcance de la entrega

En la revisión `7c3ef37`, el [plugin de Claude Code](../../plugins/aether/.claude-plugin/plugin.json) sigue en 1.1.3 y [aether-ext](../../plugins/aether-ext/.claude-plugin/plugin.json) en 0.5.3. Los adaptadores de [Antigravity CLI](../../hosts/agy/host.json) y [Codex CLI](../../hosts/codex/host.json) declaran 2.0.0. El ensamblador genera `core.lock.json` para cada uno de esos dos artefactos. Claude se instala directamente desde el marketplace.

| Qué comprobar | Evidencia |
|---|---|
| Un único núcleo y dos adaptadores | [Inventario](../../hosts/core.json), [ensamblador](../../scripts/assemble.js), [validación V1 a V8](../../tests/assemble.test.js) y [trazas de Claude](../../tests/golden-claude.test.js) |
| Autorización y diseño antes de construir | [Recibos y plan nativo](../../tests/approval.test.js), [motor compartido](../../hosts/shared/flow/cli.js) y [contratos del motor](../../tests/host-flow.test.js) |
| Memoria, lecciones y tarifas en los artefactos | [Cruces de almacenamiento](../070-paridad-lead/spec.md#comprobación-del-núcleo-compartido) y [controles del benchmark](../071-benchmark/spec.md) |
| Qué se conservó de cada implementación anterior | Registros de [agy](port-ledger-agy.md) y [Codex](port-ledger-codex.md), con los commits de origen |
| Qué hizo cada Lead en una sesión real | [Casos y rúbrica](../../scripts/lead-eval/parity.js), [corridas registradas](../../docs/guide/hosts.md#recorded-live-runs) y [resultados por sesión](live-gate/) |

**La verificación en vivo es parcial.** En las [trazas de Claude del 25 de diciembre](live-gate/claude-parity-2026-12-25.json) y las de [agy](live-gate/agy-final-review-2026-12-25.json) y [Codex](live-gate/codex-final-review-2026-12-25.json), el caso de revisión final tomó la ruta `delegate`. Para acreditar el enjambre se necesita una ejecución de ese flujo. Registrar una propuesta tampoco demuestra la aprobación en otro turno ni la corrida autónoma completa de R4. Los requisitos siguientes conservan el alcance original.

### Seguimiento del 26 de diciembre de 2026

La [comparación de uso](../../docs/guide/hosts.md#user-facing-results) y el [registro de pruebas](live-gate/parity-2026-12-26.json) identifican los modelos, los artefactos y los intentos previos. Las mediciones combinan el árbol de trabajo y ensamblados temporales. No constituyen una prueba de la versión publicada.

Pasaron 16 de las 18 combinaciones sin interfaz. En el caso de diseño, Codex obtuvo la aprobación, Claude informó de un fallo tras crear los documentos y agy alcanzó el límite de 20 minutos con el plan escrito y el flujo aún en curso.

- **R3 y R18.** R18 describe el alcance de la integración inicial. Después se corrigió la aprobación en Claude sin interfaz para cumplir R3. La aprobación interactiva sigue usando la página de plan. Las pruebas distinguen una propuesta emitida, su aceptación posterior y el rechazo de una cita anterior.
- **R24.** El [caso de diseño](../../scripts/lead-eval/parity.js) admite una confirmación de intención en la misma sesión. Comprueba el inicio del flujo antes de la implementación. La aprobación final del diseño se registra aparte cuando el motor la expone. En superdelegación, el destino se acredita con el resultado de una edición de esa sesión. La revisión final exige una revisión independiente observada después de la construcción.
- **R4.** La pausa ante una petición de varias horas y la consulta del diario son observaciones de pasos concretos. Queda pendiente una corrida real que cubra todos los pasos de R4 en cada CLI.

## Intención

Palabras del dueño:

- «Cree aether para darle formalidad de ingeniería de software, trabajo autónomo y ahorro de costes. RADAR es la filosofía de por qué se creó aether, es lo más importante. Quería que los agentes siguieran una metodología, trabajaran durante horas sin intervención, a una optimización de coste fuerte, con calidad. RADAR lo plasma muy bien.»
- Los ports de Codex y AGY «son una porquería, no hicieron caso a mis specs, necesidades ni flujo de trabajo».
- «Prefiero evolucionar aether-plugin a un monorepo conservando todo.»
- «Me gusta que cuando un agente va a trabajar horas haga una propuesta y después la apruebe, para eso inventé eso.»
- Sobre la técnica: «deja que el lead resuelva».

## Vocabulario

- **Anfitrión:** la CLI donde corre el Lead: Claude Code, Codex CLI o Antigravity CLI (`agy`).
- **Núcleo:** la única fuente del método: políticas, librerías, bins, workflows, roles, skills y plantillas. Vive en `plugins/aether/`.
- **Adaptador:** lo que traduce el núcleo a un anfitrión: eventos, nombres de herramientas, modelos, rutas y empaquetado. No decide políticas.
- **Artefacto:** el plugin instalable de un anfitrión.
- **Recibo de aprobación:** registro, verificado por código, de que el dueño aprobó una propuesta concreta.

## User scenarios

- **US1. Trabajar horas en cualquier anfitrión.** El dueño pide trabajo largo. El Lead presenta una propuesta, el dueño la aprueba desde el teléfono con una línea, el Lead trabaja solo y entrega un brief.
- **US2. Diseñar y construir igual en los tres.** La misma intención produce la misma ruta (sin diseño, diseño breve o spec y plan), con un Judge independiente y el mismo swarm.
- **US3. Gastar poco.** El trabajo empieza en el peldaño barato, sube solo por rechazo y usa la cuota de otros harnesses cuando está activada.
- **US4. Instalar cada plugin por separado.** Cada anfitrión se instala sin conocer los otros y sin copias mantenidas a mano.
- **US5. Saber qué está probado.** El eval dice, por anfitrión y capacidad, qué se verificó en vivo, qué solo sin red y qué no.

## Requirements

La letra entre paréntesis es el pilar RADAR: **Rá** (Rápido), **Au** (Autónomo), **De** (Delegación), **As** (Asequible), **Ro** (Robusto).

### Rápido

- R1: (Rá, As) En los tres anfitriones las tareas empiezan en el primer peldaño y las olas corren en paralelo, cada unidad en su worktree. Cada peldaño de la escalera de un anfitrión produce una invocación distinta (modelo y esfuerzo exactos), comprobable en los argumentos de la llamada. No se colapsan peldaños en alias.
- R2: (Rá, Ro) Nada itera sin fin: los topes de revisiones, reintentos, `maxAgents` y STUCK son los del núcleo. El presupuesto de agentes solo cuenta llamadas que arrancaron.

### Autónomo

- R3: (Au, Ro) Antes de trabajar horas hay propuesta escrita y aprobación explícita del dueño, en los tres anfitriones. El código verifica la aprobación contra un mensaje del dueño posterior a la propuesta y ligado a su contenido exacto. Lo que el Lead declare en un diario no cuenta.
- R4: (Au) Una corrida autónoma de horas funciona de punta a punta en una sesión real de cada anfitrión: propuesta, aprobación, inicio, diario, techos de tiempo y costo, freno de cuota, reanudación y brief.
- R5: (Ro) La ruta de diseño es la misma: spec y plan con Writer, Judge y Examiner, o diseño breve en `design.md` con revisión independiente del Judge. Aprobar el plan nativo de un anfitrión no sustituye el diseño que la ruta exige.

### Delegación

- R6: (De) Al llegar al límite de trabajo propio (tercera edición o décima lectura) el Lead de cualquier anfitrión recibe la instrucción de delegar, con el texto del núcleo.
- R7: (De, Ro) Un delegado tiene un solo contrato: `AETHER-TASK`, `AETHER-OWNS` y `AETHER-TESTS` se leen con el mismo lector, vengan como argumentos o dentro del mensaje. Un delegado que edita corre en un worktree aislado o no corre. Nunca edita el checkout principal.
- R8: (De, As) La superdelegación funciona en los tres para delegados y para implementer, supervisor y reviewer del swarm. El harness anfitrión no cuenta como externo. Si un par no arranca, entra el respaldo nativo sin gastar presupuesto ni contar como llamada externa. Las rutas de los archivos de una llamada tienen una sola definición en el núcleo; ningún adaptador las construye.
- R9: (De, Ro) El swarm de los tres tiene las capacidades de Claude 1.1.3: STUCK y `stuckWaitSeconds`, `reviewSlices`, `split`, `aether-wt save`, `art-direction.md`, resultados parciales del Writer externo, `seat-start` y `seat-wait`, relanzamiento y `--only` con una sola revisión final al completar el plan.

### Asequible

- R10: (As) La política de la escalera (número de peldaños mínimo cinco, piso del supervisor, límite de repetición, subida solo por rechazo, colocación por cita del dueño) es del núcleo. Cada anfitrión solo declara qué modelo y esfuerzo ocupa cada peldaño.
- R11: (As) Cada anfitrión reporta el gasto de la sesión con `aether-report --spend`. Lo que la CLI no permite medir se marca como aproximado.
- R12: (As) En una sesión sin Aether, ningún artefacto añade reglas, llama modelos ni bloquea herramientas.

### Robusto

- R13: (Ro) El núcleo tiene una sola fuente. Los artefactos se ensamblan con código y sus archivos de núcleo son idénticos byte a byte. La validación falla ante cualquier deriva.
- R14: (Ro) Las reglas y los textos del método salen de la misma fuente en los tres. Un anfitrión solo sustituye secciones declaradas, y la validación avisa cuando la sección original cambió.
- R15: (Ro) Ningún artefacto conserva texto, rutas o excepciones de otro anfitrión por accidente. Las rutas protegidas son las del anfitrión (`.claude`, `.codex`, `.gemini`).
- R16: (Ro) Las reglas de escritura y de acciones irreversibles son las mismas. Los roles de solo lectura no pueden escribir. Las lecturas legítimas del repositorio no se rechazan, y dos órdenes equivalentes reciben la misma decisión.
- R17: (Ro) Memoria, lecciones, continuidad y skills son compartidas entre anfitriones (`~/.aether/`, `.agents/`).
- R18: (Ro) Claude (`aether` y `aether-ext`) no cambia de conducta. Las pruebas existentes pasan sin ser ajustadas para tolerar un cambio.

### Distribución

- R19: (Ro) Claude se instala como hoy: `.claude-plugin/marketplace.json` con `./plugins/aether` y `./plugins/aether-ext`, sin paso de construcción.
- R20: (Ro) El artefacto de `agy` pasa `agy plugin validate --strict`, respeta su manifiesto cerrado (`additionalProperties: false`) y se instala desde un clon con un solo script.
- R21: (Ro) El artefacto de Codex incluye `.codex-plugin/plugin.json` y `.agents/plugins/marketplace.json`, y se entrega también como paquete con SHA-256.
- R22: (Ro) Cada artefacto declara su versión y la versión, el commit y los hashes del núcleo con que se armó (`core.lock.json`).

### Eval

- R23: (Ro) Capa 1, sin red y determinista, en `npm test`: contratos sobre el artefacto ensamblado, con bins, git y archivos reales. Solo se sustituye la CLI del modelo, y esa sustituta rechaza argumentos que la CLI real no admite. Cada fallo conocido tiene un contrato que falla con el código defectuoso y pasa con el arreglo.
- R24: (Ro) Capa 2, en vivo: `lead-eval` con los mismos casos y la misma rúbrica para los tres anfitriones, sobre trazas normalizadas. Gasta cuota: solo corre con aprobación.
- R25: (Ro) Cada capacidad de cada anfitrión figura como verificada en vivo, verificada sin red o no verificada. No se declara paridad sin evidencia.

## Paridad y excepciones

Todo lo de R1 a R18 es obligatorio en los tres. Solo se admiten estas excepciones, por un límite del anfitrión:

| # | Límite | Base | Cómo se cumple igual |
|---|---|---|---|
| E1 | `agy` apaga plan mode bajo cualquier `--agent` propio | `aether-agy/docs/live-validations.md` §4 (`agy` 1.5.31) | Recibo de aprobación por código (R3) |
| E2 | El subagente nativo de `agy` solo admite `inherit`, `flash` o `pro` | mismo §4, hallazgo 4 | Los roles corren con la CLI sin interfaz y el modelo exacto (R1) |
| E3 | Codex y `agy` no ejecutan los workflows de Claude Code | no tienen esa herramienta | El mismo archivo `.workflow.js` corre en el motor de Node del monorepo |
| E4 | Paneles, avisos y comandos del «mod» de Claude, y `aether-ext` | API propia de Claude Code | No se portan. El estado se consulta con `aether-flow status` y `aether-report` |
| E5 | `agy` no separa la creación de caché en su registro de uso | `live-validations.md` §2 | Gasto marcado como aproximado (R11) |

E1 y E2 proceden de las pruebas del adaptador anterior con `agy` 1.5.x. Las primeras sesiones del monorepo usaron 1.6.4. El diseño admite cambios en esos límites porque la aprobación usa el recibo y el [trabajador](../../hosts/agy/worker.js) elige el modelo por CLI.

Cómo se cumple «propuesta y aprobación antes de trabajar horas»:

- **Claude interactivo.** Se mantiene la aprobación de `ExitPlanMode` en la página del plan.
- **Claude sin interfaz.** El ajuste posterior a la integración para [#434](https://github.com/DarkArty07/aether-plugin/issues/434) exige la propuesta y un mensaje posterior del dueño con el código en la misma sesión guardada. Sin transcripción guardada se puede mostrar la propuesta. La apertura queda bloqueada. Véanse las [pruebas de autorización](../../tests/approval.test.js).
- **Codex y `agy`:** el Lead registra la propuesta, la muestra y termina su turno. El dueño responde `apruebo P-XXXXXX`. El código comprueba ese mensaje antes de abrir la corrida o lanzar el swarm. El plan nativo de Codex puede usarse para mostrarla, pero solo el recibo autoriza.

## Qué invalida la entrega

- I1. Una prueba de conducta de Claude se edita o se relaja para que pase, o `claude plugin test` falla al cerrar alguna fase.
- I2. Un archivo de núcleo se copia o parcha a mano en un adaptador.
- I3. Un workflow o una política se reimplementa en otro lenguaje o archivo.
- I4. En algún anfitrión empieza trabajo de horas sin aprobación verificada, o la compuerta exige una herramienta que ese anfitrión no tiene.
- I5. Un delegado o trabajador que edita escribe en el checkout principal.
- I6. Un fallo conocido queda sin contrato rojo y verde, o un contrato sustituye los bins de Aether.
- I7. La escalera de un anfitrión tiene menos niveles distintos que los declarados.
- I8. Se declara paridad en vivo sin corrida en vivo.
- I9. Se pierde historial, specs, `aether-ext` o evaluadores.

## Assumptions

Ordenadas por probabilidad de veto.

1. Codex y `agy` se instalan desde un clon local con un artefacto construido en `dist/`, no directo desde una URL de git. Así instalan hoy los dos ports. Reversible: publicar `dist/` en una rama de entrega.
2. En Codex y `agy`, lanzar el swarm exige recibo o corrida abierta aunque no sea autónoma, porque no hay página de plan nativa que se pueda verificar. Claude no cambia.
3. Los adaptadores se escriben a partir de los ports, sin importar su historial de git. Cada archivo traído anota el repositorio y el SHA de origen. Los repositorios viejos no se tocan.
4. El recibo tiene la misma fuerza que las autorizaciones actuales de Claude: se apoya en el transcript del anfitrión, protegido por el guard. No es una firma criptográfica.
5. La protección de Codex contra leer archivos de credenciales se conserva; se elimina el bloqueo de rutas `.claude` y similares dentro del repositorio.

## Fuera de alcance

- Archivar, borrar o modificar `aether-codex` y `aether-agy`.
- Corridas en vivo pagadas hasta una aprobación aparte.
- `push`, fusión a `main`, publicación, despliegue e instalación en la configuración real del dueño.
- Harnesses nuevos, cambios de la política de modelos de Claude y el sitio web.
