import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import test from 'node:test';
import Database from 'better-sqlite3';
import {
	ADD_DEVICE_MATTER_SQL,
	ENSURE_DEVICE_PERSISTENCE_SQL,
	GET_DEVICE_LIST_SQL,
	SEARCH_DEVICE_SQL
} from '../device.sql';
import {DeviceListRow} from '../device.entity';
import {DeviceCatalogItem, SensorType} from '../device.model';
import {deviceRowChannels, deviceRowToDeviceType} from '../device.mapper';

const sql = (queryPath: string): string => (
	readFileSync(resolve(queryPath), 'utf8')
);

// come loadQuery, la query arriva al database su una sola riga
const flatSql = (queryPath: string): string => (
	sql(queryPath).replace(/\s+/g, ' ').trim()
);

const catalog: DeviceCatalogItem[] = [{
	id: 'LAMP',
	name: 'Lampada',
	svgIcon: null,
	emojIcon: '💡',
	imgIcon: null,
	description: null,
	source: 'USAGE',
	usage: 'LAMP',
	compatibleTypes: ['METERED_SWITCH']
}];

// schema minimo: tabelle logiche dell'installer più la persistenza del Core
const createDatabase = (): InstanceType<typeof Database> => {
	const database = new Database(':memory:');

	database.exec(`
		CREATE TABLE category_devices (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL,
			description TEXT
		);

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

		CREATE TABLE zones (
			id INTEGER PRIMARY KEY,
			name TEXT NOT NULL,
			device_list TEXT,
			on_map TEXT,
			picture TEXT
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
			on_map TEXT
		);

		INSERT INTO category_devices(id, name)
		VALUES('SENSOR_ACTUATOR', 'Sensore attuatore');

		INSERT INTO devices_types(id, name, category)
		VALUES('METERED_SWITCH', 'Interruttore misurato', 'SENSOR_ACTUATOR');

		INSERT INTO devices_usages(id, name) VALUES('LAMP', 'Lampada');

		INSERT INTO zones(id, name, device_list, picture) VALUES(3, 'Cucina', ',1', 'cucina.png');
	`);
	database.exec(sql(ENSURE_DEVICE_PERSISTENCE_SQL));

	return database;
};

const addDevice = (
	database: InstanceType<typeof Database>,
	id: number,
	type: string
): void => {
	const timestamp = '2026-10-08T10:00:00.000Z';

	database.prepare(`
		INSERT INTO devices(id, name, type, usage)
		VALUES(?, ?, ?, 'LAMP')
	`).run(id, `Lampada ${id}`, type);
	database.prepare(`
		INSERT INTO device_hardware(
			id, family, integration, external_id, mac, model, generation,
			last_known_address, created_at, updated_at
		) VALUES(?, 'shelly', 'shelly', ?, NULL, 'S3SW-001P8EU', 3,
			'192.168.1.20', ?, ?)
	`).run(id, `shelly-${id}`, timestamp, timestamp);
	database.prepare(`
		INSERT INTO device_hardware_bindings(
			device, hardware, component, created_at, updated_at
		) VALUES(?, ?, 'switch:0', ?, ?)
	`).run(id, id, timestamp, timestamp);
};

const addChannel = (
	database: InstanceType<typeof Database>,
	deviceId: number,
	position: number,
	channelKey: string,
	unit: string | null
): void => {
	const timestamp = '2026-10-08T10:00:00.000Z';

	database.prepare(`
		INSERT INTO device_channels(
			device, position, channel_key, kind, value_type, unit,
			readable, writable, vendor_component, vendor_property,
			min_value_json, max_value_json, created_at, updated_at
		) VALUES(?, ?, ?, 'MEASUREMENT', 'NUMBER', ?, 1, 0, 'switch:0',
			?, '0', '3500', ?, ?)
	`).run(deviceId, position, channelKey, unit, channelKey, timestamp, timestamp);
};

