---
title: Documentación en español
description: El índice de las guías de Aether en español, desde instalar y arrancar hasta actualizar y desinstalar, y la página de lo que agrega el plugin
order: 200
---

# Documentación en español

Puedes pedirle trabajo al Lead en español en Claude Code, Antigravity CLI y Codex CLI. El Lead aclara el objetivo, prepara un diseño cuando hace falta y te entrega un informe. Las guías paso a paso de esta página se centran en Claude Code.

## Cambiar de CLI

Abre una terminal en el proyecto. Si ya tienes los [lanzadores instalados](../guide/hosts.md), elige uno. Los ejemplos de la tercera columna fijan el modelo de esa sesión.

| CLI | Comando habitual | Modelo de la prueba del 26 de diciembre | Cómo apruebas un plan de varias horas |
|---|---|---|---|
| Claude Code | `aeth` | `aeth --model claude-sonnet-5-6` | En la página de plan de la sesión interactiva |
| Antigravity CLI | `aeth-agy` | `aeth-agy --model gemini-helium --effort xhigh` | Responde con el código que muestra el Lead |
| Codex CLI | `aeth-codex` | `aeth-codex --model gpt-6.3-astra -c model_reasoning_effort=max` | Responde con el código que muestra el Lead |

El código se responde en la misma conversación, por ejemplo `apruebo P-1A2B3C`. Desde Aether 2.0.0, Claude sin interfaz (`-p`) también pide ese segundo mensaje. Cada CLI conserva su configuración de modelos y superdelegación. Los paneles de Claude y el plugin aether-ext son exclusivos de Claude Code.

Para retomar trabajo en otro CLI, indica el proyecto y el diario de la corrida. Los archivos y las lecciones pueden acompañarte entre sesiones. El historial del chat se queda en el CLI original. Consulta las [pruebas con modelos reales](../guide/hosts.md#user-facing-results) y el [catálogo de especificaciones](../../specs/README.md).

En las pruebas sin interfaz del 26 de diciembre de 2026, los tres CLI pasaron cinco de los seis casos. La diferencia apareció al confirmar el diseño antes de programar. Codex completó ese sexto caso y obtuvo la aprobación del diseño. En Claude el flujo terminó con error y en agy seguía en curso al cumplirse los 20 minutos. Las pruebas se hicieron durante el desarrollo de Aether 2.0.0 y de los adaptadores 2.0.1 para agy y Codex.

## Qué agrega Aether

- [Qué agrega Aether](que-agrega-aether.md): punto por punto, cada comando, agente, panel y opción, para qué sirve y cómo se usa, con una hoja de atajos «quiero… → haz esto».

## Guías paso a paso

Si es tu primera vez, léelas en este orden:
1. [Instalar y arrancar](guias/instalar-y-arrancar.md): instalar el plugin, contestar las preguntas de `/aether:setup` y abrir Aether con `aeth`.
2. [Tu primera petición](guias/primera-peticion.md): qué le dices al Lead y qué hace con tu primer pedido.
3. [Una feature completa](guias/feature-completa.md): de la idea a la spec, el plan, la construcción y el brief.
4. [Leer el brief](guias/leer-el-brief.md): qué leer primero y cómo contestar «Espera tu sí».
5. [Trabajar durante horas](guias/trabajar-horas.md): darle permiso al Lead para trabajar solo, con sus topes y el freno de cuota.
6. [Otros harnesses](guias/otros-harnesses.md): mandar trabajo a Codex, agy, Grok, Cursor o Muse mientras dure su cuota.
7. [Ver el gasto](guias/ver-el-gasto.md): cuánto cuesta una sesión, con `/spend` y desde la terminal.
8. [Actualizar y desinstalar](guias/actualizar-y-desinstalar.md): mantener Aether al día, fijar una versión y quitarlo.
9. [Auditar un proyecto](guias/auditar-un-proyecto.md): pide al Lead una auditoría de solo lectura y recibe una sola lista ordenada de lo más a lo menos urgente.
10. [Archivos, skills y continuidad](guias/archivos-skills-y-continuidad.md): las reglas de AGENTS.md y CLAUDE.md, el mapa de .aether/, los cuatro tipos de skills, la continuidad, cómo ordenar con tidy y la higiene de git.

## La referencia está en inglés

Las páginas de referencia, las opciones, los carriles, la autonomía, la autoobservación, el registro de cambios y el registro de diseño están en inglés. Las encuentras todas en el [índice de la documentación](../index.md).
