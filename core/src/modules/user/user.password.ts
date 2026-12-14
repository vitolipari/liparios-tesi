import {createHash, randomBytes, scrypt, timingSafeEqual} from 'node:crypto';
import {log} from "../../utils/utils";

/**
 * Formato memorizzato: {scrypt}N$r$p$saltBase64$hashBase64
 * I parametri stanno nella stringa, così un loro aumento futuro non invalida
 * le password già salvate.
 */
const SCRYPT_PREFIX: string = '{scrypt}';
const LEGACY_PREFIX: string = '{sha256}';
const SCRYPT_N: number = 16384;
const SCRYPT_R: number = 8;
const SCRYPT_P: number = 1;
const KEY_LENGTH: number = 64;
const SALT_LENGTH: number = 16;

export type PasswordCheckType = {
	valid: boolean;
	needsRehash: boolean;
};

const deriveKey = (password: string, salt: Buffer, n: number, r: number, p: number, length: number): Promise<Buffer> => (
	new Promise<Buffer>((resolve, reject) => {
		scrypt(password, salt, length, {N: n, r: r, p: p}, (error: Error | null, key: Buffer) => {
			if (error) {
				log('errore in deriveKey');
				log(error?.name);
				reject(error);
				return;
			}
			resolve(key);
		});
	})
);

export const hashPassword = (password: string): Promise<string> => {
	if (typeof password !== 'string' || password.length === 0) {
		return Promise.reject(new Error('password mancante'));
	}
	const salt: Buffer = randomBytes(SALT_LENGTH);
	return (
		deriveKey(password, salt, SCRYPT_N, SCRYPT_R, SCRYPT_P, KEY_LENGTH)
			.then((key: Buffer) => (
				`${SCRYPT_PREFIX}${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('base64')}$${key.toString('base64')}`
			))
			.catch((e: any) => {
				log('errore in hashPassword');
				log(e?.name);
				return Promise.reject(e);
			})
	);
};

export const verifyPassword = (password: string, stored: string | null | undefined): Promise<PasswordCheckType> => {
	if (typeof password !== 'string' || !stored) {
		return Promise.resolve({valid: false, needsRehash: false});
	}
	
	// formato precedente: confronto a tempo costante e richiesta di conversione
	if (stored.startsWith(LEGACY_PREFIX)) {
		const expected: Buffer = Buffer.from(stored.slice(LEGACY_PREFIX.length), 'hex');
		const actual: Buffer = createHash('sha256').update(password, 'utf8').digest();
		const valid: boolean = expected.length === actual.length && timingSafeEqual(expected, actual);
		return Promise.resolve({valid: valid, needsRehash: valid});
	}
	
	if (!stored.startsWith(SCRYPT_PREFIX)) {
		return Promise.resolve({valid: false, needsRehash: false});
	}
	
	const [n, r, p, saltB64, hashB64] = stored.slice(SCRYPT_PREFIX.length).split('$');
	const expected: Buffer = Buffer.from(hashB64 ?? '', 'base64');
	if (!n || !r || !p || !saltB64 || expected.length === 0) {
		return Promise.resolve({valid: false, needsRehash: false});
	}
	
	return (
		deriveKey(password, Buffer.from(saltB64, 'base64'), Number(n), Number(r), Number(p), expected.length)
			.then((actual: Buffer) => ({
				valid: timingSafeEqual(expected, actual),
				// parametri più deboli di quelli correnti: si ricalcola al prossimo accesso
				needsRehash: Number(n) < SCRYPT_N
			}))
			.catch((e: any) => {
				log('errore in verifyPassword');
				log(e?.name);
				return Promise.reject(e);
			})
	);
};
