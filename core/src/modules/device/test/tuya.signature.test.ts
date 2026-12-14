import assert from 'node:assert/strict';
import test from 'node:test';
import {
	getTuyaAccessToken,
	isTuyaUnavailableError,
	resetTuyaTokenCache,
	signTuyaRequest,
	TuyaCloudConfiguration,
	TuyaCloudError,
	tuyaPath,
	tuyaRequest,
	tuyaRequestHeaders,
	tuyaStringToSign
} from '../tuya/tuya.cloud';

/*
 I vettori di firma sono valori d'oro calcolati a parte applicando la formula
 documentata da Tuya, non ricavati richiamando l'implementazione: un refactor
 che cambiasse insieme firma e helper verrebbe comunque intercettato.

     stringToSign = METHOD \n SHA256(body) \n <header firmati> \n <path>
     message      = accessId + accessToken + t + nonce + stringToSign
     sign         = HMAC-SHA256(message, accessSecret) in esadecimale maiuscolo
*/

const ACCESS_ID = 'lipariosTestAccessId';
const ACCESS_SECRET = 'lipariosTestAccessSecret';
const ACCESS_TOKEN = 'testAccessToken0123456789';
const TIMESTAMP = 1756900000000;
const NONCE = '00000000-0000-4000-8000-000000000000';

const SHA256_EMPTY_BODY =
	'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

const configuration: TuyaCloudConfiguration = {
	endpoint: 'https://openapi.tuyaeu.com',
	accessId: ACCESS_ID,
	accessSecret: ACCESS_SECRET
};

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
	resetTuyaTokenCache();
	globalThis.fetch = implementation;

	return operation()
		.finally(() => {
			globalThis.fetch = originalFetch;
			resetTuyaTokenCache();
		});
};

const tokenResponse = (
	accessToken: string = ACCESS_TOKEN,
	expireTime: number = 7200
) => jsonResponse({
	success: true,
	t: TIMESTAMP,
	result: {
		access_token: accessToken,
		refresh_token: 'testRefreshToken',
		expire_time: expireTime,
		uid: 'testUid'
	}
});


/* Firma — funzioni pure, senza rete ==================================================================================== */

test('la stringa canonica ha quattro righe e la terza vuota', () => {
	const stringToSign = tuyaStringToSign(
		'GET',
		'/v1.0/token?grant_type=1',
		''
	);

	assert.equal(
		stringToSign,
		`GET\n${SHA256_EMPTY_BODY}\n\n/v1.0/token?grant_type=1`
	);

	// La terza riga è la lista degli header firmati: il Core non ne usa.
	assert.equal(stringToSign.split('\n').length, 4);
	assert.equal(stringToSign.split('\n')[2], '');
});

test('firma la richiesta del token senza access token', () => {
	assert.equal(
		signTuyaRequest({
			accessId: ACCESS_ID,
			accessSecret: ACCESS_SECRET,
			accessToken: null,
			method: 'GET',
			path: '/v1.0/token?grant_type=1',
			body: '',
			timestamp: TIMESTAMP,
			nonce: NONCE
		}),
		'0AF35289B96EF2F7D683B853C9D5377DC198D5BBC1AAFF88DC54929A204FFC80'
	);
});

test('firma una GET di dominio includendo l\'access token', () => {
	assert.equal(
		signTuyaRequest({
			accessId: ACCESS_ID,
			accessSecret: ACCESS_SECRET,
			accessToken: ACCESS_TOKEN,
			method: 'GET',
			path: '/v1.0/iot-03/devices/bf1234567890abcdefgh/status',
			body: '',
			timestamp: TIMESTAMP,
			nonce: NONCE
		}),
		'970D5EE8EAAEB8486478509FE3FCAA6AEE54E412B8456C17F3E69D83720E23BD'
	);
});

test('firma una POST includendo lo SHA256 del corpo', () => {
	assert.equal(
		signTuyaRequest({
			accessId: ACCESS_ID,
			accessSecret: ACCESS_SECRET,
			accessToken: ACCESS_TOKEN,
			method: 'POST',
			path: '/v1.0/iot-03/devices/bf1234567890abcdefgh/commands',
			body: '{"commands":[{"code":"switch_1","value":true}]}',
			timestamp: TIMESTAMP,
			nonce: NONCE
		}),
		'EAFBB6A41A16B5CEF00770AFAC41A40BA5DFAFBAA5114FE47019B5B97C3ED699'
	);
});

