import assert from 'node:assert/strict';
import test from 'node:test';
import {
	addDeviceCacheListener,
	clearDeviceCache,
	getDevicesByMqttId,
	isDeviceCacheReady,
	listCachedDevices,
	putDeviceInCache,
	refreshDeviceInCache,
	removeDeviceFromCache,
	replaceDeviceCache
} from '../device.cache';
import {DeviceType} from '../device.model';

const device = (
	id: number,
	family: string
): DeviceType => ({
	id,
	family,
	hardware: {
		id: id,
		name: `Hardware ${id}`,
		gen: 1,
		config: {},
		status: {}
	},
	model: '',
	matter: {
		id: 0,
		mode: '',
		nodeID: 0,
		fabricID: 0,
		endpiontIDs: [],
		bridgeEndpiontIDs: []
	},
	name: `Device ${id}`,
	ip: '',
	mac: '',
	where: [],
	onMap: '',
	description: '',
	signalStatus: 0,
	cloud: '',
	firmware: '',
	updateAvailability: {},
	productName: '',
	hostName: '',
	availability: '',
	catalogItemId: '',
	type: {id: '', name: '', description: ''},
	category: {id: '', name: '', description: ''},
	svgIcon: '',
	emoj: '',
	imgIcon: '',
	picture: '',
	channel: [],
	status: [],
	lastTime: [],
	battery: null
});

test('sostituisce la cache e indicizza soltanto i dispositivi MQTT', () => {
	clearDeviceCache();

	const shelly = device(1, 'shelly');
	const matter = device(2, 'matter');

	replaceDeviceCache([
		{device: shelly, mqttDeviceId: 'shelly-1'},
		{device: matter, mqttDeviceId: null}
	]);

	assert.equal(isDeviceCacheReady(), true);
	assert.deepEqual(listCachedDevices(), [shelly, matter]);
	assert.deepEqual(getDevicesByMqttId('shelly-1'), [shelly]);
	assert.deepEqual(getDevicesByMqttId('matter-2'), []);

	clearDeviceCache();
	assert.equal(isDeviceCacheReady(), false);
});

// i listener sono più d'uno (Bridge Matter e WebSocket verso la PWA): ognuno riceve il dispositivo nuovo e quello di prima
test('avvisa tutti i listener con il dispositivo di prima', () => {
	clearDeviceCache();

	let firstCalls: Array<[string, DeviceType | null, DeviceType | null]> = [];
	let secondCalls: Array<[string, DeviceType | null, DeviceType | null]> = [];
	addDeviceCacheListener((deviceID: string, device: DeviceType | null, previous: DeviceType | null) => firstCalls.push([deviceID, device, previous]));
	addDeviceCacheListener((deviceID: string, device: DeviceType | null, previous: DeviceType | null) => secondCalls.push([deviceID, device, previous]));

	let off: DeviceType = {...device(3, 'shelly'), channel: ['output'], status: [false]};
	let on: DeviceType = {...off, status: [true]};

	replaceDeviceCache([{device: off, mqttDeviceId: 'shelly-3'}]);
	putDeviceInCache('shelly-3', on);
	refreshDeviceInCache(off);
	removeDeviceFromCache(3);

	let expectedCalls: Array<[string, DeviceType | null, DeviceType | null]> = [
		['3', off, null],
		['3', on, off],
		['3', off, on],
		['3', null, off]
	];
	assert.deepEqual(firstCalls, expectedCalls);
	assert.deepEqual(secondCalls, expectedCalls);

	clearDeviceCache();
});
