import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test, {after} from 'node:test';

// il motore importa il modulo database, che apre il file all'import: database temporaneo vuoto
const testDirectory = mkdtempSync(path.join(tmpdir(), 'liparios-scenario-engine-test-'));
process.env.LIPARIOS_DB = path.join(testDirectory, 'house.db');

after(() => rmSync(testDirectory, {recursive: true, force: true}));

// dispositivo ridotto ai campi che il motore legge
const device = (id: number, channel: string[], status: any[], lastTime: any[]): any => ({id, name: 'dispositivo '+ id, channel, status, lastTime});

// evento con i soli valori indicati, su un canale NUMBER se non è indicato valueType; il dispositivo è il DeviceType
// del caricamento degli scenari, con uno stato vecchio (null): il motore deve leggere il valore dalla cache
const trigger = (deviceID: number, name: string, values: any) => ({
	id: 0,
	device: device(deviceID, [name], [null], [0]),
	channel: {id: 0, name},
	eventValueFrom: null,
	eventValueUpTo: null,
	eventValueAt: null,
	unit: '',
	valueType: 'NUMBER',
	...values
});

const scenario = (values: any): any => ({
	id: 1,
	name: 'Caldo in soggiorno',
	description: '',
	enabled: true,
	isImmediate: false,
	// tutti i giorni, festivi compresi, tutto il giorno: i default dello schema
	isHolidays: true,
	weekDays: [true, true, true, true, true, true, true],
	beginTime: '00:00',
	endTime: '24:00',
	triggers: [],
	actions: [],
	...values
});

test('orario e giorni: da beginTime compreso a endTime escluso, giorni della settimana e festivi come nei timer', () => (
	import('../scenario.engine')
		.then(engine => {
			let inTime = (values: any, date: string, minute: number) => engine.isScenarioInTime(scenario(values), {date, minute});
			let afternoon = {beginTime: '14:00', endTime: '18:30'};
			let workDays = {weekDays: [true, true, true, true, true, false, false]};
			
			// giovedì 19/11/2026 dalle 14:00 alle 18:30: le 14:00 comprese, le 18:30 escluse
			assert.equal(inTime(afternoon, '2026-11-19', 13 * 60 + 59), false);
			assert.equal(inTime(afternoon, '2026-11-19', 14 * 60), true);
			assert.equal(inTime(afternoon, '2026-11-19', 18 * 60 + 29), true);
			assert.equal(inTime(afternoon, '2026-11-19', 18 * 60 + 30), false);
			
			// tutto il giorno: '24:00' comprende le 23:59
			assert.equal(inTime({}, '2026-11-19', 0), true);
			assert.equal(inTime({}, '2026-11-19', 23 * 60 + 59), true);

			// ora a una cifra scritta nella PWA (scenario 1 di produzione, 23/11): '6:00' vale le 06:00, non 60 ore
			assert.equal(inTime({beginTime: '00:00', endTime: '6:00'}, '2026-11-23', 5 * 60 + 59), true);
			assert.equal(inTime({beginTime: '00:00', endTime: '6:00'}, '2026-11-23', 6 * 60), false);
			assert.equal(inTime({beginTime: '00:00', endTime: '6:00'}, '2026-11-23', 18 * 60 + 32), false);
			assert.equal(inTime({beginTime: '7:30', endTime: '24:00'}, '2026-11-23', 7 * 60 + 29), false);
			assert.equal(inTime({beginTime: '7:30', endTime: '24:00'}, '2026-11-23', 7 * 60 + 30), true);
			
			// dal lunedì al venerdì: giovedì 19/11 sì, domenica 22/11 no
			assert.equal(inTime(workDays, '2026-11-19', 600), true);
			assert.equal(inTime(workDays, '2026-11-22', 600), false);
			
			// festivi: venerdì 25/12/2026 solo con isHolidays
			assert.equal(inTime({isHolidays: true}, '2026-12-25', 600), true);
			assert.equal(inTime({isHolidays: false}, '2026-12-25', 600), false);
			assert.equal(inTime({isHolidays: false}, '2026-11-19', 600), true);
		})
));