test('l\'access token partecipa alla firma e non è un semplice bearer', () => {
	const base = {
		accessId: ACCESS_ID,
		accessSecret: ACCESS_SECRET,
		method: 'GET' as const,
		path: '/v1.0/iot-03/devices/bf1234567890abcdefgh/status',
		body: '',
		timestamp: TIMESTAMP,
		nonce: NONCE
	};

	assert.notEqual(
		signTuyaRequest({...base, accessToken: ACCESS_TOKEN}),
		signTuyaRequest({...base, accessToken: 'unAltroToken'})
	);

	// Token assente significa segmento vuoto, non la stringa "null".
	assert.notEqual(
		signTuyaRequest({...base, accessToken: null}),
		signTuyaRequest({...base, accessToken: 'null'})
	);
});

test('timestamp e nonce cambiano la firma a parità di richiesta', () => {
	const base = {
		accessId: ACCESS_ID,
		accessSecret: ACCESS_SECRET,
		accessToken: ACCESS_TOKEN,
		method: 'GET' as const,
		path: '/v1.0/iot-03/devices/bf1234567890abcdefgh/status',
		body: '',
		timestamp: TIMESTAMP,
		nonce: NONCE
	};

	const reference = signTuyaRequest(base);

	assert.notEqual(reference, signTuyaRequest({...base, timestamp: TIMESTAMP + 1}));
	assert.notEqual(reference, signTuyaRequest({...base, nonce: 'altro-nonce'}));
});

test('la query string è ordinata alfabeticamente e codificata', () => {
	assert.equal(
		tuyaPath('/v1.0/iot-01/associated-users/devices', {
			size: 20,
			last_row_key: 'abc',
			from: 'tuya user'
		}),
		'/v1.0/iot-01/associated-users/devices?from=tuya%20user&last_row_key=abc&size=20'
	);

	assert.equal(tuyaPath('/v1.0/token'), '/v1.0/token');

	// I parametri non valorizzati non entrano né nell'URL né nella firma.
	assert.equal(
		tuyaPath('/v1.0/token', {grant_type: 1, last_row_key: undefined}),
		'/v1.0/token?grant_type=1'
	);
});

test('gli header includono access_token solo quando è disponibile', () => {
	const base = {
		accessId: ACCESS_ID,
		accessSecret: ACCESS_SECRET,
		method: 'GET' as const,
		path: '/v1.0/token?grant_type=1',
		body: '',
		timestamp: TIMESTAMP,
		nonce: NONCE
	};

	const tokenHeaders = tuyaRequestHeaders({...base, accessToken: null});

	assert.equal(tokenHeaders['client_id'], ACCESS_ID);
	assert.equal(tokenHeaders['sign_method'], 'HMAC-SHA256');
	assert.equal(tokenHeaders['t'], String(TIMESTAMP));
	assert.equal(tokenHeaders['nonce'], NONCE);
	assert.equal(tokenHeaders['access_token'], undefined);

	assert.equal(
		tuyaRequestHeaders({...base, accessToken: ACCESS_TOKEN})['access_token'],
		ACCESS_TOKEN
	);
});


/* Ciclo di vita del token ============================================================================================= */

test('richiede il token una sola volta e lo riusa entro la scadenza', () => {
	const paths: string[] = [];

	return withFetch(
		((input: string | URL | Request) => {
			paths.push(new URL(String(input)).pathname);
			return Promise.resolve(tokenResponse());
		}) as typeof fetch,
		() => getTuyaAccessToken(configuration)
			.then(token => {
				assert.equal(token.accessToken, ACCESS_TOKEN);
				assert.equal(token.uid, 'testUid');

				// `expire_time` è in secondi: 7200 devono diventare due ore.
				assert.ok(token.expiresAt > Date.now() + 7_000_000);
				assert.ok(token.expiresAt <= Date.now() + 7_200_000);

				return getTuyaAccessToken(configuration);
			})
			.then(token => {
				assert.equal(token.accessToken, ACCESS_TOKEN);
				assert.deepEqual(paths, ['/v1.0/token']);
			})
	);
});

