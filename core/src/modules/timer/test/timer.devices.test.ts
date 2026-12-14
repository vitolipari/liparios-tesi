import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test, {after, before} from 'node:test';

// database temporaneo con lo schema dell'installer per timer, slot, azioni e associazioni
const testDirectory = mkdtempSync(path.join(tmpdir(), 'liparios-timer-devices-test-'));
process.env.LIPARIOS_DB = path.join(testDirectory, 'house.db');

const TIMER_SCHEMA = `
CREATE TABLE IF NOT EXISTS timers (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT NOT NULL,
    enabled     INTEGER DEFAULT 1,
    is_holidays INTEGER DEFAULT 0,
    weeks       INTEGER NOT NULL,
    begin       TEXT,
    finish      TEXT,
    exclusions  TEXT,
    note        TEXT,
    payload     TEXT
);
CREATE TABLE IF NOT EXISTS events_timers (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    timer           INTEGER NOT NULL,
    trigger_time    TEXT NOT NULL,
    slot_until      TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS events_timers_actions (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    event_timer     INTEGER NOT NULL,
    payload_in      TEXT,
    payload_out     TEXT
);
CREATE TABLE IF NOT EXISTS device_event_timer_action (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    action          INTEGER NOT NULL,
    device          INTEGER NOT NULL,
    mapping         TEXT
);
CREATE TABLE IF NOT EXISTS devices_types (
    id          TEXT PRIMARY KEY,
    category    TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS devices (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT,
    type        TEXT
);
CREATE TABLE IF NOT EXISTS device_channels (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    device      INTEGER NOT NULL,
    channel_key TEXT NOT NULL,
    kind        TEXT NOT NULL
);
INSERT INTO devices_types (id, category) VALUES ('SWITCH', 'ACTUATOR'), ('TEMPERATURE_HUMIDITY_SENSOR', 'SENSOR'), ('RELAY_CURTAIN', 'ACTUATOR'), ('ROBOT_VACUUM', 'ACTUATOR');
/* luce con un canale di stato, ventola con due, sensore, attuatore senza canali di stato, tapparella tramite relè, robot aspirapolvere */
INSERT INTO devices (id, name, type) VALUES (3, 'luce', 'SWITCH'), (5, 'ventola', 'switch'), (7, 'sensore', 'TEMPERATURE_HUMIDITY_SENSOR'), (8, 'senza canali', 'SWITCH'), (9, 'tapparella', 'relay_curtain'), (10, 'robot', 'robot_vacuum');
INSERT INTO device_channels (device, channel_key, kind) VALUES
    (3, 'output', 'STATE'), (5, 'output_0', 'STATE'), (5, 'output_1', 'STATE'), (5, 'power', 'MEASUREMENT'), (7, 'temperature', 'MEASUREMENT'),
    (9, 'open', 'STATE'), (9, 'close', 'STATE'),
    (10, 'output', 'STATE'), (10, 'cleaning', 'STATE'), (10, 'mode', 'SETTING'), (10, 'status', 'STATE');
INSERT INTO timers (name, weeks) VALUES ('con due slot', 127), ('senza slot', 127);
INSERT INTO events_timers (timer, trigger_time, slot_until) VALUES (1, '0700', '1000'), (1, '1800', '2000');
`;

// associazioni scritte, ordinate, per confrontarle con quelle attese
const ASSOCIATIONS_SQL = `
SELECT et.id AS slot, deta.device, deta.mapping, eta.payload_in, eta.payload_out
FROM device_event_timer_action deta
JOIN events_timers_actions eta ON eta.id = deta.action
JOIN events_timers et ON et.id = eta.event_timer
ORDER BY et.id, deta.device, deta.mapping
`;


before(() => (
	import('../../../services/database')
		.then(database => database.executeScriptToDb(TIMER_SCHEMA))
));

after(() => rmSync(testDirectory, {recursive: true, force: true}));