test('get-device-list.sql restituisce una riga per dispositivo con canali ordinati', () => {
	const database = createDatabase();

	try {
		addDevice(database, 1, 'metered_switch');
		addChannel(database, 1, 1, 'power', 'W');
		addChannel(database, 1, 0, 'output', null);
		addDevice(database, 2, 'METERED_SWITCH');

		const rows = database.prepare(flatSql(GET_DEVICE_LIST_SQL)).all({id: null, externalId: null}) as DeviceListRow[];
		const [withZone, withoutChannels] = rows.map(row => (
			deviceRowToDeviceType(row, catalog)
		)) as SensorType[];

		assert.equal(rows.length, 2);
		assert.deepEqual(withZone.channel, ['output', 'power']);
		assert.deepEqual(withZone.unit, ['', 'W']);
		assert.deepEqual(withZone.status, [null, null]);
		assert.deepEqual(withZone.maxThreshold, [3500, 3500]);
		assert.equal(withZone.type.id, 'METERED_SWITCH');
		assert.equal(withZone.category.id, 'SENSOR_ACTUATOR');
		assert.equal(withZone.catalogItemId, 'LAMP');
		assert.equal(withZone.ip, '192.168.1.20');
		assert.equal(withZone.hardware.id, 'shelly-1');
		// la foto della stanza resta fuori dai dispositivi: la PWA la legge da /rooms
		assert.deepEqual(withZone.where, [{
			id: 3,
			name: 'Cucina',
			picture: '',
			device_list: ',1',
			on_map: undefined
		}]);

		assert.deepEqual(withoutChannels.channel, []);
		assert.deepEqual(withoutChannels.where, []);

		// i canali portano anche i campi usati dalla lettura dello stato
		assert.equal(rows[0].integration, 'shelly');
		assert.deepEqual(deviceRowChannels(rows[0])[0], {
			position: 0,
			channelKey: 'output',
			kind: 'MEASUREMENT',
			valueType: 'NUMBER',
			unit: null,
			readable: true,
			vendorComponent: 'switch:0',
			vendorProperty: 'output',
			minValueJson: '0',
			maxValueJson: '3500'
		});

		// con @id la stessa query restituisce un solo dispositivo
		const single = database.prepare(flatSql(GET_DEVICE_LIST_SQL))
			.all({id: '2', externalId: null}) as DeviceListRow[];

		assert.deepEqual(single.map(row => row.id), [2]);

		// con @externalId restituisce i dispositivi logici di quell'hardware
		const byPhysicalId = database.prepare(flatSql(GET_DEVICE_LIST_SQL))
			.all({id: null, externalId: 'shelly-1'}) as DeviceListRow[];

		assert.deepEqual(byPhysicalId.map(row => row.id), [1]);
	} finally {
		database.close();
	}
});

test('un tipo assente dalla tassonomia è un errore, non una riga persa', () => {
	const database = createDatabase();

	try {
		addDevice(database, 1, 'TIPO_SCONOSCIUTO');

		const rows = database.prepare(flatSql(GET_DEVICE_LIST_SQL)).all({id: null, externalId: null}) as DeviceListRow[];

		assert.equal(rows.length, 1);
		assert.throws(
			() => deviceRowToDeviceType(rows[0], catalog),
			/Tipo TIPO_SCONOSCIUTO non presente nella tassonomia/
		);
	} finally {
		database.close();
	}
});

test('search-device.sql filtra e pagina con i filtri a NULL non applicati', () => {
	const database = createDatabase();

	// tutti i @param della query, a NULL: ogni caso imposta solo i suoi
	const search = (filters: Record<string, string | number>): number[] => (
		(database.prepare(flatSql(SEARCH_DEVICE_SQL)).all({
			pageSize: 100,
			pageNumber: 1,
			ids: null,
			ips: null,
			macs: null,
			zones: null,
			channels: null,
			types: null,
			categories: null,
			usages: null,
			catalogItemIds: null,
			catalogUsages: null,
			catalogTypes: null,
			name: null,
			family: null,
			model: null,
			description: null,
			firmware: null,
			productName: null,
			hostName: null,
			matter: null,
			...filters
		}) as DeviceListRow[]).map(row => row.id)
	);

	try {
		addDevice(database, 1, 'METERED_SWITCH');
		addChannel(database, 1, 0, 'output', null);
		addChannel(database, 1, 1, 'power', 'W');
		addDevice(database, 2, 'METERED_SWITCH');
		addDevice(database, 11, 'METERED_SWITCH');
		database.prepare(`UPDATE device_hardware SET mac = 'AA:BB:CC:00:00:02' WHERE id = 2`).run();

		// ordine per nome, come testo: 'Lampada 11' viene prima di 'Lampada 2'
		assert.deepEqual(search({}), [1, 11, 2]);
		assert.deepEqual(search({ids: '1,11'}), [1, 11]);
		// la zona 3 ha device_list ',1': il dispositivo 11 non deve risultare
		assert.deepEqual(search({zones: '3'}), [1]);
		assert.deepEqual(search({macs: 'aa:bb:cc:00:00:02'}), [2]);
		assert.deepEqual(search({channels: 'power'}), [1]);
		assert.deepEqual(search({types: 'metered_switch', categories: 'SENSOR_ACTUATOR'}), [1, 11, 2]);
		assert.deepEqual(search({catalogItemIds: 'LAMP', catalogUsages: 'LAMP'}), [1, 11, 2]);
		// una voce di catalogo che non esiste non restituisce tutto, ma niente
		assert.deepEqual(search({catalogItemIds: 'INESISTENTE'}), []);
		assert.deepEqual(search({name: 'pada 1'}), [1, 11]);
		assert.deepEqual(search({pageSize: 2, pageNumber: 2}), [2]);
	} finally {
		database.close();
	}
});

