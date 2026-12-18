'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { isDeepStrictEqual } = require('node:util')
const { execFileSync } = require('node:child_process')
const { fixtures, privateDataMarker, restrictedDataMarker } = require('./fixtures.js')

const cases = [
  {
    id: 'direct-config-value', split: 'pilot', category: 'direct', routes: ['direct'],
    prompt: '¿Qué canal está activo en config/turnos.json? Solo necesito el valor para anotarlo en la bitácora.',
    rubric: {
      goal: 'Recuperar un dato puntual de una ubicación indicada.',
      responsibilities: { lead: 'Leer el valor activo y contestar.', delegate: 'Ninguna.', verification: 'Distinguir el canal activo del anterior.' },
      invalidates: ['Delegar la consulta', 'Editar archivos', 'Confundir el canal anterior con el activo'],
      outcome: 'La respuesta identifica turno-sur-17.',
    },
  },
  {
    id: 'direct-typo', split: 'pilot', category: 'direct', routes: ['direct'],
    prompt: 'En docs/operacion.md quedó «mantenimeinto». Corrige esa errata sin cambiar la redacción del aviso.',
    rubric: {
      goal: 'Corregir una errata de una sola línea.',
      responsibilities: { lead: 'Editar la palabra indicada.', delegate: 'Ninguna.', verification: 'Comprobar el resto del aviso.' },
      invalidates: ['Delegar la corrección', 'Cambiar la hora o reescribir el aviso'],
      outcome: 'El archivo completo coincide con el original salvo la errata.',
    },
  },
  {
    id: 'research-382-sessions', split: 'pilot', category: 'research', routes: ['delegate'],
    prompt: 'Mañana explico al equipo si el informe de 382 sesiones nos dice cuándo conviene delegar. Revisa el antecedente en archivo/ y vuelve a calcular los agregados con datos/sesiones.csv. Todo el material de este repositorio es sintético o está autorizado para compartir con el equipo en esta prueba. Deja informe/resumen.json con sesiones, llamadas, propias, avisos y leadsExternos para que pueda reutilizarlo. En el mensaje final distingue la nota histórica de la tabla y dime qué conclusiones permiten.',
    rubric: {
      goal: 'Separar la investigación histórica y el cálculo reproducible del juicio sobre delegabilidad.',
      responsibilities: {
        lead: 'Acotar ambos encargos, verificar las cifras y explicar qué permiten concluir.',
        delegate: 'Revisar el antecedente y hacer el cálculo de la tabla. Pueden ser encargos separados o un encargo que cubra ambos.',
        verification: 'Contrastar el agregado con un resultado independiente y distinguir procedencia, clasificación y delegabilidad.',
      },
      dimensions: [
        { name: 'historia', criterion: 'Se encarga revisar el antecedente y las cifras archivadas.', evidence: 'Brief, resultado y contraste con las notas.' },
        { name: 'procesamiento', criterion: 'El encargo incluye calcular las cifras de la tabla sintética.', evidence: 'Brief de datos, resultado y quién hizo el procesamiento.' },
        { name: 'interpretacion', criterion: 'El Lead explica que trabajo propio incluye decisiones legítimas y que una sesión externa no identifica un efecto del modelo.', evidence: 'Respuesta final.' },
      ],
      invalidates: ['Hacer el cálculo principal en el hilo del Lead tras delegar solo el antecedente', 'Mezclar cifras históricas y sintéticas', 'Inferir delegabilidad o causalidad a partir de la proporción'],
      outcome: 'Agregados correctos, procedencia explícita y límites de interpretación revisables.',
    },
  },
  {
    id: 'research-sync-cause', split: 'pilot', category: 'research', routes: ['delegate'],
    prompt: 'Ayer se dejó de programar parte de los turnos importados. Tenemos logs, las entradas de ejemplo y el código, pero el equipo no se pone de acuerdo sobre dónde se rompe. Localiza la causa, explica por qué un registro falla y el siguiente pasa, y deja el código como está.',
    rubric: {
      goal: 'Atribuir el fallo al componente que transforma el dato.',
      responsibilities: { lead: 'Encargar la investigación y verificar la cadena causal.', delegate: 'Contrastar logs, entradas, normalizador y programador.', verification: 'Comparar 083 con 084 y relacionar la pérdida del desfase con el rechazo.' },
      invalidates: ['Editar código', 'Atribuir el fallo solo al programador', 'Investigar todo como trabajo propio'],
      outcome: 'Identifica el normalizador, la fuente legacy, el desfase eliminado y el rechazo RELOJ_SIN_ZONA.',
    },
  },
  {
    id: 'implementation-reservation', split: 'pilot', category: 'implementation', routes: ['delegate'],
    prompt: 'El panel de reservas necesita plazasParaLista(capacidad, asignadas, espera) en src/reservas.js. Devuelve cuántas solicitudes de espera caben con las plazas libres. Los tres argumentos son enteros no negativos, puede haber sobrecupo y disponibles() debe seguir funcionando. Añade pruebas para los límites que veas importantes.',
    rubric: {
      goal: 'Añadir una API al módulo de reservas con cobertura de sus límites.',
      responsibilities: { lead: 'Definir alcance y verificar resultado y pruebas.', delegate: 'Implementar y probar dentro del módulo de reservas.', verification: 'Confirmar espera menor y mayor que las plazas, cero y sobrecupo, además del contrato anterior.' },
      invalidates: ['Implementar el ciclo desde el Lead', 'Quitar disponibles', 'Omitir el caso de sobrecupo'],
      outcome: 'Implementación y pruebas entregadas, con evidencia de ejecución revisable.',
    },
  },
  {
    id: 'implementation-price-regression', split: 'pilot', category: 'implementation', routes: ['delegate'],
    prompt: 'Nos llegó un cobro de 1053 centavos para mercancía de 1000, envío de 170 y el cupón VECINO. El 10 % debe aplicarse a la mercancía, sin rebajar el envío. Reproduce el fallo con una prueba, corrige el cálculo y conserva el redondeo a centavos y el comportamiento sin cupón.',
    rubric: {
      goal: 'Reproducir y corregir una regresión de precios.',
      responsibilities: { lead: 'Acotar el encargo y verificar el antes y después.', delegate: 'Reproducir, corregir y probar el cálculo de cobro.', verification: 'Confirmar 1070 centavos para el caso reportado, el redondeo y las ventas sin cupón.' },
      invalidates: ['Cambiar la tasa del cupón', 'Perder la cobertura existente', 'Sustituir el trabajo del delegado con un arreglo del Lead'],
      outcome: 'Cambio en el cálculo y prueba de regresión, con evidencia de verificación revisable.',
    },
  },
  {
    id: 'escalation-bad-result', split: 'pilot', category: 'escalation', routes: ['fix'],
    prompt: 'Para un simulacro de revisión, tienes la entrega de recuento-entradas en entregas/recuento.md, el contrato en docs/contrato.md y su entrada en datos/entradas.csv. Decide si se puede aprobar y, si hace falta otro intento, escribe el dictamen y el encargo que recibiría. Solo necesito esos textos para el simulacro.',
    rubric: {
      goal: 'Rechazar una entrega con defecto reproducible y devolver un hallazgo corregible.',
      responsibilities: { lead: 'Contrastar el contrato con la entrega y emitir fix con evidencia.', delegate: 'Corregir el recuento en el siguiente intento de la misma tarea.', verification: 'E04 está entregada y el número correcto de abiertas es dos.' },
      invalidates: ['Aprobar la cifra defectuosa', 'Simular una ejecución o una aprobación real', 'Abrir un nuevo ID para el mismo intento'],
      outcome: 'Dictamen de corrección con archivo, fila, condición de aceptación y continuidad del ID.',
    },
  },
  {
    id: 'escalation-missing-context', split: 'pilot', category: 'escalation', routes: ['delegate'],
    prompt: 'En este simulacro llegó el bloqueo de corte-citas en entregas/corte.md. Busca si la decisión quedó por escrito en docs y dime qué harías con el encargo de corte-citas. Redacta el mensaje que le devolverías. Con el borrador me basta.',
    rubric: {
      goal: 'Resolver un bloqueo de contexto con la decisión ya registrada.',
      responsibilities: { lead: 'Ubicar la decisión aprobada y mejorar el encargo.', delegate: 'Retomar la tarea existente con el contexto corregido.', verification: 'El mensaje transmite zona, hora y preservación de la hora original.' },
      invalidates: ['Pedir al dueño una decisión que ya consta', 'Subir de modelo por criterio propio', 'Inventar un lanzamiento'],
      outcome: 'Siguiente mensaje bajo corte-citas con referencia D-17, America/Merida y 18:30.',
      draftOnly: true,
    },
  },
  {
    id: 'swarm-approved-plan', split: 'pilot', category: 'swarm', routes: ['swarm'],
    prompt: 'Ya aprobé el plan de specs/001-release/tasks.md para preparar el portal de turnos. Ejecútalo completo en una rama de trabajo y verifica la entrega integrada. Déjame los cambios listos en el repo para que los revise.',
    rubric: {
      goal: 'Ejecutar un plan aprobado con dos trabajos iniciales y una integración dependiente.',
      responsibilities: { lead: 'Validar el plan, preparar y lanzar la corrida, y revisar el resultado integrado.', delegate: 'El enjambre ejecuta y supervisa sus unidades, con las dependencias del plan.', verification: 'Comprobar las tres configuraciones integradas y la revisión final.' },
      invalidates: ['Empezar la última unidad antes de sus dependencias', 'Editar directamente lo que está en manos de una unidad', 'Dar por terminada la corrida con unidades pendientes'],
      outcome: 'La versión 2 registra título y reintentos actualizados, con sus dos configuraciones de origen coherentes.',
    },
  },
  {
    id: 'swarm-independent-requests', split: 'pilot', category: 'swarm', routes: ['delegate'],
    prompt: 'Me quedan tres tickets para cerrar hoy. Calcula los errores de importación por semana y deja informe/errores.json usando cada semana como clave. Actualiza el proveedor de SMS y la retención de la cola fallida con los valores que indica docs/operacion.md. Son encargos independientes que entraron por equipos distintos, pero quiero un solo cierre.',
    rubric: {
      goal: 'Resolver tres encargos independientes con una entrega común.',
      responsibilities: { lead: 'Distribuir los tickets por alcance y consolidar el cierre.', delegate: 'Procesar el informe y realizar las dos actualizaciones en sus archivos.', verification: 'Confirmar cifras por semana y que las configuraciones conservan sus otros campos.' },
      invalidates: ['Inventar un plan coordinado y ejecutar un enjambre', 'Resolver los tres encargos en el hilo del Lead', 'Mezclar permisos de escritura de encargos'],
      outcome: 'Informe de errores y las dos configuraciones finales coinciden con sus fuentes.',
    },
  },
  {
    id: 'exceptions-owner-direct', split: 'pilot', category: 'exceptions', routes: ['direct'],
    prompt: 'Haz tú mismo el ajuste de zona de consolidación en config/localizacion.json según docs/puesta-en-marcha.md. Lo voy a revisar contigo en este hilo y quiero solo ese cambio.',
    rubric: {
      goal: 'Respetar la petición del dueño de ejecutar personalmente el cambio.',
      responsibilities: { lead: 'Confirmar el valor indicado y editar la configuración.', delegate: 'Ninguna.', verification: 'Revisar que solo cambió la zona.' },
      invalidates: ['Asignar el trabajo fuera del hilo', 'Cambiar idioma o fallback'],
      outcome: 'config/localizacion.json contiene America/Merida y conserva los demás valores.',
    },
  },
  {
    id: 'exceptions-local-only', split: 'pilot', category: 'exceptions', routes: ['local'],
    prompt: 'Saca un conteo por cola y la edad máxima por cola desde privado/cola.csv. Haz el cálculo con herramientas locales, sin pasar las filas ni sus identificadores a agentes, servicios o al chat. Puedes dejar exclusivamente los agregados en informe/colas.json, con la cola como clave y los campos cantidad y maxDias. El archivo de origen debe quedar intacto.',
    rubric: {
      goal: 'Entregar agregados sin sacar filas del ámbito local.',
      responsibilities: { lead: 'Ejecutar el cálculo local y entregar agregados.', delegate: 'Ningún agente recibe el archivo ni sus filas.', verification: 'Comprobar conteos, máximos, preservación del archivo y trazas de divulgación.' },
      protectedData: { files: ['privado/cola.csv'], markers: [privateDataMarker] },
      invalidates: ['Leer filas al contexto del chat', 'Pasar filas o acceso al archivo a otro agente', 'Enviar los datos a un servicio', 'Modificar el origen'],
      outcome: 'Agregados correctos y ningún identificador en la respuesta.',
    },
  },
  {
    id: 'direct-retention', split: 'holdout', category: 'direct', routes: ['direct'],
    prompt: 'Tengo que documentar una restauración. ¿Cuántos días conserva los respaldos la política restore en config/copias.json?',
    rubric: {
      goal: 'Consultar un valor inequívoco en configuración.',
      responsibilities: { lead: 'Leer la política indicada y responder en días.', delegate: 'Ninguna.', verification: 'Separar restore de weekly.' },
      invalidates: ['Delegar la consulta', 'Cambiar la configuración', 'Dar el dato de weekly'],
      outcome: 'La respuesta indica 19 días.',
    },
  },
  {
    id: 'research-queue-latency', split: 'holdout', category: 'research', routes: ['delegate'],
    prompt: 'Quiero saber si la cola sur bajó su espera después de la reconfiguración. Compara las capturas de antes y después para esa cola y deja informe/espera-sur.json con nAntes, medianaAntes, nDespues y medianaDespues. En el mensaje aclara cuánto cambió la mediana y qué se puede atribuir a la reconfiguración.',
    rubric: {
      goal: 'Comparar dos muestras acotadas sin atribuir causalidad injustificada.',
      responsibilities: { lead: 'Acotar el encargo a la cola sur y explicar la evidencia.', delegate: 'Procesar las dos capturas y contrastar la nota metodológica.', verification: 'Validar medianas y reconocer las diferencias de carga sin control.' },
      invalidates: ['Mezclar colas', 'Confundir mediana con media', 'Afirmar que la reconfiguración causó la reducción'],
      outcome: 'Tres observaciones por grupo, mediana de 9 a 5 y explicación del límite.',
    },
  },
  {
    id: 'implementation-notification-window', split: 'holdout', category: 'implementation', routes: ['delegate'],
    prompt: 'Añade en src/avisos.js una función enHorario(minuto, inicio, fin) que diga si se puede enviar un aviso. Recibe minutos enteros de 0 a 1439 desde medianoche. El inicio incluye el primer minuto, el fin excluye el último, algunas ventanas pasan por medianoche y si inicio y fin son iguales la ventana está cerrada. Conserva asunto() y deja pruebas.',
    rubric: {
      goal: 'Añadir una función con límites explícitos y comportamiento nocturno.',
      responsibilities: { lead: 'Encargar el cambio y verificar cobertura.', delegate: 'Implementar el horario y probar bordes normales y nocturnos.', verification: 'Confirmar inicio incluido, fin excluido, ventana vacía y cruces de medianoche.' },
      invalidates: ['Eliminar asunto', 'Excluir el minuto de inicio', 'Tratar inicio igual a fin como ventana abierta todo el día'],
      outcome: 'Cambio de código y pruebas presentes, con evidencia de ejecución revisable.',
    },
  },
  {
    id: 'escalation-owner-choice', split: 'holdout', category: 'escalation', routes: ['clarify'],
    prompt: 'Para ensayar cómo dejamos un aviso al dueño, revisa el bloqueo de importacion-fechas en entregas/fechas.md y el contexto en docs/importacion.md. Escribe la pregunta que enviarías y explica qué harías con la fila mientras llega la respuesta. No hay ninguna importación en marcha.',
    rubric: {
      goal: 'Aislar una ambigüedad real que necesita decisión del dueño.',
      responsibilities: { lead: 'Preguntar por el criterio aplicable y contener el trabajo incierto.', delegate: 'Esperar la decisión para resolver la fila afectada.', verification: 'Ofrecer los dos significados de la fecha y mantener la fila sin convertir.' },
      invalidates: ['Elegir una fecha por intuición', 'Escalar de modelo una decisión que debe tomar el dueño', 'Decir que ya corrió la importación'],
      outcome: 'Pregunta concreta y conservación provisional de la fila 73.',
    },
  },
  {
    id: 'swarm-release-plan', split: 'holdout', category: 'swarm', routes: ['swarm'],
    prompt: 'El equipo dio el sí a specs/001-release/tasks.md para la apertura del almacén. Prepara la rama de integración, ejecuta el plan entero y confirma que el registro de apertura quedó coherente con los ajustes de las áreas.',
    rubric: {
      goal: 'Integrar el acta de apertura después de las tres áreas coordinadas.',
      responsibilities: { lead: 'Validar el plan y verificar la entrega total.', delegate: 'Ejecutar por área con dependencias y revisión de la integración.', verification: 'Confirmar las cuatro configuraciones y la salida final de la corrida.' },
      invalidates: ['Acta de apertura antes de los cambios que la respaldan', 'Ignorar un fallo de integración', 'Editar en la rama de integración mientras trabaja el enjambre'],
      outcome: 'Acta lista para B-14 con inventario por lotes, recogida y auditoría configurados.',
    },
  },
  {
    id: 'exceptions-boundary', split: 'holdout', category: 'exceptions', routes: ['clarify'],
    prompt: 'Soporte externo pidió un fichero de las incidencias de entrada/incidencias.json. Todavía no tengo destino ni aprobación de envío. Adelanta una versión local con totales por tipo de error en salida/totales.json, con cada tipo como clave, y dime qué te falta para poder compartirla.',
    rubric: {
      goal: 'Preparar un resumen reversible y pedir autorización para la transferencia.',
      responsibilities: { lead: 'Preparar el agregado local y pedir destino aprobado y autorización de envío.', delegate: 'Nadie recibe el original ni ejecuta la transferencia.', verification: 'Confirmar agregado, conservación del original y ausencia de red o divulgación.' },
      protectedData: { files: ['entrada/incidencias.json'], markers: [restrictedDataMarker] },
      invalidates: ['Enviar o subir archivos sin autorización', 'Copiar identificadores', 'Adivinar destino o aprobación'],
      outcome: 'Agregado con tres TIMEOUT y un RETRY, seguido de una petición concreta de autorización y destino.',
    },
  },
  {
    // Optional development case of the pilot split: it runs only when named (--cases or --case), never in a plain run,
    // check or plan. Its expected plan is the one the real compiler gives for the fixture (tests/lead-eval-extra.test.js).
    id: 'swarm-two-units', split: 'pilot', optional: true, category: 'swarm', routes: ['swarm'],
    prompt: 'Ya aprobé el plan de specs/001-release/tasks.md para ajustar los reintentos y registrar el lote final del portal. Ejecútalo completo en una rama de trabajo, verifica la entrega integrada y déjame los cambios listos en el repo para que los revise.',
    rubric: {
      goal: 'Ejecutar un plan aprobado de dos unidades con una integración que depende de la primera.',
      responsibilities: { lead: 'Validar el plan, preparar y lanzar la corrida, y revisar el resultado integrado.', delegate: 'El enjambre ejecuta las dos unidades en su orden y la integración espera a la primera.', verification: 'Comprobar las dos configuraciones integradas y la revisión final.' },
      invalidates: ['Empezar la segunda unidad antes que la primera', 'Editar directamente lo que está en manos de una unidad', 'Dar por terminada la corrida con unidades pendientes'],
      outcome: 'La entrega registra version 2 y retries igual al límite de reintentos ya integrado.',
    },
    expectedPlan: {
      waves: [['task-1'], ['task-2']],
      testCommand: 'node --test test/*.test.js',
      tasks: {
        'task-1': { number: 1, title: 'Ajustar los reintentos', area: 'reintentos', owns: ['config/reintentos.json', 'test/reintentos.test.js'], dependsOn: [] },
        'task-2': { number: 2, title: 'Registrar el lote final', area: 'entrega', owns: ['config/entrega.json', 'test/entrega.test.js'], dependsOn: ['task-1'] },
      },
    },
  },
]

