import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test, {after} from 'node:test';
import {createCipheriv, randomBytes} from 'node:crypto';

// tuya.queue carica device.message e quindi services/database, che apre il database già all'import
const testDirectory = mkdtempSync(path.join(tmpdir(), 'liparios-tuya-queue-test-'));
process.env.LIPARIOS_DB = path.join(testDirectory, 'house.db');

after(() => rmSync(testDirectory, {recursive: true, force: true}));

const loadDecrypt = () => import('../tuya/tuya.queue').then(module => module.decryptTuyaData);

/*
 Decifratura del campo `data` dei messaggi Tuya, con la disposizione degli SDK ufficiali: chiave =
 accessSecret[8:24]; GCM con nonce nei primi 12 byte e tag negli ultimi 16. Segreto e messaggio sono
 inventati: nessuna credenziale reale.
*/

const accessSecret = '0123456789abcdefghijklmnopqrstuv';
const key = Buffer.from(accessSecret.substring(8, 24), 'utf8');
const message = JSON.stringify({devId: 'dispositivo-di-prova', status: [{code: 'temp_current', value: 214}]});

test('decifra un messaggio AES-GCM con nonce in testa e tag in coda', () => loadDecrypt().then(decryptTuyaData => {
	const nonce = randomBytes(12);
	const cipher = createCipheriv('aes-128-gcm', key, nonce);
	const encrypted = Buffer.concat([cipher.update(message, 'utf8'), cipher.final()]);
	const data = Buffer.concat([nonce, encrypted, cipher.getAuthTag()]).toString('base64');

	assert.equal(decryptTuyaData(data, accessSecret, 'aes_gcm'), message);
}));

test('un messaggio AES-GCM alterato non viene decifrato', () => loadDecrypt().then(decryptTuyaData => {
	const nonce = randomBytes(12);
	const cipher = createCipheriv('aes-128-gcm', key, nonce);
	const encrypted = Buffer.concat([cipher.update(message, 'utf8'), cipher.final()]);
	encrypted[0] ^= 1;
	const data = Buffer.concat([nonce, encrypted, cipher.getAuthTag()]).toString('base64');

	assert.throws(() => decryptTuyaData(data, accessSecret, 'aes_gcm'));
}));

test('senza em aes_gcm decifra AES-ECB con padding PKCS7', () => loadDecrypt().then(decryptTuyaData => {
	const cipher = createCipheriv('aes-128-ecb', key, null);
	const data = Buffer.concat([cipher.update(message, 'utf8'), cipher.final()]).toString('base64');

	assert.equal(decryptTuyaData(data, accessSecret, undefined), message);
}));
