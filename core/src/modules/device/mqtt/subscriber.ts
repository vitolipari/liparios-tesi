import mqtt, {MqttClient} from 'mqtt';
import {parseDeviceMqttTopic, parseShellyGen1MqttTopic, SHELLY_GEN1_BASE_TOPIC} from "./topic";
import {canonicalMac, isRecord, log, requireEnvironmentVariable} from "../../../utils/utils";
import {ShellyDeviceIdentity} from "../shelly/shelly.device.models";
import {getDevicesByMqttId} from "../device.cache";
import {refreshMacIp} from "../device.service";
import {DeviceType} from "../device.model";
import {logDeviceMessageRow} from "../device.utils";
import {applyDeviceQueueMessage, DeviceQueueMessage} from "../device.message";


let mqttClient: MqttClient | null = null;
let mqttReady = false;
let initializationPromise: Promise<void> | null = null;

const readinessWaiters = new Set<() => void>();

type DevicePresenceWaiter = {
	observedAfter: number;
	resolve: () => void;
	reject: (error: Error) => void;
	timeout: ReturnType<typeof setTimeout>;
};

const presenceWaitersByMqttId = new Map<
	string,
	Set<DevicePresenceWaiter>
>();

const lastPresenceAtByMqttId = new Map<string, number>();

// Shelly di prima generazione: ultima identità annunciata (shellies/<id>/announce) per MAC, con l'ultimo IP.
// Serve alla ricerca dispositivi, che non può interrogare un sensore addormentato; si riempie a ogni risveglio
const shellyGen1AnnouncesByMac = new Map<string, {ip: string; identity: ShellyDeviceIdentity}>();

// ricorda l'announce di un Gen1 se ha id, modello, MAC e IP
export const rememberShellyGen1Announce = (payload: unknown): void => {
	
	if( !isRecord(payload) ) {
		return;
	}
	
	let mac: string | null = canonicalMac(''+ (payload.mac ?? ''));
	let id: string = (''+ (payload.id ?? '')).trim();
	let model: string = (''+ (payload.model ?? '')).trim();
	let ip: string = (''+ (payload.ip ?? '')).trim();
	
	if( !mac || !id || !model || !ip ) {
		return;
	}
	
	shellyGen1AnnouncesByMac.set(mac, {
		ip,
		identity: {
			name: null,
			id,
			mac,
			model,
			type: model,
			app: null,
			generation: 1,
			firmware: typeof payload.fw_ver === 'string' ? payload.fw_ver : null
		}
	});
};

export const listShellyGen1Announces = (): {ip: string; identity: ShellyDeviceIdentity}[] => (
	Array.from(shellyGen1AnnouncesByMac.values())
);

const resolveReadinessWaiters = (): void => {
	const waiters = Array.from(readinessWaiters);
	
	readinessWaiters.clear();
	waiters.forEach(resolve => resolve());
};



const markMqttDevicePresence = (
	mqttDeviceId: string,
	observedAt: number
): void => {
	lastPresenceAtByMqttId.set(
		mqttDeviceId,
		observedAt
	);
	
	const waiters = presenceWaitersByMqttId.get(
		mqttDeviceId
	);
	
	if (!waiters) {
		return;
	}
	
	Array.from(waiters).forEach(waiter => {
		if (observedAt < waiter.observedAfter) {
			return;
		}
		
		clearTimeout(waiter.timeout);
		waiters.delete(waiter);
		waiter.resolve();
	});
	
	if (waiters.size === 0) {
		presenceWaitersByMqttId.delete(mqttDeviceId);
	}
};


// traduce un messaggio MQTT di Shelly nel formato comune dell'aggiornamento di stato, null se la rotta non lo
// riguarda; le rotte `status/<componente>` che nessun canale legge (sys, wifi, mqtt, ...) si scartano dopo
export const shellyQueueMessage = (
	mqttDeviceId: string,
	route: string,
	payload: unknown,
	receivedAt: number
): DeviceQueueMessage | null => {
	if (route === 'online' && typeof payload === 'boolean') {
		return {kind: 'availability', physicalId: mqttDeviceId, availability: payload ? 'ONLINE' : 'OFFLINE', receivedAt};
	}

	if (route.startsWith('status/') && route.length > 'status/'.length && isRecord(payload)) {
		return {kind: 'component-status', physicalId: mqttDeviceId, component: route.slice('status/'.length), status: payload, receivedAt};
	}

	// Shelly Gen1: sensor/<misura> con un valore semplice (es. sensor/temperature 28.88) diventa lo stato
	// del componente `sensor`; act_reasons e gli altri valori non semplici si scartano
	if( route.startsWith('sensor/') && (typeof payload === 'number' || typeof payload === 'boolean') ) {
		return {kind: 'component-status', physicalId: mqttDeviceId, component: 'sensor', status: {[route.slice('sensor/'.length)]: payload}, receivedAt};
	}

	let routeSegments: string[] = route.split('/');

	// Shelly Gen1: relay/<n> con on oppure off diventa l'uscita del componente relay<n>
	if( routeSegments.length === 2 && routeSegments[0] === 'relay' && (payload === 'on' || payload === 'off') ) {
		return {kind: 'component-status', physicalId: mqttDeviceId, component: 'relay'+ routeSegments[1], status: {output: payload === 'on'}, receivedAt};
	}

	// Shelly Gen1: emeter/<n>/<misura> con un numero (es. emeter/0/power 65.94) diventa lo stato del componente emeter<n>
	if( routeSegments.length === 3 && routeSegments[0] === 'emeter' && typeof payload === 'number' ) {
		return {kind: 'component-status', physicalId: mqttDeviceId, component: 'emeter'+ routeSegments[1], status: {[routeSegments[2]]: payload}, receivedAt};
	}

	return null;
};


