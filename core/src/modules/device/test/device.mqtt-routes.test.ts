import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test, {after} from 'node:test';
import {parseDeviceMqttTopic, parseShellyGen1MqttTopic} from '../mqtt/topic';
import {GET_DEVICE_CATALOG_SQL} from '../device.sql';

// le route MQTT si portano dietro il database: va indicato prima di caricarle
const testDirectory = mkdtempSync(path.join(tmpdir(), 'liparios-mqtt-routes-test-'));
process.env.LIPARIOS_DB = path.join(testDirectory, 'house.db');

after(() => rmSync(testDirectory, {recursive: true, force: true}));

const catalogQueryPath = path.resolve(GET_DEVICE_CATALOG_SQL);

const catalogIds = (): string[] => {
	const query = readFileSync(catalogQueryPath, 'utf8');
	const ids = Array.from(
		query.matchAll(/\('([^']+)',\s*'(?:USAGE|TYPE)'/g),
		match => match[1]
	);

	return Array.from(new Set(ids)).sort();
};

test('ogni voce del catalogo ha una route MQTT valida', () => (
	import('../shelly/shelly.mqtt')
		.then(({MQTT_ROUTES}) => {
			assert.deepEqual(
				Object.keys(MQTT_ROUTES).sort(),
				catalogIds()
			);

			Object.entries(MQTT_ROUTES).forEach(([
				catalogItemId,
				route
			]) => {
				const parsed = parseDeviceMqttTopic(
					[
						'liparios/devices',
						route.primaryRole,
						route.primaryFeature,
						'test-device',
						'online'
					].join('/'),
					'liparios/devices'
				);

				assert.equal(
					parsed.ok,
					true,
					`Route MQTT non valida per ${catalogItemId}`
				);
			});
		})
));

test('topic degli Shelly di prima generazione: shellies/<id>/<rotta>', () => {
	assert.deepEqual(parseShellyGen1MqttTopic('shellies/shellyht-3CCFC8/sensor/temperature'), {
		ok: true,
		value: {primaryRole: 'gen1', primaryFeature: 'shellies', mqttDeviceId: 'shellyht-3CCFC8', route: 'sensor/temperature'}
	});
	assert.equal(parseShellyGen1MqttTopic('shellies/shellyht-3CCFC8/online').ok, true);
	assert.equal(parseShellyGen1MqttTopic('shellies/shellyht-3CCFC8').ok, false);
	assert.equal(parseShellyGen1MqttTopic('shellies/shelly ht/online').ok, false);
});
