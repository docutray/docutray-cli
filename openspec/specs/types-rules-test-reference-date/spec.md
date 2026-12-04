# types-rules-test-reference-date Specification

## Purpose

Permite fijar la fecha que `today` representa en las reglas DSL al probarlas con `docutray types rules test` (`--reference-date`), mostrar la fecha que usó la API y no mostrar un resultado calculado para otra fecha.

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

### Requirement: Mostrar el rechazo de la API a una fecha inválida
El CLI SHALL NOT validar el formato de `--reference-date`: lo envía a la API, que es la fuente de verdad. Si la API responde 400 por la fecha (`referenceDate must be a valid YYYY-MM-DD date`), el CLI SHALL mostrar ese mensaje en stderr, SHALL NOT imprimir un resultado, y SHALL salir con código 2.

#### Scenario: Formato inválido
- **GIVEN** la API responde 400 con `referenceDate must be a valid YYYY-MM-DD date`
- **WHEN** el usuario pasa `--reference-date 31/03/2024`
- **THEN** el CLI SHALL enviar el valor a la API, mostrar ese mensaje en stderr y salir con código 2

#### Scenario: Día inexistente
- **GIVEN** la API responde 400 por `2024-02-30`
- **WHEN** el usuario pasa `--reference-date 2024-02-30`
- **THEN** el CLI SHALL fallar igual que con un formato inválido

### Requirement: No mostrar un resultado calculado para otra fecha
Cuando se pasa `--reference-date` y la respuesta no trae `referenceDate` (una API que no soporta el parámetro) o trae otra fecha, el CLI SHALL NOT imprimir el resultado, ni en la salida humana ni en JSON. SHALL mostrar un error que nombra la fecha pedida, lo que reportó la API, y que la API puede no soportar `referenceDate`, y SHALL salir con código 2.

#### Scenario: API sin referenceDate
- **GIVEN** la API responde sin `referenceDate`
- **WHEN** el usuario ejecuta `types rules test invoice --data d.json --reference-date 2024-03-31`
- **THEN** stdout SHALL quedar vacío, stderr SHALL decir que `--reference-date 2024-03-31` no se aplicó y que la API no reportó `referenceDate`, y el exit code SHALL ser 2

#### Scenario: API con otra fecha
- **GIVEN** la API responde `referenceDate: "2026-12-04"`
- **WHEN** el usuario pasa `--reference-date 2024-03-31`
- **THEN** stdout SHALL quedar vacío, stderr SHALL nombrar ambas fechas, y el exit code SHALL ser 2

#### Scenario: La API aplica la fecha
- **GIVEN** la API responde `referenceDate: "2024-03-31"`
- **WHEN** el usuario pasa `--reference-date 2024-03-31`
- **THEN** el CLI SHALL mostrar el resultado como siempre, con exit 0 si es válido y 1 si no

### Requirement: Mostrar la fecha usada para today
Cuando la respuesta de la validación trae `referenceDate`, la salida humana SHALL mostrar esa fecha como la fecha de `today`, marcada como pedida solo si coincide con `--reference-date` y como la fecha UTC actual en otro caso. Cuando no la trae (API anterior), la salida humana SHALL NOT mostrar la línea. La salida JSON SHALL ser la respuesta de la API verbatim, con `referenceDate` cuando la API lo manda.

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
