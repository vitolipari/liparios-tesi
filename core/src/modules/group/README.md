# Modulo `group` — gruppi di dispositivi

CRUD della tabella `devices_groups`, scritto sul modello del modulo `room`.

## Rotte (in `src/index.ts`)

| Metodo | Rotta | Permessi |
|---|---|---|
| GET | `/groups?id=&name=&devices=&pagesize=&pagenumber=` | `READ_GROUPS` |
| GET | `/group/:id` | `READ_GROUP` |
| POST | `/group` | `READ_GROUPS`, `READ_GROUP`, `CREATE_GROUPS` |
| PUT | `/group/:id` | `READ_GROUPS`, `READ_GROUP`, `EDIT_GROUP` |
| DELETE | `/group/:id` | `READ_GROUPS`, `READ_GROUP`, `DELETE_GROUP` |
| DELETE | `/groups?ids=1,2,3` | `READ_GROUPS`, `DELETE_GROUP` |

## Contratto con la PWA

`GroupType` (`group.model.ts`): `id`, `name`, `description` e `device_list`,
lista di id separati da virgola come per le stanze. La colonna `devicesIds`
resta interna al repository. Un dispositivo può stare in più gruppi; i gruppi
non entrano nella cache dei dispositivi.

## Punti di composizione fuori dal modulo

- `src/index.ts`: import del controller e rotte.
- installer: schema `database/schema/00000000000040-devices-groups.sql` e
  permessi in `database/data/10000000000004-populate-permissions.sql`.
