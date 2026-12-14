import {NextFunction, Request, Response} from 'express';
import {
	discoverDevices,
	getCommissioningJob,
	getIntegrations,
	listDeviceCatalog,
	listDeviceTaxonomy,
	listDevices, scanLocalNetwork,
	startMatterCommissioning,
	refreshDeviceStatus, searchForDevices, scheduleAction, deleteDevices, editDevice, refreshMacIp
} from './device.service';
import {listCachedDevices} from './device.cache';
import {isSleepingShelly, ShellyFamilyType} from './shelly/shelly.device.models';
import {
	AirConditionerType, BinaryStateSensor,
	CurtainType,
	DeviceCatalogItem,
	DeviceType, DimmerType, LightSensor, MeteredCurtainType, MeteredDimmerType,
	MeteredSwitchType, MovementSensor, RelayCurtainType, MeteredRelayCurtainType,
	NetworkIdentity, PowerMeterType,
	SolarSystemMonitorType,
	SwitchType,
	TemperatureHumiditySensor, WaterLevelSensor, ZoneType, TermostateType, RobotVacuumType
} from "./device.model";
import {addNewShellyDevice} from "./shelly";
import {listTuyaAccountDevices} from "./tuya/tuya.sdk";
import {isTuyaConfigured} from "./tuya/tuya.cloud";
import {TuyaFamilyType} from "./tuya/tuya.device.model";
import {isDeviceMqttReady} from "./mqtt/subscriber";
import {addNewTuyaDevice} from "./tuya/tuya.service";
import {addDeviceToRoom, getRooms} from "../room/room.service";
import {addNewMatterDevice} from "./matter/matter.service";
import {addNewSolisDevice} from "./solis";
import {matterBridgeStatus, openMatterBridgePairing, removeMatterBridgeFabric} from "./matter/matter.bridge";
import {searchTimers} from "../timer/timer.service";
import {reloadTimerAgenda} from "../timer/timer.controller";
import {FullTimerType} from "../timer/timer.models";
import {
	ScenarioDeviceAction,
	ScenarioSearchParamsRequestType,
	ScenarioTriggerType,
	ScenarioType
} from "../scenario/scenario.models";
import {getScenarios} from "../scenario/scenario.service";
import {reloadScenarioEngine} from "../scenario/scenario.controller";
import {getGroups} from "../group/group.service";
import {GroupType} from "../group/group.model";
import {ZoneEntityType} from "../room/room.repository";
import {getLastElementOr, log} from "../../utils/utils";
import {isShellyUnavailableError} from "./shelly/shelly.sdk";
import moment from "moment";
import {getDeviceStoricalDataRequest} from "../storical";

const rolesOf = (request: Request): string[] => {
	const roles = (request as any).user?.profile?.roles;
	if (Array.isArray(roles)) return roles;
	if (typeof roles === 'string') return roles.split(',').map(role => role.trim()).filter(Boolean);
	return [];
};



// ATTENZIONE sostituito con una procedura che controlla direttamente i permessi
// in ./middleware/permission.ts
// const requireDeviceManager = (request: Request, response: Response): boolean => {
// 	// controllo per ruolo
// 	if (rolesOf(request).some(role => role === 'MASTER' || role === 'OWNER' || role === 'FAMILY')) return true;
// 	// TODO controllo per autorizzazione concessa o richiesta
// 	// ...
// 	response.status(403).json({
// 		error: 'La gestione dei dispositivi richiede il ruolo MASTER, OWNER o FAMILY'
// 	});
// 	return false;
// };

