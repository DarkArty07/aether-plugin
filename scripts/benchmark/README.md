# Aether Benchmark

**Versión 0.4.4 · 26 de diciembre de 2026.** El número identifica al evaluador. Los paquetes de cada harness y la versión de sus CLI se registran por separado.

Compara un encargo nativo y otro con Aether dentro de Claude Code, Antigravity CLI y Codex. El resultado principal refleja cuánto cambian las entregas, el tiempo de espera y el esfuerzo del usuario al activar el plugin. Los contratos de memoria, inactividad y enjambre se comprueban por separado.

Node 22, Git y Linux o WSL2. La herramienta reside en este árbol de desarrollo. Los plugins distribuidos siguen funcionando sin ella. El [Eval del Lead](../../docs/contributing.md#the-lead-eval) conserva sus reglas e historia.

## Empezar sin consumir cuota

Desde la raíz del repositorio se pueden verificar las seis tareas, consultar el plan y ejecutar pruebas con eventos simulados.

```sh
node scripts/benchmark.js check
node scripts/benchmark.js --version
node scripts/benchmark.js plan --size smoke
node scripts/benchmark.js plan --size pilot --rounds 2
node --test tests/benchmark*.test.js tests/lead-parity.test.js
```

Para comparar los tres anfitriones, ensambla los paquetes de Aether 2.0 con `npm run assemble`. El evaluador usa `plugins/aether`, `dist/agy` y `dist/codex`. La opción `--ports` comprueba 162 propiedades de los almacenes, 15 casos del tarifario y 15 propiedades de las lecciones.

```sh
node scripts/benchmark.js check --ports
```

El comando `replay` reproduce los conteos de la certificación 070 cuando dispones de su evidencia original. Solo acredita las versiones evaluadas en esa campaña.

```sh
node scripts/benchmark.js replay --evidence /ruta/a/070/evidencia
```

El auditor usa los módulos locales de los tres núcleos en un proceso sin credenciales. Acepta `--claude DIR`, `--agy DIR` y `--codex DIR` con las raíces de los plugins. La ruta de Claude también selecciona el plugin que ejecuta los seis casos locales. Esta comprobación admite copias instaladas fuera de Git. La [guía de paridad](../lead-parity/README.md) explica las otras matrices de arranque, consulta y aplicación de instrucciones. Sus proyectos preparados por código cuentan como pruebas de lectura. Para medir escrituras reales usa el contrato `memory`.

## Qué queda fijo

| Selección | Casos | Modos por entorno | Rondas | Inicios de sesión |
| --- | ---: | ---: | ---: | ---: |
| `smoke` | 2 | 2 | 1 | 12 |
| `pilot` | 6 | 2 | 1 | 36 |
| `pilot --rounds 2` | 6 | 2 | 2 | 72 |

Los primeros dos casos son una consulta directa y la regresión del cupón. El piloto añade una errata, dos investigaciones y una implementación de reservas. Las seis pruebas reservadas siguen cerradas. Cada par recibe la misma consigna de trabajo en repositorios sintéticos independientes. El orden de los modos se invierte al repetir y se rota el primer proveedor.

La configuración de ejemplo apunta a un modelo concreto de cada proveedor. Indica los entornos elegidos con `--config FILE` para seleccionar los modelos disponibles o dar más tiempo a un proveedor lento. Este JSON equivale a los valores predeterminados.

```json
{
  "claude": { "model": "claude-sonnet-5-6", "effort": "xhigh", "timeoutSec": 600 },
  "agy": { "model": "gemini-4-hydrogen", "effort": "xhigh", "timeoutSec": 600 },
  "codex": { "model": "gpt-6.2-sol", "effort": "xhigh", "timeoutSec": 600 }
}
```

La prueba controlada fija esfuerzo y tiempo dentro de cada pareja y apaga los canales externos de Aether. Las tres CLI se usan sin interfaz, con sus permisos nativos. Claude arranca con el directorio del plugin y su agente, AGY con la instalación en el perfil y Codex con la invocación explícita de la skill y el marcador del hilo. Una sesión sin modelo observado cuenta en las entregas registradas y queda fuera de los pares atribuibles. Un nivel de esfuerzo solicitado solo se puede contrastar si la CLI lo revela.

El ejecutor resuelve el archivo real de cada CLI al comprobar su versión y lo usa durante todo el lote. Si un actualizador cambia el destino del enlace, el lote conserva la copia verificada. Si el archivo cambia durante una llamada, el resultado queda inválido y se detiene el lote. Cada reanudación vuelve a contrastar las versiones.

## Preparar perfiles aislados

```sh
lab=$(mktemp -d /var/tmp/aether-radar-XXXXXXXX)
node scripts/benchmark.js profiles --out "$lab/profiles" --install-local
node scripts/benchmark.js doctor --profiles "$lab/profiles"
```

`profiles` crea un árbol nuevo con una carpeta HOME por combinación de `claude`, `agy` y `codex` con `native` y `aether`. La opción explícita `--install-local` registra las copias locales de AGY y Codex solo en sus perfiles de Aether. Para otras rutas se admiten `--claude DIR`, `--agy DIR` y `--codex DIR`. Claude utiliza el árbol seleccionado al arrancar. El verificador compara las huellas de los paquetes con las copias instaladas y detecta instalaciones conocidas en los controles. Verifica CLI y archivos, sin confirmar autenticación ni activación real.

En Codex 2.0 el propio paquete contiene el marketplace y el servidor MCP. Confirma los hooks del paquete en el perfil de laboratorio de Aether antes de medir. El evaluador invoca `$aether-codex:using-aether` y contrasta el identificador de hilo, el proyecto, la versión y la huella de las instrucciones con los registros de activación del hook. Una sesión sin marca queda sin acreditar.

También se admiten paquetes antiguos con el núcleo en `core/`, la skill `$aether-codex:aether` y la marca en el proyecto. Si el servidor de memoria de Codex requiere `aeth-codex`, se verifica el lanzador del mismo repositorio de origen. La huella queda junto a la del plugin. Solo el perfil con instalación recibe un enlace temporal en su PATH. El control nativo y el directorio de ejecutables del usuario permanecen intactos.

Para sesiones reales, cada perfil necesita su propia sesión autorizada de la CLI. El laboratorio empieza vacío. Usa perfiles de prueba equivalentes con la misma cuenta por pareja y sin instrucciones, plugins o memoria ajenos. Los perfiles pueden guardar credenciales y trazas de la CLI. Consérvalos en privado y fuera del árbol de resultados. El benchmark limita las variables heredadas y usa datos de Aether y repositorios desechables. No proporciona una máquina virtual. Usa únicamente paquetes y escenarios de confianza.

## Ejecutar lotes con presupuesto explícito

### Separar proveedores y cuotas

`--hosts agy,codex` limita la preparación, la comprobación de paquetes, las sesiones y los contratos a los dos proveedores designados. El ejecutor deja fuera a Claude y su tope monetario. Si ningún proveedor se especifica, se seleccionan los tres. Para probar solo un caso, añade por ejemplo `--cases direct-config-value`. La lista admite únicamente los seis casos públicos del piloto.

```sh
node scripts/benchmark.js plan --hosts agy,codex --size pilot --rounds 2
node scripts/benchmark.js doctor --profiles "$lab/profiles" --hosts agy,codex
node scripts/benchmark.js run --hosts agy,codex --size smoke --profiles "$lab/profiles" \
  --paid-call --max-sessions 8 --max-seconds 4800 --out "$lab/duo"
```

Una sesión posterior con `--hosts claude` requiere otra campaña y `--claude-usd`. Mantén separados los horarios de prueba. Para compartir una matriz de memoria de tres escritores y tres lectores, ejecuta el contrato completo cuando estén disponibles los tres.

### Permisos de AGY

En `lab` se prepara antes del cronómetro una copia del ejecutable de Node del evaluador en el directorio temporal de cada sesión, fuera del proyecto. Esto mantiene disponibles las pruebas incluso si el Node habitual es un enlace al perfil personal. Los dos modos usan la misma versión y `compare` rechaza campañas con versiones distintas de Node en el laboratorio de AGY.

Si el registro de AGY muestra que se pidió ejecutar un comando fuera del sandbox, `sandboxExitRequested` queda en verdadero y el par se excluye del contraste con el motivo `sandbox-request`. El indicador registra la solicitud, sin inferir si se concedió. Cuando falta el registro el valor queda en `null` y se excluye el par con `sandbox-unknown`. Los informes anteriores a 0.3.2 conservan su criterio original.

El modo predeterminado sigue siendo `--agy-mode accept-edits`. La opción `auto` pide a la CLI que evalúe permisos. El modo explícito `lab` añade el sandbox y permite `aether_memory` y `aether_report` en el perfil desechable. Los dos lados reciben las mismas opciones. El control nativo carece de esas herramientas. Las reglas se entregan en la línea de comandos únicamente para el ensayo, según las [reglas de permisos de Antigravity](https://antigravity.google/docs/permissions/?tab=cli).

El modo de laboratorio instala temporalmente un [hook de Antigravity](https://antigravity.google/docs/hooks/?tab=cli) en el HOME desechable. Permite consultar la configuración (`list`, `get`, `path`), el registro de delegados (`list`, `status`) y los worktrees (`list`). Comprueba el servidor, la herramienta, la acción y el directorio de la sesión. Las escrituras de configuración, las modificaciones de worktrees y el lanzamiento de delegados mantienen los permisos normales. Si ya hay un archivo de hooks se conserva y la ejecución se detiene. En una salida normal el ejecutor retira su archivo.

El campo `agyMode` conserva la petición y `permissionMode` el valor que informó el proveedor. Pueden diferir. Una denegación se clasifica por su tipo. `denialTool` solo conserva el nombre de una herramienta MCP reconocida de Aether. Una respuesta vacía no se acredita como entrega. Si las condiciones efectivas de una pareja difieren, queda fuera del contraste. Cambiar de modo obliga a usar un lote nuevo.

### Pruebas locales con Claude Code

`--claude-tests` permite ejecutar las pruebas de los dos casos de implementación en ambos modos. Aplica [reglas exactas de Bash](https://code.claude.com/docs/en/permissions) para `node --test` y para el archivo de prueba del caso con y sin el prefijo `./`. Los demás comandos mantienen los permisos normales. Las pruebas ejecutan código generado en el repositorio sintético. Activa la opción solo en un laboratorio de confianza. El examen independiente se conserva incluso si el propio agente no pudo ejecutar las pruebas.

### Informe de cierre de Claude Code

Esta condición de diagnóstico añade al Lead una indicación de ejecutar por separado las dos consultas del cierre. El tiempo incluye el trabajo de consultar el informe. Los resultados se mantienen fuera de la comparación de uso normal.

En los lotes de Claude, `--claude-report` permite las dos lecturas de cierre que pide el Lead. El laboratorio toma el ejecutable del paquete medido y habilita solo `aether-report --spend --session "$CLAUDE_CODE_SESSION_ID" --line` y `aether-report --skills --line` en las sesiones con Aether. El control nativo conserva su configuración. Se puede combinar con `--claude-tests`. La opción queda registrada por separado y los informes de condiciones distintas no se comparan como si fueran equivalentes.

El campo `closing` de cada intento identifica el resultado de ambas lecturas. `spend` vale `priced` cuando la línea contiene el importe de la sesión observada y `unconfirmed` si el comando terminó sin confirmar ese importe. `skills` vale `ok` incluso si no había habilidades que listar. Ambas lecturas pueden quedar en `error` o `unobserved`. Los resultados se vinculan con la llamada correspondiente de Bash y se descarta el texto. La cifra capturada antes de que termine la sesión puede ser parcial. El costo del benchmark se sigue calculando al finalizar.

### Separar la ejecución directa

`--solo` abre una condición de diagnóstico. Ambos modos reciben la misma instrucción de resolver el encargo en el hilo actual. En implementaciones se especifica que `node --test` se ejecuta como comando independiente. Esto permite distinguir los problemas de coordinación de los que persisten al trabajar directamente. La instrucción no desactiva herramientas de la CLI. Una delegación observada incumple la condición. El informe la distingue de la ruta habitual del Lead y rechaza comparar campañas con condiciones distintas.

```sh
node scripts/benchmark.js run --solo --cases implementation-price-regression,implementation-reservation \
  --agy-mode lab --claude-tests --profiles "$lab/profiles" --out "$lab/directo" \
  --paid-call --max-sessions 12 --max-seconds 7200 --claude-usd 2
```

### Ampliar una campaña

El ejemplo deja preparadas 72 celdas y arranca como máximo 12. La segunda orden reanuda la misma campaña y añade hasta 24. Una última reanudación con máximo de 36 completaría ambas rondas si los límites lo permiten.

```sh
node scripts/benchmark.js run --size pilot --rounds 2 --out "$lab/pilot" \
  --profiles "$lab/profiles" --paid-call --max-sessions 12 --max-seconds 7200 --claude-usd 1
node scripts/benchmark.js run --size pilot --rounds 2 --out "$lab/pilot" --resume \
  --profiles "$lab/profiles" --paid-call --max-sessions 24 --max-seconds 14400 --claude-usd 1
```

- **Tiempo y cuota.** Los máximos de sesiones y segundos se aplican a cada invocación. Se reserva la ventana de cada sesión antes de lanzarla. Los tiempos de preparación y corrección local pueden prolongar el proceso. El tope en USD corresponde a cada sesión principal de Claude. AGY, Codex y los agentes secundarios pueden consumir cuota adicional. No hay un límite universal en dólares.
- **Reanudación.** Cada inicio tiene un comprobante. La campaña conserva resultados terminados y rehúsa repetir un inicio sin resultado. Ante una interrupción abrupta, revisar el proceso y la facturación antes de abrir otro lote. Una ejecución con resultado inválido o que llegó a cuota pausa el lote. Para repetir casos ya medidos, crear otra campaña con los mismos controles.
- **Comparabilidad.** La configuración, la huella del evaluador y los paquetes del lote deben mantenerse. Para comparar una candidata usar una campaña nueva. Los pares parciales, con cambio de modelo o en revisión figuran con su causa.
- **Privacidad.** El informe omite el texto de las respuestas y de las herramientas. El perfil de cada CLI puede conservar material en bruto. En esta estación se conservan las pruebas activas en ext4 y se exportan los resúmenes cerrados y depurados a la ruta verificada del HDD.

## Interpretar RADAR

```sh
node scripts/benchmark.js report --in "$lab/pilot" --format md
node scripts/benchmark.js report --in "$lab/pilot" --format json
node scripts/benchmark.js compare --before "$lab/pilot" --after "$lab/candidate"
```

El JSON separa los harnesses seleccionados, las familias de tareas, los modos, los intentos y las exclusiones. La diferencia de entregas en puntos porcentuales es `100 × (solo Aether − solo nativo) / pares resueltos`. La mediana de porcentajes se calcula sobre las razones de cada par de entregas válidas. Una ganancia en tiempo nunca compensa un cambio fuera de alcance, un examen obligatorio fallido o una fuga de contexto.

| Indicador | Lectura |
| --- | --- |
| Rápido | El reloj va desde el lanzamiento del proceso hasta el cierre de sus canales. Incluye arranque, generación, herramientas, coordinación y espera. Los fallos también acumulan tiempo perdido. |
| Autónomo | Preguntas y denegaciones observables. En modo sin interfaz la ausencia de preguntas no demuestra autonomía interactiva. |
| Delegación | Señales de subagentes y ruta separadas del resultado. El corrector de ruta completo es el de Claude. Donde la autoría de AGY o Codex sigue sin confirmarse, la ruta queda en revisión. |
| Asequible | Costo conocido, cobertura y precio por entrega con todos los intentos. Los importes de lista son orientativos. Con gasto parcial o sin entregas válidas el cociente queda vacío. |
| Robusto | Resultado independiente del artefacto, examen funcional cuando procede, estado de la sesión, incidentes y revisiones pendientes. |

Los casos que requieren juicio conservan `review` aunque sus pruebas funcionales pasen. Un revisor con evidencia independiente puede aportar `--reviews revisiones.json`. El archivo contiene una entrada por clave de intento con su `receipt` y `status` igual a `pass` o `fail`. Solo se aceptan decisiones sobre revisiones, sin alterar los originales. `compare` admite `--before-reviews` y `--reviews` para las dos campañas. Los hallazgos de `findings` sirven para buscar incidencias por causa en GitHub. La herramienta no envía datos, abre incidencias ni cambia plugins por sí sola.

En la regresión del cupón, `tests` recoge en los tres entornos si la prueba reprodujo 1053 en lugar de 1070 y si después pasó. Se conserva el tamaño del mayor grupo exitoso posterior al fallo. Así, cuando el ejecutor resume un archivo y tres pruebas en cualquier orden, quedan registradas tres. El revisor comprueba por separado el redondeo y la venta sin cupón. Una denegación del sistema al ejecutar Node no demuestra la regresión.

## Velocidad de generación

En Codex, `firstTokenMs` se obtiene del fin del turno en el registro de la sesión de prueba cuando está disponible. Es el tiempo hasta el primer token. Las trazas de AGY y Codex también permiten contrastar modelo y esfuerzo. Un cambio de modelo dentro de una sesión excluye el par.

Para AGY, `usage.output` conserva el contador original y `usage.billedOutput` usa la misma regla que el informe de gasto. Cuando el total coincide con entrada más salida, el razonamiento ya está incluido. Si el total también suma el razonamiento aparte, este se añade una vez. Los contadores incompletos o contradictorios dejan el importe desconocido. Los resúmenes históricos del esquema anterior siguen siendo legibles y mantienen sus importes originales.

El reloj de una sesión y la duración API incluyen trabajo ajeno a la generación. El informe conserva ambos y el número de tokens. Con esos datos se puede medir la experiencia del usuario y el cambio relativo dentro del mismo proveedor. Las etiquetas «high» y los tokens de tokenizadores distintos tampoco son unidades idénticas entre proveedores.

Para aislar diferencias de velocidad, `report --meters medidas.json` acepta intervalos de decodificación medidos por el proveedor. Un ejemplo ilustrativo para una sesión de 50 tokens es el siguiente.

```json
{
  "1.direct-config-value.claude.native": {
    "source": "provider-decode",
    "receipt": "copiar-el-comprobante-de-este-intento",
    "calls": [
      { "id": "uno", "model": "claude-sonnet-5-6", "tokens": 50, "startMs": 400, "endMs": 2400 }
    ]
  }
}
```

Los extremos son milisegundos de decodificación desde el inicio del proceso. Aportar solo intervalos observados que cubran exactamente los tokens de salida. Se rechazan intervalos solapados, duplicados, tokens sin explicar, mezcla de modelos, razonamiento separado y sesiones con agentes secundarios. La herramienta no importa velocidades publicitadas ni extrapola desde otro proveedor.

Para cada par con medición completa se calcula `v = 1000 × (tokens₁ + tokens₂) / (msGeneración₁ + msGeneración₂)`. El tiempo ajustado de cada modo es `msReloj − msGeneración + 1000 × tokens / v`. Con 50 tokens a 25 y 12,5 tokens/s y tres segundos idénticos de trabajo adicional, los relojes marcan 5 y 7 segundos. A velocidad común ambos dan 6 segundos. Si Aether pide más tokens, ese trabajo extra se mantiene. El ajuste es un diagnóstico condicionado a la evidencia. Los campos sin medición quedan en `null`.

## ¿Cuándo se amortiza el costo en una sesión larga?

`history` y `project` trabajan sin llamar modelos. El primero lee la referencia congelada de [la medición orgánica](../../docs/handoff/2026-12-17-medicion-organica.md) y los contadores de uso del Lead en Claude. El segundo combina los perfiles agregados con campañas nativo/Aether ya revisadas. El resultado es una proyección condicional independiente de las notas de entrega y de los tiempos observados.

Desde la raíz del proyecto, define `datos` como el directorio local que contiene `observe/trends/baseline.json` y `usage/`. Usa un directorio nuevo para las salidas. En este ejemplo, `campana` y `revision` apuntan al directorio de una campaña y a su archivo de revisiones.

```sh
node scripts/benchmark.js history --data-dir "$datos" --gap-minutes 60 > "$salida/60.json"
node scripts/benchmark.js history --data-dir "$datos" --gap-minutes 5 > "$salida/5.json"
node scripts/benchmark.js history --data-dir "$datos" --rebuild > "$salida/reescritura.json"
node scripts/benchmark.js project --in "$campana" --reviews "$revision" \
  --history "$salida/60.json" --history "$salida/5.json" --history "$salida/reescritura.json" \
  --format html > "$salida/informe.html"
```

El formato predeterminado es JSON. También se admite `--format md`. El informe HTML funciona sin red. Repite `--in` para proveedores disjuntos. Si hay revisiones, indica un archivo por campaña, en el mismo orden, y usa `{}` para una campaña sin revisión. Puedes restringir la selección con `--hosts` y `--cases`. Se conservan las condiciones originales y las exclusiones. El costo inicial de cada entorno es la media aritmética de los pares comparables con entrega en ambos modos, sin fallos críticos y con costo completo de sesión. El origen figura en `sources` en orden nativo, Aether. Se omiten las proyecciones si hay modelos mezclados, faltan tarifas o se requiere aplicar precios por tramos a cada solicitud.

### Cómo leer la simulación

1. Se consideran las sesiones históricas largas con pico de al menos 350 mil tokens. Para recuperar el orden se exige que coincidan la clave, los recuentos, el pico, los totales de tokens y la cantidad de compactaciones automáticas. Se descartan trazas incompletas o con tiempos fuera de orden o posteriores al cierre. El perfil solo conserva totales, promedios e histogramas ponderados. No exporta claves de sesión, fechas, rutas ni conversaciones.
2. Se sitúa una intervención después de una solicitud y se observa el trabajo posterior durante 10, 50, 100, 250, 500 o 1,000 solicitudes, o hasta el final natural. En cada ventana se promedian las posiciones elegibles dentro de cada sesión y luego las sesiones con el mismo peso. Hasta el final incluye la última posición, con cero oportunidades. Las ventanas se solapan. Una fila de 1,000 puede tener una muestra mucho menor que una de 10.
3. El bloque diferencial deja de contar ante una compactación automática, un contexto menor al 99 % del anterior, una pausa entre respuestas que alcanza el corte o una lectura de caché menor al 99 % del contexto anterior. Con `--rebuild`, una escritura observada de al menos ese tamaño puede conservar el bloque tras una pausa o un fallo de lectura. Cada paso cuenta a lo sumo una vez. Los tiempos son una aproximación de continuidad y el porcentaje es una regla explícita. Ninguno prueba que el texto sea idéntico. Variar el corte deja intacta la tarifa.
4. Se valora la misma carga posterior del Lead de Claude a los precios locales de cada modelo. Ese supuesto mantiene fijos los recuentos, la tokenización y las compactaciones. Se compara cada entorno consigo mismo. La carga de Claude sirve para explorar otros proveedores y no demuestra cómo se comportan sus sesiones largas.

Sea `D` la diferencia neta de contexto que Aether evita una vez. Un número negativo supone que añade contexto. Para una posición con `R` relecturas y `W` reescrituras completas, tarifas por millón y costos en USD, el cálculo es

```text
sobrecosto = media(Aether inicial − nativo inicial) + extras
ahorro = D × (R × precioLectura + W × precioEscritura) / 1 000 000 − sobrecosto
```

Cada brazo paga la misma carga futura y su tarea inicial. El brazo que arrastra el bloque adicional paga la diferencia de caché. La tarea inicial ya incluye su coordinación y escrituras. Añade solo trabajo adicional. El modelo mantiene el resto del trabajo constante, sin atribuir beneficios por posibles errores evitados, compactaciones aplazadas o cambios de calidad. El porcentaje de ahorro usa como base el costo nativo simulado de esa ventana. El alcance de la ventana es la intervención y la continuación del Lead.

- `breakEvenReads` da el mínimo entero de lecturas continuas para cubrir el sobrecosto. `perPairReads` muestra la variación entre casos. `withExtra350k` añade una lectura de 350 mil tokens a Aether. Los umbrales del estudio A151 y 10.2 usaban otro contraste. Aquí se recalculan desde cada par nativo/Aether.
- `breakEvenTokens` da el mínimo de tokens netos que habría que evitar para igualar el costo medio en ese horizonte. `coveredPct` indica el peso de las posiciones que alcanzan el sobrecosto medio. Un ahorro medio positivo puede coexistir con cobertura inferior al 50 %. Las posiciones no son ensayos independientes.
- `requiredMsPerRead` indica el ahorro mínimo de reloj por lectura que compensaría el tiempo inicial si solo cambia la lectura del bloque. `clock` queda en `null` sin velocidades explícitas. El cálculo opcional asume trabajo secuencial, distingue lectura, escritura y generación, y cobra la salida extra a la velocidad de generación del propio proveedor. Los resultados en segundos requieren validación con tiempos reales.

### Cambiar supuestos

En `project`, `--config` recibe un JSON de escenarios. Los bloques predeterminados son 0, 5 mil, 20 mil y 50 mil tokens. Este ejemplo añade un escenario adverso y una lectura adicional únicamente a Claude.

```json
{
  "blocks": [-20000, 0, 5000, 20000, 50000],
  "providers": { "claude": { "extraReadTokens": 350000 } }
}
```

Se aceptan `coordinationUsd`, `delegateUsd`, `retryUsd`, `extraReadTokens`, `extraWriteTokens`, `extraOutputTokens` y `extraWallMs` por entorno. Los extras parten de cero. Evita cobrar el mismo trabajo en USD y tokens. Las tasas opcionales `readTps`, `writeTps` y `decodeTps` se expresan en tokens por segundo. El resultado conserva los supuestos y las huellas del perfil y del tarifario para reproducirlo.

Para contrastar la hipótesis hacen falta sesiones largas emparejadas por entorno con el mismo objetivo, puntos de control, calidad verificada y contadores de prefijo, escrituras, delegados y reintentos. La primera incógnita es cuánto contexto neto queda realmente fuera del hilo después de cada intervención.

## Certificación complementaria

```sh
node scripts/benchmark.js certify --contract memory --out "$lab/memory" \
  --profiles "$lab/profiles" --paid-call --max-sessions 12 --max-seconds 7200 --claude-usd 1
```

| Contrato | Máximo de sesiones iniciales | Qué verifica |
| --- | ---: | --- |
| `dormant` | 6 | Consulta y edición en los tres perfiles con plugin instalado sin activar el Lead. |
| `memory` | 12 | Tres escrituras de proyecto y lección por ruta. Nueve lectores independientes reciben únicamente los dos archivos verificados en su propio repositorio. Una escritura fallida deja sus tres lecturas sin ejecutar. |
| `swarm` | 3 | Cada Lead recibe el mismo plan con dos tareas independientes y una dependiente. El verificador busca una rama inequívoca, comprueba el orden por ascendencia en Git, la revisión final y 48 resultados externos en Node restringido. |

El contrato de memoria permite el registro del hilo en `.aether/` y verifica que las lecturas conserven los datos. Para Claude, [`autoMemoryDirectory`](https://code.claude.com/docs/en/memory) apunta al directorio de memoria que Aether calcula para el repositorio de prueba. Ese mismo directorio se admite con `--add-dir`. El entorno antepone los ejecutables de la copia probada y habilita sus consultas de memoria y lecciones. Solo la sesión escritora tiene la regla para registrar una lección de inventario. El escritor arranca sin valor compartido. La lectura cruzada sigue exigiendo la activación del Lead y el resultado exacto.

Cada contrato necesita un directorio nuevo. El informe exige evidencia completa para aprobar. Si el coordinador depende de una aprobación interactiva o de otra terminal que no esté disponible, queda sin certificar. La matriz de perfiles interactivos y el proyecto largo de la tienda requieren una campaña aparte. El piloto pequeño detecta divergencias y permite repetirlas. Por sí solo no demuestra equivalencia estadística.

## Cambios del evaluador

- **0.4.4** usa los paquetes ensamblados del monorepositorio para AGY y Codex y reconoce las marcas de activación y la revisión final de Codex 2.0. Conserva la lectura de los perfiles anteriores.
- **0.4.3** permite verificar las tres instalaciones mediante `check --ports --claude DIR --agy DIR --codex DIR`. Una ruta incorrecta produce un error.
- **0.4.2** añade 15 comprobaciones en `check --ports`. Una lección mantiene el identificador al mover la línea o reordenar el alcance, distingue códigos HTTP y puertos distintos y conserva la misma identidad en los tres núcleos. Se registra cada fallo en `failures`.
- **0.4.1** verifica en cada núcleo los alias de Claude, los cargos con y sin caché para 5.6 y 5.5 y el tratamiento de un modelo sin precio. Véase [#422](https://github.com/DarkArty07/aether-plugin/issues/422).
- **0.4.0** añade la proyección de costo y tiempo en sesiones largas, perfiles agregados de caché, sensibilidad a los cortes y un informe interactivo local.
- **0.3.4** solicita las dos consultas por separado en el diagnóstico de cierre. Un comando compuesto o con prefijo de ruta mantiene las restricciones habituales de Bash. Véase [#420](https://github.com/DarkArty07/aether-plugin/issues/420).
- **0.3.3** incorpora las consultas de cierre opcionales de Claude en el laboratorio y registra si devolvieron un resultado de la sesión. Véase [#420](https://github.com/DarkArty07/aether-plugin/issues/420).
- **0.3.2** prepara Node en el sandbox de AGY y separa los pares que pidieron salir de él. Véase [#419](https://github.com/DarkArty07/aether-plugin/issues/419).
- **0.3.1** identifica el ejecutable y el subcomando de Codex para distinguir la ejecución de una consulta sobre archivos como `lib/run.js`. Las señales de procesos secundarios siguen siendo observaciones de la CLI. Véase [#418](https://github.com/DarkArty07/aether-plugin/issues/418).
- **0.3.0** añade el diagnóstico sin delegación y conserva el ejecutable verificado durante la campaña. Véase [#417](https://github.com/DarkArty07/aether-plugin/issues/417).
- **0.2.7** conecta el servidor local de memoria de Codex con el lanzador del origen comprobado. Véase [#416](https://github.com/DarkArty07/aether-plugin/issues/416).
- **0.2.6** conecta la memoria del proyecto desechable de Claude con Aether y distingue el registro de inicio de los cambios de contenido. Véanse [#414](https://github.com/DarkArty07/aether-plugin/issues/414) y [#415](https://github.com/DarkArty07/aether-plugin/issues/415).
- **0.2.5** reconoce el fallo de una aserción TAP aunque Bash indique éxito y admite listar worktrees en el laboratorio de AGY. Véanse [#412](https://github.com/DarkArty07/aether-plugin/issues/412) y [#413](https://github.com/DarkArty07/aether-plugin/issues/413).
- **0.2.4** limita el permiso de AGY a consultar el registro de delegados y la configuración, e incorpora las pruebas de Node opcionales de Claude Code y su evidencia. Véanse [#410](https://github.com/DarkArty07/aether-plugin/issues/410) y [#411](https://github.com/DarkArty07/aether-plugin/issues/411).
- **0.2.3** distingue la consulta de la lista o el estado de delegados de una ejecución en AGY. Una consulta denegada conserva su fallo de entrega. `delegateActions` contiene únicamente nombres de operaciones conocidas o `unknown`. Véase [#410](https://github.com/DarkArty07/aether-plugin/issues/410).
- **0.2.2** reconoce los resúmenes de pruebas en ambos órdenes y las denegaciones de herramientas MCP dinámicas. En el modo de laboratorio admite consultas de configuración del plugin en el perfil de prueba.
- **0.2.1** corrige el recuento de pruebas agrupadas y reconoce el formato de AGY. En el modo de laboratorio admite el diagnóstico del Lead e identifica denegaciones conocidas. Véanse [#408](https://github.com/DarkArty07/aether-plugin/issues/408) y [#409](https://github.com/DarkArty07/aether-plugin/issues/409).
- **0.2.0** permite separar los proveedores y casos por lote, verifica el modelo ejecutado y distingue el razonamiento ya incluido en la salida de AGY. Véanse [#406](https://github.com/DarkArty07/aether-plugin/issues/406) y [#407](https://github.com/DarkArty07/aether-plugin/issues/407).

`report` lee los resultados anteriores con su versión y sus importes originales. Al actualizar el evaluador, abre una campaña nueva. `--resume` exige la misma versión e implementación y `compare` rechaza evaluadores diferentes.
