# Modulo `permission` — richieste e concessioni di permessi con il QR

Un utente chiede dei permessi fino a una scadenza (richiesta) oppure concede
alcuni dei suoi permessi fino a una scadenza (concessione). In entrambi i casi
la PWA mostra un QR con il link alla richiesta o alla concessione; chi lo apre
conferma la richiesta o riceve i permessi. Decisioni di Vito del 13/11/2026.

## Rotte (in `src/index.ts`)

| Metodo | Rotta | Permessi | Risposta |
|---|---|---|---|
| GET | `/permissions` | `ACCESS_PROFILE_PAGE` | `PermissionType[]`, il catalogo |
| POST | `/user/:id/grant-permission-request` | `ACCESS_PROFILE_PAGE` | `{requestID}` |
| GET | `/grant-permission-requests?id=` | `GIVE_AUTHORIZATIONS` | `GrantRequestType[]` |
| PUT | `/grant-permission-request/:requestID` | `GIVE_AUTHORIZATIONS` | `GrantRequestType` confermata |
| POST | `/user/:id/delegate-permission` | `GIVE_AUTHORIZATIONS` | `{delegationID}` |
| PUT | `/delegate-permission/:delegationID` | utente autenticato | `DelegationType` ricevuta |

I due POST hanno nel corpo `{permissions: string[], exp: 'AAAA-MM-GG'}` e
valgono solo per l'utente della sessione (`:id` diverso: 403).
`/grant-permission-request/:requestID` e `/delegate-permission/:delegationID`
sono anche le pagine della PWA aperte dal QR: per questo la lettura della
richiesta è la ricerca `GET /grant-permission-requests?id=` e quei percorsi nel
Core hanno solo PUT.

Errori: `{status: 'ERROR', data: null, note}` con 400 (dati non validi),
404 (richiesta o concessione non trovata), 409 (scaduta, già confermata, già
ricevuta da un altro utente, propria richiesta o concessione).

## Regole

- **Richiesta:** permessi del catalogo e scadenza non passata. La conferma
  scrive l'autorizzatore (`delegator`) solo sui permessi richiesti che ha anche
  lui (ruoli più autorizzazioni non scadute, `effectivePermissionsOf`); gli
  altri restano senza autorizzatore e non valgono. Si conferma una volta sola,
  prima della scadenza, e non la propria richiesta. «Nega» non chiama il Core.
- **Concessione:** solo permessi che il concedente ha, scadenza non passata.
  Chi apre il link diventa il ricevente (`subscriber`): uno solo; lo stesso
  ricevente può riaprire il link. Il concedente non può ricevere la propria.
- **Effetto:** nessuna colonna nuova. Le query del profilo
  (`get-user-by-*.sql`, `get-permissions-per-user-id.sql` del modulo `user`)
  leggono già queste tabelle: i permessi compaiono fra le `authorizations`
  (`PERMESSO@AAAAMMGG`) alla richiesta successiva, fino al giorno di scadenza
  compreso. La colonna `profiles.authorizations` non si usa.

## Limiti noti

- Gli id nel QR sono progressivi: un utente autenticato può provare un id a
  caso e ricevere una concessione non ancora aperta da altri. Da rivedere nella
  fase finale (un codice casuale al posto dell'id).
- Un permesso concesso da un'autorizzazione dell'autorizzatore può durare più
  di quella autorizzazione.
- Nessuna rotta per elencare, revocare o eliminare richieste e concessioni.

## Punti di composizione fuori dal modulo

- `src/index.ts`: import del controller, rotte e percorsi della PWA serviti da
  `webApp`.
- installer: schemi `database/schema/00000000000026-grant-delegation.sql` …
  `00000000000029-grant-requests-permissions.sql`; `GIVE_AUTHORIZATIONS` a
  FAMILY in `database/data/10000000000006-populate-roles-permissions.sql`.
