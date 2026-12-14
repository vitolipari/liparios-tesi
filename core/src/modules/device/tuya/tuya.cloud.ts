/* Tuya Cloud — trasporto firmato ========================================================================================
https://developer.tuya.com/en/docs/iot/api-reference

Questo file non ha un corrispettivo nell'integrazione Shelly, e la ragione è
architetturale: il trasporto Shelly è una `fetch` nuda verso `http://<ip>/rpc/...`,
senza stato e senza autenticazione, quindi vive direttamente in `shelly.sdk.ts`.
Il trasporto Tuya invece richiede due cose che `shelly.sdk.ts` non ha mai avuto:

  1. una firma HMAC-SHA256 calcolata su OGNI richiesta;
  2. un access token con ciclo di vita (2 ore) e rinnovo.

Tenerli dentro `tuya.sdk.ts` significherebbe ripetere la firma in ogni funzione
di dominio. Qui restano isolati: `tuya.sdk.ts` userà soltanto `tuyaRequest()` e
non saprà nulla di firme, token e data center.

Le funzioni di firma sono pure e prive di I/O proprio per essere verificabili
senza rete: vedi `test/tuya.signature.test.ts`.
*/

import {createHash, createHmac, randomUUID} from 'node:crypto';
import {isRecord} from '../../../utils/utils';


/* Configurazione ====================================================================================================== */

/**
 * Data center Tuya. La scelta non è cosmetica: un progetto cloud creato nella
 * regione sbagliata non vede i dispositivi dell'account app, e l'errore che
 * restituisce l'API è generico. Per l'Italia il valore corretto è `eu`.
 */
export type TuyaRegion =
	| 'eu'
	| 'eu-west'
	| 'us'
	| 'us-east'
	| 'cn'
	| 'in';

export const TUYA_ENDPOINTS: Record<TuyaRegion, string> = {
	'eu': 'https://openapi.tuyaeu.com',
	'eu-west': 'https://openapi-weaz.tuyaeu.com',
	'us': 'https://openapi.tuyaus.com',
	'us-east': 'https://openapi-ueaz.tuyaus.com',
	'cn': 'https://openapi.tuyacn.com',
	'in': 'https://openapi.tuyain.com'
};

export const TUYA_DEFAULT_REGION: TuyaRegion = 'eu';

const TUYA_REQUEST_TIMEOUT_MS = 5_000;

/**
 * Margine di sicurezza sulla scadenza del token: il token viene rinnovato
 * prima di essere realmente scaduto, così una richiesta non fallisce per
 * pochi secondi di deriva fra l'orologio del Core e quello di Tuya.
 */
const TUYA_TOKEN_SAFETY_WINDOW_MS = 60_000;

const TUYA_SIGN_METHOD = 'HMAC-SHA256';

/**
 * Codici applicativi Tuya che indicano un token non più valido. Sono gli unici
 * per cui ha senso invalidare la cache e riprovare una volta sola: qualsiasi
 * altro codice è un errore di merito e ripetere la chiamata non lo risolve.
 */
const TUYA_TOKEN_ERROR_CODES = new Set([1010, 1011, 1012]);

export type TuyaHttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE';

export type TuyaCloudConfiguration = {
	endpoint: string;
	accessId: string;
	accessSecret: string;
};


/* Errori ============================================================================================================== */

export type TuyaCloudErrorKind =
	| 'CONFIGURATION'
	| 'TIMEOUT'
	| 'NETWORK'
	| 'HTTP'
	| 'API'
	| 'INVALID_RESPONSE';

export class TuyaCloudError extends Error {
	constructor(
		message: string,
		readonly kind: TuyaCloudErrorKind,
		readonly path: string,
		readonly httpStatus: number | null = null,
		readonly apiCode: number | null = null
	) {
		super(message);
		this.name = 'TuyaCloudError';
	}
}

/**
 * Specchio di `isShellyUnavailableError`: distingue l'irraggiungibilità
 * temporanea dall'errore di merito, così `device.service.ts` può calcolare
 * `availability` con la stessa logica usata per Shelly.
 */
export const isTuyaUnavailableError = (error: unknown): boolean => (
	error instanceof TuyaCloudError
	&& (error.kind === 'TIMEOUT' || error.kind === 'NETWORK')
);


/* Firma =============================================================================================================== */