test('eventi: soglie e intervallo con estremi esclusi, valore esatto convertito nel tipo del canale', () => (
	import('../scenario.engine')
		.then(engine => {
			let isTrue = engine.isScenarioTriggerSatisfied;
			
			// solo from: sopra la soglia
			assert.equal(isTrue(trigger(1, 't', {eventValueFrom: '25'}), 26), true);
			assert.equal(isTrue(trigger(1, 't', {eventValueFrom: '25'}), 25), false);
			// solo upTo: sotto la soglia
			assert.equal(isTrue(trigger(1, 't', {eventValueUpTo: '18'}), 17.5), true);
			assert.equal(isTrue(trigger(1, 't', {eventValueUpTo: '18'}), 18), false);
			// tutti e due: dentro l'intervallo
			assert.equal(isTrue(trigger(1, 't', {eventValueFrom: '20', eventValueUpTo: '25'}), 22.5), true);
			assert.equal(isTrue(trigger(1, 't', {eventValueFrom: '20', eventValueUpTo: '25'}), 20), false);
			assert.equal(isTrue(trigger(1, 't', {eventValueFrom: '20', eventValueUpTo: '25'}), 25), false);
			// valore del canale in testo convertito; soglia o valore che non sono numeri non fanno scattare
			assert.equal(isTrue(trigger(1, 't', {eventValueFrom: '25'}), '26'), true);
			assert.equal(isTrue(trigger(1, 't', {eventValueFrom: 'caldo'}), 26), false);
			assert.equal(isTrue(trigger(1, 't', {eventValueFrom: '25'}), true), false);
			
			// at: valore esatto
			assert.equal(isTrue(trigger(1, 'o', {valueType: 'BOOLEAN', eventValueAt: 'true'}), true), true);
			assert.equal(isTrue(trigger(1, 'o', {valueType: 'BOOLEAN', eventValueAt: 'true'}), false), false);
			assert.equal(isTrue(trigger(1, 'o', {valueType: 'BOOLEAN', eventValueAt: '0'}), false), true);
			assert.equal(isTrue(trigger(1, 'o', {valueType: 'BOOLEAN', eventValueAt: 'acceso'}), false), false);
			assert.equal(isTrue(trigger(1, 't', {eventValueAt: '21.50'}), 21.5), true);
			assert.equal(isTrue(trigger(1, 't', {eventValueAt: '0'}), 0), true);
			assert.equal(isTrue(trigger(1, 'm', {valueType: 'STRING', eventValueAt: 'auto'}), 'auto'), true);
			assert.equal(isTrue(trigger(1, 'm', {valueType: 'STRING', eventValueAt: 'auto'}), 'cool'), false);

			// senza valori: vero a ogni messaggio, ma non senza un valore del canale
			assert.equal(isTrue(trigger(1, 't', {}), 12), true);
			assert.equal(isTrue(trigger(1, 't', {}), null), false);
		})
));

test('eventi: con soglie e valore esatto insieme valgono le soglie; una soglia a 0 conta come le altre', () => (
	import('../scenario.engine')
		.then(engine => {
			let isTrue = engine.isScenarioTriggerSatisfied;

			assert.equal(isTrue(trigger(1, 't', {eventValueAt: '5', eventValueFrom: '7'}), 8), true);
			assert.equal(isTrue(trigger(1, 't', {eventValueAt: '5', eventValueFrom: '7'}), 5), false);
			assert.equal(isTrue(trigger(1, 't', {eventValueAt: '0', eventValueFrom: '20', eventValueUpTo: '25'}), 22), true);
			assert.equal(isTrue(trigger(1, 't', {eventValueFrom: '0'}), 0.5), true);
			assert.equal(isTrue(trigger(1, 't', {eventValueFrom: '0'}), -1), false);
		})
));

