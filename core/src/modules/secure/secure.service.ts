import {randomUUID, webcrypto} from "node:crypto";
import {textToUint8Array} from "./secure.utility";
import {log, requireEnvironmentVariable} from "../../utils/utils";



export type SessionDataPackType = {
	id: string;
	key: CryptoKey;
	salt: Uint8Array<ArrayBuffer>;
	secret: ArrayBuffer;
	privateKey: CryptoKey;
	publicKey: CryptoKey;
	jsonPublicKey: JsonWebKey;
	outerPublicKey: CryptoKey;
	createdAt: number;                  // ms
	lastUsedAt: number;                 // ms
	usedTokens: Map<string, number>;    // jti -> exp in secondi
};

// lette alla chiamata e non al caricamento del modulo: in sviluppo dotenv
// popola l'ambiente dopo l'import dei moduli
const sessionIdleTimeoutMs = (): number => Number(requireEnvironmentVariable('LIPARIOS_SECURECON_IDLE_MINUTES')) * 60 * 1000;
const sessionMaxCount = (): number => Number(requireEnvironmentVariable('LIPARIOS_SECURECON_MAX_SESSIONS'));

const allSessions = new Map<string, SessionDataPackType>();


/**
 * Registra l'identificativo del token di sessione; restituisce false se era già
 * stato usato (richiesta ripetuta). Gli identificativi scaduti vengono rimossi:
 * un token scaduto viene comunque respinto da jwt.verify.
 */
export const registerSessionToken = (session: SessionDataPackType, jti: string, exp: number): boolean => {
	const nowSeconds: number = Math.floor(Date.now() / 1000);
	session.usedTokens.forEach((tokenExp: number, tokenId: string) => {
		if (tokenExp < nowSeconds) {
			session.usedTokens.delete(tokenId);
		}
	});
	if (session.usedTokens.has(jti)) {
		return false;
	}
	session.usedTokens.set(jti, exp);
	session.lastUsedAt = Date.now();
	return true;
};


/**
 * Rimuove le sessioni inattive da più del tempo configurato. Il client che
 * aveva una sessione rimossa riceve un errore e rinegozia al passo successivo.
 */
export const purgeExpiredSessions = (): number => {
	const limit: number = Date.now() - sessionIdleTimeoutMs();
	let removed: number = 0;
	allSessions.forEach((session: SessionDataPackType, id: string) => {
		if (session.lastUsedAt < limit) {
			allSessions.delete(id);
			removed++;
		}
	});
	return removed;
};


/**
 * Oltre il numero massimo si elimina la sessione usata meno di recente,
 * invece di rifiutare un nuovo client legittimo.
 */
const evictLeastRecentlyUsed = (): void => {
	let oldest: SessionDataPackType | undefined;
	allSessions.forEach((session: SessionDataPackType) => {
		if (!oldest || session.lastUsedAt < oldest.lastUsedAt) {
			oldest = session;
		}
	});
	if (!!oldest) {
		allSessions.delete(oldest.id);
	}
};


// pulizia periodica; unref per non tenere vivo il processo all'arresto
setInterval(() => {
	const removed: number = purgeExpiredSessions();
	if (removed > 0) {
		log('sessioni SecureCon scadute rimosse: ' + removed);
	}
}, 12 * 60 * 60 * 1000).unref(); // ogni 12 ore




export const generateKeys = (): Promise<CryptoKeyPair>  => (
	crypto.subtle.generateKey({
			name: 'ECDH',
			namedCurve: 'P-256'
		},
		true,
		['deriveBits']
	)
)


export const generate3keys = (rawOuterPublicKey: JsonWebKey): Promise<[CryptoKey, CryptoKey, CryptoKey, JsonWebKey]> => (
	Promise.all([
		generateKeys()
			.then((pair: CryptoKeyPair) => (
				crypto.subtle.exportKey('jwk', pair.publicKey)
					.then((jsonPublicKey: JsonWebKey) => [pair, jsonPublicKey] as [CryptoKeyPair, JsonWebKey])
					.catch((e: any) => {
						log('errore in generate3keys: esportazione della chiave pubblica');
						log(e);
						return Promise.reject(e);
					})
			))
			.catch((e: any) => {
				log('errore in generate3keys: generazione della coppia di chiavi');
				log(e);
				return Promise.reject(e);
			})
			,
		crypto.subtle.importKey(
			'jwk',
			rawOuterPublicKey,
			{
				name: 'ECDH',
				namedCurve: 'P-256'
			},
			false,
			[]
		)
	])
	.then(([[pair, jsonPublicKey], outerPublicKey]: [[CryptoKeyPair, JsonWebKey], CryptoKey]) => [
		(pair as CryptoKeyPair).privateKey,
		(pair as CryptoKeyPair).publicKey,
		outerPublicKey,
		jsonPublicKey
	] as [CryptoKey, CryptoKey, CryptoKey, JsonWebKey])
	.catch((e: any) => {
		log('errore in generate3keys: importazione della chiave del client');
		log(e);
		return Promise.reject(e);
	})
);

