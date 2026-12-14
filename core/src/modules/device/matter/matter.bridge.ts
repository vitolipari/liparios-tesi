import {DeviceType} from '../device.model';
import {addDeviceCacheListener, getDeviceFromCache, listCachedDevices, refreshDeviceInCache} from '../device.cache';
import {saveDeviceBridgeEndpoints} from '../device.repository';
import {MATTER_CHANNELS} from './matter.channels';
import {log} from "../../../utils/utils";

// matter.js si carica solo con require: esbuild risolve un import con la build ESM del pacchetto e un
// require con quella CJS, e con tutte e due nel bundle classi e behavior non si riconoscono fra loro
const {Endpoint, ServerNode} = require('@matter/main');
// Device type, behavior e cluster di matter.js stanno solo nei sotto-percorsi del pacchetto, che la
// moduleResolution "node" del Core non risolve per i tipi: si caricano con require, senza tipi
const {FabricManager} = require('@matter/main/protocol');
const {MeasurementType} = require('@matter/main/types');
const {PowerSource, ElectricalPowerMeasurement} = require('@matter/main/clusters');
const {AggregatorEndpoint} = require('@matter/main/endpoints/aggregator');
const {BridgedNodeEndpoint} = require('@matter/main/endpoints/bridged-node');
const {ElectricalSensorEndpoint} = require('@matter/main/endpoints/electrical-sensor');
const {OnOffLightDevice} = require('@matter/main/devices/on-off-light');
const {OnOffPlugInUnitDevice} = require('@matter/main/devices/on-off-plug-in-unit');
const {DimmableLightDevice} = require('@matter/main/devices/dimmable-light');
const {DimmablePlugInUnitDevice} = require('@matter/main/devices/dimmable-plug-in-unit');
const {TemperatureSensorDevice} = require('@matter/main/devices/temperature-sensor');
const {HumiditySensorDevice} = require('@matter/main/devices/humidity-sensor');
const {OnOffServer} = require('@matter/main/behaviors/on-off');
const {BridgedDeviceBasicInformationServer} = require('@matter/main/behaviors/bridged-device-basic-information');
const {PowerSourceServer} = require('@matter/main/behaviors/power-source');
const {PowerTopologyServer} = require('@matter/main/behaviors/power-topology');
const {ElectricalPowerMeasurementServer} = require('@matter/main/behaviors/electrical-power-measurement');
const {ElectricalEnergyMeasurementServer} = require('@matter/main/behaviors/electrical-energy-measurement');

// azione sul dispositivo LipariOS (act del service), passata all'avvio per non importare il service
type BridgeCommand = (deviceId: string, channel: string, action: string) => Promise<unknown>;

let bridge: any = null;
let aggregator: any = null;
let reason: string | null = null;
let command: BridgeCommand | null = null;
// endpoint pubblicato per dispositivo e firma delle sue parti, per ricrearlo solo se cambiano i canali
const bridged = new Map<string, {endpoint: any; signature: string}>();
// le sincronizzazioni passano una alla volta, così aggiunte e rimozioni non si sovrappongono
let queue: Promise<void> = Promise.resolve();

const isBridgeEnabled = (): boolean => process.env.LIPARIOS_MATTER_BRIDGE_ENABLED !== 'false';

const bridgePort = (): number => Number(process.env.LIPARIOS_MATTER_BRIDGE_PORT) || 5541;

// I comandi dagli ecosistemi (Apple, Google, Alexa) diventano azioni LipariOS sul canale output;
// lo stato Matter cambia solo se l'azione riesce, poi lo riallinea la cache
class LipariosOnOffServer extends OnOffServer {
	on(): Promise<void> {
		return bridgeCommand(this, 'output', 'POWER:ON', {onOff: true});
	}

	off(): Promise<void> {
		return bridgeCommand(this, 'output', 'POWER:OFF', {onOff: false});
	}

	toggle(): Promise<void> {
		const on = !(this as any).state.onOff;
		return bridgeCommand(this, 'output', on ? 'POWER:ON' : 'POWER:OFF', {onOff: on});
	}
}

