# 066 · Aprender de las causas, no del número de avisos

## Palabras del dueño

«Revisa si hay cosas de utilidad». «Que sugerencia del sistema de aprendizaje recomeindas?» «trabajalo autonomamente».

El dueño aprobó el plan de cinco cambios. Las citas de cada criterio a continuación son de ese plan. El caso que los motiva: 201 observaciones de un solo trabajo, dos problemas mencionados en nueve rondas cada uno. Ni esas nueve rondas ni el reprocesamiento son trabajos independientes.

## Entendimiento confirmado y criterios

- C1. «Nueve menciones del mismo defecto en una ejecución cuentan como un caso». Que el Lead vea y pueda previsualizar casos por causa y trabajo con sus fuentes, fechas y dictámenes íntegros. Agrupar coincidencias seguras aunque cambie la raíz del worktree o el número de línea; conservar la ubicación original. El Lead puede unir paráfrasis y separar ambigüedades. Dos defectos distintos, aun con archivo, revisión y número de hallazgo coincidentes, no deben confundirse.
- C2. «Solo una regla reutilizable, redactada o validada por el Lead, entra en la memoria del proyecto». Una incidencia se vincula a su issue de GitHub sin crearlo ni duplicarlo automáticamente. Una corrección no borra lo aprendido ni figura como defecto abierto. El cierre distingue las dos cosas, incluso si las dos nacen del mismo caso.
- C3. «Contar trabajos independientes». Proponer una skill con dos ejecuciones y una regla de proyecto o comprobación con tres. La primera basta para conservar una regla validada. No contar como reincidencias los intentos, revisiones, relanzamientos del mismo trabajo ni releer los mismos datos. Mantener la compatibilidad y las evidencias antiguas, sin inventar trabajos o promover reglas obligatorias automáticamente.
- C4. «Si el problema reaparece después de entregarla, señalarlo para revisar la regla». Al cierre distinguir entrega en el encargo efectivo, omisión por límites y falta de evidencia para los delegados y unidades del enjambre. No basta que una regla sea elegible o que se haya compilado un plan. Solo considerar entregas previas a la observación del problema y de la tarea correspondiente; que reintentos no falseen la señal. Mostrar reincidencias sobre trabajos evaluables, sin dar por comprobado el éxito ante el silencio ni asumir que se obedeció la lección.
- C5. «Depurar sin perder datos». Archivo reversible y trazable de duplicados confirmados, reglas obsoletas o cubiertas por una comprobación verificada. Avisar por casos pendientes, sin repetir cada mención. Respetar el libro de cada worktree y las escrituras concurrentes de otras sesiones. Confirmar en repositorios desechables el ciclo completo, incluida la restauración, y que en una copia aislada de las 201 observaciones todo sigue rastreable, la segunda pasada es estable y ninguna causa se promueve por una ejecución.

## Alcance y respuestas

Sin preguntas abiertas. En tareas sueltas, la identidad es el trabajo estable en su sesión, no el intento. El Lead decide casos dudosos durante el cierre habitual; no delegarlos al dueño. Conservar la CLI, los identificadores previos y las instrucciones de cierre con guías en español e inglés. La validación de la muestra histórica es local y exclusiva del Lead, no se entrega a los agentes ni se versiona. Construcción en una tanda con pruebas deterministas, revisión y examen. La reducción futura de errores reales no es demostrable en una sola ejecución.

## Contrato precisado tras la revisión de la especificación

Respuestas del Lead amparadas en C1–C5 y el plan aprobado, no nuevas palabras del dueño. Se toma como base el borrador ya revisado (4939825), con estas aclaraciones para cerrar la discrepancia:

1. Un trabajo del enjambre es una ejecución `run:<id>` aunque tenga varias tareas, revisiones e intentos. Al capturar un fallo de delegado suelto se conserva también la sesión real del veredicto junto a la tarea estable. Dos sesiones con el mismo nombre de tarea son dos trabajos; dos intentos en una sesión son uno. Comprobar ambos desde la captura real. Si solo consta la tarea sin sesión y no consta ejecución, se desconoce el trabajo; nunca asignar la sesión que hace la importación.
2. En toda entrada sin trabajo comprobable, antigua o nueva, conservar los aciertos históricos para lectura y la inyección, pero no derivar promociones de esas menciones. Las propuestas dependen solo de identidades distintas conocidas, incluso al mezclar datos nuevos y antiguos. `record --job <id>` identifica explícitamente el trabajo. Las pruebas de candidatos y de avisos de promoción en inglés y español (`tests/lessons.test.js`, C4, incluidos los avisos de las líneas 313 y 322, y `tests/session-start.test.js:682-698`) deben usar identidades independientes para los casos positivos y también comprobar que las menciones sin trabajo no bastan. Se conserva el comportamiento de aviso cuando sí hay trabajos suficientes.
3. Mantener `pending` y sus claves e ids `pen-` previos. `ingest` sin selección y `ingest --from` son vista previa sin incorporar reglas; documentar la diferencia para scripts. El Lead valida con `--keep` o `record`; `--drop` archiva. Conservar la selección de ids individuales y de caso y rechazar selecciones incompatibles sin efectos. Las pruebas de recuperación que antes dependían de la ingestión masiva deben conservar el escenario usando selección explícita. El Lead aporta la referencia al issue existente, sin llamadas de red.
4. Las 201 observaciones son la cola `lessons-pending.jsonl` del checkout principal. No leerla, copiarla ni alterarla desde el diseño, el examen ni las unidades. Usar casos sintéticos equivalentes en pruebas. Solo el Lead tiene la copia aislada y verificará su trazabilidad al final.

## Fuera

No arreglar búsqueda de skills, modificar las 201 entradas originales ni actuar sobre otras sesiones. No agregar dependencias, servicios, llamadas de modelo para clasificar, lectura de conversaciones, publicaciones automáticas, migraciones destructivas ni reglas obligatorias sin autorización. La entrega es local en la rama de trabajo; sin integrar a main, enviar a remotos, publicar ni instalar.
