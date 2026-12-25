# Aether 2.0: un solo método, tres anfitriones

**Estado:** propuesta (Vuelta 1). No hay código de producción escrito. Espera aprobación.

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

## Requisitos

La letra entre paréntesis es el pilar RADAR: **Rá** (Rápido), **Au** (Autónomo), **De** (Delegación), **As** (Asequible), **Ro** (Robusto).

### Rápido

- R1. (Rá, As) En los tres anfitriones las tareas empiezan en el primer peldaño y las olas corren en paralelo, cada unidad en su worktree. Cada peldaño de la escalera de un anfitrión produce una invocación distinta (modelo y esfuerzo exactos), comprobable en los argumentos de la llamada. No se colapsan peldaños en alias.
- R2. (Rá, Ro) Nada itera sin fin: los topes de revisiones, reintentos, `maxAgents` y STUCK son los del núcleo. El presupuesto de agentes solo cuenta llamadas que arrancaron.

### Autónomo

- R3. (Au, Ro) Antes de trabajar horas hay propuesta escrita y aprobación explícita del dueño, en los tres anfitriones. El código verifica la aprobación contra un mensaje del dueño posterior a la propuesta y ligado a su contenido exacto. Lo que el Lead declare en un diario no cuenta.
- R4. (Au) Una corrida autónoma de horas funciona de punta a punta en una sesión real de cada anfitrión: propuesta, aprobación, inicio, diario, techos de tiempo y costo, freno de cuota, reanudación y brief.
- R5. (Ro) La ruta de diseño es la misma: spec y plan con Writer, Judge y Examiner, o diseño breve en `design.md` con revisión independiente del Judge. Aprobar el plan nativo de un anfitrión no sustituye el diseño que la ruta exige.

### Delegación

- R6. (De) Al llegar al límite de trabajo propio (tercera edición o décima lectura) el Lead de cualquier anfitrión recibe la instrucción de delegar, con el texto del núcleo.
- R7. (De, Ro) Un delegado tiene un solo contrato: `AETHER-TASK`, `AETHER-OWNS` y `AETHER-TESTS` se leen con el mismo lector, vengan como argumentos o dentro del mensaje. Un delegado que edita corre en un worktree aislado o no corre. Nunca edita el checkout principal.
- R8. (De, As) La superdelegación funciona en los tres para delegados y para implementer, supervisor y reviewer del swarm. El harness anfitrión no cuenta como externo. Si un par no arranca, entra el respaldo nativo sin gastar presupuesto ni contar como llamada externa. Las rutas de los archivos de una llamada tienen una sola definición en el núcleo; ningún adaptador las construye.
- R9. (De, Ro) El swarm de los tres tiene las capacidades de Claude 1.1.3: STUCK y `stuckWaitSeconds`, `reviewSlices`, `split`, `aether-wt save`, `art-direction.md`, resultados parciales del Writer externo, `seat-start` y `seat-wait`, relanzamiento y `--only` con una sola revisión final al completar el plan.

### Asequible

- R10. (As) La política de la escalera (número de peldaños mínimo cinco, piso del supervisor, límite de repetición, subida solo por rechazo, colocación por cita del dueño) es del núcleo. Cada anfitrión solo declara qué modelo y esfuerzo ocupa cada peldaño.
- R11. (As) Cada anfitrión reporta el gasto de la sesión con `aether-report --spend`. Lo que la CLI no permite medir se marca como aproximado.
- R12. (As) En una sesión sin Aether, ningún artefacto añade reglas, llama modelos ni bloquea herramientas.

### Robusto

