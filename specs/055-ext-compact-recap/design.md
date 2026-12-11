# Diseño corto 055: en aeth-ext, la compactación con el modelo externo y el recap apagado

## Intención

El dueño usa aeth-ext para no usar los modelos de Anthropic, y la sesión los sigue usando para compactar y para el recap:

- «muchas veces cuando uso aeth ext, lo uso porque no quiero usar los modelos de antropic, y no se si pasa que sigo usando el modelo de antrpoci, para que cosas lo sigo usando, por ejemplo quien comprime, quien hace las demas cosas?»
- «creo que habria que cambiqr la comptacion y recap no?»
- «recap lo apaga aeth ext al entrar, funciona de manera normal en situaciones normale spero en aeth-ext se apaga.»

Hoy la compactación usa el modelo de Anthropic de la sesión por la regla R16 de la spec 047, que fue un supuesto del Lead y no una decisión del dueño. Este diseño la reemplaza.

Hechos en que se apoya (Claude Code 2.1.345, aether-ext 0.3.5, leídos el 2026-12-10):
- aether-ext solo contesta `turn.step` del hilo principal (`hooks/register.mjs`, hook `turn.step`); el resumen de la compactación lo hace el núcleo en una petición aparte, fuera de `turn.step`, y aether-ext no engancha `session.compact`.
- El mod puede contestar `session.compact` en lugar del núcleo con `{ messages }` propios, o vetarlo con `{ skip }`; los disparadores son `manual`, `auto`, `plugin` y `precompute` (tipos del mod, `SessionCompactInput`, `SessionCompactTrigger`).
- El recap no tiene evento del mod. La variable `CLAUDE_CODE_ENABLE_AWAY_SUMMARY=0` lo apaga en esa sesión, por encima del ajuste `awaySummaryEnabled` y de `/config`, sin cambiar ningún archivo de ajustes (code.claude.com/docs/en/env-vars y settings-reference, vía Context7, 2026-12-10).

## Requisitos

- **R1. Recap apagado solo en aeth-ext.** El lanzador `launcher/aeth-ext` exporta `CLAUDE_CODE_ENABLE_AWAY_SUMMARY=0` antes de pasar al lanzador de Aether, aunque el shell traiga otro valor. No toca `awaySummaryEnabled` ni ningún archivo de ajustes: una sesión que no se lanzó con `aeth-ext` muestra el recap como siempre.
- **R2. La compactación del hilo principal la hace el modelo externo.** Mientras el modelo externo está activo, un hook de aether-ext en `session.compact` contesta los disparadores `manual`, `auto` y `plugin` del hilo principal (sin `agentId`): manda la conversación al punto de acceso configurado, con el modelo en vigor (el del selector o `AETH_EXT_MODEL`), una instrucción de resumen en la voz neutral de la spec 050 (sin texto de políticas de Anthropic, sin advertencias) más las instrucciones que el dueño escribió tras `/compact`, y sin herramientas. Devuelve como conversación nueva un mensaje `user` con el resumen. No llama a `next` en ese caso: nada de esa compactación va a Anthropic.
- **R3. Sin resumen adelantado.** Mientras el modelo externo está activo, el disparador `precompute` del hilo principal se veta con `{ skip }`: ni el núcleo resume en segundo plano con Claude ni aether-ext gasta una llamada al punto de acceso por adelantado.
- **R4. Si el punto de acceso falla, no se compacta y nada va a Claude.** Con error de conexión, error HTTP, flujo cortado, respuesta fuera del protocolo, resumen vacío o contexto excedido, el hook devuelve `{ skip }` con un motivo que nombra el host (nunca la clave) y la conversación queda como estaba, como R14 de la spec 047 hace con un paso. Con contexto excedido, el motivo dice que la conversación no cabe en la ventana del modelo externo.
- **R5. Lo demás sigue igual.** Pasan a `next` sin cambios: la compactación de un subagente o de un fork (`agentId` presente), la de una sesión dormida, y la de una sesión donde el modelo externo está apagado (`/aeth-ext off`, o `/model`, que lo apaga). En esos casos el hilo principal ya está en Claude.
- **R6. La compactación propia de aether-ext pasa por el mismo camino.** La que dispara `turn.complete` al llegar a `AETH_EXT_COMPACT_PCT` llama a `$.session.compact()` como hoy, con lo que también la contesta el modelo externo (R2); su aviso en la barra nombra el modelo que compacta.
- **R7. Documentación.** `docs/guide/aether-ext.md` dice que la compactación del hilo principal la hace el modelo externo, que el recap se apaga en la sesión, y qué sigue yendo a Anthropic: delegados, subagentes y agentes de los workflows, WebSearch y WebFetch, y un `/recap` que el dueño escriba a mano. `docs/decisions.md` lleva una entrada nueva que reemplaza R16 de la spec 047, con las palabras del dueño citadas arriba. El changelog lleva la entrada de la versión de aether-ext que lo publique.

## Supuestos

1. **El resumen reemplaza toda la conversación.** Se devuelve un solo mensaje con el resumen, sin mensajes conservados con su `handle`, para no romper pares de `tool_use` y `tool_result`. Reversible: conservar la cola es un cambio del hook.
2. **El texto del resumen pide lo que necesita el Lead para seguir**: lo pedido por el dueño con sus palabras, las decisiones, los archivos tocados, el trabajo en curso y el paso siguiente. Va como constante junto a `NEUTRAL` en `hooks/protocol.mjs`.
3. **Contexto excedido no recorta la conversación.** Se reporta (R4). Recortar los mensajes viejos para que quepa queda fuera.
4. **El valor de la variable del recap se fuerza a `0`**, porque el dueño pidió que en aeth-ext se apague, sin excepción por el shell.

## Fuera

- Mandar al modelo externo el `/recap` manual, el título de la sesión, las sugerencias de prompt o el resumen de páginas de WebFetch.
- Contar las llamadas del modelo externo en `aether-report` (fuera ya en la spec 047).
- Cambiar los delegados, los subagentes o los workflows: siguen en Claude, o en otros harnesses con superdelegación.

## Archivos y pruebas

- `plugins/aether-ext/launcher/aeth-ext`: R1. Prueba en `tests/aether-ext-launcher.test.js`: la variable llega en `0` al lanzador de Aether, también con el shell en `1`.
- `plugins/aether-ext/hooks/register.mjs`: el hook `session.compact` (R2 a R6), que reutiliza la configuración memoizada, el modelo en vigor y el proceso `hooks/stream.mjs` del paso. `plugins/aether-ext/hooks/protocol.mjs`: la instrucción de resumen. Pruebas en `hooks/register.test.ts` (corre con `npm run test:mod`) con el punto de acceso simulado: los tres disparadores contestados sin `next`; `precompute` vetado; cada fallo de R4 devuelve `skip` sin `next`; `agentId`, sesión dormida y modelo apagado pasan a `next`.
- `docs/guide/aether-ext.md`, `docs/decisions.md`, `docs/changelog.md`: R7, con `tests/aether-ext-docs.test.js` y `tests/docs-facts.test.js` en verde.

## Convivencia con la rama 054

La rama `feat/054-arreglos-de-uso`, en una corrida abierta de otra sesión, cambia `hooks/register.mjs` y `hooks/stream.mjs` de aether-ext. La construcción de este diseño parte de `main` después de que 054 se fusione; si 054 sigue abierta cuando el dueño dé el sí, parte de `origin/main` y resuelve el choque al fusionar.
