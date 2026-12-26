# 070 · Criterios de paridad

**Evaluación histórica del 22 de diciembre de 2026.** El [informe](informe.md) compara Aether 1.1.0 en Claude con los complementos de agy y Codex anteriores al monorepo. Los controles de almacenamiento se incorporaron a 1.1.1. La [074](../074-aether-2-monorepo/spec.md) integra los tres anfitriones y mantiene su propia [matriz de evidencia](../../docs/guide/hosts.md#evidence-matrix).

## Comprobación del núcleo compartido

El 26 de diciembre de 2026 se repitió R1 sin modelos en el árbol de trabajo basado en `7c3ef37`. El [auditor](../../scripts/lead-parity/audit.js) leyó los módulos de `plugins/aether/` y de los artefactos 2.0.0 de agy y Codex, ensamblados en directorios temporales. Pasaron **162 de 162 comprobaciones**. Cada uno de los tres escritores se cruzó con los tres lectores en el checkout principal y en un worktree vinculado, con nueve propiedades por cruce.

La [guía de reproducción](../../scripts/lead-parity/README.md) separa la comprobación local de las sesiones reales. R1 verifica lo que los módulos pueden leer. Para evaluar qué llega al Lead al arrancar, qué aplica y qué puede escribir desde la CLI hacen falta las pruebas de R2 a R6 con cada versión.

## Requisitos

- **R1. Almacenamiento.** Cruzar cada núcleo escritor con cada núcleo lector en el checkout principal y en un worktree vinculado. Verificar clave y ruta del proyecto, propietario, memoria, nota, alcance de la lección, historial, confianza, directorio compartido y aislamiento frente a un segundo repositorio. Clave y ruta forman una única comprobación.
- **R2. Arranque.** Obtener una respuesta sin consultas adicionales después de activar el Lead. Registrar por separado seis señales sintéticas. Descartar cualquier lectura ajena a la activación. Una diferencia es una medición válida.
- **R3. Consulta.** Repetir en un proyecto nuevo permitiendo lectura. Exigir las seis señales en los nueve cruces y excluir la regla de otra ruta o valores de otro proyecto.
- **R4. Transferencia.** Resolver una tarea cuya fórmula está en el cuerpo de una skill. Repetir con y sin una lista de fuentes. Puntuar el código calculado, la coincidencia exacta, el proyecto y la regla elegida.
- **R5. Evidencia.** Exigir la activación de la misma sesión, salida completa y texto del Lead. Un permiso denegado, una respuesta vacía o una sesión ajena impiden certificar el caso. No puntuar trazas de herramientas. Guardar solo resultados desidentificados.
- **R6. Persistencia y límites.** Distinguir quién genera los datos de prueba de quién puede escribir a través de su CLI. Probar lectores nuevos con recuerdos, lecciones y notas realmente escritos. Comparar un índice con marcadores al principio, alrededor del corte y al final. Mantener los controles de acceso.
- **R7. Trabajo real.** Comprobar una implementación pequeña, otra con una lección específica, una corrección dirigida y tres unidades con dependencias. Verificar el resultado independientemente de la autoevaluación del modelo. Separar los datos de prueba de la telemetría personal.
- **R8. Decisión del Lead.** Comparar las rutas elegidas por Sonnet y Opus con el piloto existente. Diferenciar calidad funcional, elección de ruta y autoría sin evidencia suficiente.

## Interpretación

Una misma ruta de disco demuestra acceso potencial. Un identificador calculado correctamente aporta evidencia de uso efectivo. La capacidad de escribir y la sustitución completa entre anfitriones requieren verificación adicional. Las pruebas acotadas no certifican todos los perfiles, todos los tamaños de proyecto ni el comportamiento futuro del modelo.