export type TuyaSignatureInput = {
	accessId: string;
	accessSecret: string;
	/** `null` per le API di gestione del token, valorizzato per tutte le altre. */
	accessToken: string | null;
	method: TuyaHttpMethod;
	/** Percorso completo di query string, già normalizzata da `tuyaPath()`. */
	path: string;
	/** Corpo della richiesta; stringa vuota per GET e DELETE. */
	body: string;
	/** Millisecondi epoch, lo stesso valore inviato nell'header `t`. */
	timestamp: number;
	nonce: string;
};

const sha256Hex = (value: string): string => (
	createHash('sha256')
		.update(value, 'utf8')
		.digest('hex')
);

/**
 * Normalizza percorso e query secondo la regola Tuya: i parametri vanno
 * ordinati alfabeticamente per chiave, altrimenti la firma calcolata dal Core
 * e quella ricalcolata dal server non coincidono.
 */
export const tuyaPath = (
	path: string,
	query: Record<string, string | number | boolean | undefined> = {}
): string => {
	const parameters = Object.keys(query)
		.filter(key => query[key] !== undefined)
		.sort()
		.map(key => `${encodeURIComponent(key)}=${encodeURIComponent(String(query[key]))}`);

	return parameters.length === 0
		? path
		: `${path}?${parameters.join('&')}`;
};

/**
 * Costruisce la stringa canonica firmata da Tuya:
 *
 *     METHOD \n SHA256(body) \n <header firmati> \n <path con query>
 *
 * La terza riga resta vuota perché non firmiamo header opzionali: nessuna
 * richiesta del Core usa `Signature-Headers`.
 */
export const tuyaStringToSign = (
	method: TuyaHttpMethod,
	path: string,
	body: string
): string => [
	method,
	sha256Hex(body),
	'',
	path
].join('\n');

/**
 * Firma HMAC-SHA256 in esadecimale maiuscolo.
 *
 * Il messaggio è la concatenazione `accessId + accessToken + t + nonce +
 * stringToSign`: l'access token partecipa alla firma e non è quindi un
 * semplice bearer. Sulle API di gestione del token il segmento è assente
 * (stringa vuota), non `"null"`.
 */
export const signTuyaRequest = (input: TuyaSignatureInput): string => {
	const stringToSign = tuyaStringToSign(
		input.method,
		input.path,
		input.body
	);

	const message = [
		input.accessId,
		input.accessToken ?? '',
		String(input.timestamp),
		input.nonce,
		stringToSign
	].join('');

	return createHmac('sha256', input.accessSecret)
		.update(message, 'utf8')
		.digest('hex')
		.toUpperCase();
};

/**
 * Header completi di una richiesta firmata. Esposta separatamente dalla
 * `fetch` per poter essere verificata senza rete.
 */
export const tuyaRequestHeaders = (
	input: TuyaSignatureInput
): Record<string, string> => {
	const headers: Record<string, string> = {
		'client_id': input.accessId,
		'sign': signTuyaRequest(input),
		'sign_method': TUYA_SIGN_METHOD,
		't': String(input.timestamp),
		'nonce': input.nonce,
		'Content-Type': 'application/json'
	};

	if (input.accessToken !== null) {
		headers['access_token'] = input.accessToken;
	}

	return headers;
};


/* Configurazione da ambiente ========================================================================================== */

const environmentValue = (name: string): string | null => {
	const value = process.env[name]?.trim();
	return value ? value : null;
};

const parseRegion = (value: string | null): TuyaRegion => {
	if (value && value in TUYA_ENDPOINTS) {
		return value as TuyaRegion;
	}

	return TUYA_DEFAULT_REGION;
};

/**
 * L'integrazione Tuya è opt-in, al contrario di Matter: richiede un account
 * esterno e credenziali che non esistono in una installazione appena creata.
 * Senza opt-in esplicito `getIntegrations()` deve poterla dichiarare non
 * pronta senza sollevare eccezioni.
 */
export const isTuyaEnabled = (): boolean => (
	environmentValue('LIPARIOS_TUYA_ENABLED') === 'true'
);

export const isTuyaConfigured = (): boolean => (
	isTuyaEnabled()
	&& environmentValue('LIPARIOS_TUYA_ACCESS_ID') !== null
	&& environmentValue('LIPARIOS_TUYA_ACCESS_SECRET') !== null
);

