import {
	DeviceCatalogItem,
	DeviceType, NetworkIdentity, NetworkServiceIdentity
} from '../device.model';

import {Resolver} from 'node:dns/promises';
import {deviceTypeToEntities, SHELLY_RELAY_CURTAIN_TYPES} from '../device.mapper';
import {persistDeviceEntities} from '../device.repository';
import {putDeviceInCache} from '../device.cache';
import {
	SHELLY_GEN1_ID_PREFIXES,
	SHELLY_GEN1_PRODUCT_NAMES,
	ShellyDeviceIdentity,
	ShellyFamilyType
} from "./shelly.device.models";
import {configureAndRefreshShellyMqtt} from "./shelly.mqtt";
import {listShellyGen1Announces} from "../mqtt/subscriber";
import {canonicalMac, getLastElementOr, isRecord, log, optionalString} from "../../../utils/utils";
import {applyDeviceStatusSnapshot} from "../device.utils";
import {
	getShellyFullConfig,
	getShellyFullConfigAndStatus,
	getShellyFullStatus, invertShellySwitch, offShellySwitch, onShellySwitch,
	configureShellyGen1Mqtt,
	getShellyGen1Id,
	getShellyGen1Status,
	readShellyChannelStatus,
	readShellySignalStatus,
	setShellySwitchFlipMode,
	getShellyDeviceInfo,
	setShellyProfile,
	setShellySwitchPulseMode,
	waitForShellyGen1Awake
} from "./shelly.sdk";

export {
	getShellyFullConfig,
	getShellyFullConfigAndStatus,
	getShellyFullStatus,
	readShellyChannelStatus,
	readShellySignalStatus
};

// id di fabbrica di un Gen1: <prefisso del modello>-<MAC>, con le ultime 6 cifre oppure tutte e 12 se longid = 1.
// null se il modello non è noto
const shellyGen1DefaultId = (model: string | null, mac: string | null, longID: boolean): string | null => {
	
	let idPrefix: string | undefined = SHELLY_GEN1_ID_PREFIXES[(''+ (model ?? '')).trim().toUpperCase()];
	let canonicalDeviceMac: string | null = canonicalMac(''+ (mac ?? ''));
	
	if( !idPrefix || !canonicalDeviceMac ) {
		return null;
	}
	
	let compactMac: string = canonicalDeviceMac.split(':').join('');
	return idPrefix + '-' + (longID ? compactMac : compactMac.slice(-6));
};

// prima generazione: generazione dichiarata 1 (1, "1", "Gen1") oppure, se manca, un modello Gen1 noto (es. SHHT-1)
export const isShellyGen1Device = (data: DeviceType): boolean => {
	
	let declaredGeneration: string = (''+ ((data.hardware as ShellyFamilyType)?.gen ?? ''))
		.toLowerCase()
		.split('gen')
		.join('')
		.trim()
	;
	
	if( declaredGeneration !== '' ) {
		return parseInt(declaredGeneration) === 1;
	}
	
	return !!SHELLY_GEN1_ID_PREFIXES[(''+ (data.model ?? '')).trim().toUpperCase()];
};

// attesa del risveglio di un Gen1 nuovo: sotto i 60 secondi dopo cui Nginx chiude le richieste al Core
const SHELLY_GEN1_WAKE_TIMEOUT_MS: number = 45_000;