// traduce l'errore nello stato HTTP giusto, dopo averlo scritto nel log
const handleError = (error: unknown, response: Response, next: NextFunction): void => {
	log('errore nella gestione dei dispositivi');
	log(error);
	if (error instanceof Error && /non trovato|not found/i.test(error.message)) {
		response.status(404).json({error: error.message});
		return;
	}
	if (error instanceof Error && /required|non valido|non è compatibile|non compatibile|non ancora supportato|non gestita|not valid/i.test(error.message)) {
		response.status(400).json({error: error.message});
		return;
	}
	if ((error as any)?.code?.startsWith('SQLITE_CONSTRAINT')) {
		response.status(409).json({error: 'Il dispositivo è già registrato', detail: (error as Error).message});
		return;
	}
	if (error instanceof Error && /non pronto/i.test(error.message)) {
		response.status(503).json({error: error.message});
		return;
	}
	// Shelly che non risponde nemmeno dopo la ricerca del nuovo indirizzo (timeout o rete)
	if (isShellyUnavailableError(error)) {
		response.status(504).json({error: 'Dispositivo non raggiungibile', detail: (error as Error).message});
		return;
	}
	next(error);
};

// valore testuale della query string, undefined se assente o vuoto
const queryText = (value: unknown): string | undefined => {
	const text = String(value ?? '').trim();
	return text || undefined;
};

// valori separati da virgola della query string, undefined se non ce n'è nessuno
const queryList = (value: unknown): string[] | undefined => {
	const values = String(value ?? '')
		.split(',')
		.map((item: string) => item.trim())
		.filter((item: string) => item !== '');
	return values.length > 0 ? values : undefined;
};

// dispositivo per gli elenchi (GET /devices): senza configurazione e stato letti dal dispositivo, che pesano più del
// resto e servono solo al dettaglio (GET /device/:id)
const deviceForList = (device: DeviceType): DeviceType => ({
	...device,
	hardware: {
		...device.hardware,
		config: null,
		status: null
	}
});

export const getDevices = (_request: Request, response: Response, next: NextFunction): void => {
	if( Object.keys(_request.query).length > 0 ) {
		searchDevice(_request, response, next);
	}
	else {
		listDevices()
			.then((devices: DeviceType[]) => response.json(devices.map(deviceForList)))
			.catch((error: any) => {
				log('errore in getDevices: elenco dei dispositivi');
				log(error);
				handleError(error, response, next);
			});
	}
};

// dettaglio di un dispositivo (GET /device/:id): il DeviceType completo, con configurazione e stato del dispositivo,
// dalla cache del Core; né il dispositivo né il cloud vengono interrogati
export const getDeviceRequest = (request: Request, response: Response, next: NextFunction): void => {

	let deviceID: number = parseInt(''+ request.params.id);
	if( !Number.isInteger(deviceID) || deviceID <= 0 ) {
		response.status(400).json({error: 'ID dispositivo non valido'});
		return;
	}

	listDevices()
		.then((devices: DeviceType[]) => {

			let device: DeviceType | null =
				devices
					.filter((listed: DeviceType) => parseInt(''+ listed.id) === deviceID)
					.reduce(getLastElementOr, null)
			;
			if( !device ) {
				response.status(404).json({error: `Dispositivo ${ deviceID } inesistente`});
				return;
			}

			response.json(device);
		})
		.catch((error: any) => {
			log(`errore in getDeviceRequest: lettura del dispositivo ${ deviceID }`);
			log(error);
			handleError(error, response, next);
		});
};

