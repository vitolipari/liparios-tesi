import assert from 'node:assert/strict';
import test from 'node:test';
import {registerSessionToken, SessionDataPackType} from '../secure.service';

// sessione minima: registerSessionToken usa soltanto usedTokens e lastUsedAt
const fakeSession = (): SessionDataPackType => ({
	id: 'sessione-di-prova',
	createdAt: Date.now(),
	lastUsedAt: 0,
	usedTokens: new Map<string, number>()
} as unknown as SessionDataPackType);

test('lo stesso token di sessione è accettato una sola volta', () => {
	const session = fakeSession();
	const exp: number = Math.floor(Date.now() / 1000) + 120;
	assert.equal(registerSessionToken(session, 'jti-1', exp), true);
	assert.equal(registerSessionToken(session, 'jti-1', exp), false);
	assert.equal(registerSessionToken(session, 'jti-2', exp), true);
	assert.ok(session.lastUsedAt > 0);
});

test('gli identificativi scaduti vengono rimossi dalla sessione', () => {
	const session = fakeSession();
	const past: number = Math.floor(Date.now() / 1000) - 10;
	session.usedTokens.set('vecchio', past);
	assert.equal(registerSessionToken(session, 'nuovo', past + 1000), true);
	assert.equal(session.usedTokens.has('vecchio'), false);
});
