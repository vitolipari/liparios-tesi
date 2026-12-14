import assert from 'node:assert/strict';
import test from 'node:test';
import {setShellySwitch, setShellySwitchFlipMode} from '../shelly/shelly.sdk';

const originalFetch = globalThis.fetch;

test('Switch.Set sul canale indicato, acceso e spento', () => {
	const urls: string[] = [];
	globalThis.fetch = ((input: string | URL | Request) => {
		urls.push(String(input));
		return Promise.resolve(new Response(JSON.stringify({was_on: false}), {status: 200}));
	}) as typeof fetch;
	
	return (
		setShellySwitch('192.168.1.27', 1, true)
			.then(() => setShellySwitch('192.168.1.27', 0, false))
			.then(() => assert.deepEqual(urls, [
				'http://192.168.1.27/rpc/Switch.Set?id=1&on=true',
				'http://192.168.1.27/rpc/Switch.Set?id=0&on=false'
			]))
			.finally(() => {
				globalThis.fetch = originalFetch;
			})
	);
});

test('Switch.SetConfig porta in flip l\'ingresso dello switch indicato', () => {
	const calls: Array<{url: string; body: unknown}> = [];
	globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
		calls.push({url: String(input), body: JSON.parse(String(init?.body))});
		return Promise.resolve(new Response(JSON.stringify({restart_required: false}), {status: 200}));
	}) as typeof fetch;

	return (
		setShellySwitchFlipMode('192.168.1.27', 0)
			.then(() => assert.deepEqual(calls, [{
				url: 'http://192.168.1.27/rpc/Switch.SetConfig',
				body: {id: 0, config: {in_mode: 'flip', initial_state: 'restore_last'}}
			}]))
			.finally(() => {
				globalThis.fetch = originalFetch;
			})
	);
});