// Gen1 già configurato (il suo announce è arrivato dalla coda): id dall'announce, stato se risponde, anche se dorme.
// Gen1 nuovo: si attende il risveglio (pulsante per chi dorme, subito per chi è alimentato da rete), si leggono id e
// stato dal dispositivo e si configura l'MQTT
const prepareShellyGen1Device = (data: DeviceType): Promise<{id: string; statusSnapshot: Record<string, unknown> | null}> => {
	
	let deviceMac: string | null = canonicalMac(''+ (data.mac ?? ''));
	let announcedID: string | null = listShellyGen1Announces()
		.filter((announce: {ip: string; identity: ShellyDeviceIdentity}) => announce.identity.mac === deviceMac)
		.map((announce: {ip: string; identity: ShellyDeviceIdentity}) => announce.identity.id)
		.reduce(getLastElementOr, null)
	;
	
	if( !!announcedID ) {
		return (
			Promise.all([''+ announcedID, getShellyGen1Status(data.ip)])
				.then(([id, statusSnapshot]: [string, Record<string, unknown> | null]) => ({id, statusSnapshot}))
				.catch((e: any) => {
					log(`errore in prepareShellyGen1Device: stato di ${ data.ip } già configurato`);
					log(e);
					return Promise.reject(e);
				})
		);
	}
	
	return (
		waitForShellyGen1Awake(data.ip, SHELLY_GEN1_WAKE_TIMEOUT_MS)
			.then((awake: boolean) => {
				if( !awake ) {
					return Promise.reject(new Error(`Lo Shelly ${ data.ip } non si è svegliato entro ${ SHELLY_GEN1_WAKE_TIMEOUT_MS / 1000 } secondi: premi il suo pulsante e riprova`));
				}
				return Promise.all([getShellyGen1Id(data.ip), getShellyGen1Status(data.ip)]);
			})
			.then(([deviceID, statusSnapshot]: [string | null, Record<string, unknown> | null]) => {
				
				let id: string = (''+ ((data.hardware as ShellyFamilyType)?.id ?? '')).trim()
					|| deviceID
					|| shellyGen1DefaultId(data.model, data.mac, false)
					|| ''
				;
				
				if( !id ) {
					return Promise.reject(new Error(`Id dello Shelly ${ data.ip } non ricavabile`));
				}
				
				return Promise.all([id, statusSnapshot, configureShellyGen1Mqtt(data.ip, id)]);
			})
			.then(([id, statusSnapshot]: [string, Record<string, unknown> | null, Record<string, unknown>]) => ({id, statusSnapshot}))
			.catch((e: any) => {
				log(`errore in prepareShellyGen1Device: risveglio e configurazione di ${ data.ip }`);
				log(e);
				return Promise.reject(e);
			})
	);
};

// Shelly di prima generazione: si salva anche se dorme, i valori restano null fino al primo messaggio della coda
// MQTT (shellies/<id>/...). Un dispositivo nuovo si configura appena risponde (pulsante per chi dorme)
const addNewShellyGen1Device = (data: DeviceType, catalogItem: DeviceCatalogItem): Promise<DeviceType> => (
	prepareShellyGen1Device(data)
		.then(({id, statusSnapshot}: {id: string; statusSnapshot: Record<string, unknown> | null}) => {
			
			let gen1Data: DeviceType = {
				...data,
				hardware: {...(data.hardware as ShellyFamilyType), id, gen: 1} as ShellyFamilyType
			};
			let snapshot: Record<string, unknown> = statusSnapshot ?? {};
			let entities = deviceTypeToEntities(gen1Data, catalogItem);
			let normalizedDevice: DeviceType = applyDeviceStatusSnapshot(
				gen1Data,
				entities.channels,
				snapshot,
				Date.now(),
				readShellyChannelStatus
			);
			
			return Promise.all([normalizedDevice, snapshot, persistDeviceEntities(entities)]);
		})
		.then(([normalizedDevice, snapshot, deviceID]: [DeviceType, Record<string, unknown>, number]) => {
			
			let device: DeviceType = {
				...normalizedDevice,
				id: deviceID,
				availability: Object.keys(snapshot).length > 0 ? 'ONLINE' : 'OFFLINE',
				signalStatus: readShellySignalStatus(snapshot),
				hardware: {
					...normalizedDevice.hardware,
					status: snapshot
				} as ShellyFamilyType
			};
			
			putDeviceInCache(String((device.hardware as ShellyFamilyType).id), device);
			return device;
		})
		.catch((e: any) => {
			log('errore in addNewShellyGen1Device: registrazione del dispositivo');
			log(e);
			return Promise.reject(e);
		})
);

// modello, id e generazione arrivano dalla ricerca della PWA; se la ricerca non ha riconosciuto lo Shelly (per
// esempio un prefisso MAC che nmap non conosce, come DCB4D9 dello Shelly i4 Gen3) mancano e il Core li legge da /shelly.
// I valori arrivati dalla PWA restano; data si aggiorna sul posto perché la registrazione continua a usarlo
export const completeShellyIdentity = (data: DeviceType): Promise<DeviceType> => {
	
	let hardware: ShellyFamilyType = (data.hardware ?? {}) as ShellyFamilyType;
	if( !!data.model && !!hardware.id && !!hardware.gen ) {
		return Promise.resolve(data);
	}
	
	return (
		requestShellyIdentity({ip: data.ip, mac: data.mac})
			.then((identity: ShellyDeviceIdentity | null) => {
				
				if( !identity ) {
					return Promise.reject(new Error(`Shelly non riconosciuto in ${ data.ip }: /shelly non risponde o il MAC non è ${ data.mac }`));
				}
				
				data.model = data.model || identity.model || '';
				data.firmware = data.firmware || identity.firmware || '';
				data.hardware = {
					...hardware,
					id: hardware.id || identity.id || '',
					gen: hardware.gen || identity.generation
				} as ShellyFamilyType;
				
				return data;
			})
			.catch((e: any) => {
				log(`errore in completeShellyIdentity: identità di ${ data.ip } da /shelly`);
				log(e);
				return Promise.reject(e);
			})
	);
};

