# Plan técnico

Mantener la evaluación en scripts de desarrollo con Node.js 22 y CommonJS. El plugin instalado no importa estos scripts. Reutilizar el arranque, las marcas de sesión y la definición del Lead. Verificar el marcador creado por el hook en el directorio de datos de cada ejercicio antes de contar una ejecución real. Probar los escenarios con trazas de control, incluidas negativas.

## Comparación

Congelar el piloto y los criterios antes de medir. Registrar la revisión del código, la configuración del ejecutor, el modelo observado y los casos. Repetir por modelo manteniendo iguales el esfuerzo y los recursos. Para decisiones de ruta, medir aciertos sobre casos con evidencia e informar aparte las omisiones, fallos y revisiones pendientes. En casos abiertos revisar el reparto de responsabilidades y el resultado antes de aprobar. No escoger una variante por reducir el porcentaje de llamadas propias.

## Privacidad y validez

Procesar el histórico con un comando independiente que no lance modelos. Comprobar el clasificador con una muestra estratificada y ejemplos conocidos. Las etiquetas mecánicas y las adjudicadas por un revisor tienen funciones distintas. Si la evidencia no permite juzgar si una actividad era delegable, dejarla sin clasificar. La simulación cuenta exposición a un límite. Una medición de ahorro exige repetir la tarea y medir el resultado.

## Cierre

Probar la preparación y el arranque de todos los casos sin gastar cuota. Validar la entrega con pruebas de regresión, el motor del mod y la validación estricta. Usar solo el piloto para el ajuste. Abrir la reserva para una comparación final tras seleccionar una candidata.

## Referencia (hito 3, 2026-12-15)

**Condiciones.** Plugin evaluado: `plugins/aether` de `d7dbcf3` (origin/main, Aether 0.53.1), sin cambios en esta rama. Suite `ecc56039…1f1d8` (12 casos piloto y 6 de reserva). Texto de arranque del Lead en 3 partes, idéntico en `d7dbcf3`, `fix/376-lead-counter` y `fix/377-lead-agent-text`. Su huella (`1fd4d4d9…` aquí) incluye la ruta del plugin, así que cambia con el directorio aunque el texto no cambie. Claude Code 2.1.348, Node 22.23.2, WSL2. El ejecutor arranca `--agent aether:lead` con `--setting-sources project`, `--strict-mcp-config`, `--no-session-persistence` y `acceptEdits`. Permite Bash y Workflow por `--settings`, añade la carpeta temporal del caso con `--add-dir`, no usa superdelegación ni carriles, fija `AETHER_IRREVERSIBLE=enforce` y usa esfuerzo `xhigh` por omisión.

**Prueba de humo (2026-12-16).** La prueba con modelos reales encontró cuatro defectos del entorno. Se corrigieron antes de la línea base, y con ello cambió la huella de la suite:

1. Claude Code negaba `Workflow`, porque pide revisar el flujo y nadie puede aprobarlo. Ahora lo permite `--settings`.
2. `Agent` con `isolation: "worktree"` fallaba en modo restringido, que exige una carpeta de confianza. El ejecutor ya no usa `--restricted`. Con `--setting-sources project`, la sesión sigue sin cargar los ajustes, las instrucciones ni la memoria del usuario: se comprobó buscando en el flujo de una sesión real.
3. El Lead no podía leer el worktree de integración del enjambre, que queda junto al repositorio. Se resolvió con `--add-dir`.
4. El evaluador solo leía la copia de trabajo. En los dos casos de enjambre ahora acepta también una rama de trabajo, que es donde el enjambre deja la entrega. Además, el informe confirma `Workflow` y `Agent` en segundo plano con su `task_notification`, y el ejecutor borra la carpeta que Claude Code deja en `<config>/projects/` para cada caso.

Con estas correcciones, una sesión real del caso de enjambre con Sonnet tomó la ruta del enjambre, la entrega quedó correcta en `feat/001-release` y no hubo permisos denegados. Una delegación aislada con Haiku creó su worktree, y `aether-delegate approve` integró el resultado. El costo de la prueba de humo se conserva en el registro local.

