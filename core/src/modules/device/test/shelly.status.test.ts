import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test, {mock} from 'node:test';
import {Resolver} from 'node:dns/promises';
import {
	getShellyFullStatus,
	getShellyFeatureStatus,
	configureShellyGen1Mqtt,
	getShellyGen1Status,
	readShellySignalStatus,
	SHELLY_SIGNAL_UNKNOWN,
	ShellyRpcError,
	waitForShellyGen1Awake
} from '../shelly/shelly.sdk';

const originalFetch = globalThis.fetch;

const jsonResponse = (
	body: unknown,
	status: number = 200
): Response => new Response(
	JSON.stringify(body),
	{
		status,
		headers: {'content-type': 'application/json'}
	}
);

const withFetch = <T>(
	implementation: typeof fetch,
	operation: () => Promise<T>
): Promise<T> => {
	globalThis.fetch = implementation;

	return operation()
		.finally(() => {
			globalThis.fetch = originalFetch;
		});
};

test('legge lo stato Shelly con le 16 RPC fisse', () => {
	const requests: Array<{url: string; signal: AbortSignal | null}> = [];

	return withFetch(
		((input: string | URL | Request, init?: RequestInit) => {
			requests.push({
				url: String(input),
				signal: init?.signal ?? null
			});

			const url = String(input);

			if (url.endsWith('/rpc/MQTT.GetStatus')) {
				return Promise.resolve(jsonResponse({connected: true}));
			}

			if (url.endsWith('/rpc/Switch.GetStatus?id=0')) {
				return Promise.resolve(jsonResponse({id: 0, output: true}));
			}

			return Promise.resolve(jsonResponse({
				error: {
					code: -105,
					message: 'No handler'
				}
			}));
			}) as typeof fetch,
			() => getShellyFullStatus('192.168.1.20')
				.then(status => {
					assert.equal(requests.length, 16);
					assert.ok(requests.every(request => request.signal instanceof AbortSignal));
					assert.ok(requests.some(request => (
						request.url === 'http://192.168.1.20/rpc/MQTT.GetStatus'
					)));
					assert.ok(requests.some(request => (
						request.url === 'http://192.168.1.20/rpc/Switch.GetStatus?id=0'
					)));
					assert.deepEqual(status.MQTT, {connected: true});
					assert.deepEqual(status.Switch, {id: 0, output: true});
					assert.deepEqual(status.Cover, {});
					assert.deepEqual(status.Humidity, {});
				})
	);
});

test('restituisce un aggregato vuoto quando tutte le feature non sono disponibili', () => {
	let requestCount = 0;

	return withFetch(
		((input: string | URL | Request) => {
			requestCount += 1;
			return Promise.resolve(jsonResponse(
				{
					code: 404,
					message: `No handler for ${String(input)}`
				},
				404
			));
		}) as typeof fetch,
		() => getShellyFullStatus('192.168.1.24')
			.then(status => {
				assert.equal(requestCount, 16);
				assert.equal(Object.keys(status).length, 16);
				assert.ok(Object.values(status).every(value => (
					JSON.stringify(value) === '{}'
				)));
			})
	);
});

test('mantiene un errore reale quando il dispositivo è completamente irraggiungibile', () => (
	withFetch(
		(() => Promise.reject(new Error('host unreachable'))) as typeof fetch,
		() => getShellyFullStatus('192.168.1.25')
			.then(
				() => assert.fail('La lettura completa doveva fallire'),
				(error: unknown) => {
					assert.ok(error instanceof ShellyRpcError);
					assert.equal(error.kind, 'NETWORK');
				}
			)
	)
));

test('propaga gli errori RPC senza trasformarli in oggetti vuoti', () => (
	withFetch(
		(() => Promise.resolve(jsonResponse({
			error: {
				code: -105,
				message: 'No handler for Switch.GetStatus'
			}
		}))) as typeof fetch,
		() => getShellyFeatureStatus('Switch', '192.168.1.21')
			.then(
				() => assert.fail('La chiamata RPC doveva fallire'),
				(error: unknown) => {
					assert.ok(error instanceof ShellyRpcError);
					assert.equal(error.kind, 'RPC');
					assert.equal(error.rpcCode, -105);
				}
			)
	)
));