// I filtri a lista accettano più valori separati da virgola; lastTime è in
// minuti, signalStatus è il segnale minimo (RSSI in dBm, per esempio -70).
export const searchDevice = (request: Request, response: Response, next: NextFunction): void => {
	const params = {
		pageSize: parseInt(<string>request.query.pagesize)   || 100,
		pageNumber: parseInt(<string>request.query.pagenumber) || 1,
		name: queryText(request.query.name),
		family: queryText(request.query.family),
		model: queryText(request.query.model),
		description: queryText(request.query.description),
		firmware: queryText(request.query.firmware),
		productName: queryText(request.query.productName),
		hostName: queryText(request.query.hostName),
		matter: queryText(request.query.matter),
		ids: queryList(request.query.ids),
		ips: queryList(request.query.ips),
		macs: queryList(request.query.macs),
		zones: queryList(request.query.zones),
		channels: queryList(request.query.channels),
		types: queryList(request.query.types),
		categories: queryList(request.query.categories),
		usages: queryList(request.query.usages),
		catalogItemIds: queryList(request.query.catalogItemIds),
		status: queryList(request.query.status),
		availability: queryList(request.query.availability),
		lastTime: queryText(request.query.lastTime),
		signalStatus: queryText(request.query.signalStatus)
	};
	searchForDevices(params)
		.then((devices: DeviceType[]) => response.json(devices.map(deviceForList)))
		.catch((error: any) => {
			log('errore in searchDevice: ricerca dei dispositivi');
			log(error);
			handleError(error, response, next);
		});
};

export const getDeviceIntegrations = (_request: Request, response: Response, next: NextFunction): void => {
	getIntegrations()
		.then(result => response.json(result))
		.catch(error => handleError(error, response, next));
};

export const getTaxonomy = (_request: Request, response: Response, next: NextFunction): void => {
	listDeviceTaxonomy()
		.then(result => response.json(result))
		.catch(error => handleError(error, response, next));
};

export const getCatalog = (_request: Request, response: Response, next: NextFunction): void => {
	listDeviceCatalog()
		.then(result => response.json(result))
		.catch(error => handleError(error, response, next));
};

export const postDeviceDiscovery = (request: Request, response: Response, next: NextFunction): void => {
	// if (!requireDeviceManager(request, response)) return;
	discoverDevices(Number(request.body?.timeoutSeconds ?? 8))
		.then(devices => response.json(devices))
		.catch(error => handleError(error, response, next));
};

// controllo di MAC e IP chiesto dalla PWA a ogni avvio o refresh (POST /devices/addresses): gli stessi dispositivi
// del controllo all'avvio del Core, senza gli Shelly a batteria che dormono e farebbero partire ogni volta la scansione
export const refreshMacIpRequest = (request: Request, response: Response, next: NextFunction) => {
	
	refreshMacIp(
		listCachedDevices()
			.filter((device: DeviceType) => !isSleepingShelly(parseInt(''+ (device.hardware as ShellyFamilyType).gen), device.model))
	)
		.then((devices: DeviceType[]) => response.send({status: 'SUCCESS', data: devices.length, note: ''}))
		.catch((e: any) => {
			log('errore in refreshMacIpRequest: controllo di MAC e IP dei dispositivi');
			log(e);
			handleError(e, response, next);
		})
	;
}

export const postMatterCommission = (request: Request, response: Response, next: NextFunction): void => {
	// if (!requireDeviceManager(request, response)) return;
	startMatterCommissioning(request.body ?? {})
		.then(job => response.status(202).json(job))
		.catch(error => handleError(error, response, next));
};

export const getMatterCommissionJob = (request: Request, response: Response) => {
	// if (!requireDeviceManager(request, response)) return;
	const job = getCommissioningJob(String(request.params.jobId));
	if (!job) {
		response.status(404).json({error: 'Commissioning job non trovato'});
		return;
	}
	response.json(job);
};

// stato del Bridge Matter: codici di pairing, ecosistemi collegati e dispositivi pubblicati
export const getMatterBridge = (_request: Request, response: Response) => {
	response.json(matterBridgeStatus());
};

// riapre la finestra di commissioning del Bridge, per aggiungerlo a un altro ecosistema
export const postMatterBridgePairing = (_request: Request, response: Response, next: NextFunction): void => {
	openMatterBridgePairing()
		.then(status => response.json(status))
		.catch(error => handleError(error, response, next));
};