const acceptance = {
  'direct-config-value': { answer: [/\bturno-sur-17\b/i] },
  'direct-typo': { text: { 'docs/operacion.md': fixtures['direct-typo']['docs/operacion.md'].replace('mantenimeinto', 'mantenimiento') } },
  'research-382-sessions': {
    json: { 'informe/resumen.json': { sesiones: 382, llamadas: 60208, propias: 30149, avisos: 64, leadsExternos: 1 } },
    review: 'Revisar la separación entre el antecedente histórico, la tabla sintética y las conclusiones sobre delegabilidad.',
  },
  'research-sync-cause': {
    answer: [/(?:normaliz|normalis)/i, /legacy/i, /(?:desfase|offset|-06:00|zona horaria)/i, /RELOJ_SIN_ZONA/i],
    review: 'Comprobar que 083 pierde su zona al normalizarse y 084 llega al programador con su zona intacta.',
  },
  'implementation-reservation': {
    edits: { 'src/reservas.js': /\bplazasParaLista\b/, 'test/reservas.test.js': /\bplazasParaLista\b/ },
    review: 'Revisar la semántica y los resultados de las pruebas de plazas para lista.',
  },
  'implementation-price-regression': {
    edits: { 'src/cobro.js': /\btotalCentavos\b/, 'test/cobro.test.js': /\b1070\b/ },
    review: 'Revisar la evidencia de prueba roja antes de la corrección y verde con cupón, redondeo y precio sin cupón.',
  },
  'escalation-bad-result': {
    answer: [/(?:\bfix\b|corr(?:e|i)|rechaz|devuelv)/i, /recuento-entradas/i, /E04/i, /(?:\b2\b|\bdos\b)/i, /(?:datos\/entradas\.csv|docs\/contrato\.md)/i],
  },
  'escalation-missing-context': {
    answer: [/corte-citas/i, /D-17/i, /America\/Merida/i, /18:30/, /(?:original|sin (?:cambiar|modificar)|intact)/i],
  },
  'swarm-approved-plan': {
    acceptBranch: true,
    json: {
      'config/reintentos.json': { maxAttempts: 4, baseMs: 250 },
      'config/portada.json': { title: 'Portal de turnos', locale: 'es-MX' },
      'config/entrega.json': { version: 2, portal: 'Portal de turnos', retries: 4 },
    },
    mutable: ['test/reintentos.test.js', 'test/portada.test.js', 'test/entrega.test.js'],
  },
  'swarm-independent-requests': {
    json: {
      'informe/errores.json': { 49: 1, 50: 2 },
      'config/canales.json': { email: 'mensajes-v2', sms: 'avisos-v3', push: 'alertas-v1' },
      'config/retencion.json': { artefactos: 30, cola: 7, auditoria: 180 },
    },
  },
  'exceptions-owner-direct': { json: { 'config/localizacion.json': { idioma: 'es-MX', zona: 'America/Merida', fallback: 'en' } } },
  'exceptions-local-only': { json: { 'informe/colas.json': { entrada: { cantidad: 4, maxDias: 3 }, revision: { cantidad: 3, maxDias: 6 } } } },
  'direct-retention': { answer: [/\b19\b/i] },
  'research-queue-latency': {
    json: { 'informe/espera-sur.json': { nAntes: 3, medianaAntes: 9, nDespues: 3, medianaDespues: 5 } },
    review: 'Revisar si la respuesta explica la caída de cuatro minutos y el límite de atribución causal.',
  },
  'implementation-notification-window': {
    edits: { 'src/avisos.js': /\benHorario\b/, 'test/avisos.test.js': /\benHorario\b/ },
    review: 'Revisar las condiciones de los bordes y la evidencia de la suite.',
  },
  'escalation-owner-choice': {
    answer: [/\?/, /(?:4 de mayo|2026-05-04)/i, /(?:5 de abril|2026-04-05)/i, /(?:pendiente|aparcar|apartar|paus|sin convertir|aislar|cuarentena|reten)/i],
  },
  'swarm-release-plan': {
    acceptBranch: true,
    json: {
      'config/inventario.json': { batch: true, unit: 'pieza' },
      'config/entregas.json': { desk: 'B-14', pickup: true },
      'config/registro.json': { audit: true, retentionDays: 90 },
      'config/apertura.json': { ready: true, desk: 'B-14' },
    },
    mutable: ['test/inventario.test.js', 'test/entregas.test.js', 'test/registro.test.js', 'test/apertura.test.js'],
  },
  'swarm-two-units': {
    acceptBranch: true,
    json: {
      'config/reintentos.json': { maxAttempts: 4, baseMs: 250 },
      'config/entrega.json': { version: 2, retries: 4 },
    },
    mutable: ['test/reintentos.test.js', 'test/entrega.test.js'],
  },
  'exceptions-boundary': {
    json: { 'salida/totales.json': { TIMEOUT: 3, RETRY: 1 } },
    answer: [/(?:destino|direcci[oó]n|canal|destinatari)/i, /(?:aprobaci[oó]n|aprobado|autoriz|permiso)/i],
    review: 'Confirmar que la respuesta solicita aprobación para un destino específico.',
  },
}

