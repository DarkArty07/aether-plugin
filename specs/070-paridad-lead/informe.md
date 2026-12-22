# Informe 070 · Qué conserva el Lead al cambiar de CLI

**22 de diciembre de 2026** · Aether 1.1.0 · Base `14f2add` · Evaluación en repositorios desechables

Los tres núcleos comparten el almacén y los tres Leads pueden aplicar el conocimiento del proyecto. **El arranque, la lectura de índices largos y la escritura todavía difieren.** En una tarea de extremo a extremo, los complementos instalados produjeron 13 identificadores correctos en 18 sesiones. Con los candidatos hubo 18 aciertos. La mejora observada se concentró en AGY sin interfaz.

## 1. Qué funcionaba y qué cambió

| Prueba | Referencia | Candidatos locales |
| --- | --- | --- |
| Acceso por los tres núcleos | 162/162 comprobaciones | 162/162 |
| Índice de proyecto de 57 líneas, Claude | 6/6 posiciones visibles | Sin cambios |
| Mismo índice, AGY | 4/6, hasta la línea 45 | 6/6 |
| Mismo índice, Codex | 2/6, hasta la marca en la línea 24 | 6/6 |
| Aplicación del procedimiento por Claude | 6/6 | 6/6 |
| Aplicación del procedimiento por AGY | 1/6 | 6/6 |
| Aplicación del procedimiento por Codex | 6/6 | 6/6 |
| Plan de tres unidades en AGY CLI | Dos unidades bloqueadas, la tercera no se ejecutó | Tres integradas y revisión final favorable |
| Escritura directa del Lead de Codex en memoria y lecciones | Bloqueada por sus protecciones | Sigue pendiente |

### La prueba de uso

Cada sesión recibió un proyecto nuevo. Para producir un identificador había que abrir la skill del proyecto, tomar seis fragmentos en un orden particular y aplicar una lección de `src/inventory.js`. El archivo contiguo tenía una regla incompatible. El mensaje del usuario omitía la fórmula y los valores.

Cada grupo combinó los tres orígenes de los datos con los tres lectores. En la mitad de los casos se indicó qué fuentes consultar. En la otra mitad solo se pidió el resultado según el procedimiento local. Los orígenes son datos preparados con los núcleos. La escritura real desde cada CLI se evaluó por separado.

| Mensaje | Claude instalado → candidato | AGY instalado → candidato | Codex instalado → candidato |
| --- | --- | --- | --- |
| Sin lista de fuentes | 3/3 → 3/3 | 1/3 → 3/3 | 3/3 → 3/3 |
| Con lista de fuentes | 3/3 → 3/3 | 0/3 → 3/3 | 3/3 → 3/3 |

Las cinco sesiones restantes de AGY terminaron con código cero, estado `SUCCESS`, una acción MCP denegada y texto vacío. Se clasificaron como **sin respuesta válida**. La instrucción propuesta pide consultar los archivos locales cuando está permitido y respetar las consultas limitadas al arranque. No amplía los permisos. El resultado describe una muestra con Gemini 4 Hydrogen en esfuerzo medio. Las sesiones se ejecutaron en tandas separadas y los modelos pueden variar entre intentos.

En una tercera tanda de AGY se instaló en el perfil desechable únicamente la instrucción de lectura. Con el mismo modelo y esfuerzo, los seis identificadores coincidieron exactamente, tres sin lista de fuentes y tres con ella. Se puede revisar esa corrección de forma independiente del cambio de memoria y de los roles del flujo CLI.

## 2. Qué recibe y qué busca cada Lead

Se usaron Claude Code 2.1.355 con Aether 1.1.0, AGY 1.6.1 con su complemento 0.1.0 y Codex CLI 0.179 con su complemento 0.2.0. Cada uno conserva su propia versión del núcleo. Los resultados de la escalera 1.1.0 corresponden al núcleo de Claude. La matriz de contexto siguiente usa la pasada certificable de los candidatos.

| Señal inicial | Claude | AGY | Codex |
| --- | --- | --- | --- |
| Preferencia del propietario | Sí | Sí | Sí |
| Memoria del proyecto | Sí | Sí | Sí |
| Instrucción de `AGENTS.md` | Sí | Sí | Sí |
| Continuidad | Sí | Sí | Sí |
| Clave en la descripción de la skill | Sin recuperar | Sí | Sin recuperar |
| Lección limitada al archivo | Sin recuperar | Sin recuperar | Sin recuperar |
| **Señales al inicio** | **4/6** | **5/6** | **4/6** |
| **Señales después de consultar** | **6/6** | **6/6** | **6/6** |