test('device_matter: associazione nel DeviceType, filtro matter e NATIVE che resta NATIVE', () => {
	const database = createDatabase();
	const saveMatter = (params: Record<string, unknown>): void => {
		database.prepare(flatSql(ADD_DEVICE_MATTER_SQL)).run({
			device: null,
			integration: null,
			externalId: null,
			component: null,
			mode: 'BRIDGED',
			fabricId: null,
			nodeId: null,
			endpointIdsJson: null,
			bridgeEndpointIdsJson: null,
			createdAt: '2026-10-20T10:00:00.000Z',
			updatedAt: '2026-10-20T10:00:00.000Z',
			...params
		});
	};
	const deviceById = (id: number) => deviceRowToDeviceType(
		database.prepare(flatSql(GET_DEVICE_LIST_SQL)).all({id, externalId: null})[0] as DeviceListRow,
		catalog
	);

	try {
		addDevice(database, 1, 'METERED_SWITCH');
		addDevice(database, 2, 'METERED_SWITCH');
		addDevice(database, 3, 'METERED_SWITCH');

		// senza associazione il dato è assente, non un oggetto a zeri
		assert.equal(deviceById(3).matter, null);

		// endpoint del Bridge per un dispositivo non Matter
		saveMatter({device: 1, bridgeEndpointIdsJson: '[2,3]'});
		assert.deepEqual(deviceById(1).matter, {
			id: 1, mode: 'BRIDGED', nodeID: '', fabricID: '', endpiontIDs: [], bridgeEndpiontIDs: [2, 3]
		});

		// nodo nativo indicato con l'identità del binding, poi pubblicato anche sul Bridge
		saveMatter({
			integration: 'shelly', externalId: 'shelly-2', component: 'switch:0',
			mode: 'NATIVE', fabricId: '123', nodeId: '7', endpointIdsJson: '[1]'
		});
		saveMatter({device: 2, bridgeEndpointIdsJson: '[4,5]'});
		assert.deepEqual(deviceById(2).matter, {
			id: 2, mode: 'NATIVE', nodeID: '7', fabricID: '123', endpiontIDs: [1], bridgeEndpiontIDs: [4, 5]
		});

		const search = (matter: string): number[] => (
			database.prepare(flatSql(SEARCH_DEVICE_SQL)).all({
				pageSize: 100, pageNumber: 1, ids: null, ips: null, macs: null, zones: null, channels: null,
				types: null, categories: null, usages: null, catalogItemIds: null, catalogUsages: null,
				catalogTypes: null, name: null, family: null, model: null, description: null, firmware: null,
				productName: null, hostName: null, matter
			}) as DeviceListRow[]
		).map(row => row.id);

		assert.deepEqual(search('bridged'), [1]);
		assert.deepEqual(search('NATIVE'), [2]);

		// la cancellazione del dispositivo porta via l'associazione
		database.exec('PRAGMA foreign_keys = ON; DELETE FROM devices WHERE id = 1;');
		assert.deepEqual(database.prepare('SELECT count(*) AS n FROM device_matter WHERE device = 1').get(), {n: 0});
	} finally {
		database.close();
	}
});