// LevelControl del tipo dimmerabile (luce o presa), con le sue feature: moveToLevel e
// moveToLevelWithOnOff passano entrambi da moveToLevelLogic e diventano SET:<percentuale> su brightness.
// Con OnOff il dimmer si accende sopra il minimo e si spegne al minimo, come fa il dispositivo
const lipariosLevelControlServer = (deviceType: any): any => (
	class extends deviceType.behaviors.levelControl {
		moveToLevelLogic(level: number, transitionTime: number | null, withOnOff: boolean): Promise<void> {
			return bridgeCommand(this, 'brightness', `SET:${ Math.round(level * 100 / 254) }`, {currentLevel: level})
				.then(() => {
					if( withOnOff ) {
						(this as any).agent.get(OnOffServer).state.onOff = level > 1;
					}
				})
				.catch((e: any) => {
					log(`errore in moveToLevelLogic: livello ${level} dal Bridge`);
					log(e);
					return Promise.reject(e);
				});
		}
	}
);

// esegue l'azione sul canale per l'endpoint device-<id>-output e, se riesce, aggiorna lo stato del cluster
const bridgeCommand = (behavior: any, channel: string, action: string, state: Record<string, unknown>): Promise<void> => {
	const deviceId = String(behavior.endpoint.id).split('-')[1];

	if (!command) {
		return Promise.reject(new Error('Bridge Matter senza gestore dei comandi'));
	}

	return (
		command(deviceId, channel, action)
			.then(() => {
				Object.assign(behavior.state, state);
			})
			.catch((e: any) => {
				log(`errore in bridgeCommand: azione ${action} dal Bridge sul dispositivo ${deviceId}`);
				log(e);
				return Promise.reject(e);
			})
	);
};

// configurazione fissa richiesta dai cluster delle misure elettriche (corrente alternata, energia importata)
const accuracy = (measurementType: number, maxMeasuredValue: number) => ({
	measurementType,
	measured: true,
	minMeasuredValue: 0,
	maxMeasuredValue,
	accuracyRanges: [{rangeMin: 0, rangeMax: maxMeasuredValue, fixedMax: 1}]
});

// valori Matter dei canali indicati, raggruppati per cluster; un canale senza valore non si imposta
const channelValues = (device: DeviceType, keys: string[]): Record<string, any> => {
	const values: Record<string, any> = {};
	keys.forEach((key: string) => {
		const raw = device.status[device.channel.indexOf(key)];
		const value = (raw === null || raw === undefined) ? null : MATTER_CHANNELS[key].toMatter(raw);
		if (value !== null) {
			values[MATTER_CHANNELS[key].behavior] = {
				...values[MATTER_CHANNELS[key].behavior],
				[MATTER_CHANNELS[key].attribute]: value
			};
		}
	});
	return values;
};

