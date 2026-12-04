## Why

La API acepta `referenceDate` (`YYYY-MM-DD`) en la validación de datos de un document type ([docutray/docutray#1389](https://github.com/docutray/docutray/issues/1389)): `today` en las reglas DSL resuelve a esa fecha y, sin ella, a la fecha UTC actual. El Node SDK `docutray@0.4.0` lo expone. Desde el CLI, `types rules test` siempre valida con el día de hoy, así que una regla como `field.invoice_date dateWithinDays(today, -1095, 0)` no se puede reproducir para otra fecha ni dar un resultado estable en scripts o CI ([#59](https://github.com/docutray/docutray-cli/issues/59)).

## What Changes

- Bump de `docutray` de `^0.3.0` a `^0.4.0`.
- `types rules test`: flag `--reference-date YYYY-MM-DD`, que fija la fecha de `today` en las reglas, con y sin `--rules`. El formato lo valida la API (400, que el CLI muestra con exit 2). Si la API no aplica la fecha pedida (no la devuelve o devuelve otra), el CLI no muestra el resultado y sale con exit 2.
- Salida humana: una línea con la fecha que la API usó para `today`, cuando la respuesta la trae. La salida JSON sigue siendo la respuesta verbatim (que ahora incluye `referenceDate`).
- Docs y CHANGELOG.

## Capabilities

### New Capabilities
- `types-rules-test-reference-date`: fijar la fecha de `today` al probar reglas DSL con `types rules test` y mostrar la fecha usada.

### Modified Capabilities
<!-- Ninguna: no hay spec previo de `types rules test` en openspec/specs/. -->

## Impact

- **Dependencias**: `docutray` `^0.3.0` → `^0.4.0` (+ `package-lock.json`). Contra una API sin #1389 el parámetro se ignora y la respuesta no trae `referenceDate`.
- **Código**: `src/commands/types/rules/test.ts`, `src/validation-output.ts`.
- **Tests**: `test/commands/types/rules/test.test.ts`.
- **Docs**: `docs/commands/types.md`, `docs/guides/document-types.md`, `CHANGELOG.md`.
