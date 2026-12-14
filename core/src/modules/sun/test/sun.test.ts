import assert from 'node:assert/strict';
import test from 'node:test';
import {calculateSunTimes, dateInTimeZone, readHousePosition} from '../sun.service';

const ROMA = {latitude: 41.9028, longitude: 12.4964, timeZone: 'Europe/Rome'};

// scarto in minuti fra un'ora decimale calcolata e l'orario atteso
const minutesFrom = (hour: number | null, expected: number): number => Math.abs((hour as number) - expected) * 60;

test('alba e tramonto a Roma entro 2 minuti dalle effemeridi', () => {
	const ottobre = calculateSunTimes('2026-10-16', ROMA);
	const giugno = calculateSunTimes('2026-06-21', ROMA);

	assert.ok(minutesFrom(ottobre?.sunriseHour ?? null, 7 + 22 / 60) <= 2);
	assert.ok(minutesFrom(ottobre?.sunsetHour ?? null, 18 + 29 / 60) <= 2);
	assert.ok(minutesFrom(giugno?.sunriseHour ?? null, 5 + 35 / 60) <= 2);
	assert.ok(minutesFrom(giugno?.sunsetHour ?? null, 20 + 48 / 60) <= 2);
	assert.equal(ottobre?.polar, null);
});

test('giorno e notte polare senza orari', () => {
	const tromso = {latitude: 69.65, longitude: 18.96, timeZone: 'Europe/Oslo'};

	assert.equal(calculateSunTimes('2026-06-21', tromso)?.polar, 'DAY');
	assert.equal(calculateSunTimes('2026-12-21', tromso)?.polar, 'NIGHT');
	assert.equal(calculateSunTimes('2026-12-21', tromso)?.sunrise, null);
});

test('date non valide rifiutate', () => {
	assert.equal(calculateSunTimes('2026-02-31', ROMA), null);
	assert.equal(calculateSunTimes('16/10/2026', ROMA), null);
});

test('giorno della casa a cavallo della mezzanotte UTC', () => {
	// 23:30 UTC del 16/10 sono le 01:30 del 17/10 a Roma
	assert.equal(dateInTimeZone(new Date('2026-10-16T23:30:00Z'), 'Europe/Rome'), '2026-10-17');
});

test('coordinate assenti o fuori intervallo: posizione null', () => {
	process.env.LIPARIOS_HOUSE_LATITUDE = '';
	process.env.LIPARIOS_HOUSE_LONGITUDE = '12.5';
	assert.equal(readHousePosition(), null);

	process.env.LIPARIOS_HOUSE_LATITUDE = '95';
	assert.equal(readHousePosition(), null);

	process.env.LIPARIOS_HOUSE_LATITUDE = '41.9';
	process.env.LIPARIOS_TIME_ZONE = 'Europe/Rome';
	assert.deepEqual(readHousePosition(), {latitude: 41.9, longitude: 12.5, timeZone: 'Europe/Rome'});
});