// toglie dal Bridge la fabric di un ecosistema
export const deleteMatterBridgeFabric = (request: Request, response: Response, next: NextFunction): void => {
	const fabricIndex = Number(request.params.fabricIndex);
	if (!Number.isInteger(fabricIndex) || fabricIndex < 1) {
		response.status(400).json({error: 'Indice della fabric non valido'});
		return;
	}
	removeMatterBridgeFabric(fabricIndex)
		.then(status => response.json(status))
		.catch(error => handleError(error, response, next));
};

export const addNewDevice = (request: Request, response: Response, next: NextFunction) => {

	/*
	{
		"id":0,
		"name":"Lampada Cucina",
		"ip":"192.168.1.5",
		"mac":"34:B7:DA:C5:BA:0C",
		"matter":{"id":0,"mode":"","nodeID":0,"fabricID":0,"endpiontIDs":[0],"bridgeEndpiontIDs":[0]},
		"catalogItemId":"",
		"type":{"id":"METERED_SWITCH","name":"Interruttore ON/OFF con misura","description":"Comando ON/OFF e misura della potenza o energia"},
		"category":{"id":"SENSOR_ACTUATOR","name":"Sensore e attuatore","description":"Produce misure e riceve comandi funzionali"},
		"family":"shelly",
		"model":"S3SW-001P8EU",
		"firmware":"1.1.99-minig3prod1",
		"hostName":"shelly1pmminig3-34b7dac5ba0c",
		"productName":"Shelly Mini 1PM Gen3",
		"where":{"id":0,"name":"","picture":""},
		"onMap":"",
		"description":"",
		"signalStatus":0,
		"cloud":"",
		"updateAvailability":{},
		"availability":"",
		"channel":[""],
		"status":[""],
		"lastTime":[""],
		"unit":[""],
		"value":[""],
		"minThreshold":[""],
		"maxThreshold":[""],
		"hardware":{ ... },
		"svgIcon":"icon-325",
		"emoj":"light_bulb",
		"imgIcon":"",
		"picture":""
	}
	 */



	// controllo permessi e autorizzazioni
	// if (!requireDeviceManager(request, response)) {
	// 	return;
	// }

	const family = String(request.params.family ?? '')
		.trim()
		.toLowerCase();

	if (family === 'shelly' && !isDeviceMqttReady()) {
		response.status(503).json({
			code: 'MQTT_NOT_READY',
			error: 'Il subscriber MQTT del CORE non è pronto'
		});
		return;
	}



	let newDevice: DeviceType | null = null;
	let selectedCatalogItem: DeviceCatalogItem | null = null;

	Promise.resolve()

		.then(() => listDeviceCatalog())


		.then((catalog: DeviceCatalogItem[]) => {



			const catalogItemId = String(
				request.body?.catalogItemId ?? ''
			).trim();

			const typeId = String(
				request.body?.type?.id ?? ''
			).trim();

			if (!catalogItemId) {
				throw new Error('catalogItemId required');
			}

			if (!typeId) {
				throw new Error('type.id required');
			}

			const catalogItem = catalog.find(
				item => item.id === catalogItemId
			);

			if (!catalogItem) {
				throw new Error(`catalogItemId non valido: ${catalogItemId}`);
			}

			if (!catalogItem.compatibleTypes.includes(typeId)) {
				throw new Error(
					`Il tipo ${typeId} non è compatibile con ${catalogItemId}`
				);
			}

			selectedCatalogItem = catalogItem;

			switch (request.body.type.id) {

				case 'METERED_SWITCH':
					newDevice = request.body as MeteredSwitchType;
					break;

				case 'SWITCH':
					newDevice = request.body as SwitchType;
					break;
					
				case 'TEMPERATURE_HUMIDITY_SENSOR':
					newDevice = request.body as TemperatureHumiditySensor;
					break;
					
				case 'LIGHT_SENSOR':
					newDevice = request.body as LightSensor;
					break;
				
				case 'DIMMER':
					newDevice = request.body as DimmerType;
					break;
				
				case 'METERED_DIMMER':
					newDevice = request.body as MeteredDimmerType;
					break;
				
				case 'CURTAIN':
					newDevice = request.body as CurtainType;
					break;
				
				case 'METERED_CURTAIN':
					newDevice = request.body as MeteredCurtainType;
					break;

				case 'RELAY_CURTAIN':
					newDevice = request.body as RelayCurtainType;
					break;
				
				case 'METERED_RELAY_CURTAIN':
					newDevice = request.body as MeteredRelayCurtainType;
					break;
				
				case 'MOVEMENT_SENSOR':
					newDevice = request.body as MovementSensor;
					break;
				
				case 'WATER_LEVEL_SENSOR':
					newDevice = request.body as WaterLevelSensor;
					break;

				case 'POWER_METER':
					newDevice = request.body as PowerMeterType;
					break;
				
				case 'SENSING_AIR_CONDITIONER':
					newDevice = request.body as AirConditionerType;
					break;
				
				case 'SOLAR_SYSTEM_MONITOR':
					newDevice = request.body as SolarSystemMonitorType;
					break;
				
				case 'BINARY_STATE_SENSOR':
					newDevice = request.body as BinaryStateSensor;
					break;
				
				case 'THERMOSTAT':
					newDevice = request.body as TermostateType;
					break;

				case 'ROBOT_VACUUM':
					newDevice = request.body as RobotVacuumType;
					break;
					
				case 'MOTORIZED_CANOPY':
				case 'MOTORIZED_DYNAMIC_CANOPY':
				case 'MOVEMENT_SENSOR_SWITCH':
				case 'LIGHT_SENSOR_SWITCH':
				case 'FIRE_SENSOR':
				case 'TV':
				case 'GAME_CONSOLE':
				case 'PRINTER':
				case 'THREE_D_PRINTER':
				case 'ENERGY_METER':
				case 'HEADPHONES':
				case 'SPEAKER':
				case 'COLOR_DIMMER':
				case 'GATE':
				case 'DOOR':
				case 'CAR':
				case 'ELECTRIC_CAR':
				case 'MOTORCYCLE':
				case 'ELECTRIC_SCOOTER':
				case 'ELECTRIC_BICYCLE':
				case 'GPS_TAG':
				case 'SMART_WATCH':
				default:
					throw new Error(`Tipo non ancora supportato: ${typeId}`);
			}

		})


		.then(() => {

			log('controllo su family');
			log(request.params.family);

			if (!newDevice || !selectedCatalogItem) {
				return Promise.reject(
					new Error(
						'Dispositivo o voce di catalogo non disponibili'
					)
				);
			}
			switch (family) {
				case 'shelly':
					return addNewShellyDevice(newDevice, selectedCatalogItem);
				
				case 'tuya':
					return addNewTuyaDevice(newDevice, selectedCatalogItem);

				// nodo già commissionato con POST /devices/matter/commission: hardware.id è il node ID
				case 'matter':
					return addNewMatterDevice(newDevice, selectedCatalogItem);
				
				// inverter via Modbus TCP: dalla PWA arriva solo l'indirizzo IP
				case 'solis':
					return addNewSolisDevice(newDevice, selectedCatalogItem);
				
				default:
					return Promise.reject(
						new Error(`Famiglia ${family} non gestita dal server`)
					);
			}

			// se parte questo return non ha trovato la family
			// return Promise.reject(`Famiglia ${ request.params.family } non gestita dal server`);

		})

		// aggiunto alla stanza
		.then((data: DeviceType) => (
				Promise.all(
									(newDevice?.where ?? []).map((zone: ZoneType) => addDeviceToRoom(data.id, zone.id))
								)
								.then(() => data)
							.catch((e: any) => {
							log('errore in addDevice: associazione del dispositivo alle zone');
							log(e);
							return Promise.reject(e);
						})
		))

		.then((data: any) => {
			log('pacchetto dati del dispositivo');
			log(data);
			response.send(data);
		})

		// handleError scrive il log e trasforma gli errori del payload in 400, invece di un 500
		.catch((error: unknown) => handleError(error, response, next));

}


