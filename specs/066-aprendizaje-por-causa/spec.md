# Aprender de las causas, no del número de avisos

- Date: 2026-12-18
- Status: Draft
- Intent: `specs/066-aprendizaje-por-causa/intent.md` (palabras del dueño: «Revisa si hay cosas de utilidad». «Que sugerencia del sistema de aprendizaje recomeindas?» «trabajalo autonomamente»; el dueño aprobó el plan de cinco cambios).

## Criteria

- C1: Nueve menciones del mismo defecto en una ejecución son un caso; el Lead ve y previsualiza casos por causa y trabajo, con fuentes, fechas y dictámenes íntegros. «Nueve menciones del mismo defecto en una ejecución cuentan como un caso». Evidence: pruebas deterministas con un trabajo que menciona un defecto nueve veces y dan un solo caso; con otra raíz de worktree u otro número de línea dan el mismo caso y la ubicación original sigue guardada; dos defectos distintos con el mismo archivo, revisión y número de hallazgo dan dos casos; una decisión del Lead de unir o separar sobrevive a una segunda pasada.
- C2: Solo una regla reutilizable, redactada o validada por el Lead, entra en la memoria del proyecto; una incidencia se vincula a su issue sin crearlo ni duplicarlo, y una corrección no borra lo aprendido ni deja un defecto abierto. «Solo una regla reutilizable, redactada o validada por el Lead, entra en la memoria del proyecto». Evidence: pruebas en repositorios desechables que muestran que una mención cruda no llega a la memoria, que `ingest` sin bandera no escribe nada en el libro ni en la memoria, que vincular un issue no ejecuta ninguna creación ni consulta de red, y que un cierre con corrección y regla de un mismo caso deja la regla activa y la incidencia cerrada.
- C3: Se cuentan trabajos independientes: una skill se propone con dos ejecuciones y una regla de proyecto o comprobación con tres; la primera basta para conservar una regla validada. «Contar trabajos independientes». Evidence: pruebas que dan una propuesta de skill con dos trabajos, de regla o comprobación con tres, y ninguna con intentos, revisiones, relanzamientos o relecturas del mismo trabajo; una regla validada con un solo trabajo se conserva; una entrada antigua con tres menciones y sin identidad de trabajo se lee igual que antes (sigue activa y se inyecta), pero no produce propuesta de skill ni de regla.
- C4: Si el problema reaparece después de entregar la regla, se señala para revisarla, sin dar el silencio por éxito. «Si el problema reaparece después de entregarla, señalarlo para revisar la regla». Evidence: pruebas con delegados y unidades del enjambre en los tres estados (entregada en el encargo efectivo, omitida por límites, sin evidencia), una regla solo elegible o un plan solo compilado que no cuentan como entrega, y reintentos que no cambian la señal; un problema que reaparece en un trabajo posterior a la entrega señala la regla para revisión, y una entrega fechada después de la observación no la señala.
- C5: La depuración no pierde datos y se confirma de punta a punta. «Depurar sin perder datos». Evidence: pruebas en repositorios desechables del ciclo completo con restauración (incluido `ingest --drop`), de una escritura concurrente durante una depuración o una unión que no se pierde, de una escritura del libro en cada worktree sin tocar el de los otros y de una sola línea de aviso por caso pendiente, y una corrida local del Lead sobre una copia aislada de las 201 observaciones: todo sigue rastreable, la segunda pasada no cambia nada y ninguna causa se promueve por una sola ejecución.

## User scenarios

- S1. Dado un trabajo cuyas rondas mencionan nueve veces el mismo defecto, cuando el Lead previsualiza los casos, entonces ve un solo caso con las nueve fuentes, sus fechas y los dictámenes íntegros.
- S2. Dado el mismo defecto mencionado desde otra raíz de worktree y con otro número de línea, cuando se agrupa, entonces cae en el mismo caso y cada mención conserva su ubicación original.
- S3. Dados dos defectos distintos con archivo, revisión y número de hallazgo iguales, cuando se agrupa, entonces quedan en casos separados; y dadas dos paráfrasis de un mismo defecto, el Lead puede unirlas.
- S4. Dado un caso con una mención cruda y sin regla redactada o validada por el Lead, cuando se cierra la ejecución, entonces la memoria del proyecto no cambia y el caso queda pendiente de decisión.
- S5. Dada una incidencia con un issue de GitHub ya existente, cuando el Lead la vincula, entonces queda referenciada sin que se cree ni se duplique ningún issue.
- S6. Dado un caso que nace en una corrección y en una regla, cuando se cierra, entonces la incidencia figura corregida, no abierta, y la regla sigue activa.
- S7. Dado un mismo defecto visto en una tarea con cuatro intentos y dos revisiones, cuando se cuentan reincidencias, entonces cuenta como un trabajo; con dos trabajos independientes se propone una skill y con tres una regla de proyecto o comprobación.
- S8. Dada una regla entregada en el encargo efectivo de una tarea y un problema que reaparece en un trabajo posterior a la entrega, cuando se cierra, entonces la regla se señala para revisión.
- S9. Dada una regla solo elegible, o un plan compilado sin que el encargo la llevara, cuando el problema reaparece, entonces no se cuenta como reincidencia tras entrega y el estado dice omitida o sin evidencia, según el caso.
- S10. Dados duplicados confirmados o reglas obsoletas, cuando el Lead depura, entonces pasan a un archivo reversible con su traza y pueden restaurarse tal como estaban; lo mismo vale para los hallazgos que se descartan con `ingest --drop`.
- S11. Dada una entrada antigua del libro con tres menciones y sin identidad de trabajo, cuando se piden los candidatos, entonces su regla sigue activa y se inyecta, pero no se propone como skill ni como regla de proyecto; aparece aparte como entrada antigua para que el Lead decida.
- S12. Dado un problema que reaparece en un trabajo cuya observación es anterior a la entrega de la regla, cuando se cierra, entonces la regla no se señala; si la observación es posterior, sí.

