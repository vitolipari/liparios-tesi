// Contratto con la PWA: alba e tramonto di un giorno nel fuso della casa
export interface SunTimesType {
	// giorno di calendario della casa, AAAA-MM-GG
	date: string;
	// nome IANA del fuso, per esempio Europe/Rome
	timeZone: string;
	// istanti ISO 8601 in UTC, null nei giorni senza alba o senza tramonto
	sunrise: string | null;
	sunset: string | null;
	// ore decimali nel fuso della casa (06:45 = 6.75), null come sopra
	sunriseHour: number | null;
	sunsetHour: number | null;
	// giorno o notte polare: il sole non attraversa l'orizzonte
	polar: 'DAY' | 'NIGHT' | null;
}

// Posizione della casa letta da liparios.env
export interface HousePositionType {
	latitude: number;
	longitude: number;
	timeZone: string;
}