**Comprobado sin modelos.** `check` pasa en los 18 casos: la sesión normal queda dormida, la del Lead se marca con su arranque y una entrega vacía no se acepta. Esto prueba el ejecutor, no el comportamiento de un modelo. La [tarea 3 de la 064](../064-lead-orchestration/tasks.md#task-3-medir-cada-corrección-del-paso-8) documenta la línea base posterior de Haiku, Sonnet y Opus. El [informe de cierre](../../docs/handoff/2026-12-16-eval-orquestacion-informe.md) recoge la decisión A154.

**Histórico.** Análisis local con resultados agregados, de 2026-10-15 a 2026-12-16 UTC (fin exclusivo). Claude Code borra las transcripciones con más de 60 días (`cleanupPeriodDays: 60`), así que el conjunto disponible se reduce cada día y estas cifras no pueden reproducirse más adelante:

- A las 02:30 UTC del 16 de diciembre, `history` contaba 389 transcripciones del Lead y 369 sesiones con turnos en la ventana. Tras la corrección del clasificador, a las 03:40 UTC, contaba 387 transcripciones, 366 sesiones, 4 610 turnos y 57 939 llamadas del hilo principal. De ellas, 32 887 son directas (56,8 %). Se registraron 312 avisos del camino directo en 205 turnos del dueño. Pasan de 5, 8, 10, 15 y 20 llamadas directas por turno 1 243, 857, 722, 509 y 359 turnos, respectivamente. La aproximación de la regla vigente, de 3 ediciones o 10 lecturas, da 498 turnos, frente a 205 con aviso real. No reproduce el reinicio del contador ni todas las exenciones: sirve para comparar umbrales entre sí, no para predecir avisos.
- **Cobertura frente a las 382 sesiones del #375**, con el conjunto de las 02:30 UTC. 366 sesiones están en ambos recuentos. El script original incluía además:
  - 8 sesiones de `aether:skill-reviewer` y `aether:skill-scout`, porque su filtro aceptaba cualquier agente con «aether»;
  - 5 sesiones sin respuesta del modelo, que solo tenían comandos locales;
  - 3 sesiones posteriores al cierre de la ventana.

  El analizador añade 3 sesiones: 2 con la marca del Lead después de la línea 80 y 1 cuyos registros el original descartó como copia de otra sesión. Según dónde cierre la ventana, el total va de 369 a 372. Los porcentajes del #375 no cambian de forma apreciable.
- **Clasificadores.** Sobre 59 312 llamadas, el del #375 y el del Eval asignan la misma categoría en el 60,2 % de los casos. Sobre si una llamada es trabajo propio coinciden en el 77,4 %; el original atribuye a trabajo propio el 56,6 % de las llamadas y el del Eval, el 60,2 %. Las diferencias proceden de definiciones distintas:
  - el original clasifica los comandos compuestos por su primera palabra;
  - el original trata como documentación las lecturas de `/tmp` y de `~/.claude`;
  - el original trata `git show`, `diff` y `grep` como orquestación;
  - el original no reconoce `cp`, `mkdir` ni `rm` como ediciones;
  - el original trata las herramientas web como orquestación.

  En `a209cd0` se clasificaron 2 054 llamadas que el Eval no categorizaba por el nombre de la herramienta. Siguen sin categoría 492 comandos de terminal.
- **Delegabilidad.** No se estimó, porque requiere etiquetas de un revisor independiente. La muestra se genera con `history --sample-per-stratum N` y las etiquetas se cargan con `--labels`.

**Criterios para aceptar una mejora.**

- Comparar con `compare` solo informes de la misma suite, división, esfuerzo, versión de Claude Code, presupuesto y repeticiones.
- Una variante mejora si aumenta las rutas aceptables entre los casos decididos y cumple todas estas condiciones:
  - no reduce la calidad de las pruebas de aceptación ni de la rúbrica;
  - no añade fallos de privacidad o permisos;
  - no aumenta las preguntas al dueño;
  - no aumenta el costo por caso resuelto.
- La diferencia debe superar la variación observada entre repeticiones del mismo modelo. Para decidir hacen falta al menos 3 repeticiones por caso y modelo.
- Ninguna variante se elige por reducir el porcentaje de llamadas propias.
- La reserva se abre una sola vez, para la candidata elegida.
