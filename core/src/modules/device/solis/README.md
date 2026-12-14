# Solis — inverter fotovoltaico via Modbus TCP (extra-tesi)

Integrazione dell'inverter ibrido Solis (Ginlong) con accumulo. Il Core legge gli
input register via Modbus TCP e **non scrive mai**: gli holding register
comandano modalità e carica della batteria e restano fuori.

## Dispositivo

- Famiglia e integrazione `solis`, tipo `SOLAR_SYSTEM_MONITOR` (categoria
  `SENSOR`, già in tassonomia e catalogo).
- `external_id` dell'hardware: numero di serie letto dai registri 33004-33019.
- Registrazione: `POST /device/solis` con il solo `ip`; modello, firmware e
  numero di serie li ricava il Core.

| Canale | Unità | Proprietà dello snapshot | Registri |
|---|---|---|---|
| `pv_power` | W | `pvPower` | 33057-33058 (U32) |
| `battery_power` | W, + carica / − scarica | `batteryPower` | 33149-33150 (U32) con il verso in 33135 |
| `battery_soc` | % | `batterySoc` | 33139 |
| `load_power` | W | `loadPower` | 33147 |
| `grid_power` | W, + prelievo / − immissione | `gridPower` | 33263-33264 (S32, segno invertito) |

Lo snapshot in `hardware.status` contiene anche SOH e tensione della batteria,
che non sono canali.

## Lettura periodica («coda»)

L'inverter non ha una coda: `solis.queue.ts` legge ogni inverter in cache ogni
`LIPARIOS_SOLIS_POLL_SECONDS` secondi (predefinito 10, come l'intervallo dello
storico delle misure) e passa la lettura ad `applyDeviceQueueMessage`
(`kind: 'registers'`). Se la lettura fallisce, il dispositivo passa a OFFLINE
(`kind: 'availability'`). Il giro successivo parte solo dopo la fine del
precedente; gli inverter si leggono uno alla volta, ciascuno su una connessione
con le richieste in sequenza.

## Cambio di indirizzo del dongle

Il router può dare l'indirizzo del dongle a un altro dispositivo (25/10: da
`.27` a `.25`, e al `.27` uno Shelly). L'inverter entra nella stessa
riconciliazione degli Shelly, `refreshMacIp` in `device.service.ts`: all'avvio
e dopo una lettura non riuscita (al più una volta ogni 5 minuti per inverter)
il Core controlla che all'IP noto risponda lo stesso numero di serie
(`isSolisAddressConfirmed`); se no, cerca il MAC del dongle con la scansione
della rete e aggiorna `last_known_address` e la cache. Il MAC si salva alla
registrazione, dalla tabella dei vicini (`readNeighborMac`). Un inverter
registrato senza MAC non si può ritrovare: va aggiornato il MAC nel database o
rifatta la registrazione. Resta consigliata la prenotazione DHCP sul router.

## File

- `solis.modbus.ts`: client Modbus TCP minimo, solo funzione 4.
- `solis.sdk.ts`: decodifica dei registri, lettura di identità e valori,
  resolver dei canali.
- `solis.queue.ts`: lettura periodica.
- `solis.service.ts`: registrazione.
- Test: `../test/solis.status.test.ts`.

Punti di composizione fuori dalla cartella: `device.mapper.ts` (canali),
`device.message.ts` (messaggio `registers`), `device.service.ts` (avvio,
lettura all'avvio e su richiesta), `device.controller.ts` (rotta di
registrazione), `device.model.ts` (`SolarSystemMonitorType`), variabili
`LIPARIOS_SOLIS_*` nell'installer.

## Ambiente

`LIPARIOS_SOLIS_MODBUS_PORT` (502), `LIPARIOS_SOLIS_UNIT_ID` (1),
`LIPARIOS_SOLIS_POLL_SECONDS` (10).

## Da verificare

- Segno del contatore (33263) confermato il 24/10 alle 13:09 durante
  un'immissione: registro a +2.812 W, Shelly EM pinza 0 a −2,68 kW, app in
  immissione. Positivo vuol dire immissione, quindi il segno si inverte.
- Una sola connessione alla volta: se il dongle è letto anche da un altro
  client (per esempio un secondo Core), una lettura può andare in timeout e il
  dispositivo risulta OFFLINE per un giro.
- La batteria in scarica (verso 1 in 33135) non è ancora stata osservata sul
  dispositivo reale.
