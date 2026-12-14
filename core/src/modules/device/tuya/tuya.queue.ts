/* Tuya — servizio messaggi =============================================================================================
https://developer.tuya.com/en/docs/iot/subscribe-mq

Equivalente cloud della coda MQTT di Shelly: il cloud Tuya spinge al Core i report dei dispositivi su una coda
Apache Pulsar, letta via WebSocket. Il Core riceve e basta, non pubblica nulla verso i dispositivi.

Formato verificato il 18/10 sul sensore T&H: protocol 4 = report di stato (un data point per messaggio), che
aggiorna la cache; protocol 20 e 1001 = online/offline, solo nel log: per un sensore a batteria che si sveglia
ogni ora non dicono se è raggiungibile. Database e PWA non vengono toccati.

Opt-in con LIPARIOS_TUYA_MQ_TOPIC (`event` in produzione, `event-test` in sviluppo). La sottoscrizione è
`Failover`: con le stesse credenziali un solo Core riceve, quindi senza la variabile il consumatore non parte.

Formato, ricavato dagli SDK ufficiali (`tuya-connector-python`, `tuya-pulsar-sdk-go`) e non ancora provato:
- password = md5(accessId + md5(accessSecret)), caratteri da 8 a 24;
- frame `{messageId, payload, properties}`; `payload` è base64 di un JSON con `data` cifrato;
- chiave AES = accessSecret[8:24]; con `properties.em === 'aes_gcm'` nonce nei primi 12 byte e tag negli
  ultimi 16, altrimenti AES-ECB con padding PKCS7;
- ogni messaggio va confermato con `{messageId}`, altrimenti viene riconsegnato.
*/

import {createDecipheriv, createHash} from 'node:crypto';
import {isRecord, log} from '../../../utils/utils';
import {isTuyaConfigured, tuyaCloudConfiguration} from './tuya.cloud';
import {applyDeviceQueueMessage} from '../device.message';
import {TuyaFamilyType} from './tuya.device.model';
import {listCachedDevices} from '../device.cache';
import {logDeviceMessageRow} from '../device.utils';

const TUYA_MQ_TOPICS = ['event', 'event-test'];
const TUYA_MQ_RECONNECT_DELAY_MS = 5000;

const md5Hex = (text: string): string => (
	createHash('md5').update(text).digest('hex')
);

// Decifra il campo `data` del payload: AES-GCM per i progetti configurati così, AES-ECB altrimenti.
export const decryptTuyaData = (
	data: string,
	accessSecret: string,
	encryptModel: unknown
): string => {
	const key = Buffer.from(accessSecret.substring(8, 24), 'utf8');
	const bytes = Buffer.from(data, 'base64');

	if (encryptModel === 'aes_gcm') {
		const decipher = createDecipheriv('aes-128-gcm', key, bytes.subarray(0, 12));
		decipher.setAuthTag(bytes.subarray(bytes.length - 16));
		return Buffer.concat([
			decipher.update(bytes.subarray(12, bytes.length - 16)),
			decipher.final()
		]).toString('utf8');
	}

	const decipher = createDecipheriv('aes-128-ecb', key, null);
	return Buffer.concat([decipher.update(bytes), decipher.final()]).toString('utf8');
};

// nomi dei dispositivi in cache con questo Device ID Tuya, per la colonna «Dispositivo» della tabella dei log
const tuyaDeviceNames = (devId: string): string => (
	listCachedDevices()
		.filter(device => (
			device.family.toLowerCase() === 'tuya'
			&& String((device.hardware as TuyaFamilyType)?.id ?? '') === devId
		))
		.map(device => device.name)
		.join(', ')
);

