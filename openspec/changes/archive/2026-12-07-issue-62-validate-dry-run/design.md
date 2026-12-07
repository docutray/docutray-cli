## Context

`types rules test` llama a `client.documentTypes.validate(id, data, params)` con `params` = `{dslRules?, referenceDate?}` o `undefined`. En `docutray@0.5.0`, `validateBody` manda `{ data, dslRules }` si `params.dslRules !== undefined` y `data` en otro caso, y `validateOptions` agrega siempre `dryRun` (`params?.dslRules !== undefined`) a la query, más `referenceDate` si está.

## Goals / Non-Goals

**Goals:**
- Que cada validación del CLI mande `dryRun` explícito, para no depender del camino deprecado por forma.
- Que un documento con claves raíz exactamente `data` y `dslRules` se valide con las reglas guardadas cuando no se pasa `--rules`.

**Non-Goals:**
- Flags nuevos (p. ej. `--dry-run`): el modo ya lo determina `--rules`.
- Detectar la versión de la API o advertir cuando ignora `dryRun`: la respuesta no lo indica de forma fiable.
- Cambiar la salida (humana o JSON) o los exit codes.
- Permitir `dslRules: null` desde el CLI: `--rules` vacío sigue siendo un error de input (exit 2).

## Decisions

- **Solo bump del SDK.** El SDK ya calcula `dryRun` a partir de `dslRules`; reimplementarlo en el CLI (p. ej. con `options.query`) duplicaría lógica de la API (CLAUDE.md). El SDK además ignora un `options.query.dryRun`, así que no hay forma de que el CLI lo contradiga.
- **Tests con el SDK real.** Los tests con `createClient` mockeado no ven la query ni el cuerpo; los nuevos usan `new DocuTray(...)` con `fetch` espiado, el mismo patrón que el test de `--reference-date`, para fijar el contrato HTTP.

## Risks / Trade-offs

- [API sin docutray#1443] → ignora `dryRun`. Con `--rules` el sobre sigue funcionando por forma; sin `--rules`, un documento `{ data, dslRules }` se sigue leyendo como dry-run. Mitigación: nota de compatibilidad en CHANGELOG y no publicar antes del deploy de #1443 a producción.
