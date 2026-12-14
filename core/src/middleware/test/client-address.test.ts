import assert from 'node:assert/strict';
import test from 'node:test';
import {getClientAddress, isLocalAddress} from '../client-address';

test('X-Forwarded-For falsificato dal client non rende locale una richiesta esterna', () => {
	// Nginx accoda l'indirizzo reale dopo quello inviato dal client.
	const address = getClientAddress(
		{
			'x-forwarded-for': '192.168.1.10, 203.0.113.7',
			'x-real-ip': '203.0.113.7'
		},
		'127.0.0.1'
	);
	assert.equal(address, '203.0.113.7');
	assert.equal(isLocalAddress(address), false);
});

test('senza X-Real-IP vale l\'ultimo elemento di X-Forwarded-For', () => {
	assert.equal(
		getClientAddress({'x-forwarded-for': '192.168.1.10, 203.0.113.7'}, '::ffff:127.0.0.1'),
		'203.0.113.7'
	);
});

test('gli header sono ignorati se la connessione non arriva dal Nginx locale', () => {
	assert.equal(
		getClientAddress({'x-real-ip': '192.168.1.10', 'x-forwarded-for': '192.168.1.10'}, '203.0.113.7'),
		'203.0.113.7'
	);
	assert.equal(getClientAddress({}, '::ffff:192.168.1.20'), '192.168.1.20');
});

test('client della LAN dietro Nginx resta locale', () => {
	const address = getClientAddress(
		{'x-real-ip': '192.168.1.20', 'x-forwarded-for': '192.168.1.20'},
		'127.0.0.1'
	);
	assert.equal(isLocalAddress(address), true);
});

test('reti private, loopback e IPv4-mapped', () => {
	for (const address of [
		'10.0.0.1', '10.255.255.255',
		'172.16.0.1', '172.31.255.254',
		'192.168.0.1', '192.168.255.255',
		'127.0.0.1', '127.1.2.3', '::1',
		'::ffff:192.168.1.10', '::ffff:127.0.0.1', '::ffff:10.1.2.3'
	]) {
		assert.equal(isLocalAddress(address), true, address);
	}
});

test('indirizzi pubblici e non validi sono esterni', () => {
	for (const address of [
		'172.15.255.255', '172.32.0.1', '172.20.1.1.evil',
		'172.200.1.1', '172.217.16.142', '172.2.0.1',
		'11.0.0.1', '192.169.0.1', '8.8.8.8',
		'::ffff:203.0.113.7', '2001:db8::1',
		'', '192.168.1', '192.168.1.256', 'localhost'
	]) {
		assert.equal(isLocalAddress(address), false, address);
	}
	assert.equal(isLocalAddress(undefined), false);
});
