import {operateToDbByFile, readFromDbByFile} from "../../services/database";
import {getLastElementOr, log} from "../../utils/utils";
import {
	DELETE_GROUP_SQL,
	DELETE_GROUPS_SQL,
	INSERT_GROUP_SQL,
	SEARCH_GROUPS_SQL,
	UPDATE_GROUP_SQL
} from "./group.sql";
import {GroupType} from "./group.model";


/**
 * -- SQL
 * CREATE TABLE IF NOT EXISTS devices_groups (
 *     id          INTEGER PRIMARY KEY AUTOINCREMENT,
 *     name        TEXT,
 *     description TEXT,
 *     devicesIds  TEXT
 * );
 *
 * CREATE INDEX IF NOT EXISTS idx_devices_group
 *     ON devices_groups(id);
 *
 */

export type GroupEntityType = {
	id: number;
	name: string;
	description: string | null;
	devicesIds: string | null; // as id list
}


// riga del database -> gruppo per la PWA
const toGroup = (group: GroupEntityType): GroupType => ({
	id: group.id,
	name: group.name,
	description: group.description || '',
	device_list: group.devicesIds || ''
});

// gruppo della PWA -> parametri delle query di scrittura
const toGroupParams = (group: GroupType): any => ({
	id: group.id,
	name: group.name,
	description: group.description || null,
	devicesIds: group.device_list || null
});


export const searchGroups = (parameters: any): Promise<GroupType[]> => (
	
	readFromDbByFile(SEARCH_GROUPS_SQL, parameters)
		
		// mappatura
		.then((rows: GroupEntityType[]) => rows.map(toGroup))
		
		.catch((e: any) => {
			log('errore in searchGroups: lettura di search-groups.sql');
			log(e);
			return Promise.reject(e);
		})
);

export const newGroup = (group: GroupType): Promise<GroupType> => {
	const {id, ...params} = toGroupParams(group);
	return (
		operateToDbByFile(INSERT_GROUP_SQL, params)
			
			// mappatura
			.then((result: any) => ({
				...group,
				id: result.lastInsertRowid
			}))
			
			.catch((e: any) => {
				log('errore in newGroup: scrittura di insert-group.sql');
				log(e);
				return Promise.reject(e);
			})
	);
}

// Come per le stanze: su una UPDATE lastInsertRowid non è il gruppo modificato,
// l'id resta quello del gruppo passato
export const updateGroup = (group: GroupType): Promise<GroupType> => (
	operateToDbByFile(UPDATE_GROUP_SQL, toGroupParams(group))
		
		// mappatura
		.then(() => ({
			...group
		}))
		
		.catch((e: any) => {
			log('errore in updateGroup: scrittura di update-group.sql');
			log(e);
			return Promise.reject(e);
		})
);

// SQLite non accetta una lista come parametro di IN: gli id ('1,2,3' dalla query string)
// passano come array JSON e delete-groups.sql li espande con json_each
export const eraseGroups = (ids: string): Promise<any> => {
	let idList: number[] =
		String(ids || '')
			.split(',')
			.map((id: string) => parseInt(id))
			.filter((id: number) => !isNaN(id))
	;
	return (
		operateToDbByFile(DELETE_GROUPS_SQL, {ids: JSON.stringify(idList)})
			.then((result: any) => result)
			.catch((e: any) => {
				log('errore in eraseGroups: scrittura di delete-groups.sql');
				log(e);
				return Promise.reject(e);
			})
	)
};


// Legge il gruppo prima di eliminarlo, così la risposta riporta cosa è stato tolto
export const eraseGroup = (id: number): Promise<GroupType | null> => (
	searchGroups({
		idf: id,
		idt: id,
		name: null,
		devices: null,
		pagesize: 1,
		pagenumber: 1
	})
		.then((groups: GroupType[]) => Promise.all([
			groups.reduce(getLastElementOr, null),
			operateToDbByFile(DELETE_GROUP_SQL, {id: id})
		]))
		.then(([group]) => group)
		.catch((e: any) => {
			log('errore in eraseGroup: lettura o eliminazione del gruppo');
			log(e);
			return Promise.reject(e);
		})
);
