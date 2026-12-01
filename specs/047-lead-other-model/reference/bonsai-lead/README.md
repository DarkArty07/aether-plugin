# Bonsai Lead (plugin de Claude Code para Erebus)

Conecta el hilo principal del Lead de Aether con un servidor local de **Bonsai 2 + AtomicChat** mediante el evento `turn.step` de Claude Code, sin modificar `ANTHROPIC_BASE_URL` ni el inicio de sesión de Anthropic.

## Qué conserva

- **Remote Control** (`/remote-control` y `--remote-control`) nativo contra Anthropic.
- **`WebSearch` y `WebFetch`** nativos ejecutados por el motor de Claude Code con tu cuenta.
- **Delegados de Aether** (subagentes Haiku, Sonnet, Opus y carriles externos) pasando directo a su destino habitual.
- **Selector de esfuerzo** (`/effort`) traducido a `reasoning_effort` (`low`, `medium`, `xhigh`) de la plantilla de Bonsai 2.
- **Compactación automática** al acercarse al límite real de contexto de Bonsai 2 (262.144 tokens por defecto). La hace el modelo de la sesión en Anthropic (Sonnet), no Bonsai. Si un turno ya no cabe, el plugin compacta al terminarlo y pide repetir el mensaje.
- **Herramientas MCP detrás de ToolSearch**, como en una sesión normal: Bonsai las recibe solo después de cargarlas.

## Límites conocidos

- Bonsai 2 corre sin visión: las imágenes y los PDF del historial le llegan como un aviso en texto.
- Bonsai recibe las descripciones de las herramientas recortadas a 300 caracteres y las MCP sin sus parámetros reales: la API de plugins de Claude Code no da más (issue #40).
- Claude Code se presenta como el modelo de la sesión; el plugin corrige esa línea para que Bonsai sepa que es Bonsai.

## Gestión automática de la GPU

- Al abrir `aether-lead-bonsai`, registra la sesión y empieza a cargar Bonsai 2 en segundo plano mientras abre Claude Code.
- Si abres varias sesiones a la vez, comparten el mismo servidor local.
- Al cerrar la última sesión viva, espera **60 segundos** (por si reabres o haces `--resume`) y descarga el modelo de la GPU.
- Si una sesión queda abierta sin mandar turnos durante **15 minutos** (por ejemplo con Remote Control), descarga la GPU; al llegar el siguiente mensaje, el plugin vuelve a cargar Bonsai 2 automáticamente y responde.

## Uso

- Abrir sesión: `aether-lead-bonsai`. Abre en la cuenta `arty` y con Remote Control, para seguirla desde el teléfono.
- Otra cuenta: `aether-lead-bonsai solsoft`. Nombre para la sesión del teléfono: `aether-lead-bonsai --remote-control <nombre>`.
- Control manual del servidor: `bonsai-server {start|stop|status|logs}`.
- Dentro de la sesión: `/bonsai status`, `/bonsai off` y `/bonsai on`.

## Variables de entorno opcionales

- `EREBUS_BONSAI_URL`: dirección de `/v1/messages` (por defecto `http://127.0.0.1:18080/v1/messages`).
- `EREBUS_BONSAI_MODEL`: alias enviado al servidor local (por defecto `bonsai`).
- `EREBUS_BONSAI_CTX`: ventana real de contexto en tokens (por defecto `262144`).
- `EREBUS_BONSAI_MAX_TOKENS`: tope de salida por paso (por defecto `16384`).
- `EREBUS_BONSAI_AUTO_COMPACT_PCT`: porcentaje de contexto para compactar automático (por defecto `80`).
- `EREBUS_BONSAI_CLOSE_GRACE_SECS`: espera tras cerrar la última sesión antes de liberar la GPU (por defecto `60`).
- `EREBUS_BONSAI_IDLE_SECS`: inactividad antes de liberar la GPU con sesión abierta (por defecto `900`, `0` la desactiva).
- `EREBUS_BONSAI_AUTO_RELOAD`: recarga automática si llega un turno con el servidor descargado (`1` por defecto en el lanzador, `0` la desactiva). Correr `stream-bonsai.mjs` suelto nunca carga el modelo.

`bonsai-server` lee solo variables con prefijo `BONSAI_` (`BONSAI_MODEL`, `BONSAI_LORA`, `BONSAI_LORA2`, `BONSAI_CTX`, `BONSAI_PORT`, `BONSAI_TEMPLATE`, entre otras), para que una variable genérica de otra herramienta no cambie qué se carga.

## Si algo falla

- Si el plugin mismo falla, el paso termina con un error local y nunca se manda a Anthropic.
- Si el servidor se cae a media respuesta, la llamada de herramienta que venía no se ejecuta.

## Instalar o actualizar

`scripts/local/install-bonsai-lead.sh` copia el plugin a `~/.local/share/erebus-bonsai-lead/` y los comandos a `~/.local/bin/`. Una sesión abierta recarga el plugin al instalar: mejor instalar con las sesiones cerradas.
