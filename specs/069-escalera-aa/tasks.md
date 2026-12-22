# 069 · Entrega de 1.1.0

## Implementación local

- [x] T01. Actualizar Sonnet y Opus nativos a 5.6, conservar los identificadores históricos y distinguir las mediciones del 21 de diciembre de estimaciones y lecturas antiguas.
- [x] T02. Separar los objetivos de la escalera nativa y proteger los intentos abiertos con la versión y la huella del catálogo.
- [x] T03. Usar el rol efectivo desde la comprobación de cuota y aplicar la mejora pendiente en la selección del delegado, la reelección al ejecutar y la elección del enjambre.
- [x] T04. Comprobar la cobertura de supervisión y conservar el trabajo si falta una alternativa independiente.
- [x] T05. Vincular los registros de uso por identificador y conservar el historial de los intentos para revisión posterior.
- [x] T06. Ensayar las combinaciones de harnesses, los respaldos, los rechazos, los registros anteriores y la atribución del costo en [las pruebas de la versión](../../tests/levels.test.js).
- [x] T07. Documentar la versión, las condiciones de reversión y los [criterios para retomar el trabajo aplazado](spec.md#criterios-para-retomar-el-trabajo-aplazado).

## Comprobación reproducible

Desde la raíz de la rama, usar Node 22 y el motor de pruebas de Claude Code.

```sh
node scripts/refresh-lanes.js
node --test tests/levels.test.js
npm run check
```

Estas comprobaciones usan mediciones guardadas y agentes simulados. Las pruebas históricas que necesitan la disponibilidad de un juez externo de 1.0.0 se ejecutan con una tabla de esa versión. Las pruebas de niveles se ejecutan con el catálogo de 1.1.0.

## Fuera de esta entrega

Quedan pospuestos el análisis de varios días de uso, la calibración del posible 1.2.0 y la personalización del posible 1.3.0. La incorporación a la rama principal y la publicación requieren decisión del dueño.

## Resultado local del 22 de diciembre de 2026

- Pasó `npm run check`. Node registró 6,184 pruebas aprobadas, cero fallos y el caso preexistente [#368](https://github.com/DarkArty07/aether-plugin/issues/368) marcado como pendiente. El motor de Claude Code aprobó 218 pruebas de Aether y 25 de la extensión. La validación estricta aceptó los avisos habituales de `bin/` e `ICON_MISSING`.
- Las 11 pruebas de niveles cubren entre otros casos las 80 comparaciones del selector, la reanudación, un rescate y una edición completa en un repositorio temporal con agy simulado. El estudio sin red reprodujo los conteos del comparador. Las 48 filas comparables coinciden en puntaje, costo y fecha con la captura.
- Como comprobación adicional se cruzaron las 16 combinaciones de agy, Codex, Grok y Muse con cuatro estados comunes de disponibilidad (abiertos, sin cuota, con bloqueo de pago y sin instalar), los cinco niveles y tres exigencias de revisión (`high`, `xhigh`, `max`). De 960 escenarios, 768 tuvieron autor y supervisor elegibles. Los 192 escenarios del nivel cinco quedaron sin supervisor independiente. La prueba usa consultas nuevas con las mismas fechas de renovación por orden de harness. Estos conteos describen cobertura, sin estimar la frecuencia de esos casos en uso real.