test('distingue timeout e mancata raggiungibilità del dispositivo', () => (
	withFetch(
		(() => {
			const error = new Error('request timed out');
			error.name = 'TimeoutError';
			return Promise.reject(error);
		}) as typeof fetch,
			() => getShellyFeatureStatus('Shelly', '192.168.1.22')
			.then(
				() => assert.fail('La lettura doveva andare in timeout'),
				(error: unknown) => {
					assert.ok(error instanceof ShellyRpcError);
					assert.equal(error.kind, 'TIMEOUT');
				}
			)
	)
));

test('rifiuta gli errori HTTP prima di usare il payload', () => (
	withFetch(
		(() => Promise.resolve(jsonResponse(
			{message: 'unauthorized'},
			401
		))) as typeof fetch,
			() => getShellyFeatureStatus('Shelly', '192.168.1.23')
			.then(
				() => assert.fail('La lettura HTTP doveva fallire'),
				(error: unknown) => {
					assert.ok(error instanceof ShellyRpcError);
					assert.equal(error.kind, 'HTTP');
					assert.equal(error.httpStatus, 401);
				}
			)
	)
));


test('readShellySignalStatus legge l\'RSSI dallo status corrente', () => {
	assert.equal(
		readShellySignalStatus({WiFi: {rssi: -55, sta_ip: '192.168.1.20'}}),
		-55
	);
});

test('readShellySignalStatus segnala non letto quando manca il componente WiFi', () => {
	assert.equal(readShellySignalStatus({Switch: {output: true}}), SHELLY_SIGNAL_UNKNOWN);
	assert.equal(readShellySignalStatus({WiFi: {}}), SHELLY_SIGNAL_UNKNOWN);
	assert.equal(readShellySignalStatus({WiFi: {rssi: null}}), SHELLY_SIGNAL_UNKNOWN);
	assert.equal(readShellySignalStatus({}), SHELLY_SIGNAL_UNKNOWN);
	assert.equal(readShellySignalStatus(null), SHELLY_SIGNAL_UNKNOWN);
});

test('il valore di RSSI non letto resta fuori dal dominio delle misure reali', () => {
	// L'RSSI e in dBm ed e sempre negativo: 0 non e ottenibile da una misura.
	assert.equal(SHELLY_SIGNAL_UNKNOWN, 0);
	assert.ok(SHELLY_SIGNAL_UNKNOWN >= 0);
});

test('ricerca dispositivi: lo Shelly H&T Gen1 riceve id dal MAC e modello dal type', () => {
	// shelly.service carica il database all'import: percorso temporaneo
	const testDirectory = mkdtempSync(path.join(tmpdir(), 'liparios-shelly-gen1-identity-test-'));
	process.env.LIPARIOS_DB = path.join(testDirectory, 'house.db');

	// risposta reale di /shelly di un H&T Gen1: niente id, niente gen, niente model
	globalThis.fetch = (() => Promise.resolve(jsonResponse({
		type: 'SHHT-1', mac: 'C8C9A33CCFC8', auth: false, fw: '20230913-112531/v1.14.0-gcb84623', discoverable: false, sleep_mode: true
	}))) as typeof fetch;

	return (
		import('../shelly/shelly.service')
			.then(({enrichShellyDevices}) => enrichShellyDevices([{
				ip: '192.168.1.26', mac: 'C8:C9:A3:3C:CF:C8', vendor: 'Espressif', privateMac: false,
				deviceManufacturer: null, productName: null, hostname: null, deviceType: null, operatingSystem: null,
				httpTitle: null, identificationSource: null, shelly: null, services: []
			}]))
			.then(([identity]) => {
				assert.equal(identity.shelly?.id, 'shellyht-3CCFC8');
				assert.equal(identity.shelly?.model, 'SHHT-1');
				assert.equal(identity.shelly?.generation, 1);
				assert.equal(identity.productName, 'Shelly H&T');
			})
			.finally(() => {
				globalThis.fetch = originalFetch;
				rmSync(testDirectory, {recursive: true, force: true});
			})
	);
});

