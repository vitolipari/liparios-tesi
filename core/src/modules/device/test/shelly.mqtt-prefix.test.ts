import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test, {after, mock} from 'node:test';
import {DeviceCatalogItem, DeviceType} from '../device.model';

// shelly.mqtt arriva al modulo database, che apre il file all'import: database temporaneo vuoto
const testDirectory = mkdtempSync(path.join(tmpdir(), 'liparios-shelly-mqtt-prefix-test-'));
process.env.LIPARIOS_DB = path.join(testDirectory, 'house.db');
process.env.LIPARIOS_SHELLY_MQTT_BASE_TOPIC = 'liparios/devices';

after(() => rmSync(testDirectory, {recursive: true, force: true}));

// dispositivo 5 del DB di sviluppo: il 23/10 pubblicava con il prefisso rimasto dal rename del 22/10
const device = {
	id: 5,
	hardware: {id: 'shelly1pmminig3-3030f9e6988c'}
} as unknown as DeviceType;

const lamp = {id: 'LAMP'} as DeviceCatalogItem;

test('prefisso MQTT all\'avvio: un prefisso diverso da quello atteso si scrive nel log, quello giusto no', () => (
	import('../shelly/shelly.mqtt').then(({checkShellyMqttTopicPrefix, shellyMqttTopicPrefix}) => {
		let log = mock.method(console, 'log', () => undefined);

		try {
			assert.equal(shellyMqttTopicPrefix(device, lamp), 'liparios/devices/actuator/light/shelly1pmminig3-3030f9e6988c');

			checkShellyMqttTopicPrefix(device, lamp, {topic_prefix: 'liparios/devices/actuator/light/shelly1pmminig3-3030f9e6988c'});
			assert.equal(log.mock.callCount(), 0);

			checkShellyMqttTopicPrefix(device, lamp, {topic_prefix: 'liparios/availableDevices/actuator/light/shelly1pmminig3-3030f9e6988c'});
			assert.equal(log.mock.callCount(), 1);
			// log() scrive prima data e ora fra parentesi quadre, poi il messaggio
			assert.match(log.mock.calls[0].arguments[0], /^\[\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}\]$/);
			assert.equal(
				log.mock.calls[0].arguments[1],
				'prefisso MQTT diverso per il dispositivo 5: atteso liparios/devices/actuator/light/shelly1pmminig3-3030f9e6988c, trovato liparios/availableDevices/actuator/light/shelly1pmminig3-3030f9e6988c'
			);

			// configurazione assente o senza prefisso, voce di catalogo mancante: nessun controllo
			checkShellyMqttTopicPrefix(device, lamp, undefined);
			checkShellyMqttTopicPrefix(device, undefined, {topic_prefix: 'altro'});
			assert.equal(log.mock.callCount(), 1);
		}
		finally {
			mock.restoreAll();
		}
	})
));
