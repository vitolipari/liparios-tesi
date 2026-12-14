# Matter nel modulo `device`

LipariOS ha due ruoli Matter nello stesso processo del Core:

- **controller/commissioner**: porta i dispositivi Matter nativi nella fabric
  «LipariOS Home», ne legge lo stato con la subscription e li comanda
  (associazione `NATIVE`);
- **Bridge**: pubblica ogni dispositivo della cache, Matter o no, come nodo
  bridged sotto un aggregatore, così Apple Casa, Google Home e Alexa lo vedono
  e lo comandano (associazione `BRIDGED`; un nodo nativo resta `NATIVE` e ha
  in più gli endpoint del Bridge).

L'associazione sta nella tabella `device_matter` (una riga per dispositivo) e
arriva alla PWA nel campo `DeviceType.matter`, `null` se il dispositivo non ne
ha una.

## File

| File | Contenuto |
|---|---|
| `matter.adapter.ts` | controller: avvio, discovery, commissioning, stato del nodo, ON/OFF, livello dei dimmer, comandi dei cluster dei robot (`command`), osservazione dei cambi |
| `matter.channels.ts` | corrispondenza canali LipariOS ↔ cluster Matter (approvata da Vito il 20/10), tipo proposto e canali di un nodo nativo |
| `matter.service.ts` | registrazione di un nodo nativo, lettura del suo stato e aggiornamento della cache |
| `matter.bridge.ts` | Bridge: endpoint per dispositivo, comandi dagli ecosistemi verso `act()`, pairing e fabric |

## Corrispondenza implementata

| Canale | Cluster.attributo | Parte del nodo bridged |
|---|---|---|
| `output` | `onOff.onOff` | On/Off Light (uso `LAMP`, `LED_STRIP`) o On/Off Plug-in Unit; Dimmable Light o Dimmable Plug-in Unit se c'è `brightness` |
| `brightness` (0-100 %) | `levelControl.currentLevel` (1-254) | stessa parte di `output` (aggiunto il 22/10) |
| `power` (W) | `electricalPowerMeasurement.activePower` (mW) | Electrical Sensor |
| `energy` (Wh) | `electricalEnergyMeasurement.cumulativeEnergyImported` (mWh) | Electrical Sensor |
| `temperature` (°C) | `temperatureMeasurement.measuredValue` (centesimi) | Temperature Sensor |
| `humidity` (%) | `relativeHumidityMeasurement.measuredValue` (centesimi) | Humidity Sensor |
| `battery` (`high`/`middle`/`low`) | `powerSource.batChargeLevel` (Ok/Warning/Critical) | Power Source sul nodo bridged |

Robot aspirapolvere (`ROBOT_VACUUM`, solo nodi nativi; Ecovacs DEEBOT T50 OMNI
Gen3 letto il 28/11, canali «base e letture» approvati da Vito il 28/11). Le
chiavi sono quelle del Medion Tuya, così timer e dettaglio della PWA restano
quelli. Il Bridge non pubblica il robot: nessuna di queste chiavi ha una parte
bridged, quindi `toMatter` dà `null`.

| Canale | Cluster.attributo | Valore e comandi |
|---|---|---|
| `cleaning` | `rvcOperationalState.operationalState` | vero se `Running`; `SET:true` → `resume` se in pausa, altrimenti `changeToMode` del Run Mode al modo con l'etichetta `Cleaning`; `SET:false` → `pause` |
| `mode` | `rvcCleanMode.currentMode` | etichetta del modo del robot (`Vacuum & Mop`, `Vacuum-Only`…); `SET:<etichetta>` → `changeToMode`; `SET:chargego` → `goHome` |
| `status` | `rvcOperationalState.operationalState` | nome Matter: `Stopped`, `Running`, `Paused`, `Error`, `SeekingCharger`, `Charging`, `Docked` (sola lettura) |
| `battery_level` (%) | `powerSource.batPercentRemaining` (mezzi punti) | 0-100 |
| `phase` | `rvcOperationalState.currentPhase` | nome della fase da `phaseList` (sola lettura) |
| `error` | `rvcOperationalState.operationalError` | nome Matter (`NoError`, `Stuck`…) o etichetta del produttore (sola lettura) |
| `current_area` | `serviceArea.currentArea` | nome della stanza da `supportedAreas`, l'id se non ha nome (sola lettura) |

`fromMatter` riceve anche l'intero cluster, per i nomi che il robot dà in un
altro attributo (fasi, modi, stanze). I comandi passano da `act()` e da
`command` dell'adapter, che trasforma in errore un esito di rifiuto del robot.
Tutti i cluster dei canali sono obbligatori per il tipo, come per gli altri
nodi (tranne `battery`): un robot senza Clean Mode o Service Area non si
registra. La scelta delle stanze (`selectAreas`, `skipArea`) non c'è ancora.