test('registrazione: un Gen1 si riconosce dalla generazione in ogni forma o, se manca, dal modello', () => {
	// shelly.service carica il database all'import: percorso temporaneo
	const testDirectory = mkdtempSync(path.join(tmpdir(), 'liparios-shelly-gen1-detection-test-'));
	process.env.LIPARIOS_DB = path.join(testDirectory, 'house.db');

	const shellyDevice = (gen: unknown, model: string): any => ({hardware: {id: '', name: '', gen, config: {}, status: {}}, model});

	return (
		import('../shelly/shelly.service')
			.then(({isShellyGen1Device}) => {
				assert.equal(isShellyGen1Device(shellyDevice(1, '')), true);
				assert.equal(isShellyGen1Device(shellyDevice('1', '')), true);
				assert.equal(isShellyGen1Device(shellyDevice('Gen1', '')), true);
				assert.equal(isShellyGen1Device(shellyDevice('', 'SHHT-1')), true);
				assert.equal(isShellyGen1Device(shellyDevice(undefined, 'SHHT-1')), true);
				assert.equal(isShellyGen1Device(shellyDevice(3, 'SHHT-1')), false);
				assert.equal(isShellyGen1Device(shellyDevice('', 'S3SW-001P8EU')), false);
			})
			.finally(() => {
				rmSync(testDirectory, {recursive: true, force: true});
			})
	);
});

test('ricerca dispositivi: un Gen1 che dorme si completa o si aggiunge dall\'announce ricevuto dalla coda', () => {
	// subscriber e shelly.service caricano il database all'import: percorso temporaneo
	const testDirectory = mkdtempSync(path.join(tmpdir(), 'liparios-shelly-gen1-announce-test-'));
	process.env.LIPARIOS_DB = path.join(testDirectory, 'house.db');

	// il sensore dorme: /shelly non risponde
	globalThis.fetch = (() => Promise.reject(new TypeError('fetch failed'))) as typeof fetch;

	const scanned = (ip: string, mac: string): any => ({
		ip, mac, vendor: 'Espressif', privateMac: false, deviceManufacturer: null, productName: null, hostname: null,
		deviceType: null, operatingSystem: null, httpTitle: null, identificationSource: null, shelly: null, services: []
	});

	return (
		Promise.all([import('../mqtt/subscriber'), import('../shelly/shelly.service')])
			.then(([{rememberShellyGen1Announce}, {enrichShellyDevices}]) => {
				// announce reale del 22/10 e uno di un secondo sensore che la scansione non trova
				rememberShellyGen1Announce({id: 'shellyht-3CCFC8', model: 'SHHT-1', mac: 'C8C9A33CCFC8', ip: '192.168.1.26', new_fw: false, fw_ver: '20230913-112531/v1.14.0-gcb84623'});
				rememberShellyGen1Announce({id: 'shellyht-0A0B0C', model: 'SHHT-1', mac: 'C8C9A30A0B0C', ip: '192.168.1.27'});
				// announce incompleto: ignorato
				rememberShellyGen1Announce({id: 'shellyht-FFFFFF', model: 'SHHT-1'});

				return enrichShellyDevices([scanned('192.168.1.26', 'C8:C9:A3:3C:CF:C8')]);
			})
			.then((identities) => {
				assert.equal(identities.length, 2);
				assert.equal(identities[0].deviceManufacturer, 'Shelly');
				assert.equal(identities[0].shelly?.id, 'shellyht-3CCFC8');
				assert.equal(identities[0].shelly?.generation, 1);
				assert.equal(identities[0].shelly?.model, 'SHHT-1');
				assert.equal(identities[1].ip, '192.168.1.27');
				assert.equal(identities[1].mac, 'C8:C9:A3:0A:0B:0C');
				assert.equal(identities[1].shelly?.id, 'shellyht-0A0B0C');
				assert.equal(identities[1].productName, 'Shelly H&T');
			})
			.finally(() => {
				globalThis.fetch = originalFetch;
				rmSync(testDirectory, {recursive: true, force: true});
			})
	);
});

