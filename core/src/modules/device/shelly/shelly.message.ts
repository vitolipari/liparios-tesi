import {TextDecoder} from 'node:util';
import {DeviceMqttTopic} from '../mqtt/topic';

export type ShellyRpcMethod =
	| 'NotifyStatus'
	| 'NotifyFullStatus'
	| 'NotifyEvent';

export type ShellyMqttMessage =
	| {
	kind: 'online';
	connected: boolean;
}
	| {
	kind: 'rpc-notification';
	source: string;
	destination: string | null;
	method: ShellyRpcMethod;
	timestamp: number;
	params: Record<string, unknown>;
};

export type ShellyMqttMessageParseResult =
	| {
	ok: true;
	value: ShellyMqttMessage;
}
	| {
	ok: false;
	error: string;
};

const MAX_PAYLOAD_BYTES = 64 * 1024;
const utf8Decoder = new TextDecoder('utf-8', {fatal: true});

const failure = (
	error: string
): ShellyMqttMessageParseResult => ({
	ok: false,
	error
});

const isObject = (
	value: unknown
): value is Record<string, unknown> => (
	typeof value === 'object' &&
	value !== null &&
	!Array.isArray(value)
);

const isTimestamp = (value: unknown): value is number => (
	typeof value === 'number' &&
	Number.isFinite(value) &&
	value >= 0
);

const isShellyRpcMethod = (
	value: unknown
): value is ShellyRpcMethod => (
	value === 'NotifyStatus' ||
	value === 'NotifyFullStatus' ||
	value === 'NotifyEvent'
);

const validateNotifyEvents = (
	params: Record<string, unknown>
): string | null => {
	if (!Array.isArray(params.events) || params.events.length === 0) {
		return 'NotifyEvent senza eventi';
	}
	
	for (const event of params.events) {
		if (!isObject(event)) {
			return 'Evento Shelly non valido';
		}
		
		if (
			typeof event.component !== 'string' ||
			!event.component.trim()
		) {
			return 'Componente Shelly non valido';
		}
		
		if (
			typeof event.event !== 'string' ||
			!event.event.trim()
		) {
			return 'Nome evento Shelly non valido';
		}
		
		if (!isTimestamp(event.ts)) {
			return 'Timestamp evento Shelly non valido';
		}
		
		if (
			event.id !== undefined &&
			!Number.isInteger(event.id)
		) {
			return 'Identificativo componente Shelly non valido';
		}
	}
	
	return null;
};

export const parseShellyMqttMessage = (
	topic: DeviceMqttTopic,
	payload: Buffer
): ShellyMqttMessageParseResult => {
	if (payload.length > MAX_PAYLOAD_BYTES) {
		return failure('Payload MQTT Shelly troppo grande');
	}
	
	let payloadText: string;
	
	try {
		payloadText = utf8Decoder.decode(payload).trim();
	} catch {
		return failure('Payload MQTT Shelly non UTF-8');
	}
	
	if (topic.route === 'online') {
		if (payloadText !== 'true' && payloadText !== 'false') {
			return failure('Stato online Shelly non valido');
		}
		
		return {
			ok: true,
			value: {
				kind: 'online',
				connected: payloadText === 'true'
			}
		};
	}
	
	if (topic.route !== 'events/rpc') {
		return failure(
			`Percorso MQTT Shelly non supportato: ${topic.route}`
		);
	}
	
	let decodedPayload: unknown;
	
	try {
		decodedPayload = JSON.parse(payloadText);
	} catch {
		return failure('Payload RPC Shelly non JSON');
	}
	
	if (!isObject(decodedPayload)) {
		return failure('Payload RPC Shelly non valido');
	}
	
	const {
		src,
		dst,
		method,
		params
	} = decodedPayload;
	
	if (typeof src !== 'string' || !src.trim()) {
		return failure('Sorgente RPC Shelly mancante');
	}
	
	if (src !== topic.mqttDeviceId) {
		return failure(
			`Identità MQTT incoerente: topic=${topic.mqttDeviceId}, src=${src}`
		);
	}
	
	if (
		dst !== undefined &&
		typeof dst !== 'string'
	) {
		return failure('Destinazione RPC Shelly non valida');
	}
	
	if (!isShellyRpcMethod(method)) {
		return failure(`Metodo RPC Shelly non supportato: ${String(method)}`);
	}
	
	if (!isObject(params)) {
		return failure('Parametri RPC Shelly non validi');
	}
	
	if (!isTimestamp(params.ts)) {
		return failure('Timestamp RPC Shelly non valido');
	}
	
	if (method === 'NotifyEvent') {
		const eventError = validateNotifyEvents(params);
		
		if (eventError) {
			return failure(eventError);
		}
	}
	
	if (
		method !== 'NotifyEvent' &&
		!Object.keys(params).some(key => key !== 'ts')
	) {
		return failure(`${method} senza componenti`);
	}
	
	return {
		ok: true,
		value: {
			kind: 'rpc-notification',
			source: src,
			destination: typeof dst === 'string' ? dst : null,
			method,
			timestamp: params.ts,
			params
		}
	};
};
