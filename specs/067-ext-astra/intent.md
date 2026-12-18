# 067 · Continuidad y fidelidad de Astra en aeth-ext

## Palabras del dueño

- «Siento como que cuando uso astra en aeth ext pierde inteligencia. Hay algun contrato malo que le este lelgando al intentar ponerlo en claude code? o todo llega compelto y sin recortes».
- «La idea es que aeth-ext se comprote igual que claude code pero con modelos externos. sobre el raznomaiento, segun yo claude code tampoco guarda raxzonmaiento».
- «Trabaja autnomanente en correguir todos esos detalles que encontraste».

## Entendimiento confirmado

El dueño aprobó corregir las diferencias comprobables de la integración, no cambiar de modelo ni atribuirles una pérdida de inteligencia que no se ha medido. La vía aprobada para gpt-6.3-astra usa Responses en el Router existente al reconocer el destino compatible, en el mismo origen configurado; no cambia el servicio ni supone que todo endpoint Messages sea ese Router. Mantener el flujo Messages para los demás. Trabajo local con pruebas sintéticas, sin inferencias de validación.

## Criterios que confirmó al aprobar el plan

La primera pregunta se concreta en C1, C2, C3 y C4; la paridad con modelos externos exige también C5 y C6. La orden final abarca los seis.

1. **C1. Continuidad (#388).** Después de herramientas sucesivas o paralelas, Astra recibe sus elementos cifrados originales en orden, con las fases originales de avance o respuesta final, identificadores, llamadas y resultados. No inventar datos ausentes. No mostrar, registrar ni guardar en disco el estado opaco. Aislarlo por sesión, modelo, servidor e historial confirmado; no cruzar ramas, compactación, reinicios ni interrupciones. No repetir una inferencia ya enviada ni exponer credenciales a otro origen.
2. **C2. Herramientas (#389).** Parámetros opcionales realmente opcionales, con y sin tipos generados: isolation de Agent admite ausencia, worktree o remote. No rellenar Read, Bash o Agent con argumentos vacíos ni pasar al validador los vacíos incompatibles observados. Conservar false, 0 y cadenas vacías con significado. Respetar esquemas de herramientas externas.
3. **C3. Contexto (#390).** Distinguir máximo anunciado (872000), predeterminado del catálogo (272000) y ventana efectiva; no prometer lo que no está comprobado. Evitar resúmenes automáticos del host prematuros cuando hay margen externo suficiente. Respetar el umbral propio, la operación manual e instrucciones de usuario. Ante exceso real, datos de uso viejos o ausentes, o fallos, no entrar en bucle, perder el historial ni invocar otro modelo.
4. **C4. Fidelidad (#390).** Sin corte fijo a 2000 caracteres para la integración afectada si el contenido cabe. Si no cabe, presupuesto explícito y reducción identificable: proteger decisiones, errores y pares recientes completos, sin duplicarlos, sin huérfanos. Conservar las nueve secciones de resumen, el texto de los mensajes ordinarios y el sistema neutral.
5. **C5. Adjuntos (#391).** Imágenes compatibles de mensajes y resultados llegan a Astra; conservar el texto disponible de documentos y avisar si el formato o parte de él no se puede enviar. No confundir un marcador con haber visto el contenido.
6. **C6. Compatibilidad.** Mantener esfuerzo max explícito y auto sin forzar, destinos no compatibles, sesiones apagadas, subagentes y la exclusión de Astra en delegación automática. Evidencia de extremo a extremo con servidor local simulado, inspeccionando segunda y tercera petición reales del adaptador, incluidos fallos y cortes del flujo, más pruebas de hooks y suite del proyecto.

## Evidencia y respuestas ya acordadas

- Claude Code 2.1.352 y aether-ext 0.4.0/0.4.1, 2026-12-18: dos Agent.isolation vacíos rechazados entre siete llamadas, 54 Read con pages vacío, 204 Bash con cuatro argumentos. Dos cortes auto, 201617 → 7171 y 215617 → 8329 según el host. 127 de 340 resultados superaron 2000 caracteres. El predominio de campos vacíos sugiere normalización, no prueba su causa.
- Router 1.3.1, c302757, contrato comprobado el mismo día: `/v1/models` identifica filas con `owned_by: aether-router` y `context_length` máximo. `/v1/responses` requiere Bearer, acepta `store: false`, `reasoning`, `include: ["reasoning.encrypted_content"]`, `input`, `tools`, `instructions`, `stream`, no `max_output_tokens`. `response.output_item.done` importa aunque el evento terminal no repita todos los elementos. El catálogo de codex-cli 0.178.0 incluye texto e imagen para este modelo. Fuentes en #388–#391 y https://developers.openai.com/api/docs/guides/reasoning y https://developers.openai.com/api/docs/guides/function-calling .
- El diseño elegido aprovecha las interfaces vigentes de la extensión, no modifica el Router. La compactación del hilo permanece externa. Simular los dos cortes con y sin margen, texto significativo después del carácter 2000, uso ausente, exceso real, autenticación fallida y cambio de destino. Actualizar `docs/guide/aether-ext.md`. Sin preguntas de alcance pendientes.

## Fuera

Cambiar las instrucciones neutrales, reescribir las nueve secciones de #387, modificar el Router o su instalación, publicar, instalar, fusionar a main, hacer inferencias de validación o medir inteligencia, cambiar la configuración de delegación, tocar pendientes ajenos. No leer claves, bases o conversaciones privadas para construir pruebas. Sin dependencias nuevas.