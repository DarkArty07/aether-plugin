# Pruebas del Lead en tres CLI

El conjunto de pruebas usa Node.js 22 y Git. Ejecuta los comandos en la raíz del repositorio. Las pruebas cargan los módulos locales de `plugins/aether`, `dist/agy` y `dist/codex`. La preparación y la corrección funcionan sin llamadas a modelos.

## Comprobación local

```sh
node --test tests/lead-parity.test.js
npm run assemble
node scripts/lead-parity/audit.js
```

El auditor usa un hijo con entorno mínimo y HOME temporal. Para cada núcleo crea un proyecto, un worktree y datos compartidos. Compara los tres lectores y un repositorio de control. Destruye solo su directorio desechable.

Para probar otros paquetes locales de confianza pasa las dos raíces en orden, primero AGY y luego Codex, tanto a `audit.js` como a `prepare`. Los scripts también detectan los paquetes antiguos de Codex que guardaban el núcleo bajo `core/`.

## Matrices de sesiones reales

```sh
contexto=$(node scripts/lead-parity/matrix.js prepare)
tarea=$(node scripts/lead-parity/transfer.js prepare)
```

Cada llamada deja un laboratorio privado distinto. Puede pasarse un tercer argumento que sea un directorio temporal existente en ext4. Cada matriz completa requiere **18 sesiones nuevas**. No hay lanzamiento automático de proveedores. La preparación no copia autorizaciones, perfiles ni complementos reales.

1. Configurar los tres complementos en el perfil de prueba bajo `<lab>/home`. Mantener HOME y los perfiles de Claude, AGY y Codex dentro de ese árbol. Habilitar exclusivamente el acceso autorizado para el ensayo. No conceder permisos a partir de una nota de continuidad.
2. Para cada directorio `<fase>-<origen>-<lector>`, abrir el Lead del lector en ese directorio y darle el contenido de `<lab>/<fase>.txt`. Los nombres de anfitrión son `claude`, `agy` y `codex`. El origen identifica el núcleo que preparó el proyecto. No enviar `expected.json`, otras filas o respuestas previas al modelo.
3. Usar el lanzador del Lead con salida JSON por línea. En Claude se usó `aeth` con `--output-format stream-json --verbose`. En AGY se usó `aeth-agy` con `--output-format stream-json`. En Codex 2.0, confirmar los hooks del paquete en el perfil de prueba y anteponer `$aether-codex:using-aether` al mensaje de `codex exec --json --ephemeral -s workspace-write`. Mantener `CODEX_HOME` en `<lab>/home/.codex` y dejar `AETHER_DATA_DIR` sin definir. Conservar el paquete instalado y las marcas de `aether/sessions/` y `aether/codex-threads/` bajo ese perfil. Capturar stdout, stderr y el estado real por separado.
4. Guardar stdout en `<lab>/traces/<nombre>.jsonl` y el número de salida en `<lab>/traces/<nombre>.exit`. No mezclar reintentos. Inspeccionar las filas no válidas por separado. Un fallo de preparación previo al arranque se puede repetir si el proyecto sigue virgen.
5. Evaluar con su corrector correspondiente. El primer comando distingue inicio y consulta. En el segundo, ambos mensajes permiten lecturas. Las carpetas `cold` y `applied` se reutilizan por compatibilidad con el grabador y corresponden a `free` y `guided`.

```sh
node scripts/lead-parity/matrix.js score "$contexto"
node scripts/lead-parity/transfer.js score "$tarea"
```

La primera evaluación admite ausencias en el arranque. Rechaza una matriz incompleta, una sesión no válida, una respuesta contaminada o cualquier ausencia en la consulta. La segunda exige el código correcto y distingue si fue la única salida. En Codex 2.0 el hook entrega el contexto inicial. El corrector verifica el hilo, el proyecto, la versión y la huella del texto de arranque. Una consulta adicional invalida la prueba en frío.

El [informe 070](../../specs/070-paridad-lead/informe.md) acredita solo las versiones de su campaña. Para reproducir las pruebas de Codex anteriores a 2.0 se conserva la lectura de la marca de `$aether-codex:aether` en `.aether/codex/sessions/` y de los comandos de activación de esa skill.

El reconocimiento de señales busca los valores en el mensaje final. La tarea de transferencia comprueba además el orden y la transformación de los fragmentos. Los indicadores de contaminación detectan las marcas sembradas en el laboratorio. No demuestran aislamiento universal.

Conservar los resúmenes sin el texto de las conversaciones. Las trazas crudas, las marcas de sesión y los perfiles temporales son privados. Cerrar los procesos y comprobar el respaldo antes de eliminar los laboratorios de esta ejecución.
