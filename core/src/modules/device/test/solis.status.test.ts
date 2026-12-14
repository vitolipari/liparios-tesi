import assert from 'node:assert/strict';
import test from 'node:test';
import {createServer, Server, Socket} from 'node:net';
import {AddressInfo} from 'node:net';
import {deviceTypeToEntities} from '../device.mapper';
import {DeviceCatalogItem, SensorType} from '../device.model';
import {applySolisStatus, decodeSolisIdentity, decodeSolisStatus, isSolisAddressConfirmed} from '../solis/solis.sdk';
import {readModbusInputRegisters} from '../solis/solis.modbus';
import {log} from '../../../utils/utils';

/*
 Registri reali letti il 24/10/2026 alle 11:53 dall'inverter di casa (Solis ibrido 0x3173, unit id 1): produzione
 4.374 W, batteria in carica a 3.867 W con SOC 64 %, carico della casa 420 W, contatore a -16 W (piccolo prelievo).
 Il numero di serie è sostituito da uno inventato.
*/

const PV_REGISTERS: number[] = [2556, 111, 2083, 72, 0, 0, 0, 0, 0, 4374];
const BATTERY_REGISTERS: number[] = [544, 711, 0, 0, 2363, 1, 64, 100, 5412, 711, 1000, 2000, 0, 0, 420, 0, 0, 3867];
const METER_REGISTERS: number[] = [65535, 65520];

// «SOLISTEST0000001» in ASCII, due caratteri per registro, poi NUL di riempimento
const SERIAL_REGISTERS: number[] = [0x534f, 0x4c49, 0x5354, 0x4553, 0x5430, 0x3030, 0x3030, 0x3031, 0, 0, 0, 0, 0, 0, 0, 0];

const solisCatalogItem: DeviceCatalogItem = {
	id: 'SOLAR_SYSTEM_MONITOR',
	name: 'Monitor impianto fotovoltaico',
	svgIcon: null,
	emojIcon: null,
	imgIcon: null,
	description: null,
	source: 'TYPE',
	usage: null,
	compatibleTypes: ['SOLAR_SYSTEM_MONITOR']
};

const solisDevice = (): SensorType => ({
	id: 1,
	family: 'solis',
	hardware: {id: 'SOLISTEST0000001', name: 'Solis 3173', gen: '', config: {}, status: {}},
	model: '3173',
	matter: null,
	name: 'Fotovoltaico',
	ip: '192.168.1.27',
	mac: '',
	where: [],
	onMap: '',
	description: '',
	signalStatus: 0,
	cloud: '',
	firmware: '',
	updateAvailability: {},
	productName: 'Solis 3173',
	hostName: '',
	availability: '',
	catalogItemId: 'SOLAR_SYSTEM_MONITOR',
	type: {id: 'SOLAR_SYSTEM_MONITOR', name: '', description: ''},
	category: {id: 'SENSOR', name: '', description: ''},
	svgIcon: '',
	emoj: '',
	imgIcon: '',
	picture: '',
	channel: [],
	status: [],
	lastTime: [],
	battery: null,
	unit: [],
	value: [],
	minThreshold: [],
	maxThreshold: []
});


/* Decodifica dei registri ============================================================================================= */

test('Solis: identità con modello in esadecimale e numero di serie senza riempimento', () => {
	
	let identity = decodeSolisIdentity([0x3173, 15, 30, 1, ...SERIAL_REGISTERS]);
	
	assert.deepEqual(identity, {model: '3173', dspVersion: 15, lcdVersion: 30, serialNumber: 'SOLISTEST0000001'});
});

test('Solis: valori correnti della lettura reale, rete positiva in prelievo', () => {
	
	assert.deepEqual(decodeSolisStatus(PV_REGISTERS, BATTERY_REGISTERS, METER_REGISTERS), {
		pvPower: 4374,
		batteryPower: 3867,
		batterySoc: 64,
		batterySoh: 100,
		batteryVoltage: 54.4,
		loadPower: 420,
		gridPower: 16
	});
});

test('Solis: batteria in scarica negativa e immissione in rete negativa', () => {
	
	let dischargingRegisters: number[] = [...BATTERY_REGISTERS];
	dischargingRegisters[2] = 1;
	dischargingRegisters[17] = 1200;
	
	let snapshot = decodeSolisStatus(PV_REGISTERS, dischargingRegisters, [0, 2500]);
	
	assert.equal(snapshot.batteryPower, -1200);
	assert.equal(snapshot.gridPower, -2500);
});