// Apre la connessione al topic e la riapre quando cade. Nel log mai URL, credenziali o payload cifrati.
// `afterIdle`: riapertura dopo la chiusura per inattività, che il server fa ogni 5 minuti senza traffico
// (il WebSocket di Node non manda ping): normale, quindi non si scrive nel log.
const connectTuyaMessageQueue = (topic: string, afterIdle: boolean = false): void => {
	const {endpoint, accessId, accessSecret} = tuyaCloudConfiguration();

	// stesso data center delle OpenAPI: https://openapi.tuyaeu.com → wss://mqe.tuyaeu.com
	const url = `${endpoint.replace(/^https:\/\/[^.]+\./, 'wss://mqe.')}:8285/ws/v2/consumer/persistent/`
		+ `${accessId}/out/${topic}/${accessId}-sub?ackTimeoutMillis=3000&subscriptionType=Failover`;

	// gli header sono un'estensione di undici al WebSocket di Node (provato in locale con Node 22)
	const socket = new WebSocket(url, {
		headers: {
			username: accessId,
			password: md5Hex(accessId + md5Hex(accessSecret)).substring(8, 24)
		}
	} as unknown as string[]);

	socket.onopen = () => {
		if (!afterIdle) log(`coda messaggi Tuya: connessa al topic ${topic}`);
	};

	socket.onmessage = (event: MessageEvent) => {
		let frame: unknown;

		try {
			frame = JSON.parse(String(event.data));
		} catch (e) {
			log('errore in connectTuyaMessageQueue: frame non JSON');
			log(e);
			return;
		}

		if (!isRecord(frame) || typeof frame.messageId !== 'string') {
			log('coda messaggi Tuya: frame senza messageId, ignorato');
			return;
		}

		try {
			const payload = JSON.parse(Buffer.from(String(frame.payload), 'base64').toString('utf8'));
			const properties = isRecord(frame.properties) ? frame.properties : {};

			const message = JSON.parse(decryptTuyaData(String(payload.data), accessSecret, properties.em));

			// nel log la stessa tabella dei messaggi MQTT, mai il messaggio completo: contiene anche l'uid dell'account
			if (payload.protocol === 4) {
				applyDeviceQueueMessage({
					kind: 'data-points',
					physicalId: typeof message.devId === 'string' ? message.devId : '',
					dataPoints: Array.isArray(message.status) ? message.status.filter(isRecord) : [],
					receivedAt: Date.now()
				})
					.then(devices => {
						const config = (devices[0]?.hardware as TuyaFamilyType | undefined)?.config ?? {};

						// una riga per data point, con il valore già scalato come nei canali
						(Array.isArray(message.status) ? message.status : []).forEach((item: any) => {
							const definition = config[item?.code];
							const value = definition?.type === 'value' && typeof item?.value === 'number' && definition.scale > 0
								? item.value / Math.pow(10, definition.scale)
								: item?.value;

							logDeviceMessageRow('Tuya', [
								tuyaDeviceNames(String(message.devId ?? '')) || '-',
								'cloud',
								String(item?.code ?? '-'),
								'status',
								definition ? `dp ${definition.dpId}` : '-',
								String(message.devId ?? '-'),
								String(value ?? '-')
							]);
						});

						return devices;
					})
					.catch((e: any) => {
						log('errore in connectTuyaMessageQueue: applicazione del report alla cache');
						log(e);
					});
			} else {
				// online/offline (protocol 20 e 1001): solo nel log
				const devId = String(message.devId ?? message.bizData?.devId ?? '');

				logDeviceMessageRow('Tuya', [
					tuyaDeviceNames(devId) || '-',
					'cloud',
					String(message.bizCode ?? `protocol ${payload.protocol}`),
					'event',
					'-',
					devId || '-',
					''
				]);
			}
		} catch (e) {
			log('errore in connectTuyaMessageQueue: decifratura del messaggio');
			log(e);
		}

		// si conferma anche un messaggio illeggibile, altrimenti Tuya lo riconsegna senza fine
		socket.send(JSON.stringify({messageId: frame.messageId}));
	};

	socket.onerror = (event: Event) => {
		log('errore in connectTuyaMessageQueue: connessione');
		log(event.type);
	};

	socket.onclose = (event: CloseEvent) => {
		// 1001 «Idle timeout expired»: si riapre subito e in silenzio, i messaggi non confermati restano in coda
		if (event.code === 1001 && event.reason.includes('Idle timeout')) {
			connectTuyaMessageQueue(topic, true);
			return;
		}

		log(`coda messaggi Tuya: chiusa (${event.code} ${event.reason}), nuovo tentativo fra ${TUYA_MQ_RECONNECT_DELAY_MS} ms`);
		setTimeout(() => connectTuyaMessageQueue(topic), TUYA_MQ_RECONNECT_DELAY_MS);
	};
};

// Avvia il consumatore solo se richiesto da LIPARIOS_TUYA_MQ_TOPIC; non rifiuta mai, per non bloccare l'avvio del Core.
export const startTuyaMessageQueue = (): Promise<void> => {
	const topic = process.env.LIPARIOS_TUYA_MQ_TOPIC?.trim() ?? '';

	if (!TUYA_MQ_TOPICS.includes(topic) || !isTuyaConfigured()) {
		log('coda messaggi Tuya non avviata: LIPARIOS_TUYA_MQ_TOPIC assente o non valido, oppure Tuya non configurato');
		return Promise.resolve();
	}

	connectTuyaMessageQueue(topic);
	return Promise.resolve();
};
