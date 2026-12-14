# Modulo `scenario` — scenari

Uno scenario lancia azioni sui canali dei dispositivi quando si verificano i suoi
eventi oppure, se non prevede eventi, quando viene abilitato. Lavoro iniziato da
Vito (file del modulo, rotte, schemi dell'installer), in più passi.

**Stato (04/11/2026):** CRUD di scenari, eventi e azioni e motore nel Core.
Il 04/11 Vito ha provato il motore con il Core di sviluppo e dispositivi reali:
ingresso e uscita riusciti, la disabilitazione con uno scenario entrato non
ancora provata. Manca la PWA.

## Rotte (in `src/index.ts`)

Come per timer, gruppi e stanze, la GET è unica (ricerca, lista completa e
dettaglio) e la DELETE è unica anche per l'eliminazione multipla.

| Metodo | Rotta | Permessi |
|---|---|---|
| GET | `/scenarios?id=&ids=&idf=&idt=&name=&enabled=&is_immediate=&device_trigger=&device_action=&pagesize=&pagenumber=` | `READ_SCENARIOS`, `READ_SCENARIO` |
| POST | `/scenario` | `READ_SCENARIOS`, `CREATE_SCENARIO` |
| PUT | `/scenario/:id` | `READ_SCENARIOS`, `READ_SCENARIO`, `EDIT_SCENARIO` |
| DELETE | `/scenarios?ids=1,2,3` | `READ_SCENARIOS`, `READ_SCENARIO`, `DELETE_SCENARIO` |

- `id`: un solo scenario (`?id=3`, dettaglio); un valore non intero positivo
  dà `400`. `ids`: più scenari (`?ids=1,3`). `idf` e `idt`: intervallo di id,
  estremi compresi. Ogni filtro assente non filtra.
- `enabled`: `true` o `1` solo gli abilitati, altro valore solo i disabilitati.
  `is_immediate`: `true` o `1` solo gli immediati, altro valore solo quelli con
  eventi.
- `device_trigger` e `device_action`: scenari con almeno un evento (o
  un'azione) su uno dei dispositivi indicati (`?device_trigger=1,4`); lo
  scenario arriva comunque con tutti i suoi eventi e le sue azioni.
- `pagesize` (100) e `pagenumber` (1) contano gli scenari, non le righe.
- Una sola query (`search-scenarios.sql`) con scenari, eventi e azioni; filtri e
  paginazione stanno nella sottoquery sugli id. Eventi e azioni hanno il
  dispositivo come `DeviceType`, letto con `searchForDevices`, la stessa
  ricerca di `GET /devices`, senza chiamata quando la lista di id è vuota.
- POST e PUT rispondono con lo `ScenarioType` salvato, come lo legge la ricerca;
  la DELETE con `{status: 'SUCCESS', data: <scenari eliminati>}`. Gli errori
  sono `400` con `{status: 'ERROR', data: null, note: <messaggio>}`.

## Contratto con la PWA

`ScenarioType` (`scenario.models.ts`): `id`, `name`, `description`, `enabled`,
`isImmediate`, `isHolidays`, `weekDays`, `beginTime`, `endTime`, `triggers`,
`actions`.

- Orario e giorni (campi di Vito del 19/11): `weekDays` sono i 7 giorni con
  indice 0 = lunedì, come nei timer; `isHolidays` vero se lo scenario vale anche
  nei festivi; `beginTime` (compreso) ed `endTime` (escluso) in `HH:MM`, con
  `'24:00'` per la fine della giornata. La PWA li manda nel DTO, anche
  nell'abilitazione dalla lista; un nuovo scenario parte da tutti i giorni,
  festivi compresi, dalle `00:00` alle `24:00`.

- Evento (`ScenarioTriggerType`): canale e valori `eventValueFrom`,
  `eventValueUpTo`, `eventValueAt` (testo, `null` se assenti; al salvataggio
  anche il testo vuoto vale assente, lo 0 resta `'0'`), `unit` e `valueType`
  del canale (`BOOLEAN`, `NUMBER`, `STRING`, da `device_channels`).
- Azione (`ScenarioDeviceAction`): `device`, `channel` e `action`, il comando
  come per `act` (`POWER:ON`, `POWER:OFF`, `SET:50`), salvato senza spazi ai
  lati e in maiuscolo, più `valueType` del canale nelle letture. Le azioni si
  leggono nell'ordine in cui sono arrivate, che sarà l'ordine di esecuzione.
- Ritardo e durata (Vito, 05/11): facoltativi, in secondi, dopo il comando
  (`POWER:ON;delay=30;duration=60`). La PWA li manda nei campi `delay` e
  `duration` dell'azione del DTO e il Core li aggiunge al comando. Nessuna
  colonna in più.

**Creazione e modifica ricevono lo stesso DTO** (`ScenarioDTOType`; decisione di
Vito del 05/11): `POST /scenario` e `PUT /scenario/:id`, quest'ultima usata
anche dalla lista per abilitare e disabilitare. Per ogni evento la PWA manda
id del dispositivo, chiave del canale e `valueBy`/`valueUpTo`/`valueAt`; per
ogni azione id del dispositivo, chiave del canale, `value` (booleano per i
canali `BOOLEAN`, numero o testo per gli altri), `delay` e `duration`. Il Core
compone il comando dal `value_type` del canale in `device_channels`, non dallo
stato in cache, che per un dispositivo non ancora letto è `null`. Nella PUT
conta l'id della rotta, non quello del body; eventi e azioni sono sostituiti da
quelli arrivati, in una sola transazione. Errori: «id dello scenario non
valido», «scenario inesistente», «il nome dello scenario è obbligatorio».

La PWA conosce i canali solo come chiavi del `DeviceType`: indica il canale con
l'id del dispositivo (`channel.device` per un evento, `device` per un'azione) e
la chiave del canale in `channel.name` (per esempio `output`). Il Core ne ricava
l'id di `device_channels`, che restituisce in `channel.id` nelle letture.
Controlli, con gli errori che danno:

- canale inesistente: «canali inesistenti per gli eventi dello scenario: 1:power»
  oppure «… per le azioni dello scenario: 1:power»;
- azione su un canale che non riceve comandi (`device_channels.writable` = 0,
  per esempio una misura): «canali che non ricevono comandi nelle azioni dello
  scenario: 2:temperature»;
- azione senza un comando `TIPO:VALORE`: «azioni dello scenario senza un comando
  TIPO:VALORE: 1:output». Se il comando è gestito dal dispositivo lo verifica
  `act` quando lo esegue.

La PUT sostituisce lo scenario: campi, eventi e azioni sono quelli arrivati,
l'id del body non conta.

## Persistenza

- `scenarios`, `scenario_triggers` e `scenario_actions` (schemi dell'installer
  `00000000000044-scenarios.sql`, `00000000000045-scenario_triggers.sql` e
  `00000000000046-scenario_actions.sql`); `channel` di eventi e azioni è l'id di
  `device_channels`, quindi eliminando un dispositivo spariscono anche i suoi
  eventi e le sue azioni (`ON DELETE CASCADE`).
- Orario e giorni in `scenarios` (19/11): `weeks` è la maschera di bit dei timer
  (lun 1 … dom 64, `weekDaysToWeeks` e `weeksToWeekDays` di
  `timer/timer.service.ts`), `is_holidays` 1 o 0, `begin_time` ed `end_time`
  in `HH:MM`. I default (127, 1, `'00:00'`, `'24:00'`) valgono sempre: li prendono
  gli scenari ripristinati dall'installer da un database senza queste colonne,
  perché il ripristino copia solo le colonne presenti nei due schemi.
- Creazione e modifica sono una sola transazione con eventi e azioni. Nella
  creazione le righe prendono l'id dello scenario appena inserito da
  `sqlite_sequence` (`insert-scenario-trigger.sql` e `insert-scenario-action.sql`
  con `@scenario` `NULL`).
- La cancellazione toglie prima eventi e azioni, poi gli scenari.
- `storical_device_data.scenario` riceve l'id dello scenario che ha causato un
  cambio di stato (causa passata ad `act`), senza FK verso `scenarios`.

## Motore (`scenario.engine.ts`)

Regole di Vito del 27/10:

- **Evento:** `eventValueAt` è il valore esatto; `eventValueFrom` e
  `eventValueUpTo` insieme sono un intervallo, solo `eventValueFrom` un valore
  sopra la soglia, solo `eventValueUpTo` un valore sotto la soglia. Estremi
  sempre esclusi: con `from` 25 il valore 25 non basta. Se ci sono sia `at` sia
  le soglie, valgono le soglie e `at` non conta (Vito, 03/11). I valori sono
  testi convertiti nel tipo del valore del canale: per un numero `parseFloat`
  (anche il valore del canale, se arriva come testo), per un testo il confronto
  diretto. Una soglia che non è un numero non fa mai scattare l'evento; un
  evento senza valori è vero a ogni messaggio del suo canale.
- **Canale `BOOLEAN`** (Vito, 03/11; si decide da `valueType`, non da `unit`,
  che è `null` anche nei canali di testo): conta solo `at`, confrontato come
  booleano. Valgono falso `false`, `0`, `'false'`, `'off'`, il testo vuoto e il
  canale non valorizzato (`null`, per esempio un ingresso dello Shelly i4
  configurato come pulsante); ogni altro valore vale vero. Le soglie non contano.
- **Quando scatta:** a ogni messaggio che aggiorna il canale di un evento (il
  canale con un `lastTime` diverso da prima), se in quel momento sono veri
  **tutti** gli eventi dello scenario; quelli sugli altri canali si leggono dalla
  cache. Solo gli scenari abilitati e non immediati.
- **Scenario immediato:** lancia le azioni a ogni abilitazione (creato già
  abilitato o passato da disabilitato ad abilitato) e non tiene conto degli
  eventi; resta abilitato. Non riparte al riavvio del Core.
- **Orario e giorni** (Vito, 19/11), anche per gli immediati: uno scenario vale
  nei giorni di `weekDays`, nei festivi solo con `isHolidays` (stessa regola e
  stessi festivi dei timer, `isTimerActiveOn`), da `beginTime` compreso a
  `endTime` escluso (`isScenarioInTime`). Fuori orario un messaggio non fa
  entrare lo scenario e un immediato abilitato non parte.
  - Tick all'inizio di ogni minuto (`scheduleScenarioTick`, come quello dei
    timer): esce ogni scenario entrato che è fuori orario o fuori dai suoi
    giorni, con la regola dell'uscita (se le azioni sono in corso riprova al
    minuto dopo); al minuto di `beginTime` entrano gli scenari abilitati non
    ancora entrati: gli immediati sempre, gli altri se tutti gli eventi sono già
    veri con i valori della cache. Uno scenario con un evento senza valori (vero
    a ogni messaggio del canale) dal tick non entra.
  - Limiti: un orario a cavallo della mezzanotte (`22:00`–`06:00`) non vale
    mai; gli orari non si validano (un testo come `7:5` non vale mai); con il
    Core fermo al minuto di `beginTime` l'ingresso dal tick si perde e resta
    quello al messaggio successivo; il minuto dei messaggi è arrotondato come
    nei timer (`nowInHouse`), quindi negli ultimi 30 secondi prima di un
    orario vale già il minuto dopo.