test('Gen1 nuovo: l\'attesa del risveglio riprova finché il sensore risponde o scade il tempo', () => {
	let calls: number = 0;
	// primo tentativo: dorme; secondo: risponde
	globalThis.fetch = (() => {
		calls++;
		return calls === 1
			? Promise.reject(new TypeError('fetch failed'))
			: Promise.resolve(jsonResponse({type: 'SHHT-1', mac: 'C8C9A33CCFC8'}));
	}) as typeof fetch;

	return (
		waitForShellyGen1Awake('192.168.1.26', 10_000)
			.then((awake: boolean) => {
				assert.equal(awake, true);
				assert.equal(calls, 2);

				globalThis.fetch = (() => Promise.reject(new TypeError('fetch failed'))) as typeof fetch;
				return waitForShellyGen1Awake('192.168.1.26', 1);
			})
			.then((awake: boolean) => assert.equal(awake, false))
			.finally(() => {
				globalThis.fetch = originalFetch;
			})
	);
});

test('Gen1 nuovo: configurazione MQTT con cloud spento, mqtt_id = id del dispositivo e riavvio', () => {
	const urls: URL[] = [];
	const environment = {
		LIPARIOS_MQTT_ADVERTISED_HOST: '192.168.1.34',
		LIPARIOS_MQTT_PORT: '1883',
		LIPARIOS_SHELLY_MQTT_USERNAME: 'utente-prova',
		LIPARIOS_SHELLY_MQTT_PASSWORD: 'password di prova'
	};
	const previous = Object.fromEntries(Object.keys(environment).map((key: string) => [key, process.env[key]]));
	Object.assign(process.env, environment);

	globalThis.fetch = ((input: string | URL | Request) => {
		urls.push(new URL(String(input)));
		return Promise.resolve(jsonResponse({mqtt: {enable: true, server: '192.168.1.34:1883', user: 'utente-prova', id: 'shellyht-3CCFC8'}}));
	}) as typeof fetch;

	return (
		configureShellyGen1Mqtt('192.168.1.26', 'shellyht-3CCFC8')
			.then((mqttSettings: Record<string, unknown>) => {
				assert.deepEqual(urls.map((url: URL) => url.pathname), ['/settings/cloud', '/settings', '/reboot']);
				assert.equal(urls[0].searchParams.get('enabled'), 'false');
				assert.equal(urls[1].searchParams.get('mqtt_enable'), 'true');
				assert.equal(urls[1].searchParams.get('mqtt_server'), '192.168.1.34:1883');
				assert.equal(urls[1].searchParams.get('mqtt_user'), 'utente-prova');
				assert.equal(urls[1].searchParams.get('mqtt_pass'), 'password di prova');
				assert.equal(urls[1].searchParams.get('mqtt_id'), 'shellyht-3CCFC8');
				// il risultato non riporta la password
				assert.deepEqual(mqttSettings, {enable: true, server: '192.168.1.34:1883', user: 'utente-prova', id: 'shellyht-3CCFC8'});
			})
			.finally(() => {
				globalThis.fetch = originalFetch;
				Object.entries(previous).forEach(([key, value]: [string, string | undefined]) => {
					if( value === undefined ) {
						delete process.env[key];
					}
					else {
						process.env[key] = value;
					}
				});
			})
	);
});