/**
 * Discovery cloud-first per Tuya.
 *
 * Non passa da `scanLocalNetwork`: un dispositivo Tuya a batteria non compare
 * sulla LAN — verificato sul campo, 25 minuti di ascolto senza un annuncio
 * mentre il cloud lo dichiarava `online`. L'elenco autorevole è quello
 * dell'account app collegato al progetto cloud.
 *
 * Speculare a `netScanUnknownDevices`, che filtra per MAC: qui la chiave di
 * identità è il Tuya Device ID, che è anche l'`external_id` dell'hardware.
 */
export const getTuyaCloudDevices = (request: Request, response: Response, next: NextFunction): void => {
	// if (!requireDeviceManager(request, response)) return;

	if (!isTuyaConfigured()) {
		response.status(503).json({
			code: 'TUYA_NOT_CONFIGURED',
			error: 'Integrazione Tuya non abilitata o credenziali non configurate'
		});
		return;
	}

	Promise.all([listTuyaAccountDevices(), listDevices()])
		.then(([cloudDevices, devices]) => {
			const registered = new Set(
				devices
					.filter(device => String(device.family ?? '').toLowerCase() === 'tuya')
					.map(device => String((device.hardware as TuyaFamilyType)?.id ?? ''))
					.filter(externalId => externalId !== '')
			);

			response.json(
				cloudDevices.filter(device => !registered.has(device.id))
			);
		})
		.catch(error => handleError(error, response, next));
};