test('Solis: contatore a zero dà 0 e non -0', () => {
	
	assert.ok(Object.is(decodeSolisStatus(PV_REGISTERS, BATTERY_REGISTERS, [0, 0]).gridPower, 0));
});


/* Canali e stato del dispositivo ====================================================================================== */

test('Solis: SOLAR_SYSTEM_MONITOR ha i cinque canali di misura, l\'external_id è il numero di serie', () => {
	
	let entities = deviceTypeToEntities(solisDevice(), solisCatalogItem);
	
	assert.equal(entities.hardware.externalId, 'SOLISTEST0000001');
	assert.equal(entities.hardware.lastKnownAddress, '192.168.1.27');
	assert.deepEqual(
		entities.channels.map((channel) => [channel.position, channel.channelKey, channel.unit, channel.vendorProperty, channel.writable]),
		[
			[0, 'pv_power', 'W', 'pvPower', false],
			[1, 'battery_power', 'W', 'batteryPower', false],
			[2, 'battery_soc', '%', 'batterySoc', false],
			[3, 'load_power', 'W', 'loadPower', false],
			[4, 'grid_power', 'W', 'gridPower', false]
		]
	);
});

test('Solis: una lettura riempie i canali, il lastTime e rende il dispositivo ONLINE', () => {
	
	let channels = deviceTypeToEntities(solisDevice(), solisCatalogItem).channels;
	let snapshot = decodeSolisStatus(PV_REGISTERS, BATTERY_REGISTERS, METER_REGISTERS);
	let updated = applySolisStatus(solisDevice(), channels, snapshot, 1792843984000) as SensorType;
	
	assert.equal(updated.availability, 'ONLINE');
	assert.deepEqual(updated.channel, ['pv_power', 'battery_power', 'battery_soc', 'load_power', 'grid_power']);
	assert.deepEqual(updated.status, [4374, 3867, 64, 420, 16]);
	assert.deepEqual(updated.value, [4374, 3867, 64, 420, 16]);
	assert.deepEqual(updated.unit, ['W', 'W', '%', 'W', 'W']);
	assert.deepEqual(updated.lastTime, [1792843984000, 1792843984000, 1792843984000, 1792843984000, 1792843984000]);
	assert.deepEqual(updated.hardware.status, snapshot);
});


/* Client Modbus contro un server locale =============================================================================== */

// server Modbus finto: risponde alla funzione 4 con registri uguali all'indirizzo meno 33000, oppure con un'eccezione
const startFakeModbusServer = (exceptionAddress: number | null): Promise<Server> => (
	new Promise<Server>((resolve: (server: Server) => void) => {
		
		let server: Server = createServer((socket: Socket) => {
			socket.on('data', (request: Buffer) => {
				
				let address: number = request.readUInt16BE(8);
				let count: number = request.readUInt16BE(10);
				
				if( address === exceptionAddress ) {
					let exception: Buffer = Buffer.alloc(9);
					request.copy(exception, 0, 0, 4);
					exception.writeUInt16BE(3, 4);
					exception.writeUInt8(request.readUInt8(6), 6);
					exception.writeUInt8(0x84, 7);
					exception.writeUInt8(2, 8);
					socket.write(exception);
					return;
				}
				
				let response: Buffer = Buffer.alloc(9 + 2 * count);
				request.copy(response, 0, 0, 4);
				response.writeUInt16BE(3 + 2 * count, 4);
				response.writeUInt8(request.readUInt8(6), 6);
				response.writeUInt8(4, 7);
				response.writeUInt8(2 * count, 8);
				Array
					.from({length: count})
					.forEach((_value: unknown, index: number) => response.writeUInt16BE(address - 33000 + index, 9 + 2 * index))
				;
				// risposta in due pezzi, per provare l'accumulo
				socket.write(response.subarray(0, 5));
				setTimeout(() => socket.write(response.subarray(5)), 5);
			});
		});
		
		server.listen(0, '127.0.0.1', () => resolve(server));
	})
);

test('Modbus: blocchi letti in sequenza su una connessione, anche con risposte spezzate', () => (
	startFakeModbusServer(null)
		.then((server: Server) => Promise.all([
			server,
			readModbusInputRegisters('127.0.0.1', (server.address() as AddressInfo).port, 1, [{address: 33000, count: 3}, {address: 33263, count: 2}], 2000)
		]))
		.then(([server, registers]: [Server, number[][]]) => {
			server.close();
			assert.deepEqual(registers, [[0, 1, 2], [263, 264]]);
		})
		.catch((e: any) => {
			log('errore nel test Modbus: lettura in sequenza dal server locale');
			log(e);
			return Promise.reject(e);
		})
));