export const tuyaCloudConfiguration = (): TuyaCloudConfiguration => {
	if (!isTuyaEnabled()) {
		throw new TuyaCloudError(
			"Integrazione Tuya non abilitata: impostare LIPARIOS_TUYA_ENABLED=true",
			'CONFIGURATION',
			''
		);
	}

	const accessId = environmentValue('LIPARIOS_TUYA_ACCESS_ID');
	const accessSecret = environmentValue('LIPARIOS_TUYA_ACCESS_SECRET');

	if (!accessId || !accessSecret) {
		throw new TuyaCloudError(
			"Credenziali Tuya non configurate: LIPARIOS_TUYA_ACCESS_ID e LIPARIOS_TUYA_ACCESS_SECRET sono obbligatorie",
			'CONFIGURATION',
			''
		);
	}

	return {
		endpoint: TUYA_ENDPOINTS[parseRegion(environmentValue('LIPARIOS_TUYA_REGION'))],
		accessId,
		accessSecret
	};
};


/* Chiamata firmata ==================================================================================================== */

const apiError = (
	payload: Record<string, unknown>
): {code: number | null; message: string} => ({
	code: typeof payload.code === 'number' ? payload.code : null,
	message: typeof payload.msg === 'string' && payload.msg.trim()
		? payload.msg
		: 'errore Tuya non specificato'
});

const requestTuya = <T>(
	configuration: TuyaCloudConfiguration,
	method: TuyaHttpMethod,
	path: string,
	accessToken: string | null,
	body: string
): Promise<T> => {
	const headers = tuyaRequestHeaders({
		accessId: configuration.accessId,
		accessSecret: configuration.accessSecret,
		accessToken,
		method,
		path,
		body,
		timestamp: Date.now(),
		nonce: randomUUID()
	});

	return fetch(`${configuration.endpoint}${path}`, {
		method,
		headers,
		body: body === '' ? undefined : body,
		signal: AbortSignal.timeout(TUYA_REQUEST_TIMEOUT_MS)
	})
		.then(response => {
			if (!response.ok) {
				return Promise.reject(
					new TuyaCloudError(
						`Chiamata Tuya ${method} ${path} fallita: HTTP ${response.status}`,
						'HTTP',
						path,
						response.status
					)
				);
			}

			return response.json()
				.catch(() => Promise.reject(
					new TuyaCloudError(
						`Risposta JSON non valida da Tuya ${method} ${path}`,
						'INVALID_RESPONSE',
						path,
						response.status
					)
				));
		})
		.then((payload: unknown) => {
			if (!isRecord(payload)) {
				return Promise.reject(
					new TuyaCloudError(
						`Risposta Tuya non valida da ${method} ${path}`,
						'INVALID_RESPONSE',
						path
					)
				);
			}

			if (payload.success !== true) {
				const error = apiError(payload);

				return Promise.reject(
					new TuyaCloudError(
						`Chiamata Tuya ${method} ${path} rifiutata: ${error.message}`,
						'API',
						path,
						null,
						error.code
					)
				);
			}

			return payload.result as T;
		})
		.catch((error: unknown) => {
			if (error instanceof TuyaCloudError) {
				return Promise.reject(error);
			}

			if (
				error instanceof Error
				&& (error.name === 'TimeoutError' || error.name === 'AbortError')
			) {
				return Promise.reject(
					new TuyaCloudError(
						`Timeout Tuya ${method} ${path}`,
						'TIMEOUT',
						path
					)
				);
			}

			return Promise.reject(
				new TuyaCloudError(
					`Cloud Tuya non raggiungibile durante ${method} ${path}`,
					'NETWORK',
					path
				)
			);
		});
};


/* Ciclo di vita del token ============================================================================================= */

type TuyaTokenResult = {
	access_token?: unknown;
	refresh_token?: unknown;
	expire_time?: unknown;
	uid?: unknown;
};

export type TuyaAccessToken = {
	accessToken: string;
	refreshToken: string;
	uid: string | null;
	expiresAt: number;
};

let cachedToken: TuyaAccessToken | null = null;
let pendingToken: Promise<TuyaAccessToken> | null = null;

/**
 * Azzera la cache del token. Serve ai test e al caso in cui Tuya rifiuti un
 * token che il Core considerava ancora valido.
 */