test('Gen1: /status dello Shelly EM diventa lo snapshot relay0, emeter0, emeter1 e wifi', () => {
	// valori reali letti il 22/10
	globalThis.fetch = (() => Promise.resolve(jsonResponse({
		wifi_sta: {connected: true, ip: '192.168.1.15', rssi: -39},
		relays: [{ison: true, has_timer: false, overpower: false, is_valid: true, source: 'input'}],
		emeters: [
			{power: 65.94, reactive: -513.23, voltage: 239.19, is_valid: true, total: 521344.1, total_returned: 2322572.8},
			{power: 468.09, reactive: -511.03, voltage: 239.19, is_valid: true, total: 2872922.9, total_returned: 305472.2}
		]
	}))) as typeof fetch;

	return (
		getShellyGen1Status('192.168.1.15')
			.then((snapshot: Record<string, unknown> | null) => {
				assert.deepEqual(snapshot, {
					wifi: {rssi: -39},
					relay0: {output: true},
					emeter0: {power: 65.94, voltage: 239.19, total: 521344.1},
					emeter1: {power: 468.09, voltage: 239.19, total: 2872922.9}
				});
				// il segnale si legge come per i Gen2
				assert.equal(readShellySignalStatus(snapshot), -39);
			})
			.finally(() => {
				globalThis.fetch = originalFetch;
			})
	);
});

test('ricerca dispositivi: lo Shelly EM Gen1 con longid riceve l\'id con il MAC intero', () => {
	const testDirectory = mkdtempSync(path.join(tmpdir(), 'liparios-shelly-gen1-em-identity-test-'));
	process.env.LIPARIOS_DB = path.join(testDirectory, 'house.db');

	// risposta reale di /shelly dello Shelly EM
	globalThis.fetch = (() => Promise.resolve(jsonResponse({
		type: 'SHEM', mac: '48E729679B08', auth: false, fw: '20210429-104036/v1.10.4-2-g9a159c1fb-release-1.10',
		longid: 1, num_outputs: 1, num_meters: 0, num_emeters: 2, report_period: 1
	}))) as typeof fetch;

	return (
		import('../shelly/shelly.service')
			.then(({enrichShellyDevices}) => enrichShellyDevices([{
				ip: '192.168.1.15', mac: '48:E7:29:67:9B:08', vendor: 'Espressif', privateMac: false,
				deviceManufacturer: null, productName: null, hostname: null, deviceType: null, operatingSystem: null,
				httpTitle: null, identificationSource: null, shelly: null, services: []
			}]))
			.then(([identity]) => {
				assert.equal(identity.shelly?.id, 'shellyem-48E729679B08');
				assert.equal(identity.shelly?.model, 'SHEM');
				assert.equal(identity.productName, 'Shelly EM');
			})
			.finally(() => {
				globalThis.fetch = originalFetch;
				rmSync(testDirectory, {recursive: true, force: true});
			})
	);
});

test('registrazione: modello, id e generazione mancanti si leggono da /shelly (Shelly i4 Gen3 non riconosciuto dalla ricerca)', () => {
	// shelly.service carica il database all'import: percorso temporaneo
	const testDirectory = mkdtempSync(path.join(tmpdir(), 'liparios-shelly-identity-test-'));
	process.env.LIPARIOS_DB = path.join(testDirectory, 'house.db');

	// risposta reale di /shelly dell'i4 del 24/10
	const i4Identity = {name: null, id: 'shellyi4g3-dcb4d9d51348', mac: 'DCB4D9D51348', slot: 1, model: 'S3SN-0024X', gen: 3, fw_id: '20260120-145231/1.7.4-gf9878b6', ver: '1.7.4', app: 'I4G3', auth_en: false, auth_domain: null};
	const i4Device = (): any => ({ip: '192.168.1.47', mac: 'DC:B4:D9:D5:13:48', model: '', firmware: '', hardware: {name: ''}});
	let requestedUrls: string[] = [];

	return (
		import('../shelly/shelly.service')
			.then(({completeShellyIdentity}) => (
				withFetch(
					((input: string | URL | Request) => {
						requestedUrls.push(String(input));
						return Promise.resolve(jsonResponse(i4Identity));
					}) as typeof fetch,
					() => (
						completeShellyIdentity(i4Device())
							.then((device: any) => {
								assert.equal(device.model, 'S3SN-0024X');
								assert.equal(device.firmware, '1.7.4');
								assert.equal(device.hardware.id, 'shellyi4g3-dcb4d9d51348');
								assert.equal(device.hardware.gen, 3);
								assert.deepEqual(requestedUrls, ['http://192.168.1.47/shelly']);

								// dati completi dalla PWA: nessuna richiesta
								return completeShellyIdentity({...i4Device(), model: 'S3SN-0024X', hardware: {id: 'shellyi4g3-dcb4d9d51348', gen: 3}});
							})
							.then(() => {
								assert.equal(requestedUrls.length, 1);

								// MAC diverso da quello della ricerca: non è il dispositivo scelto
								return completeShellyIdentity({...i4Device(), mac: 'AA:BB:CC:DD:EE:FF'})
									.then(() => assert.fail('identità accettata con un MAC diverso'))
									.catch((e: any) => {
										assert.match(e.message, /Shelly non riconosciuto in 192.168.1.47/);
									});
							})
					)
				)
			))
			.finally(() => {
				rmSync(testDirectory, {recursive: true, force: true});
			})
	);
});