- **Uscita** (Vito, 03/11 e 04/11): all'uscita i dispositivi tornano allo stato
  di prima dello scenario.
  - All'ingresso il motore salva in memoria (`activeScenarios`) il valore di
    prima di ogni canale che le azioni cambiano. Un canale già salvato non si
    sovrascrive, così vale il valore di prima del primo ingresso.
  - Uno scenario entrato, abilitato e non immediato esce quando un messaggio su
    un canale di un suo evento lo rende falso. Esce anche quando viene
    disabilitato, immediati compresi. Eliminare uno scenario non ripristina
    nulla: il suo stato di prima si scarta.
  - Si ripristina in ordine inverso e solo il canale che ha ancora il valore
    messo dallo scenario: se l'hanno cambiato un utente, un timer o l'impulso di
    una tapparella, non si tocca. Un booleano torna con `POWER:ON/OFF`, un
    numero con `SET:n`; un valore di prima `null` o di testo non si ripristina.
  - Dimmer (Vito, 05/11): `SET:n` sulla luminosità accende anche l'uscita
    (`SET:0` la spegne), quindi all'ingresso si salva anche lo stato di prima
    dell'uscita, prima di quello della luminosità. Un dimmer spento a 100 e
    acceso a 16 all'uscita riceve `SET:100` e poi `POWER:OFF`: per un attimo è
    acceso al 100%, accettato da Vito per non aggiungere comandi. Se è stato
    spento a mano durante lo scenario, dopo `SET:100` riceve comunque
    `POWER:OFF`, perché `SET` lo riaccenderebbe. Da spento, `SET:n` parte anche
    se la luminosità è già `n`.
  - Con le azioni dello scenario ancora in corso l'uscita aspetta il messaggio
    successivo.
  - Limiti: lo stato di prima è solo in memoria e si perde al riavvio del Core;
    due scenari che agiscono sullo stesso canale possono rimbalzare. Se uno
    scenario viene disabilitato mentre le sue azioni sono in corso, il
    ripristino non avviene.
