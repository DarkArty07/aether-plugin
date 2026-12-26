# Estabilizar Aether 1.0.0 para Claude Code

- Date: 2026-12-20
- Status: Publicada en 1.0.0. El [informe de cierre](../../docs/handoff/2026-12-21-aether-1.0.0.md) distingue las verificaciones de la versión y los riesgos pendientes. La [074](../074-aether-2-monorepo/spec.md) aborda la integración de los demás anfitriones.
- Intent: `specs/068-estabilizacion-1-0/intent.md`. Palabras del dueño: «Trabaja autonomamente para lanzar la 1.0.0»; «Quieor dejar de usar claude code como harness pricnipal y migrar a codex.»; «no quiero estar porteando hacia multiharness en minors. Por eso me gustaria hacerlo solo en majors para evitar estar trabjando demas.»

## Criteria

- C1: Los topes de tiempo, gasto y cuota frenan trabajo nuevo y no retroceden por perder evidencia. «Trabaja autonomamente para lanzar la 1.0.0». Evidence: pruebas con evidencia sintética (nunca registros reales alterados) reproducen #394 (una ventana con 13 integraciones y sin pausa de cuota no pierde 3 h 23 min 52 s como suspensión) y #384 (el gasto de la corrida no baja de US$ 124.03 a 36.98 al finalizar el swarm), y comprueban que el estado y el rechazo de nuevos lanzamientos coinciden en cada tope.
- C2: Las decisiones protegidas sobreviven a fallos de registro. «Trabaja autonomamente para lanzar la 1.0.0». Evidence: pruebas de `aether-guard` en modo `enforce` con el registro de pendientes imposible de escribir (#220), y pruebas del retiro de pendientes de skills con una escritura simultánea de otra clase (#374).
- C3: No se pierde aprendizaje. «Trabaja autonomamente para lanzar la 1.0.0». Evidence: pruebas de dos operaciones simultáneas sobre el mismo libro de lecciones (#393) y de restauración de una regla con dos copias de trabajo que comparten identificador (#392), que leen también datos anteriores.
- C4: Reanudar un swarm no pierde ni paga dos veces el trabajo. «Trabaja autonomamente para lanzar la 1.0.0». Evidence: una prueba de flujo de trabajo con un plan de tres tareas por tandas `--only`, interrupción y reanudación con base avanzada (#363, #361).
- C5: Los riesgos condicionados quedan verificados y con evidencia por separado, y solo se corrigen los impedimentos reales. «Trabaja autonomamente para lanzar la 1.0.0» y «Quieor dejar de usar claude code como harness pricnipal y migrar a codex.» (esta segunda frase respalda #396, el ejecutor de Codex). Evidence: una nota de evidencia por issue (#344, #223, #321, #368, #360, #362, #385, #396) que dice si el riesgo es real, con la prueba que lo muestra o el límite verificado con sustitutos.
- C6: Existe una candidata distribuible 1.0.0 que sirve de referencia para otros anfitriones sin construir el port. «Quieor dejar de usar claude code como harness pricnipal y migrar a codex.» y «no quiero estar porteando hacia multiharness en minors. Por eso me gustaria hacerlo solo en majors para evitar estar trabjando demas.» Evidence: versión y documentación unificadas, instalación limpia y actualización desde 0.56.0 en entornos desechables, la vuelta atrás a 0.56.0, las comprobaciones de sesión no Lead, uso directo, delegación y swarm con solo Claude y con un ejecutor externo simulado (R18), el examen independiente, la revisión final sin problemas críticos o importantes y `npm run check` íntegro en verde.

## User scenarios

- S1 (C1): Dado un swarm con 13 integraciones en una ventana sin pausa de cuota y con un latido tardío, cuando se calcula el tiempo suspendido, entonces el tiempo con trabajo acreditado no se descuenta, una suspensión real se conserva y dos pausas solapadas cuentan una vez.
- S2 (C1): Dada una corrida que gastó US$ 124.03 antes de finalizar el swarm, cuando el swarm termina, entonces el gasto mostrado no baja y cada llamada se atribuye una sola vez, con datos compartidos y privados separados por defecto, sin cruzar configuraciones explícitas, sesiones ni repositorios.
- S3 (C1): Dada una corrida que alcanza el tope de tiempo, de gasto o de cuota, cuando se consulta su estado y se intenta un lanzamiento nuevo, entonces un campo medible del estado (el resultado `ceiling` o el motivo del rechazo, no un texto fijo) indica el tope alcanzado y el lanzamiento se rechaza, en cada uno de los tres topes; y si el estado no lo indica, el lanzamiento no se rechaza.
- S4 (C2): Dada una sesión Lead en `enforce`, cuando una acción irreversible sin permiso válido no puede anotarse como pendiente, entonces sigue denegada.
- S5 (C2): Dado el modo informativo, una acción autorizada, una lectura legítima o una sesión que no es Lead, cuando ocurre un fallo de registro, entonces nada cambia respecto de hoy.
- S6 (C2): Dado un retiro de pendientes de skills en curso, cuando entra una entrada de otra clase al mismo tiempo, entonces la entrada nueva se conserva.
- S7 (C3): Dadas dos operaciones simultáneas sobre el mismo libro de lecciones, cuando ambas terminan, entonces las dos actualizaciones y el historial están presentes y el archivo nunca se lee en un estado intermedio corrupto.
- S8 (C3): Dadas dos copias de trabajo con una regla de mismo identificador, cuando se restaura la regla, entonces el historial de una no se mezcla con el de la otra y la versión vigente queda recuperable.
- S9 (C4): Dada una unidad guardada con su parche, cuando se reanuda con la base avanzada por otras integraciones, entonces recibe ese avance antes de evaluar el nuevo intento; si hay conflicto, la unidad queda bloqueada de forma explícita y recuperable y no se cuenta contra la calidad del agente.
- S10 (C4): Dado un plan de tres tareas ejecutado en dos tandas `--only`, cuando la primera tanda termina con unidades del plan sin hacer, entonces no hay revisión final; cuando la última tanda integra todo, entonces el conjunto integrado se revisa una vez.
- S11 (C5): Dado cada issue de la lista de C5, cuando se verifica, entonces queda una nota de evidencia que lo clasifica como real, no real o no verificable con sustitutos, y solo los reales con impacto sobre la protección de datos, la vigencia de límites, la verificación del trabajo o la certificación se corrigen.
- S12 (C6): Dado un entorno desechable con 0.56.0 instalado y con configuración, permisos, memoria, lecciones, planes y continuidad, cuando se actualiza a 1.0.0, entonces todo se conserva sin ensanchar autorizaciones y se puede volver a 0.56.0.
- S13 (C6): Dado un entorno desechable limpio, cuando se instala 1.0.0, entonces una sesión no Lead queda inactiva y el uso directo, la delegación y el swarm funcionan con solo Claude y con un ejecutor externo simulado.

## Requirements

- R1: El cálculo del tiempo suspendido de una corrida no descuenta una ventana en la que hay trabajo acreditado (integraciones, resultados de delegados) aunque el latido llegue tarde; conserva la suspensión real y une pausas solapadas sin duplicar. Sirve a: C1.
- R2: El gasto de una corrida se atribuye una sola vez a lo largo de su vida y no disminuye al finalizar el swarm, con datos compartidos y privados separados por defecto y sin mezclar configuraciones explícitas, sesiones ni repositorios distintos. Sirve a: C1.
- R3: Para cada tope (tiempo, gasto y pausa de cuota), el estado de la corrida y el rechazo de nuevos lanzamientos (`aether-delegate begin`, `aether-plan compile`, `/aether:design`) coinciden en ambos sentidos: para cada tope, el estado informa tope alcanzado si y solo si `aether-delegate begin`, `aether-plan compile` y `/aether:design` rechazan; ninguno de los dos ocurre sin el otro. Sirve a: C1.
- R4: Las pruebas de R1 a R3 usan solo evidencia sintética y no modifican registros reales. Sirve a: C1.
- R5: En modo `enforce`, una acción ya identificada como irreversible sin permiso válido sigue denegada cuando no se puede anotar el pendiente; el modo informativo, las acciones autorizadas, las lecturas legítimas y la inactividad fuera de una sesión Lead no cambian, y no se añaden clases de acciones ni se cambia la clasificación. Sirve a: C2.
- R6: El retiro de pendientes de skills conserva una entrada que llega al mismo tiempo, incluida una de otra clase. Sirve a: C2.
- R7: Dos operaciones simultáneas sobre el mismo libro de lecciones conservan ambas actualizaciones y el historial, y ningún lector ve un estado intermedio corrupto; los datos escritos antes de 1.0.0 siguen siendo legibles. Sirve a: C3.
- R8: Restaurar una regla no mezcla el historial de dos copias de trabajo con el mismo identificador y no descarta la versión vigente sin dejarla recuperable. De los issues agrupados con #392 y #393 solo se tratan los riesgos de integridad descritos. Sirve a: C3.
- R9: Una unidad guardada conserva su parche y recibe el avance de la integración antes de evaluar un nuevo intento; un conflicto bloquea la unidad de forma explícita y recuperable y no cuenta como fallo de calidad del agente ni asciende en la escalera. Sirve a: C4.
- R10: Una tanda `--only` completa no dispara la revisión final mientras falten unidades del plan entero; el cierre revisa el conjunto integrado una sola vez, respeta una solicitud explícita de revisión y no altera el alcance de una ejecución completa. Sirve a: C4.
- R11: Una prueba de flujo de trabajo, con agentes simulados y sin gasto, recorre un plan de tres tareas por tandas, una interrupción y una reanudación con la base avanzada, y comprueba R9 y R10. Sirve a: C4.
- R12: Cada issue de C5 (#344, #223, #321, #368, #360, #362, #385, #396) se verifica por separado y deja evidencia propia, con los aspectos que nombra la tarjeta: #344 atribución del gasto en segundo plano; #223 alcance y revocación; #321 revisión al instalar skills y entorno del listado de modelos; #368 que un rechazo de apertura no deja autonomía ficticia; #360 saturación frente a defecto del trabajo; #362 temporales propios de las pruebas; #385 independencia de variables de sesión heredadas; #396 bloqueo real frente a restricciones del ejecutor de Codex y validación en el anfitrión. Sirve a: C5.
- R13: Solo se corrige un issue de C5 cuando la verificación muestra un impedimento real a la protección de datos, la vigencia de límites, la verificación del trabajo o la certificación de la versión; no se abren permisos de sandbox de forma global y no se trata cualquier bloqueo como reintento. Sirve a: C5.
- R14: Donde falta evidencia de un proveedor real, la evidencia describe el límite verificado con sustitutos y no se hace ninguna llamada de pago. Sirve a: C5.
- R15: La versión 1.0.0 del plugin principal es la misma en `plugin.json`, la fijación de `tests/launcher.test.js`, la línea `Version` y la insignia de versión del README (`README.md:14`), la primera línea `Version` del changelog, las dos etiquetas de versión de `site/index.html`, `docs/roadmap.md` (líneas 3 y 9), las fijaciones de `tests/codex-release.test.js` (líneas 10-35) y de `tests/docs-facts.test.js` (línea 660), las referencias y la documentación, sin reescribir la historia de entregas anteriores ni cambiar la versión propia de `aether-ext`. Sirve a: C6.
- R16: La documentación declara el contrato compatible 1.x, el procedimiento de actualización desde 0.56.0 y el de vuelta atrás, y que el soporte a otros anfitriones se hará en versiones mayores y no en menores. Reescribe la política de versiones de `docs/contributing.md` (línea 118, hoy «While the major version is 0, a minor version (`0.Y.0`) may break compatibility») para 1.x: una versión menor no rompe el contrato compatible y solo una mayor puede hacerlo. Sirve a: C6.
- R17: Una prueba en entornos desechables comprueba que la instalación limpia y la actualización desde 0.56.0 conservan configuración, permisos, memoria, lecciones, planes y continuidad, sin ensanchar autorizaciones, y que la vuelta atrás funciona. Sin red y sin operaciones externas: 0.56.0 se instala desde un clon local en `fd0ff21` y la candidata desde otro clon local en su commit, ambos con `claude plugin marketplace add <ruta>` (instalación desde ruta local), cada entorno con su propio `CLAUDE_CONFIG_DIR`, `HOME` y `AETHER_DATA_DIR`; la vuelta atrás reinstala el clon de 0.56.0 y no usa la etiqueta `aether--v1.0.0`, que no existe antes de publicar, ni el procedimiento de `docs/guide/maintenance.md` que descarga una etiqueta de GitHub. Como necesita la CLI `claude`, no forma parte de `npm test`: es una comprobación con guion (`scripts/`) cuya salida se registra y se cita en la evidencia de C6; `npm run check` no la sustituye ni la contiene. Sirve a: C6.
- R18: Pruebas con agentes y ejecutor simulados comprueban una sesión no Lead (sin efectos), el uso directo, la delegación y el swarm con solo Claude y con un ejecutor externo simulado. Sirve a: C6.
- R19: La candidata pasa el examen independiente, una revisión final sin problemas críticos o importantes y `npm run check` íntegro (`npm test`, `npm run test:mod`, `npm run validate`), incluso cuando una falla ya existía antes de este trabajo. Sirve a: C6.

## Proposals

None.

## Assumptions

- Los topes de C1 son el de tiempo, el de gasto y la pausa de cuota; si el código tiene otros, entran con el mismo criterio de coincidencia entre estado y rechazo. Base: «cualquiera de los topes» en la tarjeta. El dueño puede acotarlo.
- La evidencia de C5 de cada issue se registra en un comentario del propio issue, que publica el Lead al cierre (ni las unidades ni las pruebas escriben en GitHub); las pruebas que la sustentan quedan en `tests/`, y no se crean archivos de notas en `specs/` porque las observaciones viven solo en issues. No se cierra ningún issue de C5 solo por la nota. Base: la tarjeta excluye «cierres indiscriminados de issues» y la regla del repositorio de que un issue se cierra cuando su arreglo está hecho.
- «Vuelta atrás» significa reinstalar 0.56.0 y conservar los datos del usuario legibles por ella; no se promete que una 0.56.0 lea datos nuevos escritos solo por 1.0.0 más allá de lo ya legible. Base: la tarjeta pide «reversibles» sin definir el alcance.
- El contrato 1.x se limita a lo que el dueño usa: bins `aether-*`, formato de `spec/plan/tasks`, opciones de `userConfig` y formatos de datos en `~/.aether/` y `.agents/`. Base: es la superficie que el dueño usa, no una que la documentación ya declare estable (hoy ninguna lo hace). El dueño puede acotarla.
- El número 1.0.0 en el sitio y las referencias cambia solo donde hoy aparece como versión vigente del plugin principal. Base: R15 conserva la historia.

## Irreversible actions

Ninguna la ejecuta este trabajo (ni el diseño ni las unidades); la tarjeta pide gestionarlas tras validar la candidata y con autorización aparte. Quedan declaradas para el cierre:

- merge-main: integrar la rama `release/1.0.0` en `main` desde una copia de trabajo de `main` (`git merge --no-ff release/1.0.0`) o mediante un PR, según autorice el dueño; después el checkout principal de `main` avanza solo con `git merge --ff-only` y solo si está en `main`, limpio y sin otra sesión trabajando en esa carpeta; si no se cumple, se avisa cuántos commits va atrás.
- push: `git push origin main`.
- publish: etiquetar y publicar la versión con `claude plugin tag plugins/aether` (etiqueta `aether--v1.0.0`) y `git push origin aether--v1.0.0`.
- Actualizar el plugin instalado en el perfil real del dueño con `claude plugin update aether`: no es una de las clases del guard para este documento y se hace solo con su autorización aparte.

## Out of scope

- Aether Engine, el port a otro anfitrión o cambios en otros repositorios.
- Catálogo o política de modelos; cambios de configuración global; autocompactación.
- Evaluaciones pagadas y cualquier llamada de pago o a proveedores reales en pruebas.
- Limpieza global de temporales y cierres indiscriminados de issues.
- Convertir los demás issues abiertos (hasta 50) en condiciones del lanzamiento.
- Cambiar la versión propia de `aether-ext` o reescribir la historia de entregas.
- Publicar, integrar en `main` o instalar en perfiles reales como parte del diseño o de las unidades.
