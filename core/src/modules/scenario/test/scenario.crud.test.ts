import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test, {after, before} from 'node:test';
import {ENSURE_DEVICE_PERSISTENCE_SQL} from '../../device/device.sql';
import type {ScenarioDTOType, ScenarioSearchParamsRequestType, ScenarioType} from '../scenario.models';

// services/database apre il database già all'import: percorso temporaneo prima di caricare i service
const testDirectory = mkdtempSync(path.join(tmpdir(), 'liparios-scenarios-test-'));
process.env.LIPARIOS_DB = path.join(testDirectory, 'house.db');

// tabelle logiche dell'installer lette dalla ricerca dei dispositivi e dal catalogo; la persistenza dei dispositivi
// (device_hardware, device_hardware_bindings, device_channels, ...) arriva da ensure-device-persistence.sql
const DEVICES_SCHEMA = `
CREATE TABLE IF NOT EXISTS category_devices (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    description TEXT
);

CREATE TABLE IF NOT EXISTS devices_types (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    category    TEXT NOT NULL,
    description TEXT
);

CREATE TABLE IF NOT EXISTS devices_usages (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    description TEXT
);

CREATE TABLE IF NOT EXISTS devices_catalog_icons (
    name        TEXT PRIMARY KEY,
    label       TEXT,
    svg         TEXT,
    emoj        TEXT,
    img         TEXT
);

CREATE TABLE IF NOT EXISTS zones (
    id          INTEGER PRIMARY KEY,
    name        TEXT NOT NULL,
    device_list TEXT,
    on_map      TEXT,
    picture     TEXT
);

CREATE TABLE IF NOT EXISTS devices (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT,
    address     TEXT,
    family      TEXT,
    family_id   TEXT,
    matter_id   TEXT,
    place       TEXT,
    description TEXT,
    type        TEXT,
    usage       TEXT,
    mac         TEXT,
    on_map      TEXT
);
`;

// scenari con lo schema dell'installer
const SCENARIOS_SCHEMA = `
CREATE TABLE IF NOT EXISTS scenarios (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT NOT NULL,
    enabled     INTEGER DEFAULT 1,
    description TEXT,
    is_immediate INTEGER DEFAULT 0,
    weeks       INTEGER DEFAULT 127,
    is_holidays INTEGER DEFAULT 1,
    begin_time  TEXT DEFAULT '00:00',
    end_time    TEXT DEFAULT '24:00'
);

CREATE TABLE IF NOT EXISTS scenario_triggers (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    scenario            INTEGER NOT NULL,
    channel             INTEGER NOT NULL,
    event_value_from    TEXT,
    event_value_to      TEXT,
    event_value_at      TEXT,
    FOREIGN KEY(scenario) REFERENCES scenarios(id) ON DELETE CASCADE,
    FOREIGN KEY(channel) REFERENCES device_channels(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS scenario_actions (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    scenario            INTEGER NOT NULL,
    channel             INTEGER NOT NULL,
    action              TEXT NOT NULL,
    FOREIGN KEY(scenario) REFERENCES scenarios(id) ON DELETE CASCADE,
    FOREIGN KEY(channel) REFERENCES device_channels(id) ON DELETE CASCADE
);
`;

// dispositivo 1: dimmer Shelly con uscita e luminosità, che ricevono comandi; dispositivo 2: sensore Tuya di
// temperatura e umidità, con canali di sola lettura
const DATA = `
INSERT INTO category_devices(id, name) VALUES ('ACTUATOR', 'Attuatore'), ('SENSOR', 'Sensore');
INSERT INTO devices_types(id, name, category) VALUES
    ('DIMMER', 'Dimmer', 'ACTUATOR'),
    ('TEMPERATURE_HUMIDITY_SENSOR', 'Sensore di temperatura e umidità', 'SENSOR');
INSERT INTO devices_usages(id, name) VALUES ('LAMP', 'Lampada');
INSERT INTO devices(id, name, family, type, usage) VALUES
    (1, 'Luce ingresso', 'shelly', 'DIMMER', 'LAMP'),
    (2, 'Sensore soggiorno', 'tuya', 'TEMPERATURE_HUMIDITY_SENSOR', NULL);
INSERT INTO device_hardware(id, family, integration, external_id) VALUES
    (1, 'shelly', 'shelly', 'shelly-ingresso'),
    (2, 'tuya', 'tuya', 'tuya-soggiorno');
INSERT INTO device_hardware_bindings(device, hardware, component) VALUES (1, 1, 'light:0'), (2, 2, NULL);
INSERT INTO device_channels(id, device, position, channel_key, kind, value_type, writable) VALUES
    (1, 1, 0, 'output', 'STATE', 'BOOLEAN', 1),
    (2, 2, 0, 'temperature', 'MEASUREMENT', 'NUMBER', 0),
    (3, 2, 1, 'humidity', 'MEASUREMENT', 'NUMBER', 0),
    (4, 1, 1, 'brightness', 'SETTING', 'NUMBER', 1);
`;

// nessun filtro e nessun limite di pagina
const ALL: ScenarioSearchParamsRequestType = {};

