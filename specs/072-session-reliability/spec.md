# 072 · Criterios

**Implementada en 1.1.2.** La [073](../073-resume-and-lessons/spec.md) amplía la recuperación de trabajos interrumpidos.

- R1. Conservar la atribución del trabajo y distinguir los registros incompletos de una medición de cero dólares.
- R2. Repetir solo operaciones seguras ante fallos transitorios. Avisar si se desconoce el resultado de registrar una respuesta. Conservar únicamente clases de error conocidas.
- R3. Contar una vez cada unidad integrada, incluidas las recuperadas por el compilador. Distinguir avisos de resumen de las esperas de un delegado activo.
- R4. Respetar los límites de tiempo, cuota y gasto con procesos concurrentes y al reanudar.
- R5. El Eval compara reglas entre instalaciones y sigue comprobando el arranque exacto. El estado de Ext distingue la selección actual del último paso externo completado.