test('eventi sui canali BOOLEAN: confronto booleano, il canale non valorizzato vale falso, le soglie non contano', () => (
	import('../scenario.engine')
		.then(engine => {
			let isTrue = engine.isScenarioTriggerSatisfied;

			// at 1 e 0 dalla PWA (ingresso dello Shelly i4)
			assert.equal(isTrue(trigger(1, 'i', {valueType: 'BOOLEAN', eventValueAt: '1'}), true), true);
			assert.equal(isTrue(trigger(1, 'i', {valueType: 'BOOLEAN', eventValueAt: '1'}), false), false);
			assert.equal(isTrue(trigger(1, 'i', {valueType: 'BOOLEAN', eventValueAt: '0'}), false), true);
			assert.equal(isTrue(trigger(1, 'i', {valueType: 'BOOLEAN', eventValueAt: '0'}), true), false);

			// canale non valorizzato (ingresso configurato come pulsante): falso
			assert.equal(isTrue(trigger(1, 'i', {valueType: 'BOOLEAN', eventValueAt: '0'}), null), true);
			assert.equal(isTrue(trigger(1, 'i', {valueType: 'BOOLEAN', eventValueAt: '1'}), null), false);

			// valori in testo: off, false e testo vuoto falsi, ogni altro valore vero
			assert.equal(isTrue(trigger(1, 'i', {valueType: 'BOOLEAN', eventValueAt: 'true'}), 'on'), true);
			assert.equal(isTrue(trigger(1, 'i', {valueType: 'BOOLEAN', eventValueAt: 'false'}), 'off'), true);
			assert.equal(isTrue(trigger(1, 'i', {valueType: 'BOOLEAN', eventValueAt: '1'}), ''), false);

			// soglie ignorate; senza at vero a ogni messaggio, anche con il canale non valorizzato
			assert.equal(isTrue(trigger(1, 'i', {valueType: 'BOOLEAN', eventValueAt: '1', eventValueFrom: '0', eventValueUpTo: '0'}), true), true);
			assert.equal(isTrue(trigger(1, 'i', {valueType: 'BOOLEAN'}), null), true);

			// canale di testo senza unità: non è un booleano
			assert.equal(isTrue(trigger(1, 'm', {valueType: 'STRING', unit: null, eventValueAt: 'cool'}), 'heat'), false);
		})
));

test('scenari: scattano al messaggio sul canale di un evento se tutti gli eventi sono veri', () => (
	Promise.all([
		import('../scenario.engine'),
		import('../../device/device.cache')
	])
		.then(([engine, cache]) => {
			
			// luce accesa in cache; il sensore passa da 24 a 26 gradi (lastTime della temperatura cambiato)
			cache.refreshDeviceInCache(device(1, ['output'], [true], [100]));
			let previous = device(2, ['temperature', 'humidity'], [24, 50], [100, 100]);
			let hotter = device(2, ['temperature', 'humidity'], [26, 50], [200, 100]);
			cache.refreshDeviceInCache(hotter);
			
			let hot = scenario({
				triggers: [
					trigger(2, 'temperature', {eventValueFrom: '25'}),
					trigger(1, 'output', {valueType: 'BOOLEAN', eventValueAt: 'true'})
				]
			});
			
			assert.deepEqual(engine.findTriggeredScenarios([hot], previous, hotter).map((s: any) => s.id), [1]);
			// disabilitato o immediato: non scatta con gli eventi
			assert.deepEqual(engine.findTriggeredScenarios([{...hot, enabled: false}], previous, hotter), []);
			assert.deepEqual(engine.findTriggeredScenarios([{...hot, isImmediate: true}], previous, hotter), []);
			// il messaggio aggiorna solo l'umidità: nessun evento sul canale aggiornato
			let wetter = device(2, ['temperature', 'humidity'], [26, 60], [200, 300]);
			assert.deepEqual(engine.findTriggeredScenarios([hot], hotter, wetter), []);
			
			// luce spenta: l'altro evento non è vero
			cache.refreshDeviceInCache(device(1, ['output'], [false], [300]));
			assert.deepEqual(engine.findTriggeredScenarios([hot], previous, hotter), []);
		})
));

