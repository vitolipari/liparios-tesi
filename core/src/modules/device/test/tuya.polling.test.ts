import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test, {after} from 'node:test';
import {TuyaStatusSnapshot} from '../tuya/tuya.device.model';

// tuya.polling carica device.message e quindi services/database, che apre il database già all'import
const testDirectory = mkdtempSync(path.join(tmpdir(), 'liparios-tuya-polling-test-'));
process.env.LIPARIOS_DB = path.join(testDirectory, 'house.db');

after(() => rmSync(testDirectory, {recursive: true, force: true}));

const loadPolling = () => import('../tuya/tuya.polling');

/*
 Lettura periodica dei dispositivi Tuya esclusi dal servizio messaggi: dalla lettura dello shadow passano alla cache
 solo i data point che un messaggio avrebbe portato. Data point del climatizzatore, valori e istanti inventati.
*/

const known: TuyaStatusSnapshot = {
	Power: {dpId: 1, type: 'bool', value: true, scale: 0, time: 1000},
	temp_current: {dpId: 3, type: 'value', value: 24, scale: 0, time: 1000},
	mode: {dpId: 4, type: 'enum', value: 'cold', scale: 0, time: 1000}
};

test('i Device ID da leggere sono separati da virgola, senza vuoti e doppioni', () => loadPolling().then(polling => {
	assert.deepEqual(polling.tuyaPolledDeviceIDs(' bf5e , bf10,,bf5e '), ['bf5e', 'bf10']);
	assert.deepEqual(polling.tuyaPolledDeviceIDs(''), []);
	assert.deepEqual(polling.tuyaPolledDeviceIDs(undefined), []);
}));

test('una lettura senza report nuovi non porta data point', () => loadPolling().then(polling => {
	assert.deepEqual(polling.newTuyaDataPoints(known, known), []);
}));

test('passano i data point riportati dopo l\'ultimo noto, con l\'istante del report', () => loadPolling().then(polling => {
	const read: TuyaStatusSnapshot = {
		...known,
		temp_current: {dpId: 3, type: 'value', value: 25, scale: 0, time: 2000},
		mode: {dpId: 4, type: 'enum', value: 'cold', scale: 0, time: 3000}
	};

	assert.deepEqual(polling.newTuyaDataPoints(known, read), [
		{code: 'temp_current', value: 25, t: 2000},
		{code: 'mode', value: 'cold', t: 3000}
	]);
}));

test('passano i data point che la cache non conosce', () => loadPolling().then(polling => {
	const read: TuyaStatusSnapshot = {
		...known,
		windspeed: {dpId: 5, type: 'enum', value: '2', scale: 0, time: 500}
	};

	assert.deepEqual(polling.newTuyaDataPoints({}, {windspeed: read.windspeed}), [{code: 'windspeed', value: '2', t: 500}]);
	assert.deepEqual(polling.newTuyaDataPoints(known, read), [{code: 'windspeed', value: '2', t: 500}]);
}));

test('un valore diverso passa anche con un report più vecchio: comando non applicato dal dispositivo', () => loadPolling().then(polling => {
	// la cache ha Power acceso all'istante del comando (5000), il dispositivo riporta ancora spento dal report 900
	const afterCommand: TuyaStatusSnapshot = {
		...known,
		Power: {dpId: 1, type: 'bool', value: true, scale: 0, time: 5000}
	};
	const read: TuyaStatusSnapshot = {
		...known,
		Power: {dpId: 1, type: 'bool', value: false, scale: 0, time: 900}
	};

	assert.deepEqual(polling.newTuyaDataPoints(afterCommand, read), [{code: 'Power', value: false, t: 900}]);
}));