test('le richieste concorrenti condividono una sola richiesta di token', () => {
	let calls = 0;

	return withFetch(
		(() => {
			calls = calls + 1;
			return Promise.resolve(tokenResponse());
		}) as typeof fetch,
		() => Promise.all([
			getTuyaAccessToken(configuration),
			getTuyaAccessToken(configuration),
			getTuyaAccessToken(configuration)
		])
			.then(tokens => {
				assert.equal(calls, 1);
				assert.deepEqual(
					tokens.map(token => token.accessToken),
					[ACCESS_TOKEN, ACCESS_TOKEN, ACCESS_TOKEN]
				);
			})
	);
});

test('un token scaduto viene rinnovato prima della scadenza reale', () => {
	const paths: string[] = [];

	return withFetch(
		((input: string | URL | Request) => {
			const path = new URL(String(input)).pathname;
			paths.push(path);

			// Il primo token scade fra 30 secondi: è dentro la finestra di
			// sicurezza e non deve essere considerato riusabile.
			return Promise.resolve(
				paths.length === 1
					? tokenResponse('tokenQuasiScaduto', 30)
					: tokenResponse('tokenRinnovato')
			);
		}) as typeof fetch,
		() => getTuyaAccessToken(configuration)
			.then(() => getTuyaAccessToken(configuration))
			.then(token => {
				assert.equal(token.accessToken, 'tokenRinnovato');
				assert.deepEqual(paths, [
					'/v1.0/token',
					'/v1.0/token/testRefreshToken'
				]);
			})
	);
});

test('una risposta token incompleta è un errore di risposta non valida', () => {
	return withFetch(
		(() => Promise.resolve(jsonResponse({
			success: true,
			result: {access_token: ACCESS_TOKEN}
		}))) as typeof fetch,
		() => getTuyaAccessToken(configuration)
			.then(
				() => assert.fail('la richiesta doveva fallire'),
				(error: unknown) => {
					assert.ok(error instanceof TuyaCloudError);
					assert.equal((error as TuyaCloudError).kind, 'INVALID_RESPONSE');
				}
			)
	);
});


/* Chiamata di dominio ================================================================================================= */

test('la chiamata di dominio invia gli header firmati con il token', () => {
	const requests: Array<{url: string; headers: Headers}> = [];

	return withFetch(
		((input: string | URL | Request, init?: RequestInit) => {
			const url = String(input);
			requests.push({
				url,
				headers: new Headers(init?.headers)
			});

			if (url.endsWith('/v1.0/token?grant_type=1')) {
				return Promise.resolve(tokenResponse());
			}

			return Promise.resolve(jsonResponse({
				success: true,
				result: [{code: 'va_temperature', value: 214}]
			}));
		}) as typeof fetch,
		() => tuyaRequest<Array<{code: string; value: unknown}>>(
			'GET',
			'/v1.0/iot-03/devices/bf1234567890abcdefgh/status',
			null,
			configuration
		)
			.then(result => {
				assert.deepEqual(result, [{code: 'va_temperature', value: 214}]);

				const statusRequest = requests[1];

				assert.equal(
					statusRequest.url,
					'https://openapi.tuyaeu.com/v1.0/iot-03/devices/bf1234567890abcdefgh/status'
				);
				assert.equal(statusRequest.headers.get('access_token'), ACCESS_TOKEN);
				assert.equal(statusRequest.headers.get('client_id'), ACCESS_ID);
				assert.equal(statusRequest.headers.get('sign_method'), 'HMAC-SHA256');
				assert.match(statusRequest.headers.get('sign') ?? '', /^[0-9A-F]{64}$/);

				// La richiesta del token non deve portare il token stesso.
				assert.equal(requests[0].headers.get('access_token'), null);
			})
	);
});

test('un rifiuto applicativo diventa un errore API con il codice Tuya', () => {
	return withFetch(
		((input: string | URL | Request) => {
			if (String(input).endsWith('/v1.0/token?grant_type=1')) {
				return Promise.resolve(tokenResponse());
			}

			return Promise.resolve(jsonResponse({
				success: false,
				code: 1106,
				msg: 'permission deny'
			}));
		}) as typeof fetch,
		() => tuyaRequest(
			'GET',
			'/v1.0/iot-03/devices/bf1234567890abcdefgh/status',
			null,
			configuration
		)
			.then(
				() => assert.fail('la richiesta doveva fallire'),
				(error: unknown) => {
					assert.ok(error instanceof TuyaCloudError);

					const cloudError = error as TuyaCloudError;
					assert.equal(cloudError.kind, 'API');
					assert.equal(cloudError.apiCode, 1106);
					assert.match(cloudError.message, /permission deny/);

					// Un errore di merito non è indisponibilità.
					assert.equal(isTuyaUnavailableError(error), false);
				}
			)
	);
});

