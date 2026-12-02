# Intención: cambiar de modelo dentro de la conversación (aether-ext)

## Palabras del dueño

(Los nombres de su proveedor privado van entre corchetes: este repositorio es público.)

- «Necesito una manera de que descubra los modelos que tengo dispoibles en [mi proveedor] me explico como?» (con una captura del menú `/model`)
- «me gusta la idea de ese comando. La idea es poder cambiar los modelos dntro de una conversacion y necesito que me djees todos esos modelos de selector de model deljalos que sean la de la cuenta normal de claude y que el selectore de meodleos sea el comando me explico?»
- «supusiste bien, adelante hazlo» (respuesta al entendimiento de abajo, que ofrecía construir, probar con una sesión real, publicar e instalar)

## Entendimiento confirmado

1. El menú `/model` de Claude Code se queda como está, con los modelos de la cuenta normal de Claude. No se le añade ni se le quita nada.
2. Un comando de aether-ext es el selector de los modelos del proveedor configurado.
3. Los dos cambian quién responde dentro de la misma conversación: elegir en el comando hace que responda ese modelo desde el siguiente mensaje; elegir en `/model` devuelve la conversación a la cuenta de Claude con ese modelo (hoy el modelo externo sigue respondiendo aunque se elija otro).
4. Supuesto aceptado: la sesión sigue arrancando como hoy con el modelo externo configurado, la elección dura solo esa sesión, y los delegados y el swarm no cambian.

## Criterios (qué y por qué)

- Desde la conversación se ven los modelos que el proveedor publica y se elige uno, sin reiniciar. («descubra los modelos que tengo disponibles», «cambiar los modelos dentro de una conversación»)
- El selector de esos modelos es el comando, no el menú `/model`. («que el selector de modelos sea el comando»)
- `/model` sigue siendo el de la cuenta de Claude, y elegir ahí hace que responda esa cuenta. («déjalos que sean la de la cuenta normal de claude»)

## Fuera

- Cambiar el menú `/model` o el descubrimiento de modelos de Claude Code.
- Delegados, workflows o swarm en modelos externos.
- Recordar la elección entre sesiones.
- Una versión nueva del plugin `aether`.