// Parti Matter del dispositivo, ricavate dai canali secondo la tabella approvata il 20/10:
// output -> luce (uso LAMP, LED_STRIP) o presa, dimmerabile se c'è brightness; power/energy -> sensore elettrico;
// temperature e humidity -> sensori; battery -> PowerSource sul nodo bridged
const bridgedParts = (device: DeviceType): {name: string; type: any; keys: string[]; defaults: Record<string, any>}[] => {
	const has = (key: string): boolean => device.channel.includes(key);
	const isLight = ['LAMP', 'LED_STRIP'].includes(String(device.catalogItemId).toUpperCase());
	const dimmerType = isLight ? DimmableLightDevice : DimmablePlugInUnitDevice;

	return [
		has('output') && !has('brightness') && {
			name: 'output',
			type: (isLight ? OnOffLightDevice : OnOffPlugInUnitDevice).with(LipariosOnOffServer),
			keys: ['output'],
			defaults: {}
		},
		has('output') && has('brightness') && {
			name: 'output',
			type: dimmerType.with(LipariosOnOffServer, lipariosLevelControlServer(dimmerType)),
			keys: ['output', 'brightness'],
			defaults: {}
		},
		(has('power') || has('energy')) && {
			name: 'energy',
			type: ElectricalSensorEndpoint.with(
				PowerTopologyServer.with('NodeTopology'),
				ElectricalPowerMeasurementServer.with('AlternatingCurrent'),
				ElectricalEnergyMeasurementServer.with('ImportedEnergy', 'CumulativeEnergy')
			),
			keys: ['power', 'energy'].filter(has),
			defaults: {
				electricalPowerMeasurement: {
					powerMode: ElectricalPowerMeasurement.PowerMode.Ac,
					numberOfMeasurementTypes: 1,
					accuracy: [accuracy(MeasurementType.ActivePower, 100_000_000)],
					activePower: null
				},
				electricalEnergyMeasurement: {
					accuracy: accuracy(MeasurementType.ElectricalEnergy, 2 ** 40),
					cumulativeEnergyImported: null
				}
			}
		},
		has('temperature') && {
			name: 'temperature',
			type: TemperatureSensorDevice,
			keys: ['temperature'],
			defaults: {temperatureMeasurement: {measuredValue: null, minMeasuredValue: null, maxMeasuredValue: null}}
		},
		has('humidity') && {
			name: 'humidity',
			type: HumiditySensorDevice,
			keys: ['humidity'],
			defaults: {relativeHumidityMeasurement: {measuredValue: null, minMeasuredValue: null, maxMeasuredValue: null}}
		}
	].filter((part): part is {name: string; type: any; keys: string[]; defaults: Record<string, any>} => !!part);
};

// dati del nodo bridged: nome, produttore, raggiungibilità e, se c'è, il livello della batteria
const nodeValues = (device: DeviceType): Record<string, any> => ({
	bridgedDeviceBasicInformation: {
		nodeLabel: String(device.name || device.id).slice(0, 32),
		reachable: !['OFFLINE', 'ERROR'].includes(String(device.availability).toUpperCase())
	},
	...(device.channel.includes('battery') ? channelValues(device, ['battery']) : {})
});

// crea l'endpoint del dispositivo sotto l'aggregatore e ne salva i numeri (nodo e parti)
const addBridgedDevice = (deviceId: string, device: DeviceType, signature: string): Promise<void> => {
	const parts = bridgedParts(device);
	const hasBattery = device.channel.includes('battery');
	const endpoint = new Endpoint(
		hasBattery
			? BridgedNodeEndpoint.with(BridgedDeviceBasicInformationServer, PowerSourceServer.with('Battery'))
			: BridgedNodeEndpoint.with(BridgedDeviceBasicInformationServer),
		{
			id: `device-${deviceId}`,
			bridgedDeviceBasicInformation: {
				...nodeValues(device).bridgedDeviceBasicInformation,
				vendorName: String(device.family || 'LipariOS').slice(0, 32),
				productName: String(device.productName || device.model || device.type?.name || '').slice(0, 32),
				serialNumber: String((device.hardware as {id?: unknown})?.id ?? device.id).slice(0, 32)
			},
			...(hasBattery ? {
				powerSource: {
					status: PowerSource.PowerSourceStatus.Active,
					order: 0,
					description: 'Batteria',
					batChargeLevel: PowerSource.BatChargeLevel.Ok,
					batReplacementNeeded: false,
					batReplaceability: PowerSource.BatReplaceability.Unspecified,
					endpointList: [],
					...channelValues(device, ['battery']).powerSource
				}
			} : {}),
			// stato iniziale di ogni parte: configurazione fissa del cluster più i valori dei canali
			parts: parts.map(part => {
				const values = channelValues(device, part.keys);
				const behaviors = new Set([...Object.keys(part.defaults), ...Object.keys(values)]);
				return {
					type: part.type,
					id: `device-${deviceId}-${part.name}`,
					...Object.fromEntries([...behaviors].map((behavior: string) => (
						[behavior, {...part.defaults[behavior], ...values[behavior]}]
					)))
				};
			})
		}
	);

	return (
		aggregator.add(endpoint)
			.then(() => {
				bridged.set(deviceId, {endpoint, signature});
				const numbers: number[] = [endpoint.number, ...endpoint.parts.map((part: any) => part.number)];
				const saved = device.matter?.bridgeEndpiontIDs ?? [];
				const unchanged = saved.length === numbers.length && saved.every((value, index) => value === numbers[index]);
				return unchanged ? null : Promise.all([numbers, saveDeviceBridgeEndpoints(deviceId, numbers)]);
			})
			// endpoint nuovi o cambiati: si riportano anche nel DeviceType in cache
			.then((saved: [number[], void] | null) => {
				const latest = getDeviceFromCache(deviceId);
				if (saved && latest) {
					refreshDeviceInCache({
						...latest,
						matter: {
							id: latest.id,
							mode: latest.matter?.mode || 'BRIDGED',
							nodeID: latest.matter?.nodeID ?? '',
							fabricID: latest.matter?.fabricID ?? '',
							endpiontIDs: latest.matter?.endpiontIDs ?? [],
							bridgeEndpiontIDs: saved[0]
						}
					});
				}
			})
			.catch((e: any) => {
				log(`errore in addBridgedDevice: pubblicazione del dispositivo ${deviceId} sul Bridge`);
				log(e);
				return Promise.reject(e);
			})
	);
};