test('Modbus: un\'eccezione del dispositivo rifiuta la lettura', () => (
	startFakeModbusServer(33263)
		.then((server: Server) => Promise.all([
			server,
			readModbusInputRegisters('127.0.0.1', (server.address() as AddressInfo).port, 1, [{address: 33000, count: 3}, {address: 33263, count: 2}], 2000)
				.then(() => null)
				.catch((e: any) => {
					log('errore atteso nel test Modbus: eccezione del server locale');
					log(e);
					return e;
				})
		]))
		.then(([server, error]: [Server, Error | null]) => {
			server.close();
			assert.ok(error instanceof Error);
			assert.match(error.message, /eccezione 2/);
		})
		.catch((e: any) => {
			log('errore nel test Modbus: eccezione del server locale non gestita');
			log(e);
			return Promise.reject(e);
		})
));


/* Controllo dell'indirizzo per la riconciliazione ===================================================================== */

// server Modbus finto con l'identità di un inverter: a ogni richiesta risponde con i registri 33000-33019
const startIdentityModbusServer = (identityRegisters: number[]): Promise<Server> => (
	new Promise<Server>((resolve: (server: Server) => void) => {
		
		let server: Server = createServer((socket: Socket) => {
			socket.on('data', (request: Buffer) => {
				
				let count: number = request.readUInt16BE(10);
				let response: Buffer = Buffer.alloc(9 + 2 * count);
				
				request.copy(response, 0, 0, 4);
				response.writeUInt16BE(3 + 2 * count, 4);
				response.writeUInt8(request.readUInt8(6), 6);
				response.writeUInt8(4, 7);
				response.writeUInt8(2 * count, 8);
				Array
					.from({length: count})
					.forEach((_value: unknown, index: number) => response.writeUInt16BE(identityRegisters[index] ?? 0, 9 + 2 * index))
				;
				socket.write(response);
			});
		});
		
		server.listen(0, '127.0.0.1', () => resolve(server));
	})
);

// porta del server finto per la durata del controllo, poi quella di prima
const confirmOnLocalPort = (port: number, serialNumber: string): Promise<boolean> => {
	
	let previousPort: string | undefined = process.env.LIPARIOS_SOLIS_MODBUS_PORT;
	process.env.LIPARIOS_SOLIS_MODBUS_PORT = ''+ port;
	
	return isSolisAddressConfirmed('127.0.0.1', serialNumber)
		.then((confirmed: boolean) => {
			process.env.LIPARIOS_SOLIS_MODBUS_PORT = previousPort;
			if( previousPort === undefined ) {
				delete process.env.LIPARIOS_SOLIS_MODBUS_PORT;
			}
			return confirmed;
		})
		.catch((e: any) => {
			log('errore nel test Solis: controllo dell\'indirizzo sul server locale');
			log(e);
			return Promise.reject(e);
		})
	;
};

test('Solis: l\'indirizzo è confermato se risponde l\'inverter con lo stesso numero di serie, non uno diverso', () => (
	startIdentityModbusServer([0x3173, 15, 30, 1, ...SERIAL_REGISTERS])
		.then((server: Server) => Promise.all([
			server,
			confirmOnLocalPort((server.address() as AddressInfo).port, 'SOLISTEST0000001'),
			confirmOnLocalPort((server.address() as AddressInfo).port, 'SOLISTEST0000002')
		]))
		.then(([server, sameInverter, otherInverter]: [Server, boolean, boolean]) => {
			server.close();
			assert.equal(sameInverter, true);
			assert.equal(otherInverter, false);
		})
		.catch((e: any) => {
			log('errore nel test Solis: conferma dell\'indirizzo per numero di serie');
			log(e);
			return Promise.reject(e);
		})
));

test('Solis: l\'indirizzo non è confermato se la porta Modbus rifiuta la connessione (altro dispositivo all\'IP)', () => (
	startIdentityModbusServer([])
		.then((server: Server) => {
			let port: number = (server.address() as AddressInfo).port;
			return Promise.all([port, new Promise<void>((resolve: () => void) => server.close(() => resolve()))]);
		})
		.then(([port]: [number, void]) => confirmOnLocalPort(port, 'SOLISTEST0000001'))
		.then((confirmed: boolean) => {
			assert.equal(confirmed, false);
		})
		.catch((e: any) => {
			log('errore nel test Solis: conferma dell\'indirizzo con la porta chiusa');
			log(e);
			return Promise.reject(e);
		})
));
