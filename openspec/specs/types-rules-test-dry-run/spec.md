# types-rules-test-dry-run Specification

## Purpose

Fija que `docutray types rules test` mande el modo de la validación como `dryRun` explícito (dry-run con `--rules`, reglas guardadas sin él), para que un documento con forma `{ data, dslRules }` se valide como documento.

## Requirements

### Requirement: Modo de validación explícito
`docutray types rules test` SHALL mandar el modo de la validación como el query param `dryRun` en cada request. Con `--rules` SHALL mandar `dryRun=true` y el cuerpo `{ "data": <data>, "dslRules": <reglas> }`. Sin `--rules` SHALL mandar `dryRun=false` y la data tal cual como cuerpo, para que la API use las reglas guardadas. `--reference-date` SHALL combinarse con ambos modos en la misma query.

#### Scenario: Reglas temporales
- **GIVEN** un document type `invoice`
- **WHEN** el usuario ejecuta `docutray types rules test invoice --data '{"total":5}' --rules 'field.total greaterThan 0'`
- **THEN** el request SHALL llevar `dryRun=true` y el cuerpo `{"data":{"total":5},"dslRules":"field.total greaterThan 0"}`

#### Scenario: Reglas guardadas
- **WHEN** el usuario ejecuta `docutray types rules test invoice --data '{"total":5}'`
- **THEN** el request SHALL llevar `dryRun=false` y el cuerpo `{"total":5}`

#### Scenario: Con fecha de referencia
- **WHEN** el usuario agrega `--reference-date 2024-03-31` a cualquiera de los dos modos
- **THEN** la query SHALL llevar `referenceDate=2024-03-31` junto con el `dryRun` del modo, y el cuerpo SHALL ser el mismo que sin la fecha

### Requirement: Documento con forma de sobre
Sin `--rules`, una data cuyas claves raíz son exactamente `data` y `dslRules` SHALL validarse como documento con las reglas guardadas: el CLI SHALL mandar `dryRun=false` y la data sin envolver ni modificar.

#### Scenario: Documento {data, dslRules}
- **GIVEN** `doc.json` con `{"data":{"total":5},"dslRules":"x"}`
- **WHEN** el usuario ejecuta `docutray types rules test invoice --data doc.json`
- **THEN** el request SHALL llevar `dryRun=false` y el cuerpo SHALL ser exactamente `{"data":{"total":5},"dslRules":"x"}`

### Requirement: Salida y exit codes sin cambios
El modo explícito SHALL NOT cambiar la salida (humana o JSON), los exit codes (0 válido, 1 inválido, 2 otro error) ni el chequeo de que `--reference-date` se aplicó.

#### Scenario: Resultado inválido
- **GIVEN** la API responde `valid: false`
- **WHEN** termina `types rules test` con o sin `--rules`
- **THEN** el CLI SHALL imprimir el resultado como antes y salir con código 1