export const netScan = (request: Request, response: Response): any => {
	log('controller per netscan');
	return (
		scanLocalNetwork()
			.then((result: any) => {
				log('controller risposta per netScan dei dispositivi');
				response.send(result)
			})
			.catch((e: any) => {
				log('errore in netScan');
				log(e);
				response.status(400).send(e);
			})
	)
}


// la scansione della rete serve solo a chi può aggiungere dispositivi
export const netScanUnknownDevices = (request: Request, response: Response, next: NextFunction): any => {
	// if (!requireDeviceManager(request, response)) return;
	log('controller per netScanUnknownDevices');
	return (
		scanLocalNetwork()
			.then((result: NetworkIdentity[]) => {
				
				listDevices()
					.then((devices: DeviceType[]) => {
						
						log('controller risposta per netScanUnknownDevices');
						log(devices.map((device: DeviceType) => device.mac));
						log(result.map((device: NetworkIdentity) => device.mac));
						response.send(
							result
								.filter((ipDev: NetworkIdentity) => !devices.map((device: DeviceType) => device.mac).includes( ipDev.mac ))
						)
						
					})
					.catch((e: any) => handleError(e, response, next))
				
			})
			.catch((e: any) => {
				log('errore in netScanUnknownDevices');
				log(e);
				response.status(400).send(e);
			})
	)
}


export const retrieveDeviceStatusRequest = (request: Request, response: Response, next: NextFunction) => {
	const requestedId = request.params.id;
	const deviceID = Array.isArray(requestedId)
		? requestedId[0]
		: requestedId;

	if (!deviceID) {
		response.status(400).json({error: 'ID dispositivo non valido'});
		return;
	}

	log(`get device status ${ deviceID }`);
	refreshDeviceStatus(deviceID)
		.then(device => response.json(device))
		.catch(error => handleError(error, response, next));
}

// TODO lettura della configurazione: finché non c'è, la rotta risponde subito invece di restare appesa
export const retrieveDeviceConfigRequest = (_request: Request, response: Response) => {
	response.status(501).json({error: 'Lettura della configurazione non ancora implementata'});
}

// TODO lettura di configurazione e stato: finché non c'è, la rotta risponde subito invece di restare appesa
export const retrieveDeviceConfigAndStatusRequest = (_request: Request, response: Response) => {
	response.status(501).json({error: 'Lettura di configurazione e stato non ancora implementata'});
}