- R13. (Ro) El núcleo tiene una sola fuente. Los artefactos se ensamblan con código y sus archivos de núcleo son idénticos byte a byte. La validación falla ante cualquier deriva.
- R14. (Ro) Las reglas y los textos del método salen de la misma fuente en los tres. Un anfitrión solo sustituye secciones declaradas, y la validación avisa cuando la sección original cambió.
- R15. (Ro) Ningún artefacto conserva texto, rutas o excepciones de otro anfitrión por accidente. Las rutas protegidas son las del anfitrión (`.claude`, `.codex`, `.gemini`).
- R16. (Ro) Las reglas de escritura y de acciones irreversibles son las mismas. Los roles de solo lectura no pueden escribir. Las lecturas legítimas del repositorio no se rechazan, y dos órdenes equivalentes reciben la misma decisión.
- R17. (Ro) Memoria, lecciones, continuidad y skills son compartidas entre anfitriones (`~/.aether/`, `.agents/`).
- R18. (Ro) Claude (`aether` y `aether-ext`) no cambia de conducta. Las pruebas existentes pasan sin ser ajustadas para tolerar un cambio.

### Distribución

- R19. (Ro) Claude se instala como hoy: `.claude-plugin/marketplace.json` con `./plugins/aether` y `./plugins/aether-ext`, sin paso de construcción.
- R20. (Ro) El artefacto de `agy` pasa `agy plugin validate --strict`, respeta su manifiesto cerrado (`additionalProperties: false`) y se instala desde un clon con un solo script.
- R21. (Ro) El artefacto de Codex incluye `.codex-plugin/plugin.json` y `.agents/plugins/marketplace.json`, y se entrega también como paquete con SHA-256.
- R22. (Ro) Cada artefacto declara su versión y la versión, el commit y los hashes del núcleo con que se armó (`core.lock.json`).

### Eval

- R23. (Ro) Capa 1, sin red y determinista, en `npm test`: contratos sobre el artefacto ensamblado, con bins, git y archivos reales. Solo se sustituye la CLI del modelo, y esa sustituta rechaza argumentos que la CLI real no admite. Cada fallo conocido tiene un contrato que falla con el código defectuoso y pasa con el arreglo.
- R24. (Ro) Capa 2, en vivo: `lead-eval` con los mismos casos y la misma rúbrica para los tres anfitriones, sobre trazas normalizadas. Gasta cuota: solo corre con aprobación.
- R25. (Ro) Cada capacidad de cada anfitrión figura como verificada en vivo, verificada sin red o no verificada. No se declara paridad sin evidencia.

## Paridad y excepciones

Todo lo de R1 a R18 es obligatorio en los tres. Solo se admiten estas excepciones, por un límite del anfitrión:

| # | Límite | Base | Cómo se cumple igual |
|---|---|---|---|
| E1 | `agy` apaga plan mode bajo cualquier `--agent` propio | `aether-agy/docs/live-validations.md` §4 (`agy` 1.5.31) | Recibo de aprobación por código (R3) |
| E2 | El subagente nativo de `agy` solo admite `inherit`, `flash` o `pro` | mismo §4, hallazgo 4 | Los roles corren con la CLI sin interfaz y el modelo exacto (R1) |
| E3 | Codex y `agy` no ejecutan los workflows de Claude Code | no tienen esa herramienta | El mismo archivo `.workflow.js` corre en el motor de Node del monorepo |
| E4 | Paneles, avisos y comandos del «mod» de Claude, y `aether-ext` | API propia de Claude Code | No se portan. El estado se consulta con `aether-flow status` y `aether-report` |
| E5 | `agy` no separa la creación de caché en su registro de uso | `live-validations.md` §2 | Gasto marcado como aproximado (R11) |

E1 y E2 se midieron en `agy` 1.5.x; hoy está instalada la 1.6.4. Se vuelven a comprobar en la compuerta en vivo. El diseño no depende de que sigan vigentes: si `agy` llegara a ofrecer plan mode, el recibo sigue valiendo.

Cómo se cumple «propuesta y aprobación antes de trabajar horas»:

- **Claude:** como hoy. Plan mode y `ExitPlanMode` aprobado. Sin cambios.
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