export const initializeDeviceMqttSubscriber = (): Promise<void> => {
	if (initializationPromise) {
		return initializationPromise;
	}
	
	const host = requireEnvironmentVariable('LIPARIOS_MQTT_HOST');
	const port = Number(requireEnvironmentVariable('LIPARIOS_MQTT_PORT'));
	const username = requireEnvironmentVariable('LIPARIOS_MQTT_USERNAME');
	const password = requireEnvironmentVariable('LIPARIOS_MQTT_PASSWORD');
	const clientId = requireEnvironmentVariable('LIPARIOS_MQTT_CLIENT_ID');
	
	const baseTopic = requireEnvironmentVariable(
		'LIPARIOS_MQTT_DEVICE_BASE_TOPIC'
	).replace(/^\/+|\/+$/g, '');
	
	if (!Number.isInteger(port) || port < 1 || port > 65535) {
		return Promise.reject(
			new Error(`Porta MQTT non valida: ${port}`)
		);
	}
	
	const subscriptionTopic = `${baseTopic}/#`;
	
	// Shelly di prima generazione: radice fissa shellies/<id>/... con un'iscrizione a parte, così un ACL che non
	// la permette (broker non ancora aggiornato) non blocca il subscriber degli altri dispositivi
	const shellyGen1SubscriptionTopic: string = `${SHELLY_GEN1_BASE_TOPIC}/+/#`;
	
	initializationPromise = new Promise<void>(resolve => {
		mqttClient = mqtt.connect(`mqtt://${host}:${port}`, {
			username,
			password,
			clientId,
			clean: true,
			keepalive: 30,
			connectTimeout: 10000,
			reconnectPeriod: 5000,
			resubscribe: false
		});
		
		mqttClient.on('connect', () => {
			mqttReady = false;
			
			mqttClient!
				.subscribeAsync(subscriptionTopic, {qos: 1})
				.then(() => {
					mqttReady = true;
					
					log(
						`Subscriber MQTT pronto: ${subscriptionTopic}`
					);
					
					resolveReadinessWaiters();
					resolve();
				})
				.catch(error => {
					mqttReady = false;
					console.error('Sottoscrizione MQTT fallita', error);
				});
			
			mqttClient!
				.subscribeAsync(shellyGen1SubscriptionTopic, {qos: 1})
				.then(() => {
					log(`Subscriber MQTT pronto per gli Shelly di prima generazione: ${shellyGen1SubscriptionTopic}`);
				})
				.catch((e: any) => {
					log(`errore in initializeDeviceMqttSubscriber: iscrizione a ${shellyGen1SubscriptionTopic} rifiutata (ACL del broker?)`);
					log(e);
				});
		});
		
		mqttClient.on('message', (topic, payload, packet) => {
			const parsedTopic = topic.startsWith(`${SHELLY_GEN1_BASE_TOPIC}/`)
				? parseShellyGen1MqttTopic(topic)
				: parseDeviceMqttTopic(topic, baseTopic)
			;
			
			if (!parsedTopic.ok) {
				console.error(
					`Messaggio MQTT ignorato: ${parsedTopic.error}`
				);
				return;
			}
			
			// log('Messaggio MQTT valido', {
			// 	...parsedTopic.value,
			// 	payloadBytes: payload.length
			// });
			// log('Messaggio coda MQTT ====================================================');
			// log(topic);
			// log(baseTopic);
			// log(parsedTopic);
			/*
			{
			  ok: true,
			  value: {
			    primaryRole: 'actuator',
			    primaryFeature: 'light',
			    mqttDeviceId: 'shelly1pmminig3-3030f9e6988c',
			    route: 'status/switch:0'
			  }
			}
			 */
			// log(JSON.parse(String(payload)));
			/*
			{
			  id: 0,
			  source: 'init',
			  output: false,
			  apower: 0,
			  voltage: 238.6,
			  freq: 49.9,
			  current: 0,
			  aenergy: { total: 8886.755, by_minute: [ 0, 0, 0 ], minute_ts: 1788520199 },
			  ret_aenergy: { total: 0, by_minute: [ 0, 0, 0 ], minute_ts: 1788520199 },
			  temperature: { tC: 59.6, tF: 139.3 }
			}
			
			 */
			
			// Gen1: lo stato del relè (relay/<n>) è testo semplice, on oppure off, e non JSON
			let isGen1RelayText: boolean = parsedTopic.value.primaryFeature === SHELLY_GEN1_BASE_TOPIC
				&& parsedTopic.value.route.startsWith('relay/')
				&& parsedTopic.value.route.split('/').length === 2
			;
			let parsedPayload: any = String(payload).trim();
			if( !isGen1RelayText ) {
				try {
					parsedPayload = JSON.parse(String(payload));
				} catch (e) {
					log(`errore in initializeDeviceMqttSubscriber: payload non JSON sulla rotta ${parsedTopic.value.route}`);
					log(e);
					return;
				}
			}
			
			// Gen1: l'announce di ogni risveglio rende il dispositivo visibile alla ricerca anche quando dorme
			if( parsedTopic.value.primaryFeature === SHELLY_GEN1_BASE_TOPIC && parsedTopic.value.route === 'announce' ) {
				rememberShellyGen1Announce(parsedPayload);
			}
			
			// nomi dei dispositivi logici di questo hardware, letti dalla cache
			const deviceName: string = getDevicesByMqttId(parsedTopic.value.mqttDeviceId)
				.map((device: DeviceType) => device.name)
				.join(', ');
			let toRight: string = '----';
			if(((''+ parsedPayload.output).length > 0) && ((''+ parsedPayload.output) !== 'undefined')) {
				toRight = ''+ parsedPayload.output;
			}
			else {
				if(((''+ parsedPayload.state).length > 0) && ((''+ parsedPayload.state) !== 'undefined')) {
					toRight = ''+ parsedPayload.state;
				}
			}
			
			
			// messaggio conservato dal broker e consegnato all'iscrizione: può essere vecchio di giorni, quindi
			// resta nel log ma non aggiorna cache e storico e non vale come presenza (Vito, 23/10)
			let isRetained: boolean = !!packet?.retain;
			if( parsedTopic.value.route.indexOf('emeter') === -1) {
				logDeviceMessageRow('MQTT', [
					deviceName || '-',
					isRetained ? 'retained' : (parsedPayload.source || '-'),
					parsedTopic.value.route,
					parsedTopic.value.primaryRole,
					parsedTopic.value.primaryFeature,
					parsedTopic.value.mqttDeviceId,
					toRight
				]);
			}
			// log(parsedPayload); // { id: 0, state: true }
			// log(parsedTopic);
			
			if( isRetained ) {
				return;
			}

			const queueMessage = shellyQueueMessage(
				parsedTopic.value.mqttDeviceId,
				parsedTopic.value.route,
				parsedPayload,
				Date.now()
			);

			if (queueMessage) {
				applyDeviceQueueMessage(queueMessage)
					.then((devices: DeviceType[]) => devices)
					.catch((e: any) => {
						log(`errore in initializeDeviceMqttSubscriber: aggiornamento dello stato dalla rotta ${parsedTopic.value.route}`);
						log(e);
					});
			}
			
			/* sorgenti
			-
			switch
			SHC
			HTTP_in
			 */
			
			/* rotte                        payload
			online
			status/sys                      {mac: 'E4B063F06E4C',restart_required: false,time: '18:47',unixtime: 1791305226,last_sync_ts: 1791305226,uptime: 296276,ram_size: 275960,ram_free: 136152,ram_min_free: 123728,fs_size: 917504,fs_free: 450560,cfg_rev: 20,kvs_rev: 0,schedule_rev: 1,webhook_rev: 0,btrelay_rev: 0,bthc_rev: 0,available_updates: { stable: { version: '2.0.1' } },reset_reason: 1,utc_offset: 7200}
			status/switch:0                 {id:0, source:'switch', tag:null, output:true, counts:{on_time:111060, on_time_rst_ts:0, switch_on:45, switch_on_rst_ts:0}, temperature:{tC:57.7, tF:135.8}}
			status/input:0                  {id:0, state:true}
			
			status/ble
			status/bthome
			status/cloud
			status/knx
			status/matter
			status/mqtt
			status/wifi
			status/ws
			
			 */
			
			
			
			/*
			sorgente    rotta
			--------------------------------------------------------
			switch      [status/switch:0]   status in quel momento
			-           [status/input:0]    premuto pulsante fisico
			HTTP_in     [status/switch:0]   chiamata api rest wifi
			-           [status/sys]        probabilmente c'é un aggiornamento firmware
			
			 */
			
			// TODO gestire i log, gli aventi e gli scenari
			
			
			
			if (
				parsedTopic.value.route === 'online' &&
				payload.toString('utf8').trim() === 'true'
			) {
				
				refreshMacIp(getDevicesByMqttId(parsedTopic.value.mqttDeviceId))
					.then((devices: DeviceType[]) => {
					
					})
					.catch((error: any) => console.error('Riconciliazione indirizzo fallita', error))
				;
				
				markMqttDevicePresence(
					parsedTopic.value.mqttDeviceId,
					Date.now()
				);
			}
			
		});
		
		mqttClient.on('offline', () => {
			mqttReady = false;
			console.error('Client MQTT offline');
		});
		
		mqttClient.on('reconnect', () => {
			mqttReady = false;
			log('Riconnessione MQTT in corso');
		});
		
		mqttClient.on('close', () => {
			mqttReady = false;
			console.error('Connessione MQTT chiusa');
		});
		
		mqttClient.on('error', error => {
			console.error('Errore client MQTT', error);
		});
	});
	
	return initializationPromise;
};