// scenario come lo manda la PWA: dispositivo e chiave del canale, valori degli eventi e valore dell'azione, da cui
// il Core ricava il comando TIPO:VALORE. Un oggetto nuovo a ogni uso: la traduzione modifica i valori booleani
const arrival = (): ScenarioDTOType => ({
	id: 0,
	name: 'Arrivo a casa',
	description: 'luce accesa al rientro',
	enabled: true,
	isImmediate: false,
	// dal lunedì al venerdì, festivi esclusi, dalle 7:00 alle 9:30
	isHolidays: false,
	weekDays: [true, true, true, true, true, false, false],
	beginTime: '07:00',
	endTime: '09:30',
	triggers: [
		{device: 1, channel: 'output', valueAt: true, valueBy: null, valueUpTo: null},
		{device: 2, channel: 'temperature', valueAt: '', valueBy: 20, valueUpTo: 25}
	],
	actions: [
		{device: 1, channel: 'output', value: true, delay: 30, duration: 60},
		{device: 1, channel: 'brightness', value: 50}
	]
});

// scenario letto dalla ricerca, con i dispositivi di eventi e azioni ridotti all'id
const view = (scenario: ScenarioType) => ({
	id: scenario.id,
	name: scenario.name,
	description: scenario.description,
	enabled: scenario.enabled,
	isImmediate: scenario.isImmediate,
	isHolidays: scenario.isHolidays,
	weekDays: scenario.weekDays,
	beginTime: scenario.beginTime,
	endTime: scenario.endTime,
	triggers: scenario.triggers.map(trigger => ({
		id: trigger.id,
		device: trigger.device ? Number(trigger.device.id) : null,
		channel: trigger.channel,
		eventValueFrom: trigger.eventValueFrom,
		eventValueUpTo: trigger.eventValueUpTo,
		eventValueAt: trigger.eventValueAt,
		valueType: trigger.valueType
	})),
	actions: scenario.actions.map(action => ({
		id: action.id,
		device: action.device ? Number(action.device.id) : null,
		channel: action.channel,
		action: action.action
	}))
});

const loadDatabase = () => import('../../../services/database');
const loadService = () => import('../scenario.service');

// i test dei rifiuti partono senza scenari, anche se un test precedente ne ha lasciati
const emptyScenarios = () => (
	loadDatabase()
		.then(database => database.executeScriptToDb('DELETE FROM scenario_triggers; DELETE FROM scenario_actions; DELETE FROM scenarios;'))
);

before(() => (
	loadDatabase()
		.then(database => Promise.all([database, database.executeScriptToDb(DEVICES_SCHEMA)]))
		.then(([database]) => Promise.all([database, database.executeScriptToDb(readFileSync(path.resolve(ENSURE_DEVICE_PERSISTENCE_SQL), 'utf8'))]))
		.then(([database]) => Promise.all([database, database.executeScriptToDb(SCENARIOS_SCHEMA)]))
		.then(([database]) => database.executeScriptToDb(DATA))
));

after(() => rmSync(testDirectory, {recursive: true, force: true}));