La firma dell'endpoint bridged contiene, per ogni parte, nome, device type
Matter e canali: se cambia (canali diversi, oppure voce di catalogo passata da
luce a presa o viceversa con la modifica del dispositivo) l'endpoint si toglie
e si ricrea. Negli ecosistemi l'accessorio sparisce e ricompare come nuovo,
senza la stanza, il nome e le automazioni che aveva lì.

I nodi nativi si registrano come `SWITCH`, `METERED_SWITCH`, `DIMMER`,
`METERED_DIMMER`, `TEMPERATURE_HUMIDITY_SENSOR` e `ROBOT_VACUUM`, i tipi che il
Core gestisce oggi. Il dimmer si comanda con `SET:<0-100>` sul canale `brightness`
(`moveToLevelWithOnOff`: `SET:0` lo spegne); dal Bridge `moveToLevel` e
`moveToLevelWithOnOff` diventano la stessa azione. La tabella
completa dei 38 tipi è nel file di stato, voce «Piano Matter».

## Rotte (in `src/index.ts`)

| Metodo | Rotta | Permessi |
|---|---|---|
| POST | `/devices/matter/commission` (`{pairingCode}`) | `ADD_HOUSE_DEVICES` |
| GET | `/devices/matter/commission/:jobId` (a fine job `device.matterNodeId` e `detectedDeviceType`) | `ADD_HOUSE_DEVICES` |
| POST | `/device/matter` (`DeviceType` con `hardware.id` = node ID) | `ADD_HOUSE_DEVICES` |
| GET | `/devices/matter/bridge` | `ADD_HOUSE_DEVICES` |
| POST | `/devices/matter/bridge/pairing` | `ADD_HOUSE_DEVICES` |
| DELETE | `/devices/matter/bridge/fabric/:fabricIndex` | `ADD_HOUSE_DEVICES` |

`GET /devices?matter=NATIVE|BRIDGED` filtra per associazione.

## Configurazione (`liparios.env`)

- `LIPARIOS_MATTER_ENABLED`, `LIPARIOS_MATTER_STORAGE_PATH`,
  `LIPARIOS_MATTER_FABRIC_LABEL`, `LIPARIOS_MATTER_COUNTRY_CODE`;
- `LIPARIOS_MATTER_PORT` (UDP, predefinita 5540): controller;
- `LIPARIOS_MATTER_BRIDGE_ENABLED`, `LIPARIOS_MATTER_BRIDGE_PORT` (UDP,
  predefinita 5541): Bridge.

Lo storage contiene fabric e credenziali operative di controller e Bridge,
compreso il codice di pairing del Bridge generato all'installazione: perderlo
obbliga a ricommissionare tutto.

## Comportamenti da sapere

- MAC e IP di un nodo nativo vengono dal cluster General Diagnostics
  dell'endpoint 0 (interfaccia Wi-Fi o Ethernet attiva), a ogni lettura dello
  stato, e stanno solo in cache: nel DB restano vuoti. L'indirizzo del
  commissioning è l'IPv6 link-local visto dal controller, non l'IP del nodo.
- Quando un ecosistema toglie l'ultima fabric, matter.js riporta il Bridge ai
  valori di fabbrica e lo riavvia; gli endpoint restano con gli stessi numeri.
- Con il Bridge già collegato, il pairing per un secondo ecosistema si riapre
  con `POST /devices/matter/bridge/pairing` (stesso codice).
- Vendor ID e product ID del Bridge sono quelli di sviluppo di matter.js
  (0xFFF1/0x8000): gli ecosistemi lo mostrano come accessorio non certificato.

## Punti di composizione fuori dalla cartella

- `device.service.ts`: avvio del Bridge in `initializeDeviceModule`, ramo
  `matter` in `enrichPersistedDevice`, `refreshDeviceStatus` e `act` (anche
  `cleaning` e `mode` dei robot), tipo proposto nel job di commissioning;
- `device.cache.ts`: `addDeviceCacheListener`, usato dal Bridge (e dalla
  WebSocket verso la PWA in `src/index.ts`);
- `device.mapper.ts`, `device.entity.ts`, `device.repository.ts`, `sql/`:
  tabella `device_matter` e lettura nel `DeviceType`;
- `device.controller.ts` e `src/index.ts`: rotte;
- installer: tabella in `00000000000039-device-persistence.sql` (copia di
  `sql/ensure-device-persistence.sql`), variabili in `liparios.env`, copia di
  `data/matter` nel backup dell'aggiornamento.