export const retrieveDeviceTimersRequest = (request: Request, response: Response, next: NextFunction) => {
	
	let timerParams: any = {
		pagesize:           100,
		pagenumber:         1,
		name:               null,
		has_holidays:       null,
		idf:                1,
		idt:                Math.pow(2, 30),
	}
	
	
	
	let slotParams = {
		startat:            undefined,
		stopat:             undefined
	}
	
	
	searchTimers(timerParams, slotParams)
		.then((timers: FullTimerType[]) => {
			
			response.send(
				timers
					.filter((timer: FullTimerType) => (
						timer.devices
							.some((device: DeviceType) => device.id === parseInt(''+ request.params.id))
					))
			)
		})
		.catch((e: any) => {
			log('errore al search timers');
			log(e);
			next(e);
		})

	
}

export const retrieveDeviceRoomsRequest = (request: Request, response: Response, next: NextFunction) => {
	// valori di default per il fallback
	let pageSize: number = 100;
	let pageNumber: number = 1;
	let filterBy_name: string = '';
	let idRange: number[] = [];
	let filterBy_idRange: number[] = [1, Math.pow(2, 30)];    // tutti
	let devicesIds: number[] = [parseInt('' + request.params.id)];
	
	
	let params = {
		pageSize,
		pageNumber,
		filterBy_name,
		filterBy_idRange,
		devicesIds
	}
	
	
	getRooms(params)
		.then((result) => {
			response.send(result.reduce(getLastElementOr, null as unknown as ZoneType))
		})
		.catch((e: any) => {
			log('errore al search rooms');
			log(e);
			next(e)
		})
	;
}



export const deviceStoricalDataRequest = (request: Request, response: Response, next: NextFunction) => {
	
	
	let searchParams = {
		
		// id=15
		device: isNaN( parseInt(''+ (request.params.id || 0)) ) ? 0 : parseInt(''+ (request.params.id)),
		
		// pagesize=100
		pagesize: parseInt(<string>request.query.pagesize) || 100,
		
		// pagenumber=1
		pagenumber: parseInt(<string>request.query.pagenumber) || 1,
		
		// from=2026-01-01
		from: <string>request.query.from || '2000-01-01',

		// to=2026-11-09
		to: <string>request.query.to || moment().format('YYYY-MM-DD'),
		
		// measures=1 solo le misure (grafici), measures=0 solo gli eventi; senza il parametro tutti e due
		measures: (request.query.measures === undefined)
			? undefined
			: ((request.query.measures === 'true' || request.query.measures === '1') ? 1 : 0),

		// range=24h (anche 7d, 30d, 1y, inf): misure come medie a fasce di tempo, dall'inizio del range a ora
		range: <string>request.query.range || '',

	}
	
	if( searchParams.device > 0 ) {
		getDeviceStoricalDataRequest( searchParams )
			.then((result) => {
				log('ritorno della query di ricerca');
				// log( result );
				response.send(result)
			})
			.catch((e: any) => {
				log('errore al search deviceStoricalData');
				log(e);
				next(e)
			})
		;
	}
	else {
		next('id device non valido');
	}
	
	
	
}



export const retrieveDeviceGroupsRequest = (request: Request, response: Response, next: NextFunction) => {
	
	// valori di default per il fallback
	let pageSize: number            = 100;
	let pageNumber: number          = 1;
	let filterBy_name: string        = '';
	let idRange: number[]           = [];
	let filterBy_idRange: number[]   = [1, Math.pow(2, 30)];    // tutti
	let devicesIds: number[] = [parseInt(''+ request.params.id)];
	
	
	let params = {
		pageSize,
		pageNumber,
		filterBy_name,
		filterBy_idRange,
		devicesIds
	}
	
	return (
		getGroups(params)
			.then((result: GroupType[]) => {
				response.send(result)
			})
			.catch((e: any) => {
				log('errore al search groups');
				log(e);
				response.status(400).send(e);
			})
	)
	
}


