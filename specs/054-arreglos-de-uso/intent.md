# Tarjeta de intención: 054, arreglos del análisis de uso

## Palabras del dueño

- Sobre el análisis de uso (2026-12-10): «Hazlo abre esos issues». Y sobre los harnesses externos: «lo de las lanes estaba de acuerdo yo sabia que iba a pasar eso porque ya no pago».
- Sobre el alcance, cuando el Lead separó 25 issues que se pueden arreglar sin una decisión de arquitectura suya y 19 que sí la necesitan: «harias ersos 25 no?».
- El permiso: «trabjalo autonomamente». Aprobó el plan de la corrida con un techo de 14 h y US$ 300.
- Sobre dos recomendaciones del Lead, «dejar pasar esa limpieza sin preguntar, solo dentro de esas copias» y «que siempre haya una revisión más después de arreglar errores graves»: «si a las dos recomendaciones».

## Lo que el dueño confirmó

Del 18 de noviembre al 10 de diciembre de 2026 hubo unas 130 sesiones de Aether (0.46.0 a 0.49.0) en 14 proyectos. El análisis abrió issues con su evidencia. Esta feature arregla los 25 que no necesitan una decisión de arquitectura del dueño, y nada más.

Cada issue tiene su evidencia y sus comentarios en GitHub. El Writer lee cada uno con `gh issue view <n> --comments` antes de escribir su requisito. Los planes externos (agy, codex, muse) ya no están pagados, así que ningún arreglo hace llamadas reales a un harness.

## Criterios (qué y por qué)

Cada criterio cita el issue que lo origina; el «por qué» es la evidencia de uso de ese issue.

### Guard y avisos de inicio
- **#345.** aether-guard no rechaza un comando que solo lee el registro de autonomía, los estados de corrida (`run.json`, `grants.json`, `trusted.json`) o los ajustes y hooks de Claude Code (`~/.claude/settings.json`), ni uno que solo los nombra dentro de un texto (el mensaje de un commit o de un veredicto). Las escrituras se siguen rechazando, y la escritura al diario por Bash con una variable (`D=…/diary.md && cat > $D`) se permite, igual que con Write. Por qué: 27 de 82 rechazos del periodo fueron falsos positivos y obligaron a leer con Read.
- **#351.** La limpieza del worktree de un delegado o de una unidad de Aether (`git reset --hard`, `git merge --ff-only` cuyo destino es esa copia) no cuenta como `delete`. Fuera de esas copias, la clase `delete` queda igual. Por qué: 10 de las 25 entradas de `pending.jsonl` eran esa limpieza, y el dueño respondió «si a las dos recomendaciones».
- **#347.** La nota de inicio «Unmerged work» compara con la rama por defecto del remoto (`origin/main` o la que corresponda, con lo último conocido), no con el `main` local, que en el checkout principal se queda atrás porque ahí nadie hace pull. Por qué: listó como sin fusionar una rama que el PR #338 ya había fusionado.

### Delegados
- **#118, #323, #326.** Las fallas silenciosas de `register.ops-run` (`spawn-failed`), `register.brake-settings-start` (`settings-unreadable`) y `delegate.answer` (`write-failed`) tienen la causa arreglada, no solo registrada. Por qué: `register.ops-run` falló 129 veces después de cerrarse el #118.
- **#325.** `AETHER-OWNS` con globs separados por espacios se interpreta bien en el lanzamiento, en la vía externa y en el `approve`, o se rechaza al lanzar con un mensaje claro; nunca se acepta al lanzar y falla después.
- **#330.** Un timeout de `aether-delegate begin` bajo carga no deja la llamada `Agent` corriendo fuera de la escalera sin rastro: o la llamada no corre, o el log lo registra. Por qué: 44 fallas `delegate.begin` `handler-timeout` en el periodo, sin ninguna línea en el log.
- **#336.** Una tarea de delegado no corre dos intentos a la vez: una reanudación o un reintento no arranca una corrida nueva mientras otra del mismo intento sigue viva, y el log no escribe varias líneas de resultado o de fin para un mismo intento. Además, un `approve` rechazado deja su línea en el log. Por qué: 21 intentos con resultados repetidos y 77 con varias líneas `ended`.

