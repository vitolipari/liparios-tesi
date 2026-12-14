# Modulo `device` — dispositivi

Registrazione, lettura, comando ed eliminazione dei dispositivi, con le
integrazioni nelle sottocartelle `shelly/`, `tuya/`, `solis/`, `matter/` (ognuna
con il proprio README dove esiste) e `mqtt/`.

Questo file per ora descrive le rotte, l'eliminazione (12/11/2026) e la
modifica (16/11/2026); le altre parti del modulo sono descritte in
`LIPARIOS_PROJECT_STATE.md`.

## Rotte (in `src/index.ts`)

| Metodo | Rotta | Permessi |
|---|---|---|
| GET | `/devices?…` | `READ_HOUSE_DEVICES` |
| GET | `/devices/unknown` | `READ_NETWORK_DEVICES` |
| GET | `/device/:id/status`, `/device/:id/config`, `/device/config_and_status/:id` | — |
| GET | `/device/:id/timers`, `/scenarios`, `/groups`, `/rooms`, `/data` | `READ_HOUSE_DEVICES_DETAILS` |
| POST | `/device/:family` | `ADD_HOUSE_DEVICES` |
| PUT | `/device/:id` | `EDIT_HOUSE_DEVICES` |
| PUT | `/device/:id/action` | `COMAND_HOUSE_DEVICES_DETAILS`, `READ_HOUSE_DEVICES`, `READ_HOUSE_DEVICES_DETAILS` |
| DELETE | `/devices?ids=1,2,3` | `DELETE_HOUSE_DEVICES` |
| POST | `/devices/addresses` | `READ_HOUSE_DEVICES` |

`POST /devices/addresses` (Vito, 19/11/2026) è il controllo di MAC e IP che la
PWA chiede a ogni avvio o refresh: `refreshMacIpRequest` chiama `refreshMacIp`
(`device.service.ts`) con i dispositivi della cache, senza gli Shelly a batteria
che dormono, come all'avvio del Core. Risponde `{status, data, note}` con il
numero dei dispositivi controllati; gli indirizzi cambiati si aggiornano in
`device_hardware` e nella cache, e il log scrive «Indirizzo aggiornato per …».

Le rotte `/devices/integrations`, `/devices/taxonomy`, `/devices/catalog`,
`/devices/discover` e `/devices/matter/…` sono nello stesso blocco di
`src/index.ts`.

## Storico: `GET /device/:id/data`

La lettura è nel modulo `storical`. Parametri: `from` e `to` (date
`YYYY-MM-DD`), `pagesize` e `pagenumber` (le righe si dividono fra i canali),
`measures` (`1` solo misure, `0` solo eventi). Con `range=24h` (anche `7d`,
`30d`, `1y`, `inf`) le misure arrivano come medie di 360 fasce di tempo per
canale, dall'inizio del range a ora (`inf`: dalla misura più vecchia), con le
stesse colonne delle misure e `value` uguale alla media
(`search-storical-device-measure-average.sql`); `from`, `to` e le pagine non
contano. Lo usa il range dei grafici del dettaglio dispositivo della PWA
(decisione di Vito del 18/11/2026). Ogni fascia porta anche `minimum` e
`maximum`, il minimo e il massimo veri delle sue misure: la PWA li usa per la
scala dei gauge, che con le sole medie perderebbe i picchi (Vito, 20/11/2026).

## Eliminazione: `DELETE /devices?ids=1,2,3`

Una sola rotta, anche per un solo dispositivo. La PWA manda solo gli id;
risponde `{status: 'SUCCESS', data: <dispositivi eliminati>, note: ''}`. Un id
già eliminato non è un errore (`data` 0); senza id validi risponde 400, con la
cache dei dispositivi non ancora pronta 503.

Una funzione per livello: `deleteDevicesRequest` (controller), `deleteDevices`
(service), `eraseDevices` (repository).

**Nel database**, in una sola transazione e in quest'ordine (`sql/`):

1. `delete-devices-timers.sql`: toglie i dispositivi dalle azioni degli slot
   dei timer (`device_event_timer_action` non ha chiavi esterne). I timer
   restano.
2. `delete-devices-hardware.sql`: elimina l'hardware dei dispositivi, se non lo
   usa un dispositivo che resta.
3. `delete-devices-rooms.sql` e `delete-devices-groups.sql`: riscrivono
   `zones.device_list` e `devices_groups.devicesIds` con i dispositivi rimasti
   (id in ordine crescente). Stanze e gruppi restano.
4. `delete-devices.sql`: elimina i dispositivi. Con le chiavi esterne attive
   spariscono in cascata canali, binding, associazione Matter e, dai canali,
   eventi e azioni degli scenari.

**Storico (decisione di Vito del 12/11/2026):** le righe di
`storical_device_data` del dispositivo eliminato restano. La tabella non ha
chiavi esterne verso `devices` e `device_channels`, quindi nessuna cascata;
restano gli id del dispositivo e del canale, che non vengono riusati. Nome del
dispositivo e descrizione del canale (chiave, unità) invece spariscono con il
dispositivo: le righe rimaste non compaiono in nessuna rotta.