export const isDeviceMqttReady = (): boolean => {
	return mqttReady;
};


export const waitForDeviceMqttReady = (): Promise<void> => {
	if (mqttReady) {
		return Promise.resolve();
	}
	
	return new Promise<void>(resolve => {
		readinessWaiters.add(resolve);
		
		// Evita una race se il SUBACK arriva fra il controllo e l'inserimento.
		if (mqttReady) {
			readinessWaiters.delete(resolve);
			resolve();
		}
	});
};


export const closeDeviceMqttSubscriber = (): Promise<void> => {
	const client = mqttClient;
	
	
	presenceWaitersByMqttId.forEach(waiters => {
		waiters.forEach(waiter => {
			clearTimeout(waiter.timeout);
			waiter.reject(
				new Error('Subscriber MQTT chiuso')
			);
		});
	});
	
	presenceWaitersByMqttId.clear();
	lastPresenceAtByMqttId.clear();
	
	mqttClient = null;
	mqttReady = false;
	initializationPromise = null;
	
	if (!client) {
		return Promise.resolve();
	}
	
	return client
		.endAsync(false)
		.then(() => undefined);
};


export const waitForMqttDevicePresence = (
	mqttDeviceId: string,
	observedAfter: number,
	timeoutMs: number = 60_000
): Promise<void> => {
	const normalizedMqttDeviceId = mqttDeviceId.trim();
	
	if (!normalizedMqttDeviceId) {
		return Promise.reject(
			new Error('mqttDeviceId non può essere vuoto')
		);
	}
	
	if (!mqttReady) {
		return Promise.reject(
			new Error('Il subscriber MQTT del CORE non è pronto')
		);
	}
	
	if (
		!Number.isFinite(observedAfter) ||
		observedAfter < 0
	) {
		return Promise.reject(
			new Error('Timestamp MQTT non valido')
		);
	}
	
	if (
		!Number.isFinite(timeoutMs) ||
		timeoutMs <= 0
	) {
		return Promise.reject(
			new Error('Timeout MQTT non valido')
		);
	}
	
	const lastPresenceAt = lastPresenceAtByMqttId.get(
		normalizedMqttDeviceId
	);
	
	if (
		lastPresenceAt !== undefined &&
		lastPresenceAt >= observedAfter
	) {
		return Promise.resolve();
	}
	
	return new Promise<void>((resolve, reject) => {
		const waiters = presenceWaitersByMqttId.get(
			normalizedMqttDeviceId
		) ?? new Set<DevicePresenceWaiter>();
		
		const waiter: DevicePresenceWaiter = {
			observedAfter,
			resolve,
			reject,
			timeout: setTimeout(() => {
				waiters.delete(waiter);
				
				if (waiters.size === 0) {
					presenceWaitersByMqttId.delete(
						normalizedMqttDeviceId
					);
				}
				
				reject(
					new Error(
						`Timeout presenza MQTT: ${normalizedMqttDeviceId}`
					)
				);
			}, timeoutMs)
		};
		
		waiters.add(waiter);
		
		presenceWaitersByMqttId.set(
			normalizedMqttDeviceId,
			waiters
		);
		
		// Evita la race fra il controllo precedente e la registrazione.
		const latestPresenceAt = lastPresenceAtByMqttId.get(
			normalizedMqttDeviceId
		);
		
		if (
			latestPresenceAt !== undefined &&
			latestPresenceAt >= observedAfter
		) {
			markMqttDevicePresence(
				normalizedMqttDeviceId,
				latestPresenceAt
			);
		}
	});
};