test('ricerca dispositivi: un indirizzo con nome host shelly* nel DNS è candidato anche senza produttore né porta 80 (Shelly i4 Gen3)', () => {
	// shelly.service carica il database all'import: percorso temporaneo
	const testDirectory = mkdtempSync(path.join(tmpdir(), 'liparios-shelly-hostname-test-'));
	process.env.LIPARIOS_DB = path.join(testDirectory, 'house.db');

	// nomi reali dal router del 24/10; il telefono non ha nome e non va interrogato
	const reverseNames: Record<string, string[]> = {
		'192.168.1.47': ['shellyi4g3-dcb4d9d51348.homenet.telecomitalia.it'],
		'192.168.1.60': ['iphone-di-vito.homenet.telecomitalia.it']
	};
	const reverse = mock.method(Resolver.prototype, 'reverse', (ip: string) => (
		reverseNames[ip]
			? Promise.resolve(reverseNames[ip])
			: Promise.reject(Object.assign(new Error('getHostByAddr ENOTFOUND'), {code: 'ENOTFOUND'}))
	));
	let requestedUrls: string[] = [];
	globalThis.fetch = ((input: string | URL | Request) => {
		requestedUrls.push(String(input));
		return Promise.resolve(jsonResponse({
			name: null, id: 'shellyi4g3-dcb4d9d51348', mac: 'DCB4D9D51348', slot: 1, model: 'S3SN-0024X', gen: 3,
			fw_id: '20260120-145231/1.7.4-gf9878b6', ver: '1.7.4', app: 'I4G3', auth_en: false, auth_domain: null
		}));
	}) as typeof fetch;

	const unknownHost = (ip: string, mac: string): any => ({
		ip, mac, vendor: null, privateMac: false,
		deviceManufacturer: null, productName: null, hostname: null, deviceType: null, operatingSystem: null,
		httpTitle: null, identificationSource: null, shelly: null, services: []
	});

	return (
		import('../shelly/shelly.service')
			.then(({enrichShellyDevices}) => enrichShellyDevices([
				unknownHost('192.168.1.47', 'DC:B4:D9:D5:13:48'),
				unknownHost('192.168.1.60', 'AA:BB:CC:00:11:22'),
				unknownHost('192.168.1.61', 'AA:BB:CC:00:11:33'),
				// nome già noto da nmap e non Shelly: niente DNS e niente /shelly
				{...unknownHost('192.168.1.62', 'AA:BB:CC:00:11:44'), hostname: 'stampante'}
			]))
			.then((identities: any[]) => {
				// gli announce Gen1 dei test precedenti restano in memoria: si guardano solo gli indirizzi di questo test
				let testIPs: string[] = ['192.168.1.47', '192.168.1.60', '192.168.1.61', '192.168.1.62'];
				let reversedIPs: string[] = reverse.mock.calls
					.map((call: any) => call.arguments[0])
					.filter((ip: string) => testIPs.includes(ip))
				;
				assert.deepEqual(requestedUrls.filter((url: string) => testIPs.some((ip: string) => url.includes(ip +'/'))), ['http://192.168.1.47/shelly']);
				assert.deepEqual(reversedIPs, ['192.168.1.47', '192.168.1.60', '192.168.1.61']);
				assert.equal(identities[0].shelly?.model, 'S3SN-0024X');
				assert.equal(identities[0].deviceManufacturer, 'Shelly');
				assert.equal(identities[1].shelly, null);
				assert.equal(identities[3].shelly, null);
			})
			.finally(() => {
				mock.restoreAll();
				globalThis.fetch = originalFetch;
				rmSync(testDirectory, {recursive: true, force: true});
			})
	);
});

