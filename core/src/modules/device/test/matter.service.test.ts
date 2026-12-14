import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test, {after, mock} from 'node:test';
import {DeviceType} from '../device.model';

// services/database apre il database già all'import: percorso temporaneo prima di caricare il service
const testDirectory = mkdtempSync(path.join(tmpdir(), 'liparios-matter-service-test-'));
process.env.LIPARIOS_DB = path.join(testDirectory, 'house.db');

after(() => {
	mock.restoreAll();
	rmSync(testDirectory, {recursive: true, force: true});
});

const loadService = () => import('../matter/matter.service');
const loadMatterAdapter = () => import('../matter/matter.adapter');

// nodo nativo come lo lascia la registrazione: IP con l'indirizzo del commissioning e MAC vuoto
const matterDevice = (): DeviceType => ({
	id: 21,
	family: 'matter',
	name: 'Robot',
	mac: '',
	ip: 'fe80::c28b:27ff:fe53:754e%en0:5540',
	hardware: {id: '1', name: 'Robot', gen: '', config: {}, status: {}},
	channel: [],
	status: [],
	lastTime: []
} as unknown as DeviceType);

// byte come li scrive plainState dell'adapter: un oggetto con gli indici come chiavi
const bytes = (values: number[]): Record<string, number> => Object.fromEntries(
	values.map((value: number, index: number) => [''+ index, value])
);

// interfacce del T50 letto il 28/11, con valori di prova: wlan1 spenta, wlan0 attiva, lo
const robotNetworkInterfaces = [
	{name: 'wlan1', isOperational: false, type: 1, hardwareAddress: bytes([2, 0, 0, 0, 0, 1]), iPv4Addresses: []},
	{name: 'wlan0', isOperational: true, type: 1, hardwareAddress: bytes([192, 139, 39, 83, 117, 78]), iPv4Addresses: [bytes([192, 168, 1, 50])]},
	{name: 'lo', isOperational: true, type: 0, hardwareAddress: bytes([0, 0, 0, 0, 0, 0]), iPv4Addresses: [bytes([127, 0, 0, 1])]}
];

// legge il dispositivo con il controller sostituito: nodeStatus con lo stato dato, watch senza effetti
const readWith = (status: Record<string, any>): Promise<DeviceType> => (
	Promise.all([loadService(), loadMatterAdapter()])
		.then(([service, matter]) => {
			const nodeStatusMock = mock.method(matter.matterAdapter, 'nodeStatus', () => Promise.resolve({status, online: true}));
			const watchMock = mock.method(matter.matterAdapter, 'watch', () => Promise.resolve());
			return (
				service.readMatterDevice(matterDevice(), [])
					.finally(() => {
						nodeStatusMock.mock.restore();
						watchMock.mock.restore();
					})
			);
		})
);

test('readMatterDevice: MAC e IPv4 dall\'interfaccia Wi-Fi attiva, non dall\'indirizzo del commissioning né da lo', () => (
	readWith({'0': {generalDiagnostics: {networkInterfaces: robotNetworkInterfaces}}, '1': {}})
		.then((device: DeviceType) => {
			assert.equal(device.mac, 'C0:8B:27:53:75:4E');
			assert.equal(device.ip, '192.168.1.50');
			assert.equal(device.availability, 'ONLINE');
		})
));

test('readMatterDevice: senza General Diagnostics restano MAC e IP del dispositivo', () => (
	readWith({'0': {basicInformation: {}}, '1': {}})
		.then((device: DeviceType) => {
			assert.equal(device.mac, '');
			assert.equal(device.ip, 'fe80::c28b:27ff:fe53:754e%en0:5540');
		})
));