**Scenari (decisione di Vito del 12/11/2026):** uno scenario che usa il
dispositivo resta, abilitato o no com'era, senza i suoi eventi e le sue
azioni. L'avviso all'utente lo dà la PWA prima di chiamare la rotta. Uno
scenario rimasto senza eventi non scatta più; se era già entrato non esce da
solo, finché non viene disabilitato o eliminato.

**In memoria**, dopo la transazione:

- `removeDeviceFromCache` per ogni id: le code dei messaggi non aggiornano più
  il dispositivo e il Bridge Matter, che ascolta la cache, toglie il suo
  endpoint;
- `reloadTimerAgenda` e `reloadScenarioEngine`, esportate dai controller dei
  moduli `timer` e `scenario`: agenda del giorno e scenari si rileggono dal
  database. Un errore della ricarica non cambia la risposta.

**Cosa non fa:**

- non toglie un nodo Matter nativo dalla fabric di LipariOS (decommissioning);
- non cambia la configurazione MQTT dello Shelly, che continua a pubblicare
  sul broker: i suoi messaggi si scartano perché il dispositivo non è in cache;
- non toglie il dispositivo dall'account Tuya né da
  `LIPARIOS_TUYA_POLL_DEVICES`;
- non avvisa le altre PWA aperte: la WebSocket verso la PWA ignora le
  rimozioni;
- non tocca `houses_devices`, che il Core non scrive.

## Modifica: `PUT /device/:id`

Variante A (Vito, 16/11/2026): cambiano solo nome, stanza e voce di catalogo
(Lampada, Presa, …). Il tipo funzionale resta quello della registrazione,
quindi canali, binding e hardware non si toccano e la modifica vale per tutte
le famiglie. Per Tuya ogni tipo gestito ha una sola voce di catalogo: cambiano
solo nome e stanza.

Il body è il `DeviceType` della registrazione, di cui il Core legge solo
`name`, `where`, `catalogItemId` e `type.id`; risponde con il dispositivo
aggiornato, con lo stato della cache. Errori: 400 con nome vuoto, `type.id`
diverso da quello attuale o voce di catalogo assente o non compatibile con il
tipo; 404 se il dispositivo non c'è.

Una funzione per livello: `editDeviceRequest` (controller), `editDevice`
(service), `updateDevice` (repository). In una sola transazione:

1. `update-device.sql`: nome e uso (`usage` solo per le voci di catalogo per
   uso, `NULL` per quelle per tipo, come nella registrazione);
2. `delete-devices-rooms.sql` dell'eliminazione: toglie il dispositivo da tutte
   le stanze; le liste si riscrivono con gli altri dispositivi, in ordine di id;
3. `add-device-rooms.sql`: lo aggiunge in coda alle stanze di `where` (gli id
   non positivi, come «Nessuna Stanza» -1, si scartano; una stanza che non
   esiste si ignora).

Dopo la transazione il dispositivo si rilegge dal database e in cache cambiano
solo nome, stanze, voce di catalogo e icone; lo stato resta. Il Bridge Matter
prende il nuovo nome (`nodeLabel`) e, se la voce passa da luce a presa o
viceversa, ricrea l'endpoint. Timer e scenari non usano questi campi e non si
ricaricano.

`refreshDeviceStatus` scrive in cache un dispositivo letto prima di
un'attesa (rete, cloud Tuya, controller Matter, Modbus): con `withLatestEdit`
riprende dalla cache del momento nome, stanze, voce di catalogo e icone, così
una modifica arrivata durante la lettura non torna indietro.

**Cosa non fa:**

- non cambia il tipo funzionale (variante B, da decidere);
- non avvisa le altre PWA aperte: la WebSocket manda il dispositivo solo
  quando cambia lo stato;
- non scrive il nome sul dispositivo, nell'app Tuya o sul nodo Matter nativo;
- `refreshMacIp` scrive ancora il dispositivo letto prima della ricerca
  dell'indirizzo, senza `withLatestEdit`;
- nella cache degli altri dispositivi delle due stanze resta la
  `device_list` di prima (la PWA usa solo id e nome della stanza).

## Punti di composizione fuori dal modulo

- `src/index.ts`: import dei controller, rotte, avvio del modulo
  (`initializeDeviceModule`) e listener della cache per la WebSocket.
- `src/modules/timer/timer.controller.ts` e
  `src/modules/scenario/scenario.controller.ts`: `reloadTimerAgenda` e
  `reloadScenarioEngine`, usate dall'eliminazione.
- installer: schemi `database/schema/00000000000012-devices.sql`,
  `…39-device-persistence.sql` (copia in `sql/ensure-device-persistence.sql`,
  DB-07) e `…43-storical-device-data.sql`; permessi in
  `database/data/10000000000004-populate-permissions.sql`.