test('registrazione della tapparella tramite relè: profilo switch con riavvio e uscite 0 e 1 a impulso di 0,5 s', () => {
	// shelly.service carica il database all'import: percorso temporaneo
	const testDirectory = mkdtempSync(path.join(tmpdir(), 'liparios-shelly-relay-curtain-test-'));
	process.env.LIPARIOS_DB = path.join(testDirectory, 'house.db');

	let requests: Array<{url: string; body: unknown}> = [];
	let profile: string = 'cover';
	const relayCurtain = (type: string): any => ({ip: '192.168.1.80', mac: 'AA:BB:CC:DD:EE:01', type: {id: type, name: '', description: ''}});

	return (
		import('../shelly/shelly.service')
			.then(({applyShellyRelayCurtainMode}) => (
				withFetch(
					((input: string | URL | Request, init?: RequestInit) => {
						let url: string = String(input);
						requests.push({url, body: init?.body ? JSON.parse(String(init.body)) : null});
						if( url.endsWith('/rpc/Shelly.GetDeviceInfo') ) {
							return Promise.resolve(jsonResponse({id: 'shelly2pmg3-aabbccddee01', gen: 3, profile}));
						}
						if( url.endsWith('/rpc/Shelly.SetProfile') ) {
							let profileWas: string = profile;
							profile = 'switch';
							return Promise.resolve(jsonResponse({profile_was: profileWas}));
						}
						return Promise.resolve(jsonResponse(url.endsWith('/shelly') ? {id: 'shelly2pmg3-aabbccddee01'} : {restart_required: false}));
					}) as typeof fetch,
					() => (
						applyShellyRelayCurtainMode(relayCurtain('METERED_RELAY_CURTAIN'))
							.then(() => {
								assert.deepEqual(
									requests.map((request: {url: string; body: unknown}) => [request.url.replace('http://192.168.1.80', ''), request.body]),
									[
										['/rpc/Shelly.GetDeviceInfo', {}],
										['/rpc/Shelly.SetProfile', {name: 'switch'}],
										['/shelly', null],
										['/rpc/Switch.SetConfig', {id: 0, config: {auto_off: true, auto_off_delay: 0.5}}],
										['/rpc/Switch.SetConfig', {id: 1, config: {auto_off: true, auto_off_delay: 0.5}}]
									]
								);

								// già in profilo switch: nessun cambio di profilo né riavvio
								requests = [];
								return applyShellyRelayCurtainMode(relayCurtain('RELAY_CURTAIN'));
							})
							.then(() => {
								assert.deepEqual(
									requests.map((request: {url: string; body: unknown}) => request.url.replace('http://192.168.1.80', '')),
									['/rpc/Shelly.GetDeviceInfo', '/rpc/Switch.SetConfig', '/rpc/Switch.SetConfig']
								);

								// tapparella collegata al motore: nessuna richiesta
								requests = [];
								return applyShellyRelayCurtainMode(relayCurtain('METERED_CURTAIN'));
							})
							.then(() => {
								assert.equal(requests.length, 0);
							})
					)
				)
			))
			.finally(() => {
				rmSync(testDirectory, {recursive: true, force: true});
			})
	);
});
