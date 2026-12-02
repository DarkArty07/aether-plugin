# Diseño corto: Neon en agy, aviso de modelos que no se pierde y harness sin pago

## Palabras del dueño

- Al saber que el aviso de Neon se perdió: «NO llego la notifiacion de cuando arrivo? se supone que teniamos un sistema para eso no?» y «que podemos hacer para que sea mas proactivo?».
- Sobre las dos propuestas (punto 1: el aviso se repite en cada sesión hasta que el modelo esté en la configuración o se descarte con un comando; punto 2: al detectar un modelo nuevo el sistema abre un issue con la evidencia, uno solo por modelo): «haz el punto 1 y 2 y ademas haz la comtaibildiad con neon».
- «dejamos fuera a carbon y argon. decidelo tu en base a lo que sabes y comenizna cotnruisr d emanera autonoma».
- «Tambien encesitoq ue quites los harness que ya nbo tengo subricipcion acutlamente solo uso agy y claude porque estan dando errtores de factruacion, de prefencia agregar manejo de errores cuando lo dejo de pagar apra que ya no pase esto».

## Problema

- El aviso diario de modelos (spec 043, A129) detectó Gemini 4 Neon en agy desde el 19 de noviembre. Salió como una línea al iniciar sesiones de otros proyectos, se marcó como visto y no volvió a salir mientras la lista no cambió. Nadie lo convirtió en trabajo: el issue #324 sigue abierto.
- agy 1.5.21 rechaza `gemini-4-argon-high` desde el 1 de diciembre («is not recognized as a known model»), y los asientos de diseño que usaban Argon caen a Claude (#329).
- Codex («The 'gpt-6.2-sol' model is not supported when using Codex with a ChatGPT account») y Muse («API error 402 … Billing verification failed») fallan por falta de pago. Aether los vuelve a elegir en cada llamada, falla en segundos y cae al siguiente candidato; el dueño no se entera (#328).

## Cifras

Artificial Analysis, páginas leídas el 2026-12-01 (`plugins/aether/config/models/aa-pages.json`; registro en `evidence/aa-reading-2026-12-01.txt`). Inteligencia / costo por tarea del índice:

- Gemini 4 Neon: low 44.1 / US$ 0.882 · medium 54.9 / 1.905 · high 59.8 / 3.743 · xhigh 61.5 / 6.445.
- Gemini 4 Hydrogen: low 26.9 / 0.367 · medium 41.1 / 0.798 · high 51.0 / 1.873 · xhigh 54.1 / 3.16.
- Gemini 4 Carbon: low 54.2 / 7.187 · medium 58.4 / 6.586 · high 60.1 / 7.756 (la página `gemini-4-carbon-high` no existe; el high es `gemini-4-carbon`).
- Gemini 4 Argon high: 50.5 / 7.062.
- Referencias de Claude: Haiku high 30.0, Haiku xhigh 34.6, Sonnet high 41.5, Sonnet xhigh 49.9, Opus high 51.8, Opus xhigh 57.5.

Neon domina a Argon (más puntos por la cuarta parte) y a Carbon (lo mismo o más por la mitad o menos). Hydrogen sigue siendo el más barato de agy hasta el nivel Opus high.

## Parte A: Neon en la tabla de agy (tarea T1)

1. `plugins/aether/config/lanes.json`, harness `agy`:
   - `groups`: quitar `argon`; añadir `neon: "Gemini Models"`. Neon tiene su clave propia en el grupo de `/usage` «Gemini Models», como Hydrogen; un rechazo de cuota marca solo su clave (lib/harness/agy.js ya lo hace por clave).
   - `models`: quitar `gemini-4-argon`; añadir `gemini-4-neon` con `group: "neon"`, `roles: ["implementer", "supervisor", "reviewer", "judge", "writer", "examiner"]`, `aa: { slug: "gemini-4-neon-high", intelligence: 59.8, terminalBench: 0.616, checked: "2026-12-01" }` y una nota con la fecha, la versión de agy y las palabras del dueño.
   - Hydrogen conserva sus roles; sus cifras `aa` pasan a las del 1 de diciembre.
2. `plugins/aether/config/pairs.json`: quitar `agy/gemini-4-argon@high`; añadir `agy/gemini-4-neon@low|medium|high|xhigh` (slugs `gemini-4-neon-low`, `gemini-4-neon-medium`, `gemini-4-neon-high` y `gemini-4-neon` para xhigh; `group: "neon"`, `family: "gemini-4-neon"`). Después, `node scripts/refresh-lanes.js --write` pone en todas las filas las cifras de la lectura del 1 de diciembre, que ya está en `aa-pages.json`. Sin red: no se vuelve a leer ninguna página.
3. `plugins/aether/config/models/harness-models.json`, harness `agy`: la lista de `agy models` de agy 1.5.21 (2026-12-01):
   `gemini-4-neon-high, gemini-4-neon-xhigh, gemini-4-neon-medium, gemini-4-neon-low, gemini-4-carbon-medium, gemini-4-carbon-high, gemini-4-carbon-low, gemini-4-hydrogen-high, gemini-4-hydrogen-xhigh, gemini-4-hydrogen-medium, gemini-4-hydrogen-low, gemini-pro-orchestrator-neon, gemini-pro-orchestrator, gemini-pro-orchestrator-argon, claude-opus-5-5-low, claude-opus-5-5-medium, claude-opus-5-5-high, claude-sonnet-5-5-low, claude-sonnet-5-5-medium, claude-sonnet-5-5-high`.
   - `capturedAt: "2026-12-01"`, `listedBy: "agy models (agy 1.5.21)"`.
   - Argon va a `superseded` (`by: "gemini-4-neon"`, `on: "2026-12-01"`, con las palabras «dejamos fuera a carbon y argon» y el rechazo de agy 1.5.21).
   - Carbon queda fuera de la elección con su motivo: dominado por Neon con las cifras de arriba, y las palabras del dueño. Usar la sección que el índice de modelos (`scripts/build-models-index.js`) ya lee para los excluidos; si no hay una, `outOfScope`.
   - Las tres entradas `gemini-pro-orchestrator*` van a `outOfScope`: combinan un planificador y un ejecutor y no tienen página en Artificial Analysis.
   - Con esto, el aviso diario de agy ya no nombra nada como nuevo ni como retirado.
4. `node scripts/build-models-index.js --write` rehace `config/models/models.json` y el bloque del README.
5. `plugins/aether/config/models/profiles.json` y `config/prices.json`: Neon a US$ 3 / 15 / 0.15 por millón (entrada, salida, lectura de caché; página de Artificial Analysis del 1 de diciembre) donde estos archivos llevan los modelos de agy; Argon sale de donde estaba como modelo en uso.
6. Comentarios de `lib/harness/agy.js`, `lib/seats.js` y `lib/lane-marks.js` que nombran a Argon como modelo actual: corregirlos. No cambiar lógica.
7. Tests: los que leen la tabla enviada y fijan Argon pasan a Neon. Los que llevan una tabla propia de prueba pueden conservar a Argon como dato de prueba. Test nuevo `tests/neon-placement.test.js`, con el patrón de `tests/hydrogen-placement.test.js`: solo agy instalado, los grupos `hydrogen` y `neon` abiertos y el grupo `claude` seco. Afirma:
   - implementer en Haiku high, Haiku xhigh y Sonnet high → `agy/gemini-4-hydrogen@medium`;
   - implementer en Opus high → `agy/gemini-4-hydrogen@high`;
   - implementer en Opus xhigh → `agy/gemini-4-neon@high`;
   - supervisor y reviewer en Opus high → `agy/gemini-4-neon@medium`, y en Opus xhigh → `agy/gemini-4-neon@high`;
   - un asiento de diseño (writer, judge, examiner) toma Neon;
   - ningún candidato es Argon ni Carbon.
8. Docs que describen la tabla actual (`docs/guide/lanes.md`, `docs/guide/design-seats.md`, `docs/guide/options.md`, `docs/models/README.md`, `docs/reference/artificial-analysis.md`): Neon en lugar de Argon. Los documentos históricos (`docs/changelog.md`, `docs/decisions.md`, `docs/handoff/`, `docs/models/artificial-analysis-2026-10-26.md`, `docs/roadmap.md`) no se tocan.

## Parte B: el aviso se repite y abre un issue (tarea T2)

1. **Pendientes.** Un modelo es pendiente cuando la última lectura diaria lo da por nuevo o retirado, la tabla actual (`harness-models.json`, comparada con `compare` de `lib/model-listing.js` en el momento del aviso, sin volver a listar) todavía no lo conoce y no está descartado. Así, el modelo sale del aviso en cuanto entra en la tabla instalada, sin esperar a la siguiente lectura.
2. **El aviso se repite.** Cada inicio de una sesión del Lead muestra la línea mientras quede un pendiente: en pantalla (`systemMessage`) al arrancar y en el contexto en resume, clear y compact. Se quita la supresión por `noticed` y `sameDifferences` para los pendientes. La línea agrupa los esfuerzos de un mismo modelo (`gemini-4-neon (low, medium, high, xhigh)`), respeta el límite de 400 caracteres y termina con el comando para descartarlo. Su idioma sigue la regla de la línea de bienvenida.
3. **Descartar.** `aether-observe models-dismiss <harness> <modelo> [--reason <texto>]` añade la entrada a `<dataDir>/model-watch/dismissed.json` (harness, modelo, hora, motivo) y dice qué descartó. `<modelo>` acepta el id con esfuerzo o el modelo base, que cubre todos sus esfuerzos. `aether-observe models-dismiss --list` muestra los descartados. Escritura atómica (`writeAtomic` de `lib/common.js`).
4. **Un issue por modelo nuevo.** El trabajador diario (`aether-observe models-read`, que ya corre desacoplado del arranque) abre, cuando la opción `autoissue` está activa en la instalación de desarrollo (`autoIssueOn` de `lib/observe.js`), un issue por cada modelo base nuevo y pendiente, no por cada esfuerzo, en el repositorio del plugin:
   - título `Modelo nuevo en <harness>: <modelo base>`;
   - cuerpo con el harness, su versión si la lectura la tiene (si no, «no leída»), la fecha, los ids listados de ese modelo y el comando para descartarlo;
   - etiqueta `aether-observe`.
   Reutiliza lo de `lib/observe-issue.js`: `repoOf`, la llamada a `gh` con plazo, el registro `observe/issues-filed.json`, el candado y el marcador en el cuerpo. Un modelo con issue abierto o cerrado no abre otro, ni en otra máquina ni en otro directorio de datos. Un modelo retirado o descartado no abre issue. La instalación estándar no abre ninguno. Un fallo de `gh` no rompe la lectura.
5. Docs: `docs/guide/observe.md` (o la página que hoy describe el aviso de modelos) explica la repetición, el comando y el issue. `aether-observe` lista el verbo nuevo en su uso.

## Parte C: harness sin pago (tarea T3, después de T1 y T2)

1. **Reconocer el error.** Junto a `lib/quota-refusal.js`, una función `billingRefusal(text)` y `billingIn(...texts)` reconocen un error de facturación o de plan y devuelven `{ message }` (la línea que coincide, recortada a 300 caracteres):
   - un 402 que nombra la facturación o el pago (Muse: «API error 402 … Billing verification failed. Billing Issue…»);
   - Codex sin plan: «model is not supported when using Codex with a ChatGPT account»;
   - textos claros de pago: «payment required», «billing issue», «billing verification failed», «insufficient credits» o «insufficient balance», «subscription expired», «subscription inactive» o «subscription canceled».
   No es facturación: el «Individual quota reached. Please upgrade your subscription…» de agy, que sigue siendo cuota, ni un 429 cualquiera.
2. **Leer donde se lee la cuota.** Cada camino que hoy llama a `refusalIn` (`lib/lane-calls.js`, `lib/delegate-calls.js`, `lib/seats.js`, `lib/router-marks.js`) mira también `billingIn` con los mismos textos y con la salida estándar de la llamada: el mensaje de Codex llega en stdout como `{"type":"turn.failed","error":{"message":…}}`. El adaptador de Codex (`lib/harness/codex.js`) pone ese mensaje en el motivo del fallo en lugar de solo la primera línea de stderr.
3. **La marca «sin pago».** Un error de facturación escribe una marca del harness entero, sin caducidad: `{ harness, at, message, reason: "billing" }` en `<dataDir>/lanes/marks/` (junto a las de cuota). Desde ese momento:
   - ninguna elección lo propone: cada par de ese harness pasa con motivo `unpaid`, antes de mirar la cuota;
   - la llamada que falló pasa en el acto al siguiente candidato, o a Claude si no queda ninguno, sin subir de escalón (como un par que falla al arrancar por cuota: se reemplaza, no se repite).
4. **Avisar al dueño.** Cada inicio de una sesión del Lead muestra, por cada harness marcado que siga en la opción `harnesses`, una línea con el harness, la fecha, el mensaje y cómo reactivarlo:
   `Aether: <harness> sin pago desde <fecha> («<mensaje>»). No se usa hasta que corras aether-lane billing-clear <harness> o lo quites de la opción harnesses.`
   Va en pantalla al arrancar y en el contexto en los demás inicios. Su idioma sigue la regla de la línea de bienvenida.
5. **Reactivar.** `aether-lane billing-clear <harness>` borra la marca y dice qué borró. `aether-lane quota` muestra «sin pago desde <fecha>» en ese harness.
6. Docs: `docs/guide/lanes.md` explica la marca, el aviso y el comando.

## Fuera

- Borrar el código de Codex, Grok, Cursor o Muse: el plugin es público y siguen siendo extras para quien los pague. El dueño apaga los suyos con la opción `harnesses`.
- Cambiar la opción `harnesses` del dueño: aether-guard no deja que un agente escriba la configuración de Claude Code.
- Reintentar sola, cada cierto tiempo, una llamada a un harness sin pago.
- Llamadas pagadas de prueba a Neon.
- Carbon y Argon como candidatos.
