import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test, {after} from 'node:test';

// lo scheduler importa il modulo database, che apre il file all'import: database temporaneo vuoto
const testDirectory = mkdtempSync(path.join(tmpdir(), 'liparios-timer-scheduler-test-'));
process.env.LIPARIOS_DB = path.join(testDirectory, 'house.db');

after(() => rmSync(testDirectory, {recursive: true, force: true}));

// riga dell'agenda con i valori comuni; ogni test cambia solo quello che gli serve
const row = (values: any) => ({
	timer: 1, weeks: 127, begin: null, finish: null, exclusions: '', is_holidays: 1, event_timer: 1,
	trigger_time: '0700', slot_until: '1000', payload_in: null, payload_out: null, device: null, mapping: null,
	...values
});

test('conflitti: per tipo resta la priorità più alta, poi ordine di priorità crescente (Report 3)', () => (
	import('../timer.scheduler')
		.then(scheduler => {
			assert.deepEqual(
				scheduler.resolveActions(['POWER:on;1', 'GET:check;1', 'GET:status;2', 'POWER:off;1', 'SET:98%;3', 'POWER:off;2']),
				['POWER:off;2', 'GET:status;2', 'SET:98%;3']
			);
			assert.deepEqual(scheduler.resolveActions(['POWER:ON;1', 'POWER:OFF;1']), ['POWER:ON;1']);
			assert.deepEqual(scheduler.resolveActions([]), []);
		})
));

test('giorno valido: settimana, validità senza anno, esclusioni e festivi', () => (
	import('../timer.scheduler')
		.then(scheduler => {
			const timer = {weeks: 127, begin: null, finish: null, exclusions: '', is_holidays: 1};
			// 19/10/2026 è lunedì, 17/10/2026 sabato
			assert.equal(scheduler.isTimerActiveOn({...timer, weeks: 1}, '2026-10-19'), true);
			assert.equal(scheduler.isTimerActiveOn({...timer, weeks: 1}, '2026-10-17'), false);
			// validità a cavallo di capodanno
			assert.equal(scheduler.isTimerActiveOn({...timer, begin: '01/11', finish: '28/02'}, '2026-12-31'), true);
			assert.equal(scheduler.isTimerActiveOn({...timer, begin: '01/11', finish: '28/02'}, '2027-01-15'), true);
			assert.equal(scheduler.isTimerActiveOn({...timer, begin: '01/11', finish: '28/02'}, '2026-10-19'), false);
			assert.equal(scheduler.isTimerActiveOn({...timer, begin: '01/03', finish: '31/10'}, '2026-10-31'), true);
			// date escluse dall'utente
			assert.equal(scheduler.isTimerActiveOn({...timer, exclusions: '20261019,20261020'}, '2026-10-19'), false);
			// Natale: con is_holidays = 0 il timer non parte
			assert.equal(scheduler.isTimerActiveOn({...timer, is_holidays: 0}, '2026-12-25'), false);
			assert.equal(scheduler.isTimerActiveOn({...timer, is_holidays: 1}, '2026-12-25'), true);
		})
));

test('agenda: conflitto fra due timer sullo stesso dispositivo e minuto', () => (
	import('../timer.scheduler')
		.then(scheduler => {
			const agenda = scheduler.buildDayAgenda([
				row({timer: 1, event_timer: 11, payload_in: 'POWER:ON;1', payload_out: 'POWER:OFF;1', device: 3, mapping: 'output'}),
				row({timer: 2, event_timer: 21, slot_until: '0900', payload_in: 'POWER:OFF;2', device: 3, mapping: 'output'}),
				row({timer: 2, event_timer: 21, slot_until: '0900', payload_in: 'GET:CHECK;1', device: 7})
			], '2026-10-19');
			assert.deepEqual(agenda.get(420), [
				// l'azione vincente porta lo slot del suo timer, che va nello storico dei canali
				{device: 3, channel: 'output', actions: ['POWER:OFF;2'], slots: {'POWER:ON;1': 11, 'POWER:OFF;2': 21}},
				{device: 7, channel: null, actions: ['GET:CHECK;1'], slots: {'GET:CHECK;1': 21}}
			]);
			assert.deepEqual(agenda.get(600), [{device: 3, channel: 'output', actions: ['POWER:OFF;1'], slots: {'POWER:OFF;1': 11}}]);
			assert.equal(agenda.has(540), false);
		})
));

test('agenda: slot a cavallo della mezzanotte', () => (
	import('../timer.scheduler')
		.then(scheduler => {
			const overnight = (weeks: number) => [
				row({weeks, trigger_time: '0000', slot_until: '0600', payload_in: 'POWER:ON;1', payload_out: 'POWER:OFF;1', device: 5}),
				row({weeks, trigger_time: '2200', slot_until: '2400', payload_in: 'POWER:ON;1', payload_out: 'POWER:OFF;1', device: 5})
			];
			// attivo ieri e oggi: né lo stacco delle 24:00 di ieri né l'avvio delle 00:00
			const everyDay = scheduler.buildDayAgenda(overnight(127), '2026-10-17');
			assert.equal(everyDay.has(0), false);
			assert.deepEqual(everyDay.get(360), [{device: 5, channel: null, actions: ['POWER:OFF;1'], slots: {'POWER:OFF;1': 1}}]);
			assert.deepEqual(everyDay.get(1320), [{device: 5, channel: null, actions: ['POWER:ON;1'], slots: {'POWER:ON;1': 1}}]);
			assert.equal(everyDay.has(1440), false);
			// solo il sabato (bit 32): sabato 17/10 si accende alle 00:00, venerdì era spento
			assert.deepEqual(scheduler.buildDayAgenda(overnight(32), '2026-10-17').get(0), [{device: 5, channel: null, actions: ['POWER:ON;1'], slots: {'POWER:ON;1': 1}}]);
			// domenica 18/10 il timer non vale: alle 00:00 si esegue lo stacco delle 24:00 di sabato
			const sunday = scheduler.buildDayAgenda(overnight(32), '2026-10-18');
			assert.deepEqual(Array.from(sunday.keys()), [0]);
			assert.deepEqual(sunday.get(0), [{device: 5, channel: null, actions: ['POWER:OFF;1'], slots: {'POWER:OFF;1': 1}}]);
		})
));

test('azioni vuote: l\'impulso della tapparella tramite relè parte solo all\'inizio o solo alla fine dello slot', () => (
	import('../timer.scheduler')
		.then(scheduler => {
			// 17/10/2026: apre alle 07:00 (solo inizio) e chiude alle 10:00 (solo fine)
			const agenda = scheduler.buildDayAgenda([
				row({device: 9, mapping: 'open', payload_in: 'POWER:ON;1', payload_out: null}),
				row({device: 9, mapping: 'close', payload_in: null, payload_out: 'POWER:ON;1'})
			], '2026-10-17');
			assert.deepEqual(Array.from(agenda.keys()).sort((a: number, b: number) => a - b), [420, 600]);
			assert.deepEqual(agenda.get(420), [{device: 9, channel: 'open', actions: ['POWER:ON;1'], slots: {'POWER:ON;1': 1}}]);
			assert.deepEqual(agenda.get(600), [{device: 9, channel: 'close', actions: ['POWER:ON;1'], slots: {'POWER:ON;1': 1}}]);
		})
));