test('azioni: si salta quella il cui canale ha già il valore atteso; quelle con ritardo o durata restano fuori', () => (
	Promise.all([
		import('../scenario.engine'),
		import('../../device/device.cache')
	])
		.then(([engine, cache]) => {
			
			cache.refreshDeviceInCache(device(3, ['output', 'brightness'], [true, 30], [100, 100]));
			
			// DeviceType del caricamento degli scenari, con uno stato vecchio: vale quello della cache
			let loaded = device(3, ['output', 'brightness'], [false, 0], [0, 0]);
			
			let actions = engine.pendingScenarioActions(scenario({
				actions: [
					{id: 1, device: loaded, channel: {id: 0, name: 'output'}, action: 'POWER:ON', unit: ''},
					{id: 2, device: loaded, channel: {id: 0, name: 'brightness'}, action: 'SET:50', unit: ''},
					{id: 3, device: loaded, channel: {id: 0, name: 'brightness'}, action: 'SET:30', unit: ''},
					{id: 4, device: loaded, channel: {id: 0, name: 'output'}, action: 'MODE:COOL', unit: ''},
					// partono solo all'ingresso, in runScenarioActions
					{id: 5, device: loaded, channel: {id: 0, name: 'output'}, action: 'POWER:OFF;delay=60', unit: ''},
					{id: 6, device: loaded, channel: {id: 0, name: 'brightness'}, action: 'SET:80;duration=30', unit: ''}
				]
			}));
			
			assert.deepEqual(actions.map((a: any) => a.action), ['SET:50', 'MODE:COOL']);

			// dimmer spento con la luminosità già a 30: SET:30 serve per accenderlo; SET:0 resta come prima
			cache.refreshDeviceInCache(device(3, ['output', 'brightness'], [false, 30], [200, 100]));
			let dimmerActions = engine.pendingScenarioActions(scenario({
				actions: [
					{id: 7, device: loaded, channel: {id: 0, name: 'brightness'}, action: 'SET:30', unit: ''},
					{id: 8, device: loaded, channel: {id: 0, name: 'brightness'}, action: 'SET:0', unit: ''}
				]
			}));
			assert.deepEqual(dimmerActions.map((a: any) => a.action), ['SET:30', 'SET:0']);
		})
));