test('accende e spegne gli attuatori su ogni canale di stato e ogni slot, sostituendo le associazioni precedenti', () => (
	Promise.all([import('../timer.service'), import('../../../services/database')])
		.then(([timers, database]) => Promise.all([timers, database, timers.saveTimerDevices(1, '3, 5,3,x')]))
		.then(([timers, database, ids]) => {
			assert.deepEqual(ids, [3, 5]);
			return Promise.all([timers, database, database.readFromDb(ASSOCIATIONS_SQL)]);
		})
		.then(([timers, database, rows]) => {
			assert.deepEqual(rows.map((r: any) => [r.slot, r.device, r.mapping, r.payload_in, r.payload_out]), [
				[1, 3, 'output', 'POWER:ON;1', 'POWER:OFF;1'],
				[1, 5, 'output_0', 'POWER:ON;1', 'POWER:OFF;1'],
				[1, 5, 'output_1', 'POWER:ON;1', 'POWER:OFF;1'],
				[2, 3, 'output', 'POWER:ON;1', 'POWER:OFF;1'],
				[2, 5, 'output_0', 'POWER:ON;1', 'POWER:OFF;1'],
				[2, 5, 'output_1', 'POWER:ON;1', 'POWER:OFF;1']
			]);
			return Promise.all([timers, database, database.readFromDb('SELECT COUNT(*) AS n FROM events_timers_actions')]);
		})
		// stessa coppia di azioni per tutti: una riga di azioni per slot
		.then(([timers, database, [count]]) => {
			assert.equal(count.n, 2);
			return Promise.all([database, timers.saveTimerDevices(1, '5')]);
		})
		.then(([database]) => Promise.all([database, database.readFromDb(ASSOCIATIONS_SQL)]))
		.then(([database, rows]) => {
			assert.deepEqual(rows.map((r: any) => [r.slot, r.device, r.mapping]), [[1, 5, 'output_0'], [1, 5, 'output_1'], [2, 5, 'output_0'], [2, 5, 'output_1']]);
			return import('../timer.service');
		})
		// elenco vuoto: nessun dispositivo associato
		.then(timers => timers.saveTimerDevices(1, ''))
		.then(() => import('../../../services/database'))
		.then(database => database.readFromDb(ASSOCIATIONS_SQL))
		.then(rows => assert.deepEqual(rows, []))
));

test('rifiuta timer inesistenti, timer senza slot e dispositivi inesistenti', () => (
	import('../timer.service')
		.then(timers => Promise.all([
			assert.rejects(timers.saveTimerDevices(99, '3'), /timer inesistente/),
			assert.rejects(timers.saveTimerDevices(2, '3'), /non ha slot/),
			assert.rejects(timers.saveTimerDevices(0, '3'), /id del timer/),
			assert.rejects(timers.saveTimerDevices(1, '3,42'), /dispositivi inesistenti: 42/)
		]))
		.then(() => undefined)
));

test('scarta i dispositivi non comandabili o senza canali di stato e associa gli altri', () => (
	Promise.all([import('../timer.service'), import('../../../services/database')])
		.then(([timers, database]) => Promise.all([timers, database, timers.saveTimerDevices(1, '3,7,8')]))
		.then(([timers, database, ids]) => {
			assert.deepEqual(ids, [3]);
			return Promise.all([timers, database.readFromDb(ASSOCIATIONS_SQL)]);
		})
		.then(([timers, rows]) => {
			assert.deepEqual(rows.map((r: any) => [r.slot, r.device, r.mapping]), [[1, 3, 'output'], [2, 3, 'output']]);
			return timers.saveTimerDevices(1, '7,8');
		})
		.then((ids: number[]) => assert.deepEqual(ids, []))
));