### Corridas largas
- **#346.** El barrido de inicio (`sweepStale`) no registra como enjambre abandonado una corrida de un solo delegado, no marca como abandonada una corrida que sigue viva (con llamadas o con su sesión activa), y distingue una corrida en pausa de una abandonada.
- **#348.** Ampliar el techo de una corrida interpreta las citas relativas («amplío 8 hrs», «48 horas más») como una suma al techo actual, y la misma cita no se aplica dos veces.
- **#349.** Después de arreglar hallazgos críticos de la revisión final, la corrida pide una revisión final más antes de poder declararse hecha, y el registro guarda qué pasó con cada hallazgo (arreglado, diferido a un issue o descartado). Por qué: 11 de 22 enjambres se cerraron en `not-ready`, y el dueño respondió «si a las dos recomendaciones».

### Gasto, cuota y observación
- **#341.** Las propuestas de calibración miden lo que dicen: las rondas de diseño se agrupan por diseño (no en un solo cubo «none»); el costo por tarea no se calcula con llamadas fallidas ni se compara llamada contra tarea; la lentitud no suma la duración de llamadas fallidas; las fallas por cuenta o por cuota no cuentan como falla del par. Un `PostToolUseFailure` cuyo texto es un éxito no se registra como falla.
- **#342.** Una pausa por cuota avisa al dueño por el canal que el plugin tiene; si no hay ninguno, lo dice en pantalla en vez de quedar en `no-channel`. La corrida se reanuda sola al volver la cuota, y la espera no cuenta contra las horas del techo.
- **#344.** El registro del gasto no tiene huecos: el techo en dólares de una corrida cuenta el gasto del Lead (como ya dice la regla de las corridas); una corrida queda atribuida a su sesión real; los modelos usados tienen precio (`muse-wonder-full-1.0`, `gemini-4-argon-high`); y el `startedAt` de una sesión no se reescribe al reanudarla.

### Exámenes
- **#319, #327.** Un diseño corto sobre el plan o las tareas no borra el examen completo de la feature: suma o actualiza las pruebas del cambio, y `aether-exam store` nunca borra un examen sin dejar copia.

### Harnesses (sin llamadas reales)
- **#340 (y #339).** Un rechazo por la cuenta (deshabilitada por el proveedor, autenticación vencida, facturación, modelo inexistente) se clasifica como tal y marca el par, para que las tareas siguientes no lo vuelvan a probar; la causa completa queda registrada (hoy `lib/harness/codex.js` corta stderr a la primera línea). El #339 es el aviso automático de este mismo caso y se cierra con él.
- **#320.** Una respuesta sin motivo de parada no se cierra sola como completa: el resultado guarda el motivo de parada cuando el harness lo da, y cuando no lo da, la respuesta queda pendiente del veredicto del Lead.

### Menores pendientes
- **#321** (43 hallazgos menores de la spec 045), **#331** (menores de la spec 047 y observaciones de la prueba real), **#333** (dos puntos de endurecimiento de la lista de modelos de aether-ext), **#332** (`aa-single-reader` falla cuando existe `.claude-plugin/types`) y **#335** (`npm run validate` falla en `--strict` con Claude Code 2.1.337).

### De la entrega
- `npm run check` pasa en la rama. La documentación sigue cuadrando con el código (`tests/docs-facts.test.js`). La versión 0.50.0 queda preparada en sus cuatro lugares (ver `docs/contributing.md`), con su entrada en el changelog.

## Fuera de alcance

- Los otros 19 issues abiertos: #1, #147, #202, #206, #207, #211, #212, #213, #216, #218, #219, #220, #222, #223, #225, #226, #322, #343 y #350.
- Cualquier llamada real a agy, codex, grok, cursor o muse.
- Integrar a `main`, hacer push, etiquetar, publicar o instalar: esperan el sí del dueño.

## Respuestas y supuestos

- Las dos decisiones del dueño (#349 y #351) son sus respuestas: «si a las dos recomendaciones».
- Supuesto del Lead (#319 y #327): se suman las pruebas del cambio al examen completo, en vez de reemplazarlo. Es reversible.
- Supuesto del Lead (#342): si no hay canal configurado, el aviso aparece en pantalla.
- Supuesto del Lead (#321 y #331): un menor que resulte necesitar una decisión del dueño no se construye; va a Propuestas y su issue queda abierto con una nota.
- El #339 no lleva código propio.