test('uscita: lo stato di prima si salva una volta sola e si ripristina solo dove resta il valore dello scenario', () => (
	Promise.all([
		import('../scenario.engine'),
		import('../../device/device.cache')
	])
		.then(([engine, cache]) => {
			
			// azione come la legge il caricamento degli scenari; ripristino ridotto ai comandi
			let action = (deviceID: number, name: string, command: string) => ({id: 0, device: device(deviceID, [], [], []), channel: {id: 0, name}, action: command, unit: ''});
			let restore = (states: any[]) => engine.scenarioRestoreActions(states).map((a: any) => a.action);
			let fan = scenario({actions: [action(10, 'output', 'POWER:ON')]});
			
			// ventola spenta: all'ingresso si salva false, all'uscita si spegne
			cache.refreshDeviceInCache(device(10, ['output'], [false], [100]));
			let states = engine.scenarioChannelStates([], engine.pendingScenarioActions(fan));
			cache.refreshDeviceInCache(device(10, ['output'], [true], [200]));
			assert.deepEqual(restore(states), ['POWER:OFF']);
			
			// spenta a mano durante lo scenario: non si tocca
			cache.refreshDeviceInCache(device(10, ['output'], [false], [300]));
			assert.deepEqual(restore(states), []);
			
			// riaccesa dallo scenario al messaggio dopo: resta lo stato del primo ingresso
			states = engine.scenarioChannelStates(states, engine.pendingScenarioActions(fan));
			cache.refreshDeviceInCache(device(10, ['output'], [true], [400]));
			assert.equal(states.length, 1);
			assert.deepEqual(restore(states), ['POWER:OFF']);
			
			// ventola già accesa all'ingresso: nessuna azione, niente da ripristinare
			assert.deepEqual(restore(engine.scenarioChannelStates([], engine.pendingScenarioActions(fan))), []);
			
			// dimmer spento a 80 e acceso a 30: in ordine inverso prima la luminosità, poi lo spegnimento
			cache.refreshDeviceInCache(device(11, ['output', 'brightness'], [false, 80], [100, 100]));
			let dimmer = scenario({actions: [action(11, 'output', 'POWER:ON'), action(11, 'brightness', 'SET:30')]});
			states = engine.scenarioChannelStates([], engine.pendingScenarioActions(dimmer));
			cache.refreshDeviceInCache(device(11, ['output', 'brightness'], [true, 30], [200, 200]));
			assert.deepEqual(restore(states), ['SET:80', 'POWER:OFF']);

			// stesso dimmer con le azioni in ordine opposto: l'uscita è già salvata dalla luminosità, l'ordine non cambia
			cache.refreshDeviceInCache(device(11, ['output', 'brightness'], [false, 80], [300, 300]));
			states = engine.scenarioChannelStates([], engine.pendingScenarioActions(scenario({actions: [action(11, 'brightness', 'SET:30'), action(11, 'output', 'POWER:ON')]})));
			cache.refreshDeviceInCache(device(11, ['output', 'brightness'], [true, 30], [400, 400]));
			assert.deepEqual(restore(states), ['SET:80', 'POWER:OFF']);

			// scenario 28 (prova di Vito del 05/11): solo SET:16 sulla luminosità di un dimmer spento a 100. SET accende
			// anche l'uscita: si salva anche quella, e all'uscita la luminosità torna a 100 e poi il dimmer si spegne
			cache.refreshDeviceInCache(device(15, ['output', 'brightness', 'power'], [false, 100, 0], [100, 100, 100]));
			states = engine.scenarioChannelStates([], engine.pendingScenarioActions(scenario({actions: [action(15, 'brightness', 'SET:16')]})));
			assert.deepEqual(states.map((s: any) => s.channel +' '+ s.set), ['output true', 'brightness 16']);
			cache.refreshDeviceInCache(device(15, ['output', 'brightness', 'power'], [true, 16, 9], [200, 200, 200]));
			assert.deepEqual(restore(states), ['SET:100', 'POWER:OFF']);

			// dimmer già acceso a 100: l'uscita non cambia e non si salva, all'uscita torna solo la luminosità
			cache.refreshDeviceInCache(device(15, ['output', 'brightness', 'power'], [true, 100, 40], [300, 300, 300]));
			states = engine.scenarioChannelStates([], engine.pendingScenarioActions(scenario({actions: [action(15, 'brightness', 'SET:16')]})));
			assert.deepEqual(states.map((s: any) => s.channel), ['brightness']);
			cache.refreshDeviceInCache(device(15, ['output', 'brightness', 'power'], [true, 16, 9], [400, 400, 400]));
			assert.deepEqual(restore(states), ['SET:100']);

			// spento a mano durante lo scenario: la luminosità ha ancora 16 e torna a 100, ma SET la riaccenderebbe, quindi
			// subito dopo si rispegne
			cache.refreshDeviceInCache(device(15, ['output', 'brightness', 'power'], [false, 100, 0], [500, 500, 500]));
			states = engine.scenarioChannelStates([], engine.pendingScenarioActions(scenario({actions: [action(15, 'brightness', 'SET:16')]})));
			cache.refreshDeviceInCache(device(15, ['output', 'brightness', 'power'], [false, 16, 0], [600, 600, 600]));
			assert.deepEqual(restore(states), ['SET:100', 'POWER:OFF']);

			// SET:0 spegne un dimmer acceso senza cambiare la luminosità: all'uscita si riaccende
			cache.refreshDeviceInCache(device(15, ['output', 'brightness', 'power'], [true, 60, 30], [700, 700, 700]));
			states = engine.scenarioChannelStates([], engine.pendingScenarioActions(scenario({actions: [action(15, 'brightness', 'SET:0')]})));
			cache.refreshDeviceInCache(device(15, ['output', 'brightness', 'power'], [false, 60, 0], [800, 800, 800]));
			assert.deepEqual(restore(states), ['POWER:ON']);

			// tapparella tramite relè: dopo l'impulso l'uscita torna false da sola, non si tocca
			cache.refreshDeviceInCache(device(12, ['open'], [false], [100]));
			states = engine.scenarioChannelStates([], engine.pendingScenarioActions(scenario({actions: [action(12, 'open', 'POWER:ON')]})));
			cache.refreshDeviceInCache(device(12, ['open'], [false], [200]));
			assert.deepEqual(restore(states), []);
			
			// canale non valorizzato prima dello scenario: non c'è un comando per ripristinarlo
			cache.refreshDeviceInCache(device(13, ['output'], [null], [100]));
			states = engine.scenarioChannelStates([], engine.pendingScenarioActions(scenario({actions: [action(13, 'output', 'POWER:ON')]})));
			cache.refreshDeviceInCache(device(13, ['output'], [true], [200]));
			assert.deepEqual(restore(states), []);
		})
));

