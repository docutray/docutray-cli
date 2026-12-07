## Why

`POST /api/document-types/{id}/validate` acepta un query param `dryRun` explícito ([docutray/docutray#1438](https://github.com/docutray/docutray/issues/1438), PR [docutray/docutray#1443](https://github.com/docutray/docutray/pull/1443)). Sin él, la API detecta el modo por la forma del cuerpo, un camino ahora deprecado (`Deprecation` + `Link`) y ambiguo: un documento cuyas claves raíz son exactamente `data` y `dslRules` se lee como dry-run y no se valida con las reglas guardadas. `types rules test` (CLI ≤ 0.8.0) usa `docutray@0.4.0`, que no manda el flag ([#62](https://github.com/docutray/docutray-cli/issues/62)). El Node SDK `docutray@0.5.0` siempre lo manda.

## What Changes

- Bump de `docutray` de `^0.4.0` a `^0.5.0`. El SDK manda `?dryRun=true` con el sobre `{ data, dslRules }` cuando se pasa `dslRules`, y `?dryRun=false` con la data como cuerpo en otro caso; `referenceDate` se combina en la query.
- `types rules test` no cambia de código ni de flags: con `--rules` valida en dry-run, sin `--rules` valida la data tal cual con las reglas guardadas, también si su forma es `{ data, dslRules }`. Salida y exit codes iguales.
- Tests con el SDK real y `fetch` mockeado para la query y el cuerpo de cada modo.
- Docs y CHANGELOG.

## Capabilities

### New Capabilities
- `types-rules-test-dry-run`: el modo de la validación (dry-run o reglas guardadas) viaja explícito como `dryRun`, y un documento con forma `{ data, dslRules }` se valida como documento.

### Modified Capabilities
<!-- Ninguna: `types-rules-test-reference-date` no cambia. -->

## Impact

- **Dependencias**: `docutray` `^0.4.0` → `^0.5.0` (+ `package-lock.json`, solo la entrada de `docutray`).
- **Código**: ninguno en `src/` (el comportamiento viene del SDK).
- **Tests**: `test/commands/types/rules/test.test.ts`.
- **Docs**: `docs/guides/document-types.md`, `CHANGELOG.md`.
- **Compatibilidad**: contra una API anterior a docutray#1443 el flag se ignora: con `--rules` sigue funcionando por la forma del sobre, pero un documento `{ data, dslRules }` sin `--rules` se sigue leyendo como dry-run.