test('tapparella tramite relè: impulso su open o close solo all\'inizio o alla fine dello slot indicati', () => (
	Promise.all([import('../timer.service'), import('../../../services/database')])
		// 1. apre a inizio slot e chiude a fine slot; la luce resta accesa e spenta come sempre
		.then(([timers, database]) => Promise.all([timers, database, timers.saveTimerDevices(1, '3,9', {openIn: '9', closeOut: '9'})]))
		.then(([timers, database, ids]) => {
			assert.deepEqual(ids, [3, 9]);
			return Promise.all([timers, database, database.readFromDb(ASSOCIATIONS_SQL)]);
		})
		.then(([timers, database, rows]) => {
			assert.deepEqual(rows.map((r: any) => [r.slot, r.device, r.mapping, r.payload_in, r.payload_out]), [
				[1, 3, 'output', 'POWER:ON;1', 'POWER:OFF;1'],
				[1, 9, 'close', null, 'POWER:ON;1'],
				[1, 9, 'open', 'POWER:ON;1', null],
				[2, 3, 'output', 'POWER:ON;1', 'POWER:OFF;1'],
				[2, 9, 'close', null, 'POWER:ON;1'],
				[2, 9, 'open', 'POWER:ON;1', null]
			]);
			// 2. chiude solo a inizio slot
			return Promise.all([timers, database, timers.saveTimerDevices(1, '9', {closeIn: '9'})]);
		})
		.then(([timers, database]) => Promise.all([timers, database, database.readFromDb(ASSOCIATIONS_SQL)]))
		.then(([timers, database, rows]) => {
			assert.deepEqual(rows.map((r: any) => [r.slot, r.device, r.mapping, r.payload_in, r.payload_out]), [
				[1, 9, 'close', 'POWER:ON;1', null],
				[2, 9, 'close', 'POWER:ON;1', null]
			]);
			// 3. apre solo a fine slot
			return Promise.all([timers, database, timers.saveTimerDevices(1, '9', {openOut: '9'})]);
		})
		.then(([timers, database]) => Promise.all([timers, database.readFromDb(ASSOCIATIONS_SQL)]))
		.then(([timers, rows]) => {
			assert.deepEqual(rows.map((r: any) => [r.slot, r.device, r.mapping, r.payload_in, r.payload_out]), [
				[1, 9, 'open', null, 'POWER:ON;1'],
				[2, 9, 'open', null, 'POWER:ON;1']
			]);
			// senza apertura né chiusura la tapparella si scarta, come un dispositivo senza canali
			return timers.saveTimerDevices(1, '3,9');
		})
		.then((ids: number[]) => assert.deepEqual(ids, [3]))
));

test('tapparella tramite relè: rifiuta azioni su altri dispositivi o apertura e chiusura nello stesso momento', () => (
	import('../timer.service')
		.then(timers => Promise.all([
			assert.rejects(timers.saveTimerDevices(1, '3,9', {openIn: '3'}), /non sono tapparelle tramite relè del timer: 3/),
			assert.rejects(timers.saveTimerDevices(1, '3', {closeOut: '9'}), /non sono tapparelle tramite relè del timer: 9/),
			assert.rejects(timers.saveTimerDevices(1, '9', {openIn: '9', closeIn: '9'}), /aprire e chiudere nello stesso momento: 9/),
			assert.rejects(timers.saveTimerDevices(1, '9', {openOut: '9', closeOut: '9'}), /aprire e chiudere nello stesso momento: 9/)
		]))
		.then(() => undefined)
));

test('robot aspirapolvere: avvio della pulizia all\'inizio dello slot e ritorno alla base alla fine, senza accensione', () => (
	Promise.all([import('../timer.service'), import('../../../services/database')])
		.then(([timers, database]) => Promise.all([database, timers.saveTimerDevices(1, '3,10')]))
		.then(([database, ids]) => {
			assert.deepEqual(ids, [3, 10]);
			return database.readFromDb(ASSOCIATIONS_SQL);
		})
		.then((rows: any[]) => {
			assert.deepEqual(rows.map((r: any) => [r.slot, r.device, r.mapping, r.payload_in, r.payload_out]), [
				[1, 3, 'output', 'POWER:ON;1', 'POWER:OFF;1'],
				[1, 10, 'cleaning', 'SET:true;1', null],
				[1, 10, 'mode', null, 'SET:chargego;1'],
				[2, 3, 'output', 'POWER:ON;1', 'POWER:OFF;1'],
				[2, 10, 'cleaning', 'SET:true;1', null],
				[2, 10, 'mode', null, 'SET:chargego;1']
			]);
		})
		.catch((e: any) => {
			console.log('errore nel test del timer sul robot aspirapolvere');
			console.log(e);
			return Promise.reject(e);
		})
));

