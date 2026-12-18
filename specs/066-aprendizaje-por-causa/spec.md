# Aprender de las causas, no del número de avisos

- Date: 2026-12-18
- Status: Draft
- Intent: `specs/066-aprendizaje-por-causa/intent.md` (palabras del dueño: «Revisa si hay cosas de utilidad». «Que sugerencia del sistema de aprendizaje recomeindas?» «trabajalo autonomamente»; el dueño aprobó el plan de cinco cambios).

## Criteria

- C1: Nueve menciones del mismo defecto en una ejecución son un caso; el Lead ve y previsualiza casos por causa y trabajo, con fuentes, fechas y dictámenes íntegros. «Nueve menciones del mismo defecto en una ejecución cuentan como un caso». Evidence: pruebas deterministas con un trabajo que menciona un defecto nueve veces y dan un solo caso; con otra raíz de worktree u otro número de línea dan el mismo caso y la ubicación original sigue guardada; dos defectos distintos con el mismo archivo, revisión y número de hallazgo dan dos casos.
- C2: Solo una regla reutilizable, redactada o validada por el Lead, entra en la memoria del proyecto; una incidencia se vincula a su issue sin crearlo ni duplicarlo, y una corrección no borra lo aprendido ni deja un defecto abierto. «Solo una regla reutilizable, redactada o validada por el Lead, entra en la memoria del proyecto». Evidence: pruebas en repositorios desechables que muestran que una mención cruda no llega a la memoria, que vincular un issue no ejecuta ninguna creación, y que un cierre con corrección y regla de un mismo caso deja la regla activa y la incidencia cerrada.
- C3: Se cuentan trabajos independientes: una skill se propone con dos ejecuciones y una regla de proyecto o comprobación con tres; la primera basta para conservar una regla validada. «Contar trabajos independientes». Evidence: pruebas que dan una propuesta de skill con dos trabajos, de regla o comprobación con tres, y ninguna con intentos, revisiones, relanzamientos o relecturas del mismo trabajo; las entradas antiguas se leen igual que antes.
- C4: Si el problema reaparece después de entregar la regla, se señala para revisarla, sin dar el silencio por éxito. «Si el problema reaparece después de entregarla, señalarlo para revisar la regla». Evidence: pruebas con delegados y unidades del enjambre en los tres estados (entregada en el encargo efectivo, omitida por límites, sin evidencia), una regla solo elegible o un plan solo compilado que no cuentan como entrega, y reintentos que no cambian la señal.
- C5: La depuración no pierde datos y se confirma de punta a punta. «Depurar sin perder datos». Evidence: pruebas en repositorios desechables del ciclo completo con restauración, y una corrida local del Lead sobre una copia aislada de las 201 observaciones: todo sigue rastreable, la segunda pasada no cambia nada y ninguna causa se promueve por una sola ejecución.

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
- S10. Dados duplicados confirmados o reglas obsoletas, cuando el Lead depura, entonces pasan a un archivo reversible con su traza y pueden restaurarse tal como estaban.

## Requirements