export const resetTuyaTokenCache = (): void => {
	cachedToken = null;
	pendingToken = null;
};

const isTokenUsable = (token: TuyaAccessToken | null): token is TuyaAccessToken => (
	token !== null
	&& token.expiresAt - TUYA_TOKEN_SAFETY_WINDOW_MS > Date.now()
);

const parseTokenResult = (
	result: TuyaTokenResult,
	path: string
): TuyaAccessToken => {
	const accessToken = typeof result.access_token === 'string'
		? result.access_token
		: null;

	const refreshToken = typeof result.refresh_token === 'string'
		? result.refresh_token
		: null;

	// `expire_time` è espresso in secondi, non in millisecondi.
	const expiresIn = typeof result.expire_time === 'number'
		&& Number.isFinite(result.expire_time)
		? result.expire_time
		: null;

	if (!accessToken || !refreshToken || expiresIn === null) {
		throw new TuyaCloudError(
			'Risposta token Tuya incompleta',
			'INVALID_RESPONSE',
			path
		);
	}

	return {
		accessToken,
		refreshToken,
		uid: typeof result.uid === 'string' ? result.uid : null,
		expiresAt: Date.now() + (expiresIn * 1_000)
	};
};

const fetchToken = (
	configuration: TuyaCloudConfiguration
): Promise<TuyaAccessToken> => {
	const path = tuyaPath('/v1.0/token', {grant_type: 1});

	return requestTuya<TuyaTokenResult>(
		configuration,
		'GET',
		path,
		null,
		''
	)
		.then(result => parseTokenResult(result, path));
};

const refreshToken = (
	configuration: TuyaCloudConfiguration,
	token: TuyaAccessToken
): Promise<TuyaAccessToken> => {
	const path = `/v1.0/token/${encodeURIComponent(token.refreshToken)}`;

	return requestTuya<TuyaTokenResult>(
		configuration,
		'GET',
		path,
		null,
		''
	)
		.then(result => parseTokenResult(result, path))
		// Un refresh token consumato o scaduto non è un errore fatale:
		// si ricade sulla richiesta di un token nuovo.
		.catch(() => fetchToken(configuration));
};

/**
 * Restituisce un token valido, riusando quello in cache finché è dentro la
 * finestra di sicurezza. Le richieste concorrenti condividono la stessa
 * promise: all'avvio del Core più letture parallele non devono produrre più
 * token, che Tuya conteggia come chiamate distinte.
 */
export const getTuyaAccessToken = (
	configuration: TuyaCloudConfiguration = tuyaCloudConfiguration()
): Promise<TuyaAccessToken> => {
	if (isTokenUsable(cachedToken)) {
		return Promise.resolve(cachedToken);
	}

	if (pendingToken) {
		return pendingToken;
	}

	const expiredToken = cachedToken;

	pendingToken = (
		expiredToken
			? refreshToken(configuration, expiredToken)
			: fetchToken(configuration)
	)
		.then(token => {
			cachedToken = token;
			return token;
		})
		.finally(() => {
			pendingToken = null;
		});

	return pendingToken;
};


/* API pubblica del trasporto ========================================================================================== */

/**
 * Esegue una chiamata autenticata al cloud Tuya. È l'unica funzione che
 * `tuya.sdk.ts` deve conoscere.
 *
 * Su token rifiutato la cache viene invalidata e la chiamata ripetuta una
 * volta sola: un secondo rifiuto è un problema di credenziali, non di
 * scadenza, e ripetere ancora produrrebbe soltanto chiamate inutili.
 */
export const tuyaRequest = <T>(
	method: TuyaHttpMethod,
	path: string,
	body: unknown = null,
	configuration: TuyaCloudConfiguration = tuyaCloudConfiguration()
): Promise<T> => {
	const payload = body === null ? '' : JSON.stringify(body);

	const call = (): Promise<T> => (
		getTuyaAccessToken(configuration)
			.then(token => requestTuya<T>(
				configuration,
				method,
				path,
				token.accessToken,
				payload
			))
	);

	return call()
		.catch((error: unknown) => {
			if (
				error instanceof TuyaCloudError
				&& error.kind === 'API'
				&& error.apiCode !== null
				&& TUYA_TOKEN_ERROR_CODES.has(error.apiCode)
			) {
				resetTuyaTokenCache();
				return call();
			}

			return Promise.reject(error);
		});
};