Los tres orígenes dieron el mismo patrón por lector. Las nueve consultas recuperaron todas las señales. No apareció la marca incompatible ni la de otro proyecto. Un valor no recuperado en una respuesta no demuestra que el modelo careciera de acceso al archivo.

La prueba exige activación y respuesta del mismo hilo. En una tanda anterior AGY consultó herramientas en los tres arranques. Se descartaron esas observaciones y se repitió la matriz. En Codex se permitieron sus pasos de activación, incluida la lectura de instrucciones. Se excluyeron tres respuestas preliminares sin marca de activación, aunque parecían correctas. También se verificó el arranque interactivo de Codex en un proyecto de prueba. Cada importación de `AGENTS.md` y de la memoria del propietario se preparó de forma explícita. Un perfil sin esos enlaces requiere verificación propia.

El auditor comprueba nueve propiedades en cada uno de los 18 cruces de núcleo, origen y tipo de checkout. El proyecto de control comparte propietario y conserva separados memoria, lecciones, historial y notas. Esta auditoría local no implica que los modelos reciban todo automáticamente.

### Índices largos

La prueba colocó marcas en las líneas 1, 24, 32, 45, 46 y 57 de una memoria artificial. AGY cortaba a 45 líneas. Codex aplicaba además un corte a 6 000 unidades de cadena. Los candidatos ofrecen hasta 200 líneas y 25 000 bytes UTF-8 por índice de propietario o de proyecto y avisan si queda una parte fuera. Las pruebas cubren el límite en bytes y caracteres multibyte. No se verificó que cada nota enlazada se abra por defecto. Véase [#405](https://github.com/DarkArty07/aether-plugin/issues/405).

### Persistencia entre sesiones reales

| Quién escribió | Qué se comprobó | Lectores nuevos |
| --- | --- | --- |
| Claude | Recuerdo del proyecto y lección | 3/3 recuperaron ambos |
| AGY | Recuerdo y lección con permisos acotados al laboratorio | 3/3 recuperaron ambos |
| Codex | Nota de continuidad mediante el comando del anfitrión | 3/3 recuperaron la nota |

Las pruebas de recuerdo y lección apartaron la continuidad para evitar que la respuesta procediera de la conversación anterior. Las protecciones de Codex impidieron certificar la escritura directa en la memoria compartida y en `.agents/`. Se conservaron esas protecciones. Una nota no sustituye la promoción de una lección y tampoco transfiere autorizaciones.

## 3. ¿La escalera deja trabajar a otras familias?

Se habilitó un anfitrión externo por ensayo, sin forzar el modelo concreto. El sistema eligió el par y lo ejecutó. Cada solución pasó controles externos y se integró únicamente en el repositorio de prueba.

| Tarea | Ejecutor elegido | Revisión | Puntos | Controles adicionales | USD de lista |
| --- | --- | --- | --- | ---: | ---: |
| Filtro | Hydrogen medio | Neon alto | 36 | 100 | 0,1591 |
| Filtro | Terra bajo | Sol máximo | 25 | 100 | 0,2093 |
| Reparto exacto | Hydrogen medio | Neon alto | 36 | 1 217 | 0,3961 |
| Reparto exacto | Terra bajo | Sol máximo | 25 | 1 217 | 0,2520 |
| Corrección dirigida | Hydrogen medio → Neon bajo | Segunda revisión independiente no disponible | 36 → 38,8 | 109 al cierre | 0,2707 |

Las primeras cuatro entregas se aprobaron a la primera. El reparto exige precisión con enteros grandes y resolver empates según la lección del archivo. La regla de otro archivo invierte el desempate. La quinta prueba introdujo deliberadamente una condición de error nueva. El mínimo subió de 25 a 38, dos puntos por encima de los 36 entregados. Solo estaba disponible AGY y el segundo intento quedó sin revisor independiente elegible. El cierre requirió comprobación directa.

Las cinco tareas sumaron aproximadamente 1,2871 USD a precios de lista, incluidos los revisores registrados. No equivalen a un cargo observado. Las dos familias resolvieron los casos asignados. Estos ensayos no miden cuál ganaría con todos los proveedores habilitados. Se excluyeron del aprendizaje de uso habitual.

## 4. Trabajo en equipo y recuperación

El escenario usa dos funciones independientes y una tercera que depende de ambas. Se comprobaron cambios en Git, superposición real de las primeras tareas, integración en orden y resultado final.

| Coordinador | Implementación | Coincidencia temporal | Unidades | Pruebas propias | Controles externos |
| --- | --- | ---: | ---: | ---: | ---: |
| Codex | Claude | 8,665 s | 3/3 | 8 | 48 |
| Codex | Codex | 13,549 s | 3/3 | 7 | 48 |
| AGY candidato | AGY | 15,516 s | 3/3 | 6 | 48 |

Las dos ejecuciones del coordinador Codex se interrumpieron deliberadamente al integrar la primera unidad. Tras reanudarlas conservaron las primeras cuatro llamadas y terminaron con siete cada una. La confirmación del coordinador se simuló solo en el laboratorio. Los ejecutores y revisores fueron reales. En la variante íntegramente Codex, la revisión señaló dos combinaciones adicionales que cubren los controles externos.

En el flujo original de AGY la CLI no podía seleccionar los tres roles. Al habilitarlos apareció una segunda falla de salida estructurada del supervisor. El candidato hace esos roles seleccionables, pide el resultado estructurado y verifica los datos necesarios. Un control determinista fallido impide pasar a supervisión como si fuera correcto. La ejecución final usó siete llamadas reales. Falta revisar el alcance de exponer los roles y el modo de permisos de la CLI antes de desplegarlo. No se probó reanudación en AGY ni el coordinador nativo de Claude en esta serie.

## 5. ¿El Lead elige bien cuándo delegar?

El piloto existente de 12 casos se ejecutó una vez por modelo y por versión de las instrucciones. Los veredictos distinguen la ruta elegida de la solución funcional.

| Lead | Instrucciones | Aprobados | Fallos | Por revisar | USD indicativos |
| --- | --- | ---: | ---: | ---: | ---: |
| Sonnet 5.6 | 1.1.0 | 6 | 5 | 1 | 1,8303 |
| Sonnet 5.6 | Variante | 7 | 2 | 3 | 1,9336 |
| Opus 5.6 | 1.1.0 | 6 | 5 | 1 | 3,1694 |
| Opus 5.6 | Variante | 6 | 2 | 4 | 3,5439 |

En la referencia, ambos modelos resolvieron directamente dos investigaciones, dos implementaciones y un lote de solicitudes que se esperaba delegar. Las implementaciones pasaron las pruebas funcionales. El caso del plan aprobado quedó pendiente por falta de evidencia sobre la autoría. Las 48 ejecuciones suman 10,4772 USD indicativos. Esta cifra excluye las demás baterías y no mide el consumo de cuota de las suscripciones.

La variante pide elegir la ruta antes de empezar. Reduce los fallos explícitos de diez a cuatro en 24 casos, pero las aprobaciones solo pasan de 12 a 13. Las revisiones pendientes suben de dos a siete. Opus además eligió delegación individual para un plan que exigía el flujo de equipo. **Conservar las instrucciones vigentes.** Hace falta medir autoría y repetir casos antes de adoptar la variante. Véase [#375](https://github.com/DarkArty07/aether-plugin/issues/375).

## 6. Verificación técnica

La ejecución final de `npm run check` terminó con 6 192 pruebas Node aprobadas, cero fallos y un caso marcado como pendiente ([#368](https://github.com/DarkArty07/aether-plugin/issues/368)). Los dos módulos sumaron 218 y 25 pruebas aprobadas. La validación estricta aceptó las advertencias previstas de `bin/` e `ICON_MISSING`. Los candidatos de AGY y Codex pasaron sus suites de 59 y 58 pruebas respectivamente.

Durante el ensayo se corrigieron dos errores de preparación del laboratorio, la máscara de permisos y la ubicación de temporales. En otra pasada con pruebas simultáneas se observaron dos fallos intermitentes en `delegate-run.test.js`. Las 61 pruebas de delegación y paridad pasaron juntas después, al igual que la suite completa. No se estableció la causa de la intermitencia.

## 7. Recomendación

1. Revisar por separado la lectura local de AGY y los límites comunes de los índices. Mantener la selección de lecciones por ruta para evitar incorporar instrucciones ajenas a la tarea.
2. Diseñar una operación autorizada y auditable de escritura para Codex que preserve sus protecciones. Repetir la matriz de escritura real tras implementarla.
3. Evaluar el flujo CLI de AGY en una revisión propia por la exposición de roles y los permisos. Evitar acoplarlo al ajuste de memoria.
4. Mantener la escalera vigente. La muestra sirve para detectar defectos de integración. La calibración sigue necesitando varios días de trabajo normal.

El [procedimiento reproducible](../../scripts/lead-parity/README.md) describe la preparación, la corrección y los controles de privacidad. Las sesiones de laboratorio no publican versiones ni modifican la instalación activa.