- R1: El sistema agrupa las observaciones en casos por causa y por trabajo, de modo que varias menciones del mismo defecto en un mismo trabajo cuentan como un caso. Sirve a: C1
- R2: El Lead puede previsualizar los casos, antes de guardar nada, con sus fuentes, fechas y dictámenes íntegros. Sirve a: C1
- R3: Una coincidencia segura se agrupa aunque cambie la raíz del worktree o el número de línea, y cada mención conserva su ubicación original. Sirve a: C1
- R4: Dos defectos distintos no se confunden aunque coincidan el archivo, la revisión y el número de hallazgo. Sirve a: C1
- R5: El Lead puede unir paráfrasis en un caso y separar un caso ambiguo, y esa decisión se conserva. Sirve a: C1
- R6: Solo una regla reutilizable, redactada o validada por el Lead, entra en la memoria del proyecto; ninguna mención cruda ni agrupación automática lo hace. Sirve a: C2
- R7: Una incidencia se vincula a su issue de GitHub existente; el sistema no crea ni duplica issues por sí mismo. Sirve a: C2
- R8: Una corrección no borra la regla aprendida ni deja la incidencia como defecto abierto. Sirve a: C2
- R9: El cierre trata por separado la incidencia y la regla, incluso cuando nacen del mismo caso. Sirve a: C2
- R10: La reincidencia se cuenta en trabajos independientes: se propone una skill con dos ejecuciones y una regla de proyecto o comprobación con tres; con una sola basta para conservar una regla ya validada. Sirve a: C3
- R11: Los intentos, revisiones y relanzamientos del mismo trabajo, y la relectura de los mismos datos, no cuentan como reincidencias. En tareas sueltas la identidad del trabajo es el trabajo estable dentro de su sesión, no el intento. Sirve a: C3
- R12: Se mantienen la lectura de las evidencias antiguas y los identificadores previos; no se inventan trabajos para ellas ni se promueve automáticamente ninguna regla obligatoria. Sirve a: C3
- R13: Al cierre, para cada delegado y unidad del enjambre se distingue si la regla se entregó en el encargo efectivo, se omitió por límites o no hay evidencia. Sirve a: C4
- R14: No basta que una regla sea elegible ni que se haya compilado un plan para contarla como entregada. Sirve a: C4
- R15: Solo cuentan las entregas anteriores a la observación del problema y de la tarea correspondiente, y los reintentos no alteran la señal. Sirve a: C4
- R16: El cierre muestra las reincidencias sobre trabajos evaluables y señala la regla para revisión cuando el problema reaparece tras su entrega; el silencio no se da por éxito ni se supone que la lección se obedeció. Sirve a: C4
- R17: La depuración mueve a un archivo reversible y trazable los duplicados confirmados, las reglas obsoletas y las cubiertas por una comprobación verificada, y puede restaurarlos; no se pierde ningún dato. Sirve a: C5
- R18: El aviso al Lead es por casos pendientes, no por cada mención. Sirve a: C5
- R19: Se respeta el libro de cada worktree y las escrituras concurrentes de otras sesiones. Sirve a: C5
- R20: Las pruebas deterministas, en repositorios desechables, cubren el ciclo completo incluida la restauración. Sirve a: C5
- R21: Una corrida local, exclusiva del Lead, sobre una copia aislada de las 201 observaciones confirma que todo sigue rastreable, que la segunda pasada es estable y que ninguna causa se promueve por una sola ejecución; la muestra no se entrega a los agentes ni se versiona y las 201 entradas originales no se modifican. Sirve a: C5
- R22: Se conservan la CLI existente y las instrucciones de cierre, con guías en español e inglés; la clasificación no usa llamadas de modelo ni lectura de conversaciones y no añade dependencias. Sirve a: C1, C3

## Proposals

None.

## Assumptions

- A1. Los casos dudosos los decide el Lead durante el cierre habitual y no se delegan al dueño. Base: «El Lead decide casos dudosos durante el cierre habitual; no delegarlos al dueño». El dueño puede revertirlo.
- A2. La causa se reconoce por una huella determinista del defecto, sin ubicación absoluta ni número de línea, y la ambigüedad se deja al Lead. Base: la tarjeta pide agrupar «coincidencias seguras» y prohíbe llamadas de modelo; es un detalle de diseño reversible.
- A3. Los umbrales de dos y tres trabajos son los actuales del sistema (dos para skill, tres para regla o comprobación), ahora medidos en trabajos independientes. Base: C3.
- A4. El archivo reversible es un archivo local junto al libro, nunca un borrado. Base: «Archivo reversible y trazable»; el dueño puede elegir otro lugar.
- A5. La construcción se hace en una tanda, con revisión y examen; la reducción futura de errores reales no se mide en esta entrega. Base: «La reducción futura de errores reales no es demostrable en una sola ejecución».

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
