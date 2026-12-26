# 070 · Plan de evaluación

**Protocolo original.** Para las versiones y los resultados de esta campaña, véase el [informe](informe.md). La [comprobación posterior de R1](spec.md#comprobación-del-núcleo-compartido) usa los artefactos del monorepo.

1. Fijar la base en `14f2add`. Crear repositorios sintéticos y un directorio de usuario temporal. Usar cada núcleo local de confianza para crear sus propias lecciones y notas. Comparar antes y después con datos nuevos.
2. Ejecutar la auditoría local sin modelos y preparar la matriz de 3 orígenes × 3 lectores × 2 condiciones. Cada celda tiene checkout, sesión y valores independientes salvo el dato del propietario compartido.
3. Activar un Lead real por celda. En Claude exigir el hook de inicio. En AGY comprobar agente, conversación y mensaje de sistema. En Codex comprobar la marca activa del hilo. Leer solo el texto final para puntuar.
4. Hacer una segunda matriz con una transformación de seis fragmentos definida en la skill. Aplicar la misma corrección automática en las versiones de referencia y en las candidatas. Comparar el recorrido libre con el guiado.
5. Probar de manera independiente persistencia desde las CLI y lectura de un índice de 57 líneas. No usar archivos personales como material de prueba. Verificar los límites del candidato y que el corte respete caracteres UTF-8.
6. Aislar cada ensayo de la escalera, comparar entregas contra un oráculo determinista y probar un ascenso con una corrección deliberada. Ejecutar dos oleadas de trabajo con revisión final y probar la reanudación cuando el coordinador la admita.
7. Contrastar el piloto de elección de ruta con un único cambio de instrucciones. No desplegar un cambio que empeore los planes aprobados. Conservar los límites de la evidencia y los conteos de cada grupo.

El [procedimiento de reproducción](../../scripts/lead-parity/README.md) separa preparación, ejecución manual con cuota y evaluación. Los [resultados](informe.md) identifican las limitaciones de cada prueba.
