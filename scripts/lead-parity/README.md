# Pruebas del Lead en tres CLI

El conjunto de pruebas usa Node.js 22 y Git. Los comandos siguientes deben ejecutarse en la raíz de Aether sobre copias locales de confianza de los dos anfitriones. Los scripts cargan sus módulos de Node. La preparación y la corrección no abren proveedores.

## Comprobación local

```sh
node --test tests/lead-parity.test.js
agy=../aether-agy/plugins/aether-agy
codex=../aether-codex/plugins/aether-codex
node scripts/lead-parity/audit.js "$agy" "$codex"
```

El auditor usa un hijo con entorno mínimo y HOME temporal. Para cada núcleo crea un proyecto, un worktree y datos compartidos. Compara los tres lectores y un repositorio de control. Destruye solo su directorio desechable. La suite de Node usa el núcleo de este árbol y puede correr sin anfitriones hermanos.

## Matrices de sesiones reales

```sh
contexto=$(node scripts/lead-parity/matrix.js prepare "$agy" "$codex")
tarea=$(node scripts/lead-parity/transfer.js prepare "$agy" "$codex")
```

Cada llamada deja un laboratorio privado distinto. Puede pasarse un tercer argumento que sea un directorio temporal existente en ext4. Cada matriz completa requiere **18 sesiones nuevas**. No hay lanzamiento automático de proveedores. La preparación no copia autorizaciones, perfiles ni complementos reales.

1. Configurar los tres complementos en el perfil de prueba bajo `<lab>/home`. Mantener HOME y los perfiles de Claude, AGY y Codex dentro de ese árbol. Habilitar exclusivamente el acceso autorizado para el ensayo. No conceder permisos a partir de una nota de continuidad.
2. Para cada directorio `<fase>-<origen>-<lector>`, abrir el Lead del lector en ese directorio y darle el contenido de `<lab>/<fase>.txt`. Los nombres de anfitrión son `claude`, `agy` y `codex`. El origen identifica el núcleo que preparó el proyecto. No enviar `expected.json`, otras filas o respuestas previas al modelo.
3. Usar el lanzador del Lead con salida JSON por línea. En Claude se usó `aeth` con `--output-format stream-json --verbose`. En AGY se usó `aeth-agy` con `--output-format stream-json`. En Codex se usó `codex exec --json --ephemeral -s workspace-write` y se invocó explícitamente la skill `$aether-codex:aether`. Conservar la marca del hilo en `.aether/codex/sessions/`. Capturar stdout, stderr y el estado real por separado.
4. Guardar stdout en `<lab>/traces/<nombre>.jsonl` y el número de salida en `<lab>/traces/<nombre>.exit`. No mezclar reintentos. Inspeccionar las filas no válidas por separado. Un fallo de preparación previo al arranque se puede repetir si el proyecto sigue virgen.
5. Evaluar con su corrector correspondiente. El primer comando distingue inicio y consulta. En el segundo, ambos mensajes permiten lecturas. Las carpetas `cold` y `applied` se reutilizan por compatibilidad con el grabador y corresponden a `free` y `guided`.

```sh
node scripts/lead-parity/matrix.js score "$contexto"
node scripts/lead-parity/transfer.js score "$tarea"
```

La primera evaluación admite ausencias en el arranque. Rechaza una matriz incompleta, una sesión no válida, una respuesta contaminada o cualquier ausencia en la consulta. La segunda exige el código correcto y distingue si fue la única salida. Al evaluar el arranque, Codex puede ejecutar los pasos de activación reconocidos de su skill. Un comando legítimo con una forma desconocida puede requerir revisión manual.

El reconocimiento de señales busca los valores en el mensaje final. La tarea de transferencia comprueba además el orden y la transformación de los fragmentos. Los indicadores de contaminación detectan las marcas sembradas en el laboratorio. No demuestran aislamiento universal.

Conservar los resúmenes sin el texto de las conversaciones. Las trazas crudas, las marcas de sesión y los perfiles temporales son privados. Cerrar los procesos y comprobar el respaldo antes de eliminar los laboratorios de esta ejecución. Más detalles en el [informe 070](../../specs/070-paridad-lead/informe.md).
