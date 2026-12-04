## 1. Dependencia

- [x] 1.1 Bump `docutray` a `^0.4.0` con `npm install` (actualiza `package-lock.json`)
- [x] 1.2 Verificar en `node_modules/docutray` que `referenceDate` va como query param y que sin `dslRules` el cuerpo es la data

## 2. Comando

- [x] 2.1 Flag `--reference-date` en `src/commands/types/rules/test.ts` con descripción y ejemplo
- [x] 2.2 Validación local del formato y del día de calendario, exit 2 sin llamar a la API
- [x] 2.3 Armar `params` con `dslRules` y/o `referenceDate`, o `undefined`
- [x] 2.4 Línea `Today:` en la salida humana desde `result.referenceDate` (`src/validation-output.ts`)

## 3. Tests

- [x] 3.1 Flag con y sin `--rules`; sin flag la llamada no cambia
- [x] 3.2 Fecha inválida (formato y calendario) sin llamar a la API; 400 de la API → mensaje y exit 2
- [x] 3.3 Salida TTY con y sin `referenceDate`; JSON con `referenceDate`
- [x] 3.4 Con el SDK real y `fetch` mockeado: `referenceDate` en la query y cuerpo = data

## 4. Docs y verificación

- [x] 4.1 `docs/commands/types.md`, `docs/guides/document-types.md`, `CHANGELOG.md` (Unreleased)
- [x] 4.2 `npm run test`, `npm run build`, `openspec validate --strict`