test('uscita: uno scenario entrato esce quando un messaggio sul canale di un suo evento lo rende falso', () => (
	import('../scenario.engine')
		.then(engine => {
			
			let humid = scenario({id: 5, triggers: [trigger(14, 'humidity', {eventValueFrom: '54'})]});
			let sensor = (humidity: number, humidityTime: number, temperature: number, temperatureTime: number) => device(14, ['humidity', 'temperature'], [humidity, temperature], [humidityTime, temperatureTime]);
			let exited = (scenarios: any[], activeIDs: number[], previous: any, current: any) => engine.findExitedScenarios(scenarios, activeIDs, previous, current).map((s: any) => s.id);
			
			// umidità da 56 a 48: esce
			assert.deepEqual(exited([humid], [5], sensor(56, 100, 20, 100), sensor(48, 200, 20, 100)), [5]);
			// da 58 a 56: ancora vero, resta
			assert.deepEqual(exited([humid], [5], sensor(58, 100, 20, 100), sensor(56, 200, 20, 100)), []);
			// aggiornata solo la temperatura: nessun evento sul canale aggiornato
			assert.deepEqual(exited([humid], [5], sensor(48, 200, 20, 100), sensor(48, 200, 21, 300)), []);
			// scenario non entrato
			assert.deepEqual(exited([humid], [], sensor(56, 100, 20, 100), sensor(48, 200, 20, 100)), []);
			// disabilitato o immediato: esce solo alla disabilitazione, da reloadScenarios
			assert.deepEqual(exited([{...humid, enabled: false}], [5], sensor(56, 100, 20, 100), sensor(48, 200, 20, 100)), []);
			assert.deepEqual(exited([{...humid, isImmediate: true}], [5], sensor(56, 100, 20, 100), sensor(48, 200, 20, 100)), []);
		})
));

test('uscita: alla ricarica degli scenari i disabilitati si ripristinano, gli eliminati si scartano', () => (
	import('../scenario.engine')
		.then(engine => {
			
			// 1 disabilitato, 2 eliminato, 3 invariato, 4 già disabilitato prima
			let before = [scenario({id: 1}), scenario({id: 2}), scenario({id: 3}), scenario({id: 4, enabled: false})];
			let after = [scenario({id: 1, enabled: false}), scenario({id: 3}), scenario({id: 4, enabled: false})];
			
			assert.deepEqual(engine.disabledScenarioIDs(before, after), [1]);
			assert.deepEqual(engine.deletedScenarioIDs([1, 2, 3], after), [2]);
		})
));