## Requirements

- R1: El sistema agrupa las observaciones en casos por causa y por trabajo, de modo que varias menciones del mismo defecto en un mismo trabajo cuentan como un caso. Sirve a: C1
- R2: El Lead puede previsualizar los casos, antes de guardar nada, con sus fuentes, fechas y dictámenes íntegros. Sirve a: C1
- R3: Una coincidencia segura se agrupa aunque cambie la raíz del worktree o el número de línea, y cada mención conserva su ubicación original. Sirve a: C1
- R4: Dos defectos distintos no se confunden aunque coincidan el archivo, la revisión y el número de hallazgo. Sirve a: C1
- R5: El Lead puede unir paráfrasis en un caso y separar un caso ambiguo, y esa decisión se conserva. Sirve a: C1
- R6: Solo una regla reutilizable, redactada o validada por el Lead, entra en la memoria del proyecto; ninguna mención cruda ni agrupación automática lo hace. Una regla del Lead entra por `record` o por `ingest --keep <id>`, que es su validación; `ingest` sin bandera ya no registra cada hallazgo como regla. Sirve a: C2
- R7: Una incidencia se vincula a su issue de GitHub existente; el sistema no crea ni duplica issues por sí mismo. El Lead da el número o la dirección del issue y el sistema solo lo guarda en el caso: no llama a `gh` ni a ninguna red para confirmar que existe. Sirve a: C2
- R8: Una corrección no borra la regla aprendida ni deja la incidencia como defecto abierto. Sirve a: C2
- R9: El cierre trata por separado la incidencia y la regla, incluso cuando nacen del mismo caso. Sirve a: C2
- R10: La reincidencia se cuenta en trabajos independientes: se propone una skill con dos ejecuciones y una regla de proyecto o comprobación con tres; con una sola basta para conservar una regla ya validada. Un `record` con identidad de trabajo suma un acierto por trabajo distinto, no por llamada; un `record` sin identidad de trabajo cuenta como antes, porque es la acción explícita del Lead. Sirve a: C3
- R11: Los intentos, revisiones y relanzamientos del mismo trabajo, y la relectura de los mismos datos, no cuentan como reincidencias. En tareas sueltas la identidad del trabajo es el trabajo estable dentro de su sesión, no el intento. Sirve a: C3
- R12: Se mantienen la lectura de las evidencias antiguas y los identificadores previos; no se inventan trabajos para ellas ni se promueve automáticamente ninguna regla obligatoria. Una entrada antigua sin identidad de trabajo conserva su regla, sigue activa y se inyecta, pero sus aciertos no cuentan como trabajos independientes: `candidates` no la propone como skill ni como regla de proyecto y la lista aparte como entrada antigua, sin destino recomendado. Sirve a: C3
- R13: Al cierre, para cada delegado y unidad del enjambre se distingue si la regla se entregó en el encargo efectivo, se omitió por límites o no hay evidencia. Sirve a: C4
- R14: No basta que una regla sea elegible ni que se haya compilado un plan para contarla como entregada. Sirve a: C4
- R15: Solo cuentan las entregas anteriores a la observación del problema y de la tarea correspondiente, y los reintentos no alteran la señal. Sirve a: C4
- R16: El cierre muestra las reincidencias sobre trabajos evaluables (un trabajo evaluable es aquel cuyo estado de entrega es conocido: entregada u omitida; uno «sin evidencia» no es evaluable y se muestra aparte) y señala la regla para revisión cuando el problema reaparece tras su entrega; el silencio no se da por éxito ni se supone que la lección se obedeció. Sirve a: C4
- R17: La depuración mueve a un archivo reversible y trazable los duplicados confirmados, las reglas obsoletas y las cubiertas por una comprobación verificada, y puede restaurarlos; no se pierde ningún dato. Los hallazgos que se descartan con `ingest --drop` van al mismo archivo reversible, no se borran. Sirve a: C5
- R18: El aviso al Lead es por casos pendientes, no por cada mención. Sirve a: C5
- R19: Se respeta el libro de cada worktree y las escrituras concurrentes de otras sesiones: una línea que otra sesión agrega durante una depuración, una unión o un `ingest` no se pierde, y los casos, las decisiones del Lead y el archivo se escriben con la misma seguridad que la lista pendiente. Sirve a: C5
- R20: Las pruebas deterministas, en repositorios desechables, cubren el ciclo completo incluida la restauración. Sirve a: C5
- R21: Una corrida local, exclusiva del Lead, sobre una copia aislada de las 201 observaciones (la lista pendiente `.aether/lessons-pending.jsonl`) confirma que todo sigue rastreable, que la segunda pasada es estable y que ninguna causa se promueve por una sola ejecución; la muestra no se entrega a los agentes ni se versiona y las 201 entradas originales no se modifican. Sirve a: C5
- R22: Se conservan la CLI existente y las instrucciones de cierre, con guías en español e inglés; la clasificación no usa llamadas de modelo ni lectura de conversaciones y no añade dependencias. Sirve a: C1, C3
- R23: Cambia el significado de estos comandos y de sus pruebas. `ingest` sin bandera agrupa la lista pendiente en casos y deja pendiente todo caso sin regla del Lead; no escribe en el libro (antes registraba cada hallazgo). `ingest --keep <id>` registra la regla del caso nombrado, una sola vez y con un trabajo por cada trabajo distinto del caso, nunca por mención. `ingest --drop <id>` retira el hallazgo de la lista y lo archiva de forma reversible. `ingest --from <archivo>` agrupa las observaciones del archivo en casos con las mismas reglas, sin tocar la lista compartida y sin escribir reglas por sí mismo. `record` y `candidates` cambian como dicen R10 y R12. Deben cambiar las pruebas de `tests/lessons.test.js` que dan por hecho el registro de cada hallazgo (el `ingestPending` sin bandera de C3, «a flagless ingest keeps every finding», el vaciado de la lista de «after a flagless ingest that keeps everything» y las cuentas de `candidates` de C4 hechas con `record` sin trabajo). Deben seguir pasando las de la CLI de `record`, `list`, `match`, `retire` y `promote`, las de recuperación y escritura concurrente de la lista (R3), las del libro de cada worktree (R4), `--keep` y `--drop` por id de R2 y los avisos de arranque, con el texto ajustado al aviso por casos de R18. Sirve a: C2, C3