export const addNewShellyDevice = (data: DeviceType, catalogItem: DeviceCatalogItem): Promise<DeviceType> => {

	if( isShellyGen1Device(data) ) {
		return addNewShellyGen1Device(data, catalogItem);
	}

	log('presa dei valori dal dispositivo');
	log(data);
	log(catalogItem);
	return (

		// identità (modello, id, generazione) da /shelly se la ricerca non l'ha portata -------------------------------
			completeShellyIdentity(data)

		// presa dei valori dal dispositivo ----------------------------------------------------------------------------

				// tapparella tramite relè: profilo switch e uscite a impulso prima di leggere la configurazione
				.then((identifiedData: DeviceType) => applyShellyRelayCurtainMode(identifiedData))

				.then((identifiedData: DeviceType) => getShellyFullConfigAndStatus(identifiedData.ip))

				// ingresso in modalità flip prima di salvare la configurazione -------------------------------
				.then(configAndStatus => applyShellyFlipMode(data.ip, configAndStatus))
				.then(configAndStatus => {
					log('presa delle configurazioni e degli ststus di shelly');
					log(configAndStatus);
					data.hardware = data.hardware as ShellyFamilyType;
					data.hardware = {
					...data.hardware,
					id: (data.hardware as ShellyFamilyType).id,     // potrebbero non essere arrivati
					name: (data.hardware as ShellyFamilyType).name,
						gen: (data.hardware as ShellyFamilyType).gen,
						config: configAndStatus.config,
						status: configAndStatus.status
					};

					log('uscita');
					return {dataPack: data, configAndStatus};
				})

				// Mappatura e salvataggio transazionale -----------------------------------------------------------
				.then(({dataPack, configAndStatus}) => {
					log('traduzione del dispositivi in entity');
					const entities = deviceTypeToEntities(
						dataPack,
						catalogItem
					);
					// il segnale WiFi si ricava dallo stato appena letto, come nella rilettura completa:
					// senza, resterebbe 0 (non letto) fino al riavvio del Core
					const normalizedDevice: DeviceType = {
						...applyDeviceStatusSnapshot(
							dataPack,
							entities.channels,
							configAndStatus.status,
							configAndStatus.lastReadAt,
							readShellyChannelStatus
						),
						signalStatus: readShellySignalStatus(configAndStatus.status)
					};

					return Promise.all([normalizedDevice, persistDeviceEntities(entities)]);
			})
			.then(([normalizedDevice, deviceId]: [DeviceType, number]) => ({
				...normalizedDevice,
				id: deviceId
			}))


			// Configurazione MQTT e rilettura dello stato ---------------------------------
			// il dispositivo è già salvato: se la configurazione non riesce (per esempio il riavvio che non
			// risponde in tempo) la registrazione si chiude lo stesso, con lo stato letto prima del salvataggio
			.then((dataPack: DeviceType) => (
				configureAndRefreshShellyMqtt(
					dataPack,
					catalogItem
				)
					.then((mqttDataPack: DeviceType) => mqttDataPack)
					.catch((e: any) => {
						log(`errore in addNewShellyDevice: configurazione MQTT di ${ dataPack.ip }, il dispositivo ${ dataPack.id } resta registrato`);
						log(e);
						return dataPack;
					})
			))

			// Salvataggio nella cache soltanto dopo il commit -------------------------------------------------
			.then((dataPack: DeviceType) => {
				const shellyHardware =
					dataPack.hardware as ShellyFamilyType;

				putDeviceInCache(
					String(shellyHardware.id),
					dataPack
				);

				return dataPack;
			})

			// Risposta ------------------------------------------------------------------------------------------------
			.then((dataPack: DeviceType) => {
				return dataPack;
			})

			.catch((e: any) => {
				log('errore in addNewShellyDevice: registrazione del dispositivo');
				log(e);
				return Promise.reject(e);
			})

	)

}