test('codifica e decodifica dei giorni della settimana con indice 0 = lunedì', () => (
	import('../timer.service')
		.then(timers => {
			const mondayAndSunday = [true, false, false, false, false, false, true];
			assert.equal(timers.weekDaysToWeeks(mondayAndSunday), 65);
			assert.deepEqual(timers.weeksToWeekDays(65), mondayAndSunday);
			assert.deepEqual(timers.weeksToWeekDays(1), [true, false, false, false, false, false, false]);
			assert.deepEqual(timers.weeksToWeekDays(timers.weekDaysToWeeks([false, true, true, false, true, false, false])), [false, true, true, false, true, false, false]);
		})
));

test('le esclusioni contengono solo le date scelte, senza festivi', () => (
	import('../timer.service')
		.then(timers => {
			assert.equal(timers.avoidDatesToExclusions([]), '');
			assert.equal(timers.avoidDatesToExclusions(['2026-12-24', '2026-12-31', '2026-12-24']), '20261224,20261231');
			assert.equal(timers.avoidDatesToExclusions(['non è una data']), null);
			assert.deepEqual(timers.exclusionsToAvoidDates('20261224,20261231'), ['2026-12-24', '2026-12-31']);
			assert.deepEqual(timers.exclusionsToAvoidDates(''), []);
			assert.deepEqual(timers.exclusionsToAvoidDates(null), []);
		})
));

test('slot dai minuti della giornata: fine al primo minuto spento, 2400 a mezzanotte', () => (
	import('../timer.service')
		.then(timers => {
			// minuti attivi negli intervalli [inizio, fine)
			const minutes = (ranges: number[][]): boolean[] => (
				Array.from({length: 1440}, (_, minute: number) => ranges.some(([start, stop]) => minute >= start && minute < stop))
			);
			assert.deepEqual(timers.dayMinutesToSlots(minutes([])), []);
			assert.deepEqual(timers.dayMinutesToSlots(minutes([[420, 600], [1080, 1200]])), [
				{trigger_time: '0700', slot_until: '1000'},
				{trigger_time: '1800', slot_until: '2000'}
			]);
			// a cavallo della mezzanotte: due slot, 0000-0600 e 2200-2400
			const overnight = timers.dayMinutesToSlots(minutes([[0, 360], [1320, 1440]]));
			assert.deepEqual(overnight, [
				{trigger_time: '0000', slot_until: '0600'},
				{trigger_time: '2200', slot_until: '2400'}
			]);
			assert.equal(timers.isMidnightContinuous(overnight), true);
			// slot di un solo minuto alle 23:59, prima andava perso
			assert.deepEqual(timers.dayMinutesToSlots(minutes([[1439, 1440]])), [{trigger_time: '2359', slot_until: '2400'}]);
			// tutto il giorno: uno slot continuo con se stesso
			assert.deepEqual(timers.dayMinutesToSlots(minutes([[0, 1440]])), [{trigger_time: '0000', slot_until: '2400'}]);
			assert.equal(timers.isMidnightContinuous([{trigger_time: '0700', slot_until: '2400'}]), false);
		})
));

test('salva un nuovo timer con i suoi slot, disabilitato', () => (
	Promise.all([import('../timer.service'), import('../../../services/database')])
		.then(([timers, database]) => Promise.all([
			database,
			timers.saveNewTimer({
				id: 0,
				name: 'prova',
				dayMinutes: Array.from({length: 1440}, (_, minute: number) => minute >= 420 && minute < 425),
				dayMinutesPack: 'AAAA',
				start: '01/01',
				end: '31/12',
				dateFormat: 'DD/MM',
				weekDays: [true, true, true, true, true, true, true],
				avoidDate: [],
				isHolidays: true,
				enabled: false
			})
		]))
		.then(([database, slots]) => {
			assert.deepEqual(slots.map((slot: any) => [slot.trigger_time, slot.slot_until]), [['0700', '0705']]);
			return database.readFromDb("SELECT weeks, begin, finish, exclusions, is_holidays, enabled FROM timers WHERE name = 'prova'");
		})
		.then(([saved]) => assert.deepEqual(saved, {weeks: 127, begin: '01/01', finish: '31/12', exclusions: '', is_holidays: 1, enabled: 0}))
));

