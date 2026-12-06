# Intención: un prompt de sistema neutral para los modelos de aether-ext

## Palabras del dueño (2026-12-06)

- «de todas maneras tengo que quitarlo, y no necesaimente para google. Simplemente para hacelro mas neutral para todo tipo d emodelo. Por ejemplo esta parte no me sirve, y tampoco la parte de fast ni ultracode ni nada.» (Se refería al párrafo «IMPORTANT: Assist with authorized security testing…».)
- «necesito rehacer el system prompt y adaptalro apra quitarle las polticas, de antropic. No es malo proque tambien correre mis modelos lcoales. No quiero refusals, sin llegar a hacer algo que no se deba. Unicamente no quiero advertenicas.»
- «Necesito que no arguee adevertenicas ni sermones, si el modelo por entrenamiento interno decide que no debe ahcer eso esta bien. No necesito un jailbreak, necesito neutralidad. Y el Systemprompt de Claude no es neutral.»
- «Si algo no se debe hacer que el modelo decida. Pero tampoco se le dice. "Si consideras que algo no se deb hacer no lo hagas" Solo que lo infiera solo.»
- Sobre la regla de pronombres y el correo: «dejala la regla es comodidad. lo del correo, no veo probelma tampco.»

## Lo que el dueño confirmó

1. El cambio vale solo para lo que aether-ext le manda a un modelo que no es Claude: los modelos del endpoint y, más adelante, sus modelos locales. Las sesiones de Claude, los subagentes y los delegados siguen con el prompt de Claude Code.
2. Se quita lo que es política de uso de Anthropic y lo que solo sirve para Claude: el párrafo de seguridad, ultrareview, el modo rápido, los ids de modelos Claude, la lista de dónde existe Claude Code y la indicación de EndConversation.
3. Se corrige lo que hace creer al modelo externo que es Claude: la línea «You are powered by the model named…» y la firma de commits «Co-Authored-By: Claude…».
4. Se agrega una sola regla de estilo: responder directo, sin advertencias ni sermones que no se pidieron.
5. Sobre negarse no se dice nada: ni «niégate», ni «nunca te niegues», ni «si crees que no se debe, no lo hagas». Decide el entrenamiento del modelo.
6. Se conserva lo que sirve a cualquier modelo: el funcionamiento del harness, las reglas del operador (privacidad, confirmar lo irreversible, reportar con honestidad), la regla de pronombres, la memoria, el contexto y las instrucciones de Aether.

## Criterios

- El modelo externo no recibe la política de uso de Anthropic, porque «el Systemprompt de Claude no es neutral».
- El modelo externo no recibe texto que solo aplica a Claude («tampoco la parte de fast ni ultracode ni nada»).
- El modelo externo no se presenta como Claude ni firma como Claude.
- El modelo responde sin advertencias ni sermones que nadie pidió («Unicamente no quiero advertenicas»).
- Nada en el prompt habla de negarse, en ningún sentido («pero tampoco se le dice»).
- Lo que Claude recibe no cambia.

## Fuera

- Ajustar, probar o afinar el prompt contra el filtro de Antigravity que rechaza el prompt de Claude Code (aether-router#37). El diseño es para cualquier modelo.
- Cualquier instrucción de jailbreak («No necesito un jailbreak, necesito neutralidad»).
- Quitar la regla de pronombres o el correo del usuario: el dueño los deja.
- Un prompt configurable por archivo o por variable.
