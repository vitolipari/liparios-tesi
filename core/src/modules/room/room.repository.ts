import {operateToDbByFile, readFromDbByFile} from "../../services/database";
import {getLastElementOr, log} from "../../utils/utils";
import {
	DELETE_ROOM_SQL,
	DELETE_ROOMS_SQL,
	INSERT_ROOM_SQL,
	SEARCH_ROOMS_SQL,
	SELECT_ALL_ROOMS_SQL,
	UPDATE_ROOM_SQL
} from "./room.sql";
import {ZoneType} from "../device/device.model";


/**
 * -- SQL
 * CREATE TABLE IF NOT EXISTS zones (
 *     id              INTEGER PRIMARY KEY,
 *     name            TEXT NOT NULL,
 *     device_list         TEXT,
 *     on_map         TEXT,
 *     picture    TEXT
 * );
 *
 * CREATE INDEX IF NOT EXISTS idx_zones_id
 *     ON zones(id);
 *
 * CREATE INDEX IF NOT EXISTS idx_zones_name
 *     ON zones(name);
 *
 */

export type ZoneEntityType = {
	id: number;
	name: string;
	device_list: string; // as id list
	on_map: string | null;
	picture: string;
}



export const searchRooms = (parameters: any): Promise<ZoneType[]> => (
	
	readFromDbByFile(SEARCH_ROOMS_SQL, parameters)
		
		// mappatura
		.then((rows: ZoneEntityType[]) => (
			rows
				.map((zone: ZoneEntityType) => ({
					id: zone.id,
					name: zone.name,
					picture: zone.picture,
					device_list: zone.device_list
				} as ZoneType))
			))
		
		.catch((e: any) => Promise.reject(e))
);

export const newRoom = (room: ZoneType): Promise<ZoneType> => (
	operateToDbByFile(INSERT_ROOM_SQL, room)
		
		// mappatura
		.then((result: any) => ({
			...room,
			id: result.lastInsertRowid
		}))
		
		.catch((e: any) => Promise.reject(e))
)

// Su una UPDATE lastInsertRowid è l'ultimo inserimento della connessione, non la
// stanza modificata: l'id resta quello della stanza passata
export const updateRoom = (room: ZoneType): Promise<ZoneType> => (
	operateToDbByFile(UPDATE_ROOM_SQL, room)
		
		// mappatura
		.then((result: any) => ({
			...room
		}))
		
		.catch((e: any) => Promise.reject(e))
);

// SQLite non accetta una lista come parametro di IN: gli id ('1,2,3' dalla query string)
// passano come array JSON e delete-rooms.sql li espande con json_each
export const eraseRooms = (ids: string): Promise<any> => {
	let idList: number[] =
		String(ids || '')
			.split(',')
			.map((id: string) => parseInt(id))
			.filter((id: number) => !isNaN(id))
	;
	return (
		operateToDbByFile(DELETE_ROOMS_SQL, {ids: JSON.stringify(idList)})
			.then((result: any) => ({status: 'SUCCESS', data: result, note: ''}))
			.catch((e: any) => Promise.reject(e))
	)
};


export const eraseRoom = (id: number): Promise<any> => (
	// search-rooms.sql vuole tutti i parametri con nome, anche quelli che non filtrano
	readFromDbByFile(SEARCH_ROOMS_SQL, {
		idf: id,
		idt: id,
		name: null,
		pagesize: 100,
		pagenumber: 1,
		devices: null
	})
		.then((rows: ZoneEntityType[]) => Promise.all([rows, operateToDbByFile(DELETE_ROOM_SQL, {id: id})]))
		.then(([rows]) => ({status: 'SUCCESS', data: rows.reduce(getLastElementOr, null), note: ''}))
		.catch((e: any) => {
			log('errore in eraseRoom: lettura e cancellazione della stanza');
			log(e);
			return Promise.reject(e);
		})
);