## Proposals

None.

## Assumptions

- A1. Los casos dudosos los decide el Lead durante el cierre habitual y no se delegan al dueño. Base: «El Lead decide casos dudosos durante el cierre habitual; no delegarlos al dueño». El dueño puede revertirlo.
- A2. La causa se reconoce por una huella determinista del defecto, sin ubicación absoluta ni número de línea, y la ambigüedad se deja al Lead. Base: la tarjeta pide agrupar «coincidencias seguras» y prohíbe llamadas de modelo; es un detalle de diseño reversible.
- A3. Los umbrales de dos y tres trabajos son los actuales del sistema (dos para skill, tres para regla o comprobación), ahora medidos en trabajos independientes. Base: C3.
- A4. El archivo reversible es un archivo local junto al libro, nunca un borrado. Base: «Archivo reversible y trazable»; el dueño puede elegir otro lugar.
- A5. La construcción se hace en una tanda, con revisión y examen; la reducción futura de errores reales no se mide en esta entrega. Base: «La reducción futura de errores reales no es demostrable en una sola ejecución».

- A6. Las 201 observaciones están en la lista pendiente `.aether/lessons-pending.jsonl`, no en el almacén de autoobservación (`observe`), que guarda identificadores, clases y conteos y no hallazgos con dictamen. Base: el caso que motiva la tarjeta, dos problemas mencionados en nueve rondas, son hallazgos con dictamen. Si no es así, el Lead lo corrige antes de la corrida de R21.
- A7. Los casos, las decisiones de unir o separar, los vínculos a issues y el archivo reversible son archivos locales junto a la lista pendiente y el libro, de solo agregar y con una línea por escritura. Base: R17, R19 y A4; es un detalle de diseño reversible.
- A8. El vínculo a un issue no se verifica en la red: el Lead responde por que el issue existe. Base: «sin crearlo ni duplicarlo automáticamente» y la exclusión de servicios; el dueño puede pedir una comprobación con `gh`.
- A9. Una identidad de trabajo para un `record` la da el Lead con un identificador estable; sin él, el `record` cuenta como antes para no romper la CLI. Base: R22 y R12.

## Irreversible actions

None. La entrega es local en la rama de trabajo, con commits locales.

## Out of scope

- Arreglar la búsqueda de skills.
- Modificar las 201 entradas originales o actuar sobre otras sesiones.
- Agregar dependencias, servicios, llamadas de modelo para clasificar o lectura de conversaciones.
- Publicaciones automáticas, creación automática de issues y migraciones destructivas.
- Reglas obligatorias sin autorización del dueño.
- Integrar a main, enviar a remotos, publicar o instalar.
- Versionar o entregar a los agentes la muestra histórica.
