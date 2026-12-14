import {IncomingHttpHeaders} from "http";

// Indirizzo IPv4 in forma numerica a 32 bit, oppure null se la stringa non è un IPv4 valido.
const parseIpv4 = (address: string): number | null => {
	const parts = address.split('.');
	if (parts.length !== 4) {
		return null;
	}
	let value = 0;
	for (const part of parts) {
		if (!/^\d{1,3}$/.test(part)) {
			return null;
		}
		const octet = Number(part);
		if (octet > 255) {
			return null;
		}
		value = value * 256 + octet;
	}
	return value;
}

// true se l'IPv4 numerico cade nella rete base/prefisso.
const isInIpv4Network = (address: number, base: string, prefix: number): boolean => {
	const size = 2 ** (32 - prefix);
	return Math.floor(address / size) === Math.floor(parseIpv4(base)! / size);
}

// Toglie spazi, parentesi quadre e il prefisso IPv4-mapped (::ffff:a.b.c.d),
// così lo stesso client ha sempre la stessa forma.
export const normalizeAddress = (address: string | undefined | null): string => {
	let normalized = (address || '').trim().toLowerCase();
	if (normalized.startsWith('[') && normalized.endsWith(']')) {
		normalized = normalized.slice(1, -1);
	}
	if (normalized.startsWith('::ffff:') && parseIpv4(normalized.slice(7)) !== null) {
		normalized = normalized.slice(7);
	}
	return normalized;
}

// Loopback: 127.0.0.0/8 e ::1.
export const isLoopbackAddress = (address: string | undefined | null): boolean => {
	const normalized = normalizeAddress(address);
	if (normalized === '::1') {
		return true;
	}
	const ipv4 = parseIpv4(normalized);
	return ipv4 !== null && isInIpv4Network(ipv4, '127.0.0.0', 8);
}

// Rete locale: loopback e reti private RFC 1918 (10/8, 172.16/12, 192.168/16).
// Ogni altro indirizzo, compreso uno vuoto o non valido, è esterno.
export const isLocalAddress = (address: string | undefined | null): boolean => {
	if (isLoopbackAddress(address)) {
		return true;
	}
	const ipv4 = parseIpv4(normalizeAddress(address));
	return (
		ipv4 !== null
		&& (
			isInIpv4Network(ipv4, '10.0.0.0', 8)
			|| isInIpv4Network(ipv4, '172.16.0.0', 12)
			|| isInIpv4Network(ipv4, '192.168.0.0', 16)
		)
	);
}

// Indirizzo reale del client. Gli header X-Real-IP e X-Forwarded-For valgono
// solo se la connessione arriva da loopback, cioè dal Nginx locale: Nginx
// riscrive X-Real-IP e accoda il client in fondo a X-Forwarded-For, mentre i
// valori iniziali di X-Forwarded-For li sceglie il client e non sono affidabili.
export const getClientAddress = (headers: IncomingHttpHeaders, socketAddress: string | undefined): string => {
	const peer = normalizeAddress(socketAddress);
	if (!isLoopbackAddress(peer)) {
		return peer;
	}

	const realIp = headers['x-real-ip'];
	if (typeof realIp === 'string' && realIp.trim() !== '') {
		return normalizeAddress(realIp);
	}

	const forwardedFor = headers['x-forwarded-for'];
	const forwardedList = (Array.isArray(forwardedFor) ? forwardedFor.join(',') : (forwardedFor || ''))
		.split(',')
		.map(item => item.trim())
		.filter(item => item !== '')
	;
	if (forwardedList.length > 0) {
		return normalizeAddress(forwardedList[forwardedList.length - 1]);
	}

	return peer;
}