- **Azioni con ritardo o durata** (Vito, 05/11): le esegue `scheduleAction`
  (`device/device.service.ts`), anche per la rotta `PUT /device/:id/action`.
  - Il comando parte dopo `delay` secondi; dopo altri `duration` secondi il
    canale torna allo stato di prima, letto dalla cache quando il comando parte,
    con la regola dell'uscita (`scenarioRestoreActions`): solo se il canale ha
    ancora il valore messo dal comando. Uno stato di prima `null` o di testo non
    ha ritorno. Per la luminosità di un dimmer torna anche l'uscita, come
    all'uscita dagli scenari.
  - Nello scenario partono solo all'ingresso e sempre, senza il controllo del
    valore atteso: altrimenti a ogni messaggio durante l'attesa partirebbe un
    altro timer, e «ON subito, OFF dopo 60 s» perderebbe l'OFF.
  - Restano fuori dallo stato di prima: uscita, disabilitazione ed eliminazione
    dello scenario non le annullano e non le ripristinano. Nessun altro comando
    le annulla.
  - Limiti: i comandi in attesa stanno solo in memoria e il riavvio del Core li
    perde, anche il ritorno di una durata (il dispositivo resta nello stato
    temporaneo); due durate sullo stesso canale restano indipendenti, quindi la
    seconda finisce con la prima; con lo stato di prima uguale al comando il
    ritorno rimanda lo stesso comando; un ritardo oltre ~24,8 giorni supera il
    limite di `setTimeout` e parte subito.

