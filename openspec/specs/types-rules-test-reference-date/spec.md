# types-rules-test-reference-date Specification

## Purpose

Permite fijar la fecha que `today` representa en las reglas DSL al probarlas con `docutray types rules test` (`--reference-date`), rechazar localmente una fecha mal escrita y mostrar la fecha que usó la API.

## Requirements

### Requirement: Fijar la fecha de today al probar reglas
`docutray types rules test` SHALL aceptar un flag `--reference-date <YYYY-MM-DD>` y enviarlo a la API como `referenceDate`, con o sin `--rules`. Sin el flag, el CLI SHALL NOT enviar `referenceDate`, y la API usa la fecha UTC actual. El flag SHALL NOT cambiar el cuerpo de la validación: sin `--rules` el cuerpo sigue siendo la data sola.

#### Scenario: Con las reglas guardadas
- **GIVEN** un document type `invoice`
- **WHEN** el usuario ejecuta `docutray types rules test invoice --data d.json --reference-date 2024-03-31`
- **THEN** el CLI SHALL validar la data de `d.json` con las reglas guardadas y `referenceDate` `2024-03-31`

#### Scenario: Con reglas temporales
- **WHEN** el usuario ejecuta `docutray types rules test invoice --data d.json --rules r.dsl --reference-date 2024-03-31`
- **THEN** el CLI SHALL validar con las reglas de `r.dsl` y `referenceDate` `2024-03-31`

#### Scenario: Sin el flag
- **WHEN** el usuario ejecuta `docutray types rules test invoice --data d.json`
- **THEN** el CLI SHALL NOT enviar `referenceDate`

### Requirement: Rechazar una fecha inválida antes de llamar a la API
El CLI SHALL rechazar un `--reference-date` que no tenga la forma `YYYY-MM-DD` o que no sea un día del calendario, con un error que nombre el flag, sin llamar a la API, y salir con código 2. Si la API igual responde 400 por la fecha, el CLI SHALL mostrar el mensaje de la API y salir con código 2.

#### Scenario: Formato inválido
- **WHEN** el usuario pasa `--reference-date 31/03/2024`
- **THEN** el CLI SHALL fallar con un error que menciona `--reference-date` y `YYYY-MM-DD`, sin llamar a la API, con exit code 2

#### Scenario: Día inexistente
- **WHEN** el usuario pasa `--reference-date 2024-02-30`
- **THEN** el CLI SHALL fallar igual que con un formato inválido

#### Scenario: La API rechaza la fecha
- **GIVEN** la API responde 400 con `referenceDate must be a valid YYYY-MM-DD date`
- **WHEN** el usuario ejecuta `types rules test` con `--reference-date`
- **THEN** el CLI SHALL mostrar ese mensaje en stderr y salir con código 2

### Requirement: Mostrar la fecha usada para today
Cuando la respuesta de la validación trae `referenceDate`, la salida humana SHALL mostrar esa fecha como la fecha de `today`. Cuando no la trae (API anterior), la salida humana SHALL NOT mostrar la línea. La salida JSON SHALL ser la respuesta de la API verbatim, con `referenceDate` cuando la API lo manda.

#### Scenario: Salida humana con la fecha
- **GIVEN** stdout es una TTY y la API responde `referenceDate: "2024-03-31"`
- **WHEN** termina `types rules test`
- **THEN** la salida SHALL incluir una línea con `2024-03-31` identificada como la fecha de `today`

#### Scenario: API sin el campo
- **GIVEN** stdout es una TTY y la respuesta no trae `referenceDate`
- **WHEN** termina `types rules test`
- **THEN** la salida SHALL NOT incluir la línea de `today`

#### Scenario: Salida JSON
- **GIVEN** stdout es un pipe o se pasa `--json`
- **WHEN** la API responde con `referenceDate`
- **THEN** el JSON emitido SHALL incluir `referenceDate` con el valor de la API
