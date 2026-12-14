import {ZoneType} from "../device/device.model";
import {eraseRoom, eraseRooms, newRoom, searchRooms, updateRoom} from "./room.repository";
import {getLastElementOr, log} from "../../utils/utils";
import {cachedDeviceIdsInZone, refreshDeviceZonesInCache} from "../device/device.service";
import sharp from 'sharp';


// lato massimo e qualità JPEG della foto di una stanza: dal telefono arriva da 3-4 MB,
// che finirebbero in ogni lettura di /rooms
const ROOM_PICTURE_MAX_SIDE = 1024;
const ROOM_PICTURE_JPEG_QUALITY = 80;

// riduce la foto della stanza (data URL base64) a JPEG di ROOM_PICTURE_MAX_SIDE pixel, raddrizzata con
// l'orientamento EXIF del telefono come la foto del profilo; senza foto la restituisce com'è
const reduceRoomPicture = (picture: string): Promise<string> => {

	let matches: RegExpMatchArray | null = (''+ (picture || '')).match(/^data:(.+);base64,(.+)$/);
	if( !matches ) {
		return Promise.resolve(picture);
	}

	return (
		sharp(Buffer.from(matches[2], 'base64'))
			.autoOrient()
			.resize(ROOM_PICTURE_MAX_SIDE, ROOM_PICTURE_MAX_SIDE, {
				fit: 'inside',
				withoutEnlargement: true
			})
			.jpeg({quality: ROOM_PICTURE_JPEG_QUALITY})
			.toBuffer()
			.then((outputBuffer: Buffer) => 'data:image/jpeg;base64,'+ outputBuffer.toString('base64'))
			.catch((e: any) => {
				log('errore in reduceRoomPicture: riduzione della foto della stanza');
				log(e);
				return Promise.reject(e);
			})
	);
};

export const createRoom = (room: ZoneType): Promise<ZoneType> => {

	// aggiustamenti e default
	let newRoomData: any = {
		name: (room as any).name,
		device_list: (room as any).device_list || null,
		on_map: (room as any).on_map || null,
		picture: (room as any).picture || null
	}

	return (
		reduceRoomPicture(newRoomData.picture)
			.then((picture: string) => newRoom({...newRoomData, picture}))
			.then((saved: ZoneType) => Promise.all([
				saved,
				refreshDeviceZonesInCache( (saved.device_list || '').split(',') )
			]))
			.then(([saved]) => saved)
			.catch((e: any)=> {
				log('errore in createRoom: foto, salvataggio della stanza o riallineamento della cache');
				log(e);
				return Promise.reject(e);
			})
	);
}

export const getRooms = (params: {pageSize: number; pageNumber: number; filterBy_name: string; filterBy_idRange: number[]; devicesIds: number[]}): Promise<ZoneType[]> => {
	// adjust params
	
	let parameters = {
		idf: params.filterBy_idRange[0],
		idt: params.filterBy_idRange[1],
		name: params.filterBy_name,
		pagesize: params.pageSize,
		pagenumber: params.pageNumber,
		devices: ((!params.devicesIds) || (params.devicesIds.length === 0)) ? null : params.devicesIds.join(',')
	}
	return (
		searchRooms(parameters)
	)
};

// Modifica la stanza indicata dalla rotta e riallinea il where in cache sia dei
// dispositivi che ci restano o entrano, sia di quelli appena tolti (previousIds).
export const editRoom = (id: number, room: ZoneType): Promise<ZoneType> => {
	const previousIds = cachedDeviceIdsInZone(id);
	const roomData: ZoneType = {
		...room,
		id: id,
		on_map: room.on_map || ''
	};
	
	return (
		reduceRoomPicture(roomData.picture)
			.then((picture: string) => updateRoom({...roomData, picture}))
			.then((saved: ZoneType) => Promise.all([
				saved,
				refreshDeviceZonesInCache([...previousIds, ...(saved.device_list || '').split(',')])
			]))
			.then(([saved]) => saved)
			.catch((e: any)=> {
				log('errore in editRoom: foto, salvataggio della stanza o riallineamento della cache');
				log(e);
				return Promise.reject(e);
			})
	);
}

// Elimina una stanza e riallinea il where in cache dei suoi dispositivi: gli id
// si raccolgono prima della delete, dopo la stanza non c'è più nel database.
export const deleteRoom = (id: number): Promise<ZoneType> => {
	const deviceIds = cachedDeviceIdsInZone(id);
	
	return (
		eraseRoom(id)
			.then((result: any) => Promise.all([result, refreshDeviceZonesInCache(deviceIds)]))
			.then(([result]) => result)
			.catch((e: any)=> {
				log('errore in deleteRoom: eliminazione della stanza o riallineamento della cache');
				log(e);
				return Promise.reject(e);
			})
	);
}

// Come deleteRoom, per più stanze: ids è la lista '1,2,3' della query string.
export const deleteRooms = (ids: string): Promise<any> => {
	const deviceIds = Array.from(new Set(
		String(ids || '')
			.split(',')
			.filter((id: string) => id.trim() !== '')
			.flatMap((id: string) => cachedDeviceIdsInZone(id.trim()))
	));
	
	return (
		eraseRooms(ids)
			.then((result: any) => Promise.all([result, refreshDeviceZonesInCache(deviceIds)]))
			.then(([result]) => result)
			.catch((e: any)=> {
				log('errore in deleteRooms: eliminazione delle stanze o riallineamento della cache');
				log(e);
				return Promise.reject(e);
			})
	);
}

export const addDeviceToRoom = (deviceID: number | string, roomID: number | string): Promise<ZoneType> => {
	if(parseInt(''+ roomID) < 1) return Promise.resolve(null as unknown as ZoneType);
	log('room.service | addNewDevice');
	log('deviceID:', deviceID);
	log('roomID:', roomID);
	return (
		searchRooms({
			idf: roomID,
			idt: roomID,
			name: '%',
			pagesize: 100,
			pagenumber: 1,
			// search-rooms.sql usa sempre @devices: NULL = nessun filtro per dispositivo
			devices: null
		})
			.then((rooms: ZoneType[]) => {
				
				log('servizio di aggiunta dispositivo a stanza esistente');
				log(rooms);
				
				if(rooms.length === 0) return Promise.reject(`stanza [${ roomID }] non esiste`)
				let room = rooms.reduce(getLastElementOr, rooms[0]);
				room.on_map = room.on_map || null;
				return (
					updateRoom({
						...room,
						device_list: [...(room.device_list || '').split(','), deviceID].join(',')
					})
				)
			})
			.catch((e: any) => {
				log('errore in addDeviceToRoom: aggiunta del dispositivo alla stanza');
				log(e);
				return Promise.reject(e);
			})
	);
}