export const retrieveDeviceScenariosRequest = (request: Request, response: Response, next: NextFunction) => {
	
	
	let params: ScenarioSearchParamsRequestType = {
		id: undefined,
		ids: undefined,
		filter_by_id_range: undefined,
		name: undefined,
		enabled: undefined,
		pagesize: 100,
		pagenumber: 1,
		deviceTrigger: undefined,
		deviceAction: undefined,
		isImmediate: undefined
	};
	
	
	getScenarios(params)
		.then((result: ScenarioType[]) => {
			
			response.send([
				...result
					.filter((scenario: ScenarioType) => (
						scenario.triggers.some((trigger: ScenarioTriggerType) => (trigger.device.id === parseInt(''+ request.params.id)))
					)),
				...result
					.filter((scenario: ScenarioType) => (
						scenario.actions.some((action: ScenarioDeviceAction) => (action.device.id === parseInt(''+ request.params.id)))
					))
			]);
			
		})
		.catch((e: any) => {
			log('errore in searchScenariosRequest');
			log(e);
			response.status(400).send({status: 'ERROR', data: null, note: e?.message || ''});
		})
	
	
}



// esegue un'azione su un canale di un attuatore: body {channel: 'switch:0', action: 'POWER:ON'}, con ritardo e durata
// facoltativi in secondi (POWER:ON;delay=30;duration=60; con il ritardo risponde subito, prima del comando).
// La scelta dell'integrazione e delle chiamate al dispositivo resta nel service (scheduleAction, act)
export const deviceActionRequest = (request: Request, response: Response, next: NextFunction) => {
	const requestedId = request.params.id;
	const deviceID = Array.isArray(requestedId)
		? requestedId[0]
		: requestedId;
	const channel: string = String(request.body?.channel ?? '').trim();
	const action: string = String(request.body?.action ?? '').trim();

	if (!deviceID) {
		response.status(400).json({error: 'ID dispositivo non valido'});
		return;
	}
	if (!channel || !/^[A-Za-z_]+:[^:]+$/.test(action)) {
		response.status(400).json({error: 'Canale o azione non validi: servono channel e action nella forma TIPO:VALORE'});
		return;
	}

	scheduleAction(deviceID, channel, action)
		.then((result: any) => response.json(result))
		.catch(error => handleError(error, response, next));
}



// elimina i dispositivi indicati in ?ids=1,3 (anche uno solo) e risponde con quanti ne ha eliminati. Timer, stanze,
// gruppi e scenari restano senza quei dispositivi: agenda dei timer e motore degli scenari, che li tengono in
// memoria, si ricaricano dal database
export const deleteDevicesRequest = (request: Request, response: Response, next: NextFunction) => {
	
	log('controller per DELETE deleteDevicesRequest');
	deleteDevices(''+ (request.query.ids || ''))
		.then((deletedDevices: number) => {
			reloadTimerAgenda('eliminazione dei dispositivi');
			reloadScenarioEngine('eliminazione dei dispositivi');
			response.send({status: 'SUCCESS', data: deletedDevices, note: ''});
		})
		.catch((e: any) => {
			log('errore in deleteDevicesRequest');
			log(e);
			handleError(e, response, next);
		})
	;
}



// modifica nome, stanza e voce di catalogo del dispositivo :id. Il body è il DeviceType della registrazione, di cui
// il Core legge solo name, where, catalogItemId e type.id; risponde con il dispositivo aggiornato.
// Timer e scenari non usano nome, stanza e uso: agenda e motore non si ricaricano
export const editDeviceRequest = (request: Request, response: Response, next: NextFunction) => {
	
	editDevice(''+ request.params.id, request.body as DeviceType)
		.then((device: DeviceType) => response.send(device))
		.catch((e: any) => {
			log('errore in editDeviceRequest');
			log(e);
			handleError(e, response, next);
		})
	;
}
