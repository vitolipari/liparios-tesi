import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import test from 'node:test';
import Database from 'better-sqlite3';
import {
	ADD_DEVICE_CHANNELS_SQL,
	ADD_DEVICE_HARDWARE_BINDING_SQL,
	ADD_DEVICE_HARDWARE_SQL,
	ADD_DEVICE_SQL,
	ENSURE_DEVICE_PERSISTENCE_SQL,
	GET_DEVICE_ID_BY_HARDWARE_BINDING_SQL
} from '../device.sql';

const sql = (queryPath: string): string => (
	readFileSync(
		resolve(queryPath),
		'utf8'
	)
);

// come loadQuery, lo script arriva al database su una sola riga
const flatSql = (queryPath: string): string => (
	sql(queryPath).replace(/\s+/g, ' ').trim()
);

const createLegacyLogicalSchema = (
	database: InstanceType<typeof Database>
): void => {
	database.exec(`
		PRAGMA foreign_keys = ON;

		CREATE TABLE devices_types (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL,
			category TEXT NOT NULL,
			description TEXT
		);

		CREATE TABLE devices_usages (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL,
			description TEXT
		);

		CREATE TABLE devices (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			name TEXT,
			address TEXT,
			family TEXT,
			family_id TEXT,
			matter_id TEXT,
			place TEXT,
			description TEXT,
			type TEXT,
			usage TEXT,
			mac TEXT,
			on_map TEXT,
			FOREIGN KEY(type) REFERENCES devices_types(id),
			FOREIGN KEY(usage) REFERENCES devices_usages(id)
		);

		INSERT INTO devices_types(id, name, category)
		VALUES('METERED_SWITCH', 'Interruttore misurato', 'SENSOR_ACTUATOR');

		INSERT INTO devices_usages(id, name)
		VALUES('LAMP', 'Lampada');
	`);
};

test('migra la persistenza normalizzata ed elimina device_registry', () => {
	const database = new Database(':memory:');

	try {
		createLegacyLogicalSchema(database);
		database.exec(`
			CREATE TABLE device_registry (
				device INTEGER PRIMARY KEY,
				protocol TEXT NOT NULL,
				integration TEXT NOT NULL,
				external_id TEXT NOT NULL,
				created_at TEXT NOT NULL,
				updated_at TEXT NOT NULL
			);

			INSERT INTO devices(
				name, address, family, family_id, type, usage, mac
			) VALUES(
				'Lampada cucina', '192.168.1.20', 'Shelly',
				'shelly-device-1', 'METERED_SWITCH', 'LAMP',
				'AA:BB:CC:DD:EE:FF'
			);

			INSERT INTO device_registry(
				device, protocol, integration, external_id,
				created_at, updated_at
			) VALUES(
				1, 'shelly', 'shelly', 'shelly-device-1',
				'2026-08-01T00:00:00.000Z',
				'2026-08-01T00:00:00.000Z'
			);
		`);

		database.exec(flatSql(ENSURE_DEVICE_PERSISTENCE_SQL));
		database.exec(flatSql(ENSURE_DEVICE_PERSISTENCE_SQL));

		const registryExists = database.prepare(`
			SELECT count(*) AS total
			FROM sqlite_schema
			WHERE type = 'table' AND name = 'device_registry'
		`).get() as {total: number};

		const hardware = database.prepare(`
			SELECT family, integration, external_id AS externalId,
			       mac, last_known_address AS address
			FROM device_hardware
		`).all();

		const bindings = database.prepare(`
			SELECT device, hardware, component
			FROM device_hardware_bindings
		`).all();

		assert.equal(registryExists.total, 0);
		assert.deepEqual(hardware, [{
			family: 'shelly',
			integration: 'shelly',
			externalId: 'shelly-device-1',
			mac: 'AA:BB:CC:DD:EE:FF',
			address: '192.168.1.20'
		}]);
		assert.deepEqual(bindings, [{
			device: 1,
			hardware: 1,
			component: null
		}]);
	} finally {
		database.close();
	}
});

test('salva hardware, dispositivo, binding e canali senza registro legacy', () => {
	const database = new Database(':memory:');

	try {
		createLegacyLogicalSchema(database);
		database.exec(flatSql(ENSURE_DEVICE_PERSISTENCE_SQL));

		const insertHardware = database.prepare(sql(ADD_DEVICE_HARDWARE_SQL));
		const insertDevice = database.prepare(sql(ADD_DEVICE_SQL));
		const insertBinding = database.prepare(
			sql(ADD_DEVICE_HARDWARE_BINDING_SQL)
		);
		const insertChannel = database.prepare(sql(ADD_DEVICE_CHANNELS_SQL));

		const persist = database.transaction(() => {
			const timestamp = '2026-08-28T10:00:00.000Z';

			insertHardware.run({
				family: 'shelly',
				integration: 'shelly',
				externalId: 'shelly-device-2',
				mac: '11:22:33:44:55:66',
				model: 'S3SW-001P8EU',
				generation: 3,
				lastKnownAddress: '192.168.1.21',
				firmware: '1.0.0',
				productName: 'Shelly Mini 1PM Gen3',
				hostName: 'shelly-device-2',
				createdAt: timestamp,
				updatedAt: timestamp
			});

			insertDevice.run({
				name: 'Lampada soggiorno',
				place: null,
				description: null,
				functionalType: 'METERED_SWITCH',
				usage: 'LAMP',
				onMap: null
			});

			const identity = {
				integration: 'shelly',
				externalId: 'shelly-device-2',
				component: 'switch:0'
			};

			insertBinding.run({
				...identity,
				createdAt: timestamp,
				updatedAt: timestamp
			});

			insertChannel.run({
				...identity,
				position: 0,
				channelKey: 'output',
				kind: 'STATE',
				valueType: 'BOOLEAN',
				unit: null,
				readable: 1,
				writable: 1,
				vendorComponent: 'switch:0',
				vendorProperty: 'output',
				minValueJson: null,
				maxValueJson: null,
				createdAt: timestamp,
				updatedAt: timestamp
			});
		});

		persist();

		const saved = database.prepare(
			sql(GET_DEVICE_ID_BY_HARDWARE_BINDING_SQL)
		)
			.get({
				integration: 'shelly',
				externalId: 'shelly-device-2',
				component: 'switch:0'
			}) as {id: number};

		const logicalDevice = database.prepare(`
			SELECT id, address, family, family_id AS familyId,
			       matter_id AS matterId, mac
			FROM devices
		`).get();

		assert.equal(saved.id, 1);
		assert.deepEqual(logicalDevice, {
			id: 1,
			address: null,
			family: null,
			familyId: null,
			matterId: null,
			mac: null
		});
		assert.equal(
			(database.prepare('SELECT count(*) AS total FROM device_channels')
				.get() as {total: number}).total,
			1
		);

		assert.throws(() => persist(), /UNIQUE constraint failed/);
		assert.equal(
			(database.prepare('SELECT count(*) AS total FROM devices')
				.get() as {total: number}).total,
			1
		);
	} finally {
		database.close();
	}
});