// porta in flip l'ingresso dello switch se è in follow (interruttore a muro) e aggiorna la copia
// della configurazione; pulsanti (momentary) e ingressi staccati restano come sono.
// Se il dispositivo rifiuta, la registrazione prosegue con la configurazione letta
const applyShellyFlipMode = <T extends {config: Record<string, unknown>}>(
	ip: string,
	configAndStatus: T
): Promise<T> => {
	const switchConfig = configAndStatus.config.Switch;
	if (!isRecord(switchConfig) || switchConfig.in_mode !== 'follow') {
		return Promise.resolve(configAndStatus);
	}

	return (
		setShellySwitchFlipMode(ip, Number(switchConfig.id ?? 0))
			.then(() => ({
				...configAndStatus,
				config: {
					...configAndStatus.config,
					Switch: {...switchConfig, in_mode: 'flip', initial_state: 'restore_last'}
				}
			}))
			.catch((e: any) => {
				log('errore in applyShellyFlipMode: ingresso lasciato in follow');
				log(e);
				return configAndStatus;
			})
	);
};



// impulso delle uscite della tapparella tramite relè (decisione di Vito del 25/10)
const SHELLY_RELAY_CURTAIN_PULSE_SECONDS = 0.5;
// riavvio dopo il cambio di profilo: attesa prima della prima richiesta e attesa massima
const SHELLY_PROFILE_REBOOT_DELAY_MS = 3000;
const SHELLY_PROFILE_REBOOT_TIMEOUT_MS = 30000;

// attende che lo Shelly torni a rispondere dopo il riavvio; riusa l'attesa dei Gen1, che interroga /shelly
// ogni 2 secondi (nel log ogni tentativo fallito compare come «ancora addormentato»)
const waitForShellyReboot = (ip: string): Promise<boolean> => (
	new Promise<void>((onFinish: () => void) => setTimeout(onFinish, SHELLY_PROFILE_REBOOT_DELAY_MS))
		.then(() => waitForShellyGen1Awake(ip, SHELLY_PROFILE_REBOOT_TIMEOUT_MS))
		.catch((e: any) => {
			log(`errore in waitForShellyReboot: attesa del riavvio di ${ ip }`);
			log(e);
			return Promise.reject(e);
		})
);

// tapparella tramite relè: profilo switch (con riavvio se era cover) e uscite 0 e 1 a impulso, una dopo l'altra.
// Senza questa configurazione il relè del motore resterebbe eccitato, quindi un errore ferma la registrazione
export const applyShellyRelayCurtainMode = (data: DeviceType): Promise<DeviceType> => {

	let functionalType: string = (''+ (data.type?.id ?? '')).toUpperCase();
	if( !SHELLY_RELAY_CURTAIN_TYPES.includes(functionalType) ) {
		return Promise.resolve(data);
	}

	return (
		getShellyDeviceInfo(data.ip)
			.then((deviceInfo: Record<string, unknown>) => {

				// senza `profile` il dispositivo ha un solo profilo: si prova comunque a impostare le uscite
				let profile: string | null = optionalString(deviceInfo.profile);
				let profileChange: boolean = !!profile && profile !== 'switch';

				return Promise.all([
					profileChange,
					profileChange ? setShellyProfile(data.ip, 'switch') : null
				]);
			})
			.then(([profileChange]: [boolean, unknown]) => {

				if( !profileChange ) {
					return true;
				}

				return waitForShellyReboot(data.ip);
			})
			.then((online: boolean) => {

				if( !online ) {
					return Promise.reject(new Error(`Shelly ${ data.ip } non risponde dopo il passaggio al profilo switch`));
				}

				return setShellySwitchPulseMode(data.ip, 0, SHELLY_RELAY_CURTAIN_PULSE_SECONDS);
			})
			.then(() => setShellySwitchPulseMode(data.ip, 1, SHELLY_RELAY_CURTAIN_PULSE_SECONDS))
			.then(() => data)
			.catch((e: any) => {
				log(`errore in applyShellyRelayCurtainMode: configurazione a impulsi di ${ data.ip }`);
				log(e);
				return Promise.reject(e);
			})
	);
};