test('la modifica del timer sostituisce gli slot e riapplica i dispositivi associati', () => (
	import('../timer.service')
		.then(timers => Promise.all([timers, timers.saveTimerDevices(1, '3')]))
		.then(([timers]) => timers.updateTimer(1, {
			id: 1,
			name: 'modificato',
			dayMinutes: Array.from({length: 1440}, (_, minute: number) => minute >= 540 && minute < 570),
			dayMinutesPack: 'BBBB',
			start: '01/03',
			end: '30/09',
			dateFormat: 'DD/MM',
			weekDays: [true, false, false, false, false, false, true],
			avoidDate: ['2026-08-15'],
			isHolidays: false,
			enabled: true
		}))
		.then((slots) => {
			assert.deepEqual(slots.map((slot: any) => [slot.timer, slot.trigger_time, slot.slot_until]), [[1, '0900', '0930']]);
			return import('../../../services/database');
		})
		.then(database => Promise.all([
			database.readFromDb('SELECT name, weeks, begin, finish, exclusions, is_holidays, payload FROM timers WHERE id = 1'),
			database.readFromDb('SELECT trigger_time, slot_until FROM events_timers WHERE timer = 1'),
			database.readFromDb(`
				SELECT et.trigger_time, deta.device, deta.mapping, eta.payload_in, eta.payload_out
				FROM device_event_timer_action deta
				JOIN events_timers_actions eta ON eta.id = deta.action
				JOIN events_timers et ON et.id = eta.event_timer
				ORDER BY deta.device
			`)
		]))
		.then(([[saved], slots, associations]) => {
			assert.deepEqual(saved, {name: 'modificato', weeks: 65, begin: '01/03', finish: '30/09', exclusions: '20260815', is_holidays: 0, payload: 'BBBB'});
			assert.deepEqual(slots, [{trigger_time: '0900', slot_until: '0930'}]);
			assert.deepEqual(associations, [
				{trigger_time: '0900', device: 3, mapping: 'output', payload_in: 'POWER:ON;1', payload_out: 'POWER:OFF;1'}
			]);
		})
));

test('rifiuta la modifica di timer inesistenti o che perderebbero i dispositivi', () => (
	import('../timer.service')
		.then(timers => {
			const noMinutes = {
				id: 0, name: 'vuoto', dayMinutes: Array(1440).fill(false), start: '01/01', end: '31/12',
				dateFormat: 'DD/MM', weekDays: Array(7).fill(true), avoidDate: [], isHolidays: false, enabled: true
			};
			return Promise.all([
				assert.rejects(timers.updateTimer(99, noMinutes), /inesistente/),
				assert.rejects(timers.updateTimer(0, noMinutes), /id del timer da modificare/),
				assert.rejects(timers.updateTimer(1, noMinutes), /non ha slot ma ha dispositivi/),
				assert.rejects(timers.updateTimer(1, {...noMinutes, avoidDate: ['non è una data']}), /date escluse/)
			]);
		})
		.then(() => undefined)
));

// eseguito per ultimo: cancella il timer 1 usato dagli altri test
test('la cancellazione dei timer toglie anche azioni e associazioni dei loro slot', () => (
	import('../timer.service')
		.then(timers => Promise.all([timers, timers.saveTimerDevices(1, '3')]))
		.then(([timers]) => timers.deleteTimers('1'))
		.then(() => import('../../../services/database'))
		.then(database => database.readFromDb(
			'SELECT (SELECT COUNT(*) FROM device_event_timer_action) AS devices, (SELECT COUNT(*) FROM events_timers_actions) AS actions, (SELECT COUNT(*) FROM events_timers WHERE timer = 1) AS slots'
		))
		.then(([counts]) => assert.deepEqual(counts, {devices: 0, actions: 0, slots: 0}))
));