// porta l'endpoint del dispositivo allo stato della cache: lo crea, lo aggiorna o lo toglie
const applyBridgedDevice = (deviceId: string, device: DeviceType | null): Promise<void> => {
	const current = bridged.get(deviceId);
	const parts = device ? bridgedParts(device) : [];
	// nella firma anche il device type Matter della parte (luce o presa, dalla voce di catalogo): un endpoint
	// esistente non cambia tipo, quindi se il tipo cambia l'endpoint si ricrea
	const signature = parts.map(part => [part.name, part.type.deviceType, ...part.keys].join('+')).join(',') + (device?.channel.includes('battery') ? ',battery' : '');

	// nessuna parte esponibile o dispositivo rimosso: si toglie l'endpoint, se c'è
	if (!device || parts.length === 0 || (current && current.signature !== signature)) {
		bridged.delete(deviceId);
		const removal: Promise<void> = current ? current.endpoint.delete() : Promise.resolve();
		return (
			removal
				.then(() => (device && parts.length > 0) ? addBridgedDevice(deviceId, device, signature) : undefined)
				.catch((e: any) => {
					log(`errore in applyBridgedDevice: rimozione dell'endpoint del dispositivo ${deviceId}`);
					log(e);
					return Promise.reject(e);
				})
		);
	}

	if (!current) {
		return addBridgedDevice(deviceId, device, signature);
	}

	return (
		Promise.all([
			current.endpoint.set(nodeValues(device)),
			...parts.map(part => current.endpoint.parts.get(`device-${deviceId}-${part.name}`)
				.set(channelValues(device, part.keys)))
		])
			.then(() => undefined)
			.catch((e: any) => {
				log(`errore in applyBridgedDevice: aggiornamento dello stato del dispositivo ${deviceId}`);
				log(e);
				return Promise.reject(e);
			})
	);
};

// accoda la sincronizzazione di un dispositivo; un errore non blocca le successive
const syncBridgedDevice = (deviceId: string, device: DeviceType | null): void => {
	if (!aggregator) return;
	queue = queue
		.then(() => applyBridgedDevice(deviceId, device))
		.catch((e: any) => {
			log(`errore in syncBridgedDevice: sincronizzazione del dispositivo ${deviceId}`);
			log(e);
		});
};

