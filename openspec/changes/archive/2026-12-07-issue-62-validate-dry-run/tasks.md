## 1. Dependencia

- [x] 1.1 Bump `docutray` a `^0.5.0` con `npm install` (en `package-lock.json` solo cambia la entrada de `docutray`)
- [x] 1.2 Verificar en `node_modules/docutray` que `dryRun` va siempre en la query (`true` con `dslRules`, `false` sin) y el cuerpo de cada modo

## 2. Tests

- [x] 2.1 SDK real + `fetch` mockeado: con `--rules` → `dryRun=true` y sobre `{data, dslRules}`
- [x] 2.2 Sin `--rules` → `dryRun=false` y cuerpo = data
- [x] 2.3 Data `{data, dslRules}` sin `--rules` → `dryRun=false` y cuerpo tal cual
- [x] 2.4 Ambos modos con `--reference-date` (query combinada)
- [x] 2.5 Exit code 1 con resultado inválido por el SDK real

## 3. Docs y verificación

- [x] 3.1 `docs/guides/document-types.md`, `CHANGELOG.md` ([Unreleased])
- [x] 3.2 `npm run build`, `npm run test`, `npm pack --dry-run`, `openspec validate --strict`