const parseShellyDeviceIdentity = (
	value: unknown,
	expectedMac: string,
): ShellyDeviceIdentity | null => {
	if (!value || typeof value !== "object" || Array.isArray(value)) return null;

	const data = value as Record<string, unknown>;
	const mac = optionalString(data.mac);
	const canonicalResponseMac = mac ? canonicalMac(mac) : null;
	if (!canonicalResponseMac || canonicalResponseMac !== expectedMac) return null;

	const model = optionalString(data.model);
	const type = optionalString(data.type);
	const app = optionalString(data.app);
	if (!model && !type && !app) return null;

	const reportedGeneration = typeof data.gen === "number"
		? data.gen
		: null;

	// Gen1: id ricavato dal MAC e modello dal type (es. SHHT-1), che /shelly non restituisce
	let id: string | null = optionalString(data.id);
	if( !id && reportedGeneration === null ) {
		id = shellyGen1DefaultId(type, canonicalResponseMac, data.longid === 1);
	}

	return {
		name: optionalString(data.name),
		id,
		mac: canonicalResponseMac,
		model: model ?? type,
		type,
		app,
		generation: reportedGeneration ?? 1,
		firmware: optionalString(data.ver)
			?? optionalString(data.fw_id)
			?? optionalString(data.fw),
	};
};

const humanizeShellyApp = (app: string): string => (
	app
		.replace(/G(\d+)$/i, " Gen$1")
		.replace(/([a-z])([A-Z])/g, "$1 $2")
		.replace(/([A-Za-z])(\d+)/g, "$1 $2")
		.replace(/(\d+)([A-Za-z])/g, "$1 $2")
		.replace(/\b(\d+)\s+PM\b/g, "$1PM")
		.replace(/\bGen\s+(\d+)\b/g, "Gen$1")
		.replace(/\s+/g, " ")
		.trim()
);

const shellyProductName = (identity: ShellyDeviceIdentity): string => {
	if (identity.name) return identity.name;
	if (identity.app) return `Shelly ${humanizeShellyApp(identity.app)}`;
	if (identity.type && SHELLY_GEN1_PRODUCT_NAMES[identity.type]) {
		return SHELLY_GEN1_PRODUCT_NAMES[identity.type];
	}
	return `Shelly ${identity.type ?? identity.model}`;
};

const requestShellyIdentity = (
	identity: Pick<NetworkIdentity, 'ip' | 'mac'>,
): Promise<ShellyDeviceIdentity | null> => (
	fetch(`http://${identity.ip}/shelly`, {
		headers: {accept: "application/json"},
		signal: AbortSignal.timeout(2000),
	})
		.then(response => {
			if (!response.ok) return null;
			return response.text();
		})
		.then(body => {
			if (body === null || body.length > 32_768) return null;
			try {
				return parseShellyDeviceIdentity(JSON.parse(body), identity.mac);
			} catch {
				return null;
			}
		})
		.catch(() => null)
);

// nome host di uno Shelly: il nome di fabbrica inizia con `shelly` (es. shellyi4g3-dcb4d9d51348)
const isShellyHostname = (hostname: string | null | undefined): boolean => (
	(''+ (hostname ?? '')).trim().toLowerCase().indexOf('shelly') === 0
);

// nomi dell'indirizzo dal DNS inverso (il router della LAN li conosce); la scansione usa nmap con -n e arp -an,
// quindi il nome host altrimenti manca. Un indirizzo senza nome è normale: lista vuota
export const reverseHostnames = (ip: string): Promise<string[]> => (
	new Resolver({timeout: 1000, tries: 1})
		.reverse(ip)
		.then((hostnames: string[]) => hostnames)
		.catch((e: any) => {
			log(`nome host non risolto per ${ ip } in reverseHostnames`);
			log(e?.code ?? e);
			return [];
		})
);

// candidato Shelly da interrogare su /shelly: produttore Espressif, porta 80 o nome host shelly*.
// Il DNS si chiede solo se produttore e porta 80 non bastano e nmap non ha dato un nome
const isShellyCandidate = (identity: NetworkIdentity): Promise<boolean> => {

	if( !!identity.vendor && identity.vendor.toLowerCase().includes('espressif') ) {
		return Promise.resolve(true);
	}
	if( identity.services.some((service: NetworkServiceIdentity) => service.port === 80) ) {
		return Promise.resolve(true);
	}
	if( !!identity.hostname ) {
		return Promise.resolve(isShellyHostname(identity.hostname));
	}

	return (
		reverseHostnames(identity.ip)
			.then((hostnames: string[]) => (
				hostnames.some((hostname: string) => isShellyHostname(hostname))
			))
			.catch((e: any) => {
				log(`errore in isShellyCandidate: nome host di ${ identity.ip }`);
				log(e);
				return false;
			})
	);
};