// Avvia il Bridge (aggregatore Matter) e pubblica tutti i dispositivi della cache; da qui in poi ogni
// scrittura in cache aggiorna il suo endpoint. Va avviato dopo il controller, che imposta lo storage.
// Non rifiuta mai: se il Bridge non parte resta il motivo in matterBridgeStatus
export const startMatterBridge = (onCommand: BridgeCommand): Promise<void> => {
	command = onCommand;
	if (!isBridgeEnabled()) {
		reason = 'Bridge Matter disabilitato dalla configurazione';
		return Promise.resolve();
	}
	if (bridge) return Promise.resolve();

	const label = process.env.LIPARIOS_MATTER_FABRIC_LABEL || 'LipariOS Home';

	return (
		ServerNode.create({
			id: 'liparios-matter-bridge',
			network: {port: bridgePort()},
			productDescription: {name: 'LipariOS Bridge', deviceType: AggregatorEndpoint.deviceType},
			basicInformation: {
				vendorName: 'LipariOS',
				productName: 'LipariOS Bridge',
				productLabel: 'LipariOS Bridge',
				nodeLabel: label.slice(0, 32),
				serialNumber: 'liparios-bridge'
			}
		})
			.then((node: any) => {
				aggregator = new Endpoint(AggregatorEndpoint, {id: 'aggregator'});
				return Promise.all([node, node.add(aggregator)]);
			})
			.then(([node]: any[]) => Promise.all([node, node.start()]))
			.then(([node]: any[]) => {
				bridge = node;
				reason = null;
				addDeviceCacheListener(syncBridgedDevice);
				listCachedDevices().forEach((device: DeviceType) => syncBridgedDevice(String(device.id), device));
				log(`Bridge Matter avviato sulla porta ${bridgePort()}: ${listCachedDevices().length} dispositivi da pubblicare`);
			})
			.catch((e: any) => {
				reason = e instanceof Error ? e.message : String(e);
				aggregator = null;
				log('errore in startMatterBridge: avvio del Bridge Matter');
				log(e);
			})
	);
};

// stato del Bridge per la PWA: codici di pairing, ecosistemi collegati (fabric) e dispositivi pubblicati
// Quando un ecosistema toglie l'ultima fabric, matter.js riporta il Bridge ai valori di fabbrica e lo
// riavvia: finché non è di nuovo online lo stato non si legge e il Bridge risulta non pronto
export const matterBridgeStatus = () => {
	const online = Boolean(bridge?.lifecycle.isOnline);
	const commissioning = online ? bridge.state.commissioning : undefined;
	return {
		enabled: isBridgeEnabled(),
		ready: online,
		reason,
		port: bridgePort(),
		commissioned: Boolean(commissioning?.commissioned),
		manualPairingCode: commissioning?.pairingCodes?.manualPairingCode ?? null,
		qrPairingCode: commissioning?.pairingCodes?.qrPairingCode ?? null,
		fabrics: Object.values(commissioning?.fabrics ?? {}).map((fabric: any) => ({
			fabricIndex: Number(fabric.fabricIndex),
			label: String(fabric.label ?? ''),
			vendorId: Number(fabric.rootVendorId)
		})),
		devices: bridged.size
	};
};

// riapre la finestra di commissioning, per aggiungere il Bridge a un altro ecosistema (multi-admin)
export const openMatterBridgePairing = (): Promise<ReturnType<typeof matterBridgeStatus>> => {
	if (!bridge?.lifecycle.isOnline) {
		return Promise.reject(new Error(reason || 'Bridge Matter non pronto'));
	}
	return (
		bridge.act((agent: any) => agent.commissioning.enterCommissionableMode())
			.then(() => matterBridgeStatus())
			.catch((e: any) => {
				log('errore in openMatterBridgePairing: apertura della finestra di commissioning');
				log(e);
				return Promise.reject(e);
			})
	);
};

// toglie al Bridge la fabric di un ecosistema: quell'ecosistema non vede più i dispositivi LipariOS
export const removeMatterBridgeFabric = (fabricIndex: number): Promise<ReturnType<typeof matterBridgeStatus>> => {
	const fabric = bridge?.lifecycle.isOnline ? bridge.env.get(FabricManager).maybeFor(fabricIndex) : undefined;
	if (!fabric) {
		return Promise.reject(new Error(`Fabric ${fabricIndex} non trovato nel Bridge Matter`));
	}
	return (
		fabric.leave()
			.then(() => matterBridgeStatus())
			.catch((e: any) => {
				log(`errore in removeMatterBridgeFabric: rimozione della fabric ${fabricIndex}`);
				log(e);
				return Promise.reject(e);
			})
	);
};

