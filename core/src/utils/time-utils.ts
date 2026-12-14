export const timestampInMilliseconds = ( value: number | string | null | undefined ): number | null => {
    if (typeof value === 'number') {
        return Number.isFinite(value) ? value : null;
    }

    if (typeof value !== 'string' || !value.trim()) {
        return null;
    }

    const numericTimestamp = Number(value);
    if (Number.isFinite(numericTimestamp)) {
        return numericTimestamp;
    }

    const parsedTimestamp = Date.parse(value);
    return Number.isNaN(parsedTimestamp) ? null : parsedTimestamp;
};



export type HolidayType = {
    date: string,	// formato YYYY-MM-DD
    name: string
};

// Restituisce le festività nazionali italiane dell'anno indicato, ordinate per data:
// quelle a data fissa più Pasqua e Pasquetta, calcolate con l'algoritmo di Meeus/Jones/Butcher.
export const getItalianHolidays = (year: number = new Date().getFullYear()): HolidayType[] => {
    // formatta in YYYY-MM-DD lavorando in UTC, così il fuso orario non sposta il giorno
    const toIsoDate = (month: number, day: number): string =>
        new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10);
    
    // calcolo della domenica di Pasqua (calendario gregoriano)
    const a = year % 19;
    const b = Math.floor(year / 100);
    const c = year % 100;
    const d = Math.floor(b / 4);
    const e = b % 4;
    const f = Math.floor((b + 8) / 25);
    const g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4);
    const k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7;
    const m = Math.floor((a + 11 * h + 22 * l) / 451);
    const easterMonth = Math.floor((h + l - 7 * m + 114) / 31);
    const easterDay = ((h + l - 7 * m + 114) % 31) + 1;
    
    const holidays: HolidayType[] = [
        { date: toIsoDate(1, 1), name: 'Capodanno' },
        { date: toIsoDate(1, 6), name: 'Epifania' },
        { date: toIsoDate(easterMonth, easterDay), name: 'Pasqua' },
        // Date.UTC gestisce lo scavalco di mese (es. Pasqua 31/03 -> Pasquetta 01/04)
        { date: toIsoDate(easterMonth, easterDay + 1), name: 'Lunedì dell\'Angelo' },
        { date: toIsoDate(4, 25), name: 'Festa della Liberazione' },
        { date: toIsoDate(5, 1), name: 'Festa del Lavoro' },
        { date: toIsoDate(6, 2), name: 'Festa della Repubblica' },
        { date: toIsoDate(8, 15), name: 'Ferragosto' },
        { date: toIsoDate(11, 1), name: 'Tutti i Santi' },
        { date: toIsoDate(12, 8), name: 'Immacolata Concezione' },
        { date: toIsoDate(12, 25), name: 'Natale' },
        { date: toIsoDate(12, 26), name: 'Santo Stefano' }
    ];
    
    // San Francesco d'Assisi è di nuovo festività nazionale dal 2026
    if (year >= 2026) {
        holidays.push({ date: toIsoDate(10, 4), name: 'San Francesco d\'Assisi' });
    }
    
    return holidays.sort((x: HolidayType, y: HolidayType) => x.date.localeCompare(y.date));
};
