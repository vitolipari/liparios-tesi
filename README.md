# LipariOS — codice sorgente della tesi magistrale

**Tesi:** Progettazione di un Ecosistema Domotico Basato su Architettura Node.js e Angular per la Gestione di Dispositivi IoT Eterogenei
**Corso:** Laurea magistrale in Ingegneria Informatica e dell'Automazione (LM-32), Università telematica eCampus, a.a. 2025/2026
**Autore:** Vito Lipari
**Relatore:** prof. Gianluca Fabi

Il repository è un'istantanea del codice al 14 dicembre 2026, nella versione descritta nel manoscritto inviato in quella data.

## Struttura

| Cartella | Contenuto | Capitoli |
|---|---|---|
| `core/` | Core in Node.js e TypeScript (Express, SQLite): API, SecureCon, utenti e permessi, dispositivi Shelly, Tuya e Matter, Timer e scenari | 2 e 3 |
| `pwa/` | interfaccia Angular installabile (PWA) | 2.4 e 3.5 |
| `installer/` | preparazione del pacchetto e installazione su Ubuntu: systemd, Nginx, Mosquitto, schema del database | 4.1 e 4.2, Appendice A |

**Dove cercare, sezione per sezione**

| Sezione | Cartelle e file |
|---|---|
| 2.3 SecureCon | `core/src/modules/secure/`, `pwa/src/app/modules/secure-con/` |
| 2.4 Autenticazione e autorizzazione | `core/src/modules/user/`, `core/src/modules/role/`, `core/src/modules/permission/`, `core/src/middleware/permission.ts` |
| 3.1–3.3 Dispositivi e protocolli | `core/src/modules/device/`, con le sottocartelle `shelly/`, `mqtt/`, `tuya/`, `matter/` |
| 3.4 Automazioni | `core/src/modules/timer/`, `core/src/modules/scenario/` |
| 3.5 Interfaccia PWA | `pwa/src/app/` |
| 4.1–4.2 Distribuzione e installer | `installer/lipari-os-installer.sh`, `installer/deploy.sh`, `installer/config/` |
| Appendice A, schema dei dati | `installer/database/schema/`, `installer/database/data/` |
| Appendice C, estratti | i file indicati nella didascalia di ogni listato |

## Compilazione e test

Requisiti: Node.js 22 e npm 10.

```bash
cd core && npm ci && npm test
cd pwa && npm ci && npx ng build
```

Risultato di `npm test` nel Core su questo commit: 219 superati su 219.

L'installer non va eseguito su un computer di lavoro: è pensato per un server Ubuntu dedicato (capitolo 4).

## Che cosa non contiene

- la configurazione reale (`liparios.env`), i certificati, le chiavi, il database e i log del server;
- il nome pubblico del server, sostituito da `liparios.example.org`;
- i moduli dei servizi che non rientrano nel perimetro della tesi: Vision, Alexa e raccolta rifiuti, Monitor.

Alcune parti fuori dal perimetro restano nel codice perché sono intrecciate con il resto; la tesi non le descrive:
- l'integrazione Solis;
- i valori `bluetooth` e `remotenow` del protocollo dei dispositivi;
- le tabelle per visitatori, Vision e raccolta rifiuti nello schema del database;
- le sezioni dell'installer, di `deploy.sh` e della configurazione Nginx che configurano quei servizi.

## Strumenti

Nello sviluppo e nei test del codice sono stati usati assistenti di programmazione basati su intelligenza artificiale (Codex, Claude, Kimi e Qwen).

## Diritti

© 2026 Vito Lipari. Tutti i diritti riservati. Il codice è condiviso per la valutazione della tesi.
