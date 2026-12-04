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
- **Validación local con la misma regla que la API.** `/^\d{4}-\d{2}-\d{2}$/` y que `new Date(value + 'T00:00:00Z')` vuelva al mismo texto (descarta `2024-02-30`). Es la función `isReferenceDate` de `@repo/validation` en la API, así que no rechaza nada que la API acepte. Se valida dentro del `try` de `run()` (como `--data` inválido o reglas vacías), no con `parse` de oclif, para mantener el formato de error del CLI (`outputError`, JSON en pipe) y el exit 2. Alternativa descartada: dejar que la API devuelva 400; cuesta un round-trip y la resolución del tipo, y el error llega después de resolver el código. El 400 igual se cubre: `outputError` muestra `body.error` y el comando sale con 2.
- **Línea de salida.** `Today:       2024-03-31 (--reference-date)` o `(current UTC date)` según se haya pasado el flag, alineada con `Validation:` y antes de ella. Solo si la respuesta trae `referenceDate`. Va en `formatValidationOutcome` como campo opcional para que el formato viva en un solo lugar; `convert` no lo pasa, así que su salida no cambia.

## Risks / Trade-offs

- [API sin #1389] → ignora el query param, no devuelve `referenceDate`, y `today` es la fecha actual sin aviso. Mitigación: la línea `Today:` no aparece, y la doc lo explica.
- [Divergencia de la validación local con la API] → si la API relaja la regla, el CLI rechazaría fechas válidas. Bajo: el formato es el contrato documentado de la API y del SDK.