test('crea, cerca, modifica ed elimina gli scenari', () => (
	loadService()
		// in sequenza: in parallelo l'ordine degli INSERT, e quindi degli id, non è garantito
		.then(scenarios => Promise.all([scenarios, scenarios.createScenario(arrival())]))
		.then(([scenarios, ids]) => {
			// prima l'id dello scenario, poi quelli delle righe di eventi e azioni
			assert.equal(ids[0], 1);
			return Promise.all([scenarios, scenarios.getScenarios({id: 1})]);
		})
		.then(([scenarios, saved]) => {
			assert.deepEqual(saved.map(view), [{
				id: 1,
				name: 'Arrivo a casa',
				description: 'luce accesa al rientro',
				enabled: true,
				isImmediate: false,
				isHolidays: false,
				weekDays: [true, true, true, true, true, false, false],
				beginTime: '07:00',
				endTime: '09:30',
				// id del canale ricavato dal Core; il valore vuoto diventa null, il booleano '1'
				triggers: [
					{id: 1, device: 1, channel: {id: 1, name: 'output'}, eventValueFrom: null, eventValueUpTo: null, eventValueAt: '1', valueType: 'BOOLEAN'},
					{id: 2, device: 2, channel: {id: 2, name: 'temperature'}, eventValueFrom: '20', eventValueUpTo: '25', eventValueAt: null, valueType: 'NUMBER'}
				],
				// comandi TIPO:VALORE ricavati dal tipo del canale, con ritardo e durata, nell'ordine di arrivo
				actions: [
					{id: 1, device: 1, channel: {id: 1, name: 'output'}, action: 'POWER:ON;delay=30;duration=60'},
					{id: 2, device: 1, channel: {id: 4, name: 'brightness'}, action: 'SET:50'}
				]
			}]);
			return Promise.all([
				scenarios,
				scenarios.createScenario({...arrival(), name: 'Buonanotte', description: '', enabled: false, isImmediate: true, triggers: [], actions: []})
			]);
		})
		.then(([scenarios, ids]) => {
			assert.equal(ids[0], 2);
			return Promise.all([
				scenarios,
				scenarios.getScenarios(ALL),
				scenarios.getScenarios({...ALL, enabled: 1}),
				scenarios.getScenarios({...ALL, filter_by_id_range: [2, 2]})
			]);
		})
		.then(([scenarios, all, enabled, second]) => {
			assert.deepEqual(all.map(s => s.name), ['Arrivo a casa', 'Buonanotte']);
			assert.deepEqual(enabled.map(s => s.id), [1]);
			// scenario senza eventi e senza azioni
			assert.deepEqual(second.map(view), [{
				id: 2,
				name: 'Buonanotte',
				description: '',
				enabled: false,
				isImmediate: true,
				isHolidays: false,
				weekDays: [true, true, true, true, true, false, false],
				beginTime: '07:00',
				endTime: '09:30',
				triggers: [],
				actions: []
			}]);
			// l'id del body non conta; eventi e azioni sono sostituiti da quelli arrivati
			return Promise.all([
				scenarios,
				scenarios.editScenario(1, {
					...arrival(),
					id: 99,
					name: 'Rientro',
					triggers: [{device: 2, channel: 'humidity', valueAt: null, valueBy: null, valueUpTo: 60}],
					actions: [{device: 1, channel: 'output', value: false}]
				})
			]);
		})
		.then(([scenarios]) => Promise.all([scenarios, scenarios.getScenarios({id: 1})]))
		.then(([scenarios, edited]) => {
			assert.deepEqual(edited.map(s => [s.id, s.name]), [[1, 'Rientro']]);
			// righe nuove: gli id di eventi e azioni non vengono riusati
			assert.deepEqual(edited.map(view)[0].triggers, [
				{id: 3, device: 2, channel: {id: 3, name: 'humidity'}, eventValueFrom: null, eventValueUpTo: '60', eventValueAt: null, valueType: 'NUMBER'}
			]);
			assert.deepEqual(edited.map(view)[0].actions, [
				{id: 3, device: 1, channel: {id: 1, name: 'output'}, action: 'POWER:OFF'}
			]);
			return Promise.all([scenarios, scenarios.deleteScenarios('1,2,2,x')]);
		})
		.then(([scenarios, deleted]) => {
			assert.equal(deleted, 2);
			return Promise.all([
				scenarios.getScenarios(ALL),
				loadDatabase()
					.then(database => database.readFromDb(
						'SELECT (SELECT COUNT(*) FROM scenario_triggers) AS triggers, (SELECT COUNT(*) FROM scenario_actions) AS actions'
					))
			]);
		})
		.then(([all, counts]) => {
			assert.deepEqual(all, []);
			// eventi e azioni eliminati con gli scenari
			assert.deepEqual(counts, [{triggers: 0, actions: 0}]);
		})
));

test('rifiuta scenari senza nome, con canali o dispositivi inesistenti, o da modificare inesistenti, senza salvarne una parte', () => (
	emptyScenarios()
		.then(() => loadService())
		.then(scenarios => Promise.all([
			assert.rejects(scenarios.createScenario({...arrival(), name: '  '}), /nome dello scenario/),
			// canale che il dispositivo 1 non ha
			assert.rejects(scenarios.createScenario({
				...arrival(),
				triggers: [{device: 1, channel: 'power', valueAt: '10', valueBy: null, valueUpTo: null}]
			})),
			// dispositivo inesistente
			assert.rejects(scenarios.createScenario({
				...arrival(),
				triggers: [{device: 9, channel: 'output', valueAt: true, valueBy: null, valueUpTo: null}]
			})),
			assert.rejects(scenarios.editScenario(99, arrival()), /scenario inesistente/),
			assert.rejects(scenarios.editScenario(0, arrival()), /id dello scenario non valido/)
		]))
		.then(() => loadService())
		// nessuno scenario salvato dai tentativi rifiutati, nemmeno in parte: scenario, eventi e azioni in un'unica
		// transazione
		.then(scenarios => scenarios.getScenarios(ALL))
		.then(all => assert.deepEqual(all.map(s => s.name), []))
));

test('rifiuta azioni su canali inesistenti, che non ricevono comandi o senza valore, senza salvarne una parte', () => (
	emptyScenarios()
		.then(() => loadService())
		.then(scenarios => Promise.all([
			// canale che il dispositivo 1 non ha
			assert.rejects(scenarios.createScenario({...arrival(), actions: [{device: 1, channel: 'power', value: true}]})),
			// temperatura: canale di sola lettura, che non riceve comandi
			assert.rejects(scenarios.createScenario({...arrival(), actions: [{device: 2, channel: 'temperature', value: 21}]})),
			// luminosità senza valore: nessun comando TIPO:VALORE
			assert.rejects(scenarios.createScenario({...arrival(), actions: [{device: 1, channel: 'brightness', value: null}]}))
		]))
		.then(() => loadService())
		.then(scenarios => scenarios.getScenarios(ALL))
		.then(all => assert.deepEqual(all.map(s => s.name), []))
));
