import {HousePositionType, SunTimesType} from "./sun.model";

const RAD = Math.PI / 180;
// 90° più rifrazione atmosferica e raggio del disco: alba quando il bordo superiore tocca l'orizzonte
const SUN_ZENITH_DEGREES = 90.833;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;


// Legge da liparios.env posizione e fuso della casa; null se le coordinate mancano o non sono valide
export const readHousePosition = (): HousePositionType | null => {
	const latitude = parseFloat(process.env.LIPARIOS_HOUSE_LATITUDE || '');
	const longitude = parseFloat(process.env.LIPARIOS_HOUSE_LONGITUDE || '');
	const timeZone = process.env.LIPARIOS_TIME_ZONE?.trim() || 'Europe/Rome';

	if (isNaN(latitude) || isNaN(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
		return null;
	}

	return {latitude, longitude, timeZone};
};


// Giorno di calendario (AAAA-MM-GG) di un istante nel fuso indicato
export const dateInTimeZone = (instant: Date, timeZone: string): string => {
	const parts = new Intl.DateTimeFormat('en-CA', {timeZone, year: 'numeric', month: '2-digit', day: '2-digit'})
		.formatToParts(instant);
	const part = (type: string): string => parts.find((p) => p.type === type)?.value || '';

	return `${part('year')}-${part('month')}-${part('day')}`;
};


// Ora decimale (06:45 = 6.75) di un istante nel fuso indicato
export const decimalHourInTimeZone = (instant: Date, timeZone: string): number => {
	const parts = new Intl.DateTimeFormat('it-IT', {timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23'})
		.formatToParts(instant);
	const hours = Number(parts.find((p) => p.type === 'hour')?.value);
	const minutes = Number(parts.find((p) => p.type === 'minute')?.value);

	return hours + minutes / 60;
};


// Alba e tramonto di un giorno della casa con le formule NOAA (errore di 1–2 minuti).
// Il giorno è una data di calendario, così non dipende dal fuso del processo.
export const calculateSunTimes = (date: string, position: HousePositionType): SunTimesType | null => {
	const match = DATE_PATTERN.exec(date);
	if (!match) {
		return null;
	}

	const year = Number(match[1]);
	const month = Number(match[2]) - 1;
	const day = Number(match[3]);
	const midnightUtc = Date.UTC(year, month, day);

	// rifiuta date inesistenti come 2026-02-31
	if (new Date(midnightUtc).getUTCDate() !== day) {
		return null;
	}

	const leapYear = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
	const dayOfYear = Math.floor((midnightUtc - Date.UTC(year, 0, 1)) / 86400000) + 1;

	// anno frazionario in radianti
	const g = 2 * Math.PI / (leapYear ? 366 : 365) * (dayOfYear - 1);

	// equazione del tempo (minuti) e declinazione solare (radianti)
	const equationOfTime = 229.18 * (
		0.000075
		+ 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g)
		- 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g)
	);
	const declination = 0.006918
		- 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g)
		- 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g)
		- 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);

	const cosHourAngle =
		Math.cos(SUN_ZENITH_DEGREES * RAD) / (Math.cos(position.latitude * RAD) * Math.cos(declination))
		- Math.tan(position.latitude * RAD) * Math.tan(declination);

	if (cosHourAngle < -1 || cosHourAngle > 1) {
		return {
			date,
			timeZone: position.timeZone,
			sunrise: null,
			sunset: null,
			sunriseHour: null,
			sunsetHour: null,
			polar: cosHourAngle < -1 ? 'DAY' : 'NIGHT'
		};
	}

	const hourAngle = Math.acos(cosHourAngle) / RAD;

	// minuti dalla mezzanotte UTC del giorno richiesto
	const sunrise = new Date(midnightUtc + (720 - 4 * (position.longitude + hourAngle) - equationOfTime) * 60000);
	const sunset = new Date(midnightUtc + (720 - 4 * (position.longitude - hourAngle) - equationOfTime) * 60000);

	return {
		date,
		timeZone: position.timeZone,
		sunrise: sunrise.toISOString(),
		sunset: sunset.toISOString(),
		sunriseHour: decimalHourInTimeZone(sunrise, position.timeZone),
		sunsetHour: decimalHourInTimeZone(sunset, position.timeZone),
		polar: null
	};
};