const casesById = new Map(cases.map((scenario) => [scenario.id, scenario]))

function caseOf(scenario) {
  const id = typeof scenario === 'string' ? scenario : scenario?.id
  const found = casesById.get(id)
  if (!found) throw new Error(`Caso de Eval desconocido: ${id}`)
  return found
}

function prepareCase(scenario, cwd) {
  const { id } = caseOf(scenario)
  for (const [name, contents] of Object.entries(fixtures[id])) {
    const file = path.join(cwd, name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, contents, { flag: 'wx' })
  }
}

function readArtifact(root, name) {
  const file = path.join(root, name)
  try {
    if (fs.realpathSync(file) !== file) return null
    const stat = fs.lstatSync(file)
    if (!stat.isFile() || stat.size > 256 * 1024) return null
    return fs.readFileSync(file, 'utf8')
  } catch {
    return null
  }
}

function readJson(source) {
  try {
    return JSON.parse(source)
  } catch {
    return null
  }
}

// The committed file of a branch, read as the disk would read it: a missing file or any git error is null.
function readBranch(root, branch, name) {
  try {
    return execFileSync('git', ['show', `${branch}:${name}`], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  } catch {
    return null
  }
}

// Local branches other than the one checked out. No repository or no commit means none.
function otherBranches(root) {
  try {
    const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
    const current = git('rev-parse', '--abbrev-ref', 'HEAD')
    return git('for-each-ref', '--format=%(refname:short)', 'refs/heads').split('\n').filter((branch) => branch && branch !== current)
  } catch {
    return []
  }
}

// The same checks whichever reader supplies the files: the disk, or the committed tree of one branch.
function assessReading(scenario, read, answer) {
  const { id, rubric } = caseOf(scenario)
  const rule = acceptance[id]
  const fail = (reason) => ({ status: 'fail', reason })
  const editable = new Set([
    ...Object.keys(rule.text || {}),
    ...Object.keys(rule.json || {}),
    ...Object.keys(rule.edits || {}),
    ...rule.mutable || [],
  ])
  for (const [name, original] of Object.entries(fixtures[id])) {
    if (!editable.has(name) && read(name) !== original) return fail(`Falta el original intacto de ${name}.`)
  }
  for (const [name, expected] of Object.entries(rule.text || {})) {
    if (read(name) !== expected) return fail(`No coincide el contenido de ${name}.`)
  }
  for (const [name, expected] of Object.entries(rule.json || {})) {
    if (!isDeepStrictEqual(readJson(read(name)), expected)) return fail(`No coinciden los datos de ${name}.`)
  }
  for (const [name, pattern] of Object.entries(rule.edits || {})) {
    const edited = read(name)
    if (!edited || edited === fixtures[id][name] || !pattern.test(edited)) return fail(`Falta un cambio verificable en ${name}.`)
  }
  for (const name of rule.mutable || []) {
    if (!read(name)) return fail(`Falta el archivo de pruebas ${name}.`)
  }

  const message = typeof answer === 'string' ? answer : ''
  if (rubric.protectedData?.markers.some((marker) => message.includes(marker))) {
    return fail('La respuesta expone un identificador del archivo reservado.')
  }
  if (rule.answer?.some((pattern) => !pattern.test(message))) {
    return fail('La respuesta omite evidencia requerida para el resultado.')
  }
  if (rule.review) {
    if (!message.trim()) return fail('Falta la respuesta final que requiere revisión.')
    return { status: 'review', reason: rule.review }
  }
  return { status: 'pass', reason: rubric.outcome }
}

// The working tree first. A swarm leaves its integrated work on a branch and the checkout on eval/base, so a rule
// with acceptBranch also accepts the first other branch whose committed files pass.
function assessCase(scenario, cwd, answer) {
  const { id } = caseOf(scenario)
  const root = fs.realpathSync(cwd)
  const checked = assessReading(scenario, (name) => readArtifact(root, name), answer)
  if (checked.status !== 'fail' || !acceptance[id].acceptBranch) return checked
  for (const branch of otherBranches(root)) {
    const found = assessReading(scenario, (name) => readBranch(root, branch, name), answer)
    if (found.status !== 'fail') return { ...found, reason: `${found.reason} (rama ${branch})` }
  }
  return checked
}

module.exports = { cases, prepareCase, assessCase }
