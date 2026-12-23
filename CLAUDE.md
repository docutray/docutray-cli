# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

`@docutray/cli` es el CLI oficial de DocuTray, construido con TypeScript y oclif. Wrappea el Node SDK `docutray` para exponer operaciones de la API vía terminal. Diseñado principalmente para uso por agentes de IA (Codex, Copilot, Claude Code).

## Essential Commands

```bash
npm run build           # Compile TypeScript
npm run dev             # Recompile on every change (tsc --watch); it does not run the CLI
node bin/run.js --help  # Run the CLI from this checkout, after a build
npm run test            # Run tests (vitest run)
npm run test:watch      # Run tests in watch mode
npm run docs:generate   # Generate CLI command reference docs
```

### Running a single test
```bash
npx vitest run test/commands/steps/run.test.ts
```

### Testing the CLI locally
```bash
npm link                # Link globally
docutray status         # Test a command
```

## Architecture

- **TypeScript 5** + **oclif 4** framework, targeting ES2022 / Node.js >= 20.16
- **Node SDK `docutray`** as the API layer — commands never call the API directly. The exceptions are the OAuth login (`src/oauth.ts`) and the download of a file by URL in `split` with `--extract` or `--output-dir`
- **vitest 3** for testing

### How commands work

Each file in `src/commands/` is an oclif Command class. oclif auto-discovers commands from the compiled `dist/commands/` directory. Topic subcommands live in subdirectories (`convert/`, `split/`, `steps/`, `types/`, `types/rules/`).

All commands follow the same pattern:
1. Get a `DocuTray` client via `createClient()` (from `src/client.ts`) — checks `DOCUTRAY_API_KEY` env var first, then `~/.config/docutray/config.json`
2. Call the SDK method (e.g., `client.convert.run()`, `client.steps.runAsync()`)
3. Output result via `outputJson()` to stdout or `outputError()` to stderr (from `src/output.ts`)

### Key shared modules

- **`src/client.ts`** — Factory that creates a `DocuTray` SDK instance from env/config credentials
- **`src/config.ts`** — Manages `~/.config/docutray/config.json` (read/write/delete, file perms 0o600)
- **`src/base-command.ts`** — `BaseCommand`, the class that commands extend; it shows the help when an argument is missing
- **`src/output.ts`** — `outputJson()`, `outputError()`, `outputJobError()`, `outputTable()` and other output helpers
- **`src/oauth.ts`** — OAuth login in the browser
- **`src/help.ts`** — Custom oclif help class that appends "Learn more" doc links to each command

### Async pattern

Commands with `--async` flag use SDK's `.runAsync()` which returns an object with `.wait({onStatus})`. Status updates are emitted to stderr during polling; final result goes to stdout as JSON. If the final status is `ERROR`, the JSON still goes to stdout and the exit code is 1.

## Development Guidelines

### Conventions
- Output humano por defecto en TTY (tablas, key-value, iconos); auto-JSON cuando stdout es un pipe
- Flag `--json` en todos los comandos para forzar JSON explícitamente
- Usar `isInteractive()` para stdout, `isStderrInteractive()` para stderr — nunca mezclar
- Llamar `setForceJson(flags.json)` siempre (no condicional) para evitar state leaks
- Nunca usar prompts interactivos (excepto `login`)
- Errores: formato humano en TTY stderr, JSON en pipe stderr
- Reutilizar el SDK `docutray` — no reimplementar lógica de API

### Testing pattern
Tests mock `createClient` and spy on `process.stdout/stderr.write` to capture output. Commands are invoked via their static `.run()` method:
```typescript
vi.mock('../../../src/client.js', () => ({createClient: vi.fn()}))
await StepsRun.run(['step-id', 'file.pdf', '--no-wait'])
```

### Docs examples
`test/docs-examples.test.ts` ejecuta los ejemplos de README y `docs/guides/` contra una API simulada y bloquea cualquier otra conexión (`test/helpers/no-network`). Nunca ejecutes los ejemplos contra la API real: cobra por documento.

### Git
- No push directo a main — crear branch + PR
- Conventional commits en español o inglés

## CI/CD & Publishing

- **Package**: `@docutray/cli` publicado en npm con `--access public`
- **CI** (`.github/workflows/ci.yml`): Corre en push a `main`/`feat/**` y PRs a `main`. Test matrix Node 20/22, build, y verificación de package (pack + global install test)
- **Publish** (`.github/workflows/publish.yml`): Se dispara al crear un GitHub Release con tag `v*`. Usa OIDC Trusted Publishing (sin npm tokens en secrets). Valida que el tag coincida con la versión en `package.json`. Soporta prerelease tags (`v0.2.0-beta.1` → npm tag `beta`)
- **Release flow**: bump version en `package.json` y `CHANGELOG.md` → PR → merge a `main` → `gh release create v0.X.Y`. **Crear el release publica en npm**, y una versión publicada no se puede reemplazar
- **No hay script `lint`** — no incluir pasos de lint en CI ni en validaciones locales