Scelte di Claude, confermate da Vito il 27/10:

- un'azione il cui canale ha già il valore atteso (`POWER:ON` su un'uscita
  accesa, `SET:30` su una luminosità a 30) non si manda: con un evento vero a
  ogni messaggio lo stesso comando partirebbe di continuo. Le azioni senza un
  valore atteso (per esempio `MODE:COOL`) partono sempre;
- uno scenario con le azioni in corso non riparte finché non hanno finito;
- le azioni vanno in ordine, una dopo l'altra; un'azione fallita è registrata
  nel log e non ferma le successive.

Agganci:

- **Eventi:** `runScenariosOnDeviceUpdate(prima, dopo)`, chiamata da
  `applyDeviceQueueMessage` (`device/device.message.ts`, code Shelly MQTT, Tuya e
  Solis) e da `watchMatterDevice` (`device/matter/matter.service.ts`) dopo
  l'aggiornamento della cache.
  Per ogni messaggio prima le uscite (`findExitedScenarios`), poi gli ingressi
  (`findTriggeredScenarios`).
- **Azioni:** `scheduleAction(dispositivo, chiave del canale, comando, {timer:
  null, scenario: id})`, che senza ritardo né durata è `act`, come fanno i timer
  da `executeAgendaMinute`; anche i comandi di ripristino e i ritorni delle
  durate hanno lo scenario come causa.
- **Scenari in memoria:** `startScenarioEngine` all'avvio del Core,
  `reloadScenarios` dopo ogni POST, PUT e DELETE (dal controller, come la ricarica
  dell'agenda dei timer). La ricarica ripristina lo stato degli scenari
  disabilitati e scarta quello degli eliminati. Finché il motore non li ha caricati, per esempio se le
  tabelle mancano, i messaggi non lanciano nulla.

## Punti di composizione fuori dal modulo

- `src/index.ts`: import del controller, rotte e avvio del motore.
- `device/device.message.ts` e `device/matter/matter.service.ts`: chiamata di
  `runScenariosOnDeviceUpdate`; `device/device.storical.ts`: export di
  `expectedActionValue`; `device/device.service.ts`: `scheduleAction` usa
  `channelValue` e `scenarioRestoreActions` del motore.
- `timer/timer.scheduler.ts`: export di `nowInHouse`, `hhmmToMinute`,
  `isTimerActiveOn` e `TICK_MARGIN_MILLISECONDS`, usati dal motore per orario,
  giorni e tick; `timer/timer.service.ts`: `weekDaysToWeeks` e `weeksToWeekDays`
  nel mapper e nel motore.
- installer: schemi `database/schema/00000000000044-scenarios.sql`,
  `00000000000045-scenario_triggers.sql` e `00000000000046-scenario_actions.sql`,
  permessi in
  `database/data/10000000000004-populate-permissions.sql`.
