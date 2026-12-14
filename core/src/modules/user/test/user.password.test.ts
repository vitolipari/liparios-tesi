import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {hashPassword, verifyPassword} from '../user.password';

test('una password salvata con scrypt viene riconosciuta', () => (
	hashPassword('Segreto-123')
		.then((stored: string) => {
			assert.ok(stored.startsWith('{scrypt}'));
			return verifyPassword('Segreto-123', stored);
		})
		.then((check) => {
			assert.equal(check.valid, true);
			assert.equal(check.needsRehash, false);
		})
));

test('una password sbagliata viene respinta', () => (
	hashPassword('Segreto-123')
		.then((stored: string) => verifyPassword('segreto-123', stored))
		.then((check) => assert.equal(check.valid, false))
));

test('due impronte della stessa password sono diverse grazie al sale', () => (
	Promise.all([hashPassword('Uguale-1'), hashPassword('Uguale-1')])
		.then(([first, second]: string[]) => assert.notEqual(first, second))
));

test('il formato SHA-256 precedente è accettato e chiede la conversione', () => {
	const legacy: string = `{sha256}${createHash('sha256').update('Vecchia-1', 'utf8').digest('hex')}`;
	return (
		verifyPassword('Vecchia-1', legacy)
			.then((check) => {
				assert.equal(check.valid, true);
				assert.equal(check.needsRehash, true);
			})
			.then(() => verifyPassword('Errata-1', legacy))
			.then((check) => assert.deepEqual(check, {valid: false, needsRehash: false}))
	);
});

test('valori assenti o in formato sconosciuto non sono validi', () => (
	Promise.all([
		verifyPassword('x', null),
		verifyPassword('x', ''),
		verifyPassword('x', 'testo-in-chiaro'),
		verifyPassword('x', '{scrypt}16384$8$1$')
	])
		.then((checks) => checks.forEach((check) => assert.equal(check.valid, false)))
));