test('un token rifiutato provoca un solo nuovo tentativo', () => {
	const paths: string[] = [];

	return withFetch(
		((input: string | URL | Request) => {
			const path = new URL(String(input)).pathname;
			paths.push(path);

			if (path === '/v1.0/token') {
				return Promise.resolve(tokenResponse());
			}

			// Il primo tentativo trova un token considerato non valido da Tuya.
			return Promise.resolve(
				paths.filter(entry => entry !== '/v1.0/token').length === 1
					? jsonResponse({success: false, code: 1010, msg: 'token invalid'})
					: jsonResponse({success: true, result: {online: true}})
			);
		}) as typeof fetch,
		() => tuyaRequest<{online: boolean}>(
			'GET',
			'/v1.0/iot-03/devices/bf1234567890abcdefgh',
			null,
			configuration
		)
			.then(result => {
				assert.deepEqual(result, {online: true});

				// Cache invalidata: il token è stato richiesto due volte,
				// la risorsa due volte, e non oltre.
				assert.deepEqual(paths, [
					'/v1.0/token',
					'/v1.0/iot-03/devices/bf1234567890abcdefgh',
					'/v1.0/token',
					'/v1.0/iot-03/devices/bf1234567890abcdefgh'
				]);
			})
	);
});

test('un token rifiutato due volte non genera altri tentativi', () => {
	let resourceCalls = 0;

	return withFetch(
		((input: string | URL | Request) => {
			if (new URL(String(input)).pathname === '/v1.0/token') {
				return Promise.resolve(tokenResponse());
			}

			resourceCalls = resourceCalls + 1;

			return Promise.resolve(
				jsonResponse({success: false, code: 1010, msg: 'token invalid'})
			);
		}) as typeof fetch,
		() => tuyaRequest(
			'GET',
			'/v1.0/iot-03/devices/bf1234567890abcdefgh',
			null,
			configuration
		)
			.then(
				() => assert.fail('la richiesta doveva fallire'),
				(error: unknown) => {
					assert.ok(error instanceof TuyaCloudError);
					assert.equal((error as TuyaCloudError).apiCode, 1010);
					assert.equal(resourceCalls, 2);
				}
			)
	);
});

test('un errore HTTP conserva lo stato della risposta', () => {
	return withFetch(
		(() => Promise.resolve(
			jsonResponse({message: 'Internal Server Error'}, 500)
		)) as typeof fetch,
		() => getTuyaAccessToken(configuration)
			.then(
				() => assert.fail('la richiesta doveva fallire'),
				(error: unknown) => {
					assert.ok(error instanceof TuyaCloudError);

					const cloudError = error as TuyaCloudError;
					assert.equal(cloudError.kind, 'HTTP');
					assert.equal(cloudError.httpStatus, 500);
					assert.equal(isTuyaUnavailableError(error), false);
				}
			)
	);
});

test('timeout e rete assente sono indisponibilità temporanee', () => {
	const timeoutError = new Error('The operation was aborted due to timeout');
	timeoutError.name = 'TimeoutError';

	return withFetch(
		(() => Promise.reject(timeoutError)) as typeof fetch,
		() => getTuyaAccessToken(configuration)
			.then(
				() => assert.fail('la richiesta doveva fallire'),
				(error: unknown) => {
					assert.ok(error instanceof TuyaCloudError);
					assert.equal((error as TuyaCloudError).kind, 'TIMEOUT');
					assert.equal(isTuyaUnavailableError(error), true);
				}
			)
	)
		.then(() => withFetch(
			(() => Promise.reject(new TypeError('fetch failed'))) as typeof fetch,
			() => getTuyaAccessToken(configuration)
				.then(
					() => assert.fail('la richiesta doveva fallire'),
					(error: unknown) => {
						assert.ok(error instanceof TuyaCloudError);
						assert.equal((error as TuyaCloudError).kind, 'NETWORK');
						assert.equal(isTuyaUnavailableError(error), true);
					}
				)
		));
});