export const enrichShellyDevices = (
	scannedIdentities: NetworkIdentity[],
): Promise<NetworkIdentity[]> => {
	
	// Gen1 che dormono: la scansione non li trova o /shelly non risponde, ma il loro announce è arrivato dalla coda
	let announces = listShellyGen1Announces();
	let scannedMacs: string[] =
		scannedIdentities
			.map((identity: NetworkIdentity) => canonicalMac(identity.mac) ?? '')
	;
	let announcedIdentities: NetworkIdentity[] =
		announces
			.filter((announce: {ip: string; identity: ShellyDeviceIdentity}) => !scannedMacs.includes(announce.identity.mac))
			.map((announce: {ip: string; identity: ShellyDeviceIdentity}) => ({
				ip: announce.ip,
				mac: announce.identity.mac,
				vendor: null,
				privateMac: false,
				deviceManufacturer: null,
				productName: null,
				hostname: null,
				deviceType: null,
				operatingSystem: null,
				httpTitle: null,
				identificationSource: null,
				shelly: null,
				services: []
			}))
	;
	let identities: NetworkIdentity[] = [...scannedIdentities, ...announcedIdentities];
	
	return Promise.all(
			identities.map(isShellyCandidate)
		)
		.then((candidateFlags: boolean[]) => (
			Promise.all(
				identities
					.filter((identity: NetworkIdentity, index: number) => candidateFlags[index])
					.map(identity => (
						requestShellyIdentity(identity)
							.then(shelly => ({ip: identity.ip, shelly}))
					))
			)
		))
		.then((results: {ip: string; shelly: ShellyDeviceIdentity | null}[]): NetworkIdentity[] => {
			const byIp = new Map(
				results
					.filter(result => result.shelly !== null)
					.map(result => [result.ip, result.shelly!]),
			);

			return identities.map(identity => {
				const shelly = byIp.get(identity.ip)
					?? announces
						.filter((announce: {ip: string; identity: ShellyDeviceIdentity}) => announce.identity.mac === canonicalMac(identity.mac))
						.map((announce: {ip: string; identity: ShellyDeviceIdentity}) => announce.identity)
						.reduce(getLastElementOr, null)
				;
				if (!shelly) return identity;

				const productName = shellyProductName(shelly);
				const services = identity.services.some(service => service.port === 80)
					? identity.services.map(service => service.port === 80
						? {
							...service,
							product: service.product ?? productName,
							version: service.version ?? shelly.firmware,
							extraInfo: service.extraInfo ?? `Shelly Gen${shelly.generation}`,
						}
						: service)
					: [
						...identity.services,
						{
							port: 80,
							protocol: "tcp",
							name: "http",
							product: productName,
							version: shelly.firmware,
							extraInfo: `Shelly Gen${shelly.generation}`,
							hostname: shelly.id,
							tunnel: null,
							deviceType: "IoT device",
							operatingSystem: null,
							cpe: [],
							httpTitle: identity.httpTitle,
						} satisfies NetworkServiceIdentity,
					];

				return {
					...identity,
					deviceManufacturer: "Shelly",
					productName,
					hostname: shelly.id ?? identity.hostname,
					deviceType: identity.deviceType ?? "IoT device",
					identificationSource: "shelly-api",
					shelly,
					services,
				};
			});
		})
		.catch((e: any) => {
			log('errore in enrichShellyDevices: riconoscimento degli Shelly');
			log(e);
			return Promise.reject(e);
		});
};


export const turnOn = (ip: string): Promise<any> => {
	return (
		onShellySwitch( ip )
			.then((response: any) => response)
			.then((response: any) => (
				invertShellySwitch(ip)
					.then((responseResponse: any) => ({
						...response,
						...responseResponse
					}))
					.catch((e: any) => {
						log('errore cito da setInvertShellySwitch');
						log(e);
						return Promise.reject(e);
					})
			))
			.then((response: any) => response)
			.catch((e: any) => {
				log('errore in turnOn shelly');
				log(e);
				return Promise.reject(e);
			})
	)
}

export const turnOff = (ip: string): Promise<any> => {
	return (
		offShellySwitch( ip )
			.then((response: any) => response)
			.then((response: any) => (
				invertShellySwitch(ip)
					.then((responseResponse: any) => ({
						...response,
						...responseResponse
					}))
					.catch((e: any) => {
						log('errore uscito da setInvertShellySwitch mantre si era in turnOff');
						log(e);
						return Promise.reject(e);
					})
			))
			.then((response: any) => response)
			.catch((e: any) => {
				log('errore in setInvertShellySwitch');
				log(e);
				return Promise.reject(e);
			})
	)
}
