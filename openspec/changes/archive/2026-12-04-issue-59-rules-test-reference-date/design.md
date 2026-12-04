## Context

`types rules test` llama a `client.documentTypes.validate(id, data, params)`. Hasta ahora `params` es `{dslRules}` o `undefined`. En `docutray@0.4.0`, `DocumentTypeValidateParams` suma `referenceDate?: string`, que el SDK manda como query param (`validateOptions`); el cuerpo sigue siendo la data sola salvo que `dslRules !== undefined` (`validateBody`). `ValidationResult` suma `referenceDate?: string`.

## Goals / Non-Goals

**Goals:**
- `--reference-date` en `types rules test`, con y sin `--rules`.
- Error claro y sin red para una fecha mal escrita; exit 2 como el resto de errores de input del comando.
- Mostrar la fecha de `today` que usó la API en la salida humana.

**Non-Goals:**
- Flag en otros comandos: `rules test` es el único que llama a `documentTypes.validate`. En `convert` y `convert status` `today` es la fecha de la conversión, que fija la API.
- Fechas relativas (`yesterday`, `-30d`) o con zona horaria: la API solo acepta un día UTC.
- Cambiar la forma del JSON: sigue siendo la respuesta de la API.

## Decisions

- **`params` con solo las claves presentes.** `{dslRules?, referenceDate?}`, o `undefined` si no hay ninguna, para que la llamada sin flags no cambie y no aparezca `dslRules: undefined` en los mocks. El SDK ya deja el cuerpo como la data sin `dslRules`.
- **Sin validación local del formato.** La API valida `referenceDate` y responde 400 (`referenceDate must be a valid YYYY-MM-DD date`), que `outputError` ya muestra con exit 2. Copiar la regla al CLI reimplementaría lógica de la API (CLAUDE.md: reutilizar el SDK, no reimplementar la API) y podría divergir de ella. Costo aceptado: un round-trip (y la resolución del código del tipo) antes del error.
- **Fecha no aplicada = error.** Si se pasó `--reference-date` y `result.referenceDate` falta o es otra, el CLI lanza un error (exit 2) y no imprime el resultado, en TTY y en JSON. Sin esto, una API sin #1389 (p. ej. un `--base-url` viejo) validaría con la fecha actual y un gate de CI pasaría o fallaría según el día, sin ninguna señal en la salida JSON.
- **Línea de salida.** `Today:       2024-03-31 (--reference-date)` cuando la API devuelve la fecha pedida, o `(current UTC date)` en otro caso, alineada con `Validation:` y antes de ella. Solo si la respuesta trae `referenceDate`. Va en `formatValidationOutcome` como campo opcional para que el formato viva en un solo lugar; `convert` no lo pasa, así que su salida no cambia.

## Risks / Trade-offs

- [API sin #1389] → ignora el query param y no devuelve `referenceDate`. Mitigación: con `--reference-date` el CLI falla con exit 2 y lo explica; sin el flag no cambia nada (no aparece la línea `Today:`).