export const generateSessionSecret = (privateKey: CryptoKey, outerPublicKey: CryptoKey) => (
	crypto.subtle.deriveBits(
			{
				name: 'ECDH',
				public: outerPublicKey
			},
			privateKey,
			256
		)
		.then( (sessionSecret: ArrayBuffer) => {
			
			// si registra l'evento, non il segreto (RNF-07)
			log('handshake: segreto condiviso derivato');
			
			return (sessionSecret);
			
		})
)


export const generateEncryptingData = (secret: ArrayBuffer): Promise<{hkdfSalt: Uint8Array<ArrayBuffer>; kEnc: CryptoKey;}> => (
	crypto.subtle.importKey(
			'raw',
			secret,
			'HKDF',
			false,
			['deriveKey']
		)
		.then((hkdfBaseKey: CryptoKey) => {
			
			const hkdfSalt = webcrypto.getRandomValues(new Uint8Array(16));
			
			return (
				crypto.subtle.deriveKey(
					{
						name: 'HKDF',
						hash: 'SHA-256',
						salt: hkdfSalt,
						info: textToUint8Array('kEnc:v1') as BufferSource
					},
					hkdfBaseKey,
					{
						name: 'AES-GCM',
						length: 256
					},
					true,
					['encrypt', 'decrypt']
				)
				.then((kEnc: CryptoKey) => ({hkdfSalt, kEnc}))
				.catch((e: any) => {
					log('errore in generateEncryptingData');
					log(e);
					return Promise.reject(e);
				})
			)
		})
		
)

export const generateSession = (rawClientPublicKey: JsonWebKey): Promise<SessionDataPackType> => {
	
	return (
		Promise.resolve()
			
			.then(() => generate3keys(rawClientPublicKey))
			
			.then(([privateKey, publicKey, outerPublicKey, jsonPublicKey]: [CryptoKey, CryptoKey, CryptoKey, JsonWebKey]) => (
				
				generateSessionSecret(privateKey, outerPublicKey)
					.then((secret: ArrayBuffer) => ({
						secret: secret,
						privateKey: privateKey,
						publicKey: publicKey,
						jsonPublicKey: jsonPublicKey,
						outerPublicKey: outerPublicKey
					}))
					.catch((e: any) => {
						log('errore in generateSession: segreto condiviso');
						log(e);
						return Promise.reject(e);
					})
				
			))
			
			.then((sessionDataPack: {secret: ArrayBuffer; privateKey: CryptoKey; publicKey: CryptoKey; jsonPublicKey: JsonWebKey; outerPublicKey: CryptoKey;}) => (
				generateEncryptingData(sessionDataPack.secret)
					.then(({hkdfSalt, kEnc}: { hkdfSalt: Uint8Array<ArrayBuffer>; kEnc: CryptoKey; }) => {
						
						let session: SessionDataPackType = {
							...sessionDataPack,
							salt: hkdfSalt,
							key: kEnc,
							id: randomUUID().valueOf(),
							createdAt: Date.now(),
							lastUsedAt: Date.now(),
							usedTokens: new Map<string, number>()
						};
						
						
						const maxSessions: number = sessionMaxCount();
						if (allSessions.size >= maxSessions) {
							purgeExpiredSessions();
							if (allSessions.size >= maxSessions) {
								evictLeastRecentlyUsed();
							}
						}
						
						
						allSessions.set(session.id, session);
						
						// l'oggetto della sessione contiene il segreto: si registra solo l'identificativo
						log('sessione SecureCon creata: ' + session.id);
						return session;
						
					})
					.catch((e: any) => {
						log('errore in generateSession: derivazione della chiave');
						log(e);
						return Promise.reject(e);
					})
			))
			
			.catch((e: any) => {
				log('errore in generateSession: catena di negoziazione');
				log(e);
				return Promise.reject(e);
			})
	);
	
}


export const getSessionById = (id: string) => {
	
	const session = allSessions.get(id);
	
	if (!session) {
		return undefined;
	}
	return session;
	
}
