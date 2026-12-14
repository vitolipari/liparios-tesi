export const uint8ArrayToBase64Url = (bytes: Uint8Array): string => {
	return Buffer.from(bytes)
		.toString('base64')
		.replace(/\+/g, '-')
		.replace(/\//g, '_')
		.replace(/=+$/, '');
}

export const arrayBufferToBase64Url = (buffer: ArrayBuffer): string => {
	return uint8ArrayToBase64Url(new Uint8Array(buffer));
}

export const base64UrlToUint8Array = (base64url: string): Uint8Array => {
	let base64 = base64url.replace(/-/g, '+').replace(/_/g, '/');
	
	while (base64.length % 4 !== 0) {
		base64 += '=';
	}
	
	return new Uint8Array(Buffer.from(base64, 'base64'));
}

export const textToUint8Array = (value: string): Uint8Array => {
	return new TextEncoder().encode(value);
}

export const uint8ArrayToText = (value: Uint8Array): string => {
	return new TextDecoder().decode(value);
}
