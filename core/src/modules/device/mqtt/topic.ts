export type DeviceMqttTopic = {
	primaryRole: string;
	primaryFeature: string;
	mqttDeviceId: string;
	route: string;
};

export type DeviceMqttTopicParseResult =
	| {
	ok: true;
	value: DeviceMqttTopic;
}
	| {
	ok: false;
	error: string;
};

const ROUTING_SEGMENT_PATTERN = /^[a-z][a-z0-9-]{0,63}$/;
const DEVICE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const ROUTE_SEGMENT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;

export const parseDeviceMqttTopic = (
	topic: string,
	baseTopic: string
): DeviceMqttTopicParseResult => {
		if (Buffer.byteLength(topic, 'utf8') > 2048) {
		return {
			ok: false,
			error: 'Topic MQTT troppo lungo'
		};
	}
	
	const normalizedBaseTopic = baseTopic
		.replace(/^\/+|\/+$/g, '');
	
	const baseSegments = normalizedBaseTopic.split('/');
	const topicSegments = topic.split('/');
	
	if (
		baseSegments.some(segment => !segment) ||
		topicSegments.some(segment => !segment)
	) {
		return {
			ok: false,
			error: 'Topic MQTT contenente segmenti vuoti'
		};
	}
	
	const hasExpectedBase = baseSegments.every(
		(segment, index) => topicSegments[index] === segment
	);
	
	if (!hasExpectedBase) {
		return {
			ok: false,
			error: `Topic MQTT esterno a ${normalizedBaseTopic}`
		};
	}
	
	const domainSegments = topicSegments.slice(baseSegments.length);
	
	if (domainSegments.length < 4) {
		return {
			ok: false,
			error: 'Topic MQTT incompleto'
		};
	}
	
	const [
		primaryRole,
		primaryFeature,
		mqttDeviceId,
		...routeSegments
	] = domainSegments;
	
	if (!ROUTING_SEGMENT_PATTERN.test(primaryRole)) {
		return {
			ok: false,
			error: `Ruolo MQTT non valido: ${primaryRole}`
		};
	}
	
	if (!ROUTING_SEGMENT_PATTERN.test(primaryFeature)) {
		return {
			ok: false,
			error: `Feature MQTT non valida: ${primaryFeature}`
		};
	}
	
	if (!DEVICE_ID_PATTERN.test(mqttDeviceId)) {
		return {
			ok: false,
			error: `Identificativo MQTT non valido: ${mqttDeviceId}`
		};
	}
	
	if (
		routeSegments.some(
			segment => !ROUTE_SEGMENT_PATTERN.test(segment)
		)
	) {
		return {
			ok: false,
			error: 'Percorso finale del topic MQTT non valido'
		};
	}
	
	return {
		ok: true,
		value: {
			primaryRole,
			primaryFeature,
			mqttDeviceId,
			route: routeSegments.join('/')
		}
	};
};


// radice fissa dei topic degli Shelly di prima generazione: il firmware la mette sempre davanti all'id
export const SHELLY_GEN1_BASE_TOPIC = 'shellies';

// Shelly Gen1: shellies/<id>/<rotta> (es. sensor/temperature) nello stesso formato dei nostri topic,
// così il subscriber tratta i messaggi come gli altri; ruolo e funzione servono solo al log
export const parseShellyGen1MqttTopic = (
	topic: string
): DeviceMqttTopicParseResult => {
	
	let topicSegments: string[] = topic.split('/');
	let mqttDeviceId: string = topicSegments[1] ?? '';
	let routeSegments: string[] = topicSegments.slice(2);
	
	if( topicSegments[0] !== SHELLY_GEN1_BASE_TOPIC || routeSegments.length === 0 ) {
		return {ok: false, error: `Topic MQTT Shelly Gen1 incompleto: ${topic}`};
	}
	
	if( !DEVICE_ID_PATTERN.test(mqttDeviceId) ) {
		return {ok: false, error: `Identificativo MQTT Shelly Gen1 non valido: ${mqttDeviceId}`};
	}
	
	if( routeSegments.some((segment: string) => !ROUTE_SEGMENT_PATTERN.test(segment)) ) {
		return {ok: false, error: `Percorso finale del topic MQTT Shelly Gen1 non valido: ${topic}`};
	}
	
	return {
		ok: true,
		value: {
			primaryRole: 'gen1',
			primaryFeature: SHELLY_GEN1_BASE_TOPIC,
			mqttDeviceId,
			route: routeSegments.join('/')
		}
	};
};
