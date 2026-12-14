# Modulo `sun` — alba e tramonto della casa

Calcola alba e tramonto di un giorno con le formule NOAA (errore di 1–2
minuti) dalla posizione della casa in `liparios.env`. Nessuna tabella e nessun
servizio esterno. Serve all'anello della giornata nella pagina timer della PWA.

## Rotta (in `src/index.ts`)

| Metodo | Rotta | Permessi |
|---|---|---|
| GET | `/sun?date=AAAA-MM-GG` (senza data: oggi nel fuso della casa) | `READ_TIMERS` |

## Contratto con la PWA

`SunTimesType` (`sun.model.ts`): `date`, `timeZone`, istanti `sunrise` e
`sunset` (ISO 8601 UTC), ore decimali `sunriseHour` e `sunsetHour` nel fuso
della casa (06:45 = 6.75) e `polar`. Con le coordinate non configurate `data`
è `null`; nei giorni polari gli orari sono `null` e `polar` vale `DAY` o
`NIGHT`. Una data non valida restituisce 400.

## Configurazione

- `LIPARIOS_HOUSE_LATITUDE`, `LIPARIOS_HOUSE_LONGITUDE`: gradi decimali,
  opzionali.
- `LIPARIOS_TIME_ZONE`: nome IANA, predefinito `Europe/Rome`.

## Punti di composizione fuori dal modulo

- `src/index.ts`: import del controller e rotta.
- installer: le tre variabili in `liparios.env` (`lipari-os-installer.sh`).
