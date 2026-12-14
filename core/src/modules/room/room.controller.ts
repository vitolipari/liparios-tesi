import {NextFunction, Request, Response} from "express";
import {createRoom, deleteRoom, deleteRooms, editRoom, getRooms} from "./room.service";
import {DeviceType, SensorType, ZoneType} from "../device/device.model";
import {getLastElementOr, log} from "../../utils/utils";
import {searchForDevices} from "../device/device.service";

export const roomsRequest = (request: Request, response: Response, nextAction: NextFunction): any => {
	log('controller per roomsRequest');
	
	// valori di default per il fallback
	let pageSize: number            = parseInt(<string>request.query.pagesize)   || 100;
	let pageNumber: number          = parseInt(<string>request.query.pagenumber) || 1;
	let filterBy_name: string        = <string>request.query.name                 || '';
	let idRange: number[]           = String(request.query.id || '').split(',').map((id: string) => parseInt(id)).filter((id: number) => !isNaN(id));
	let filterBy_idRange: number[]   = [1, Math.pow(2, 30)];    // tutti
	if(idRange.length === 2) {
		filterBy_idRange = idRange;
	}
	else {
		if(idRange.length === 1) {
			filterBy_idRange = [idRange[0], idRange[0]];
		}
	}
	let devicesIds: number[] = String(request.query.devices || '').split(',').map((id: string) => parseInt(id)).filter((id: number) => !isNaN(id));
	
	
	let params = {
		pageSize,
		pageNumber,
		filterBy_name,
		filterBy_idRange,
		devicesIds
	}
	
	return (
		getRooms(params)
			.then((result: any) => {
				response.send(result)
			})
			.catch((e: any) => {
				log('errore in roomsRequest: ricerca delle stanze');
				log(e);
				nextAction(e)
			})
	)
}


// canali e stato dei dispositivi di una stanza (GET /rooms/:id/channels), dalla cache del Core come GET /devices
export const roomDeviceChannelRequest = (request: Request, response: Response, nextAction: NextFunction): any => {
	
	let roomID: number = parseInt(''+ request.params.id);
	if( !Number.isInteger(roomID) || roomID <= 0 ) {
		response.status(400).json({error: 'ID stanza non valido'});
		return;
	}
	
	let params = {
		pageSize: 1,
		pageNumber: 1,
		filterBy_name: '',
		filterBy_idRange: [roomID, roomID],
		// nessun filtro sui dispositivi: servono tutti quelli della stanza
		devicesIds: []
	}
	getRooms(params)
		.then((result: ZoneType[]) => {
			
			let room: ZoneType | null = result.reduce(getLastElementOr, null);
			if( !room ) {
				return null;
			}
			
			// device_list è una stringa di id separati da virgola, vuota se la stanza non ha dispositivi
			let deviceIDs: string[] =
				(room.device_list || '')
					.split(',')
					.map((id: string) => id.trim())
					.filter((id: string) => id !== '')
			;
			if( deviceIDs.length === 0 ) {
				return [];
			}
			
			return searchForDevices({
				pageNumber: 1,
				pageSize: deviceIDs.length,
				ids: deviceIDs
			});
		})
		.then((devices: DeviceType[] | null) => {
			
			if( !devices ) {
				response.status(404).json({error: `Stanza ${ roomID } inesistente`});
				return;
			}
			
			// unit c'è solo nei sensori (SensorType, un'unità per canale): per gli altri dispositivi null
			let channelStatus: Pick<SensorType, 'id' | 'name' | 'channel' | 'status' | 'unit'>[] =
				devices
					.map((device: DeviceType) => ({
						id: device.id,
						name: device.name,
						channel: device.channel,
						status: device.status,
						unit: (device as SensorType).unit ?? null
					}))
			;
			response.status(200).send(channelStatus);
		})
		.catch((e: any) => {
			log(`errore in roomDeviceChannelRequest: lettura della stanza ${ roomID } o dei suoi dispositivi`);
			log(e);
			nextAction(e)
		})
	
}



/**
 * Ricerca delle rooms
 * @param request
 * @param response
 */
export const roomRequest = (request: Request, response: Response): any => {
	log('controller per GET roomRequest');
	let params = {
		pageSize: 1,
		pageNumber: 1,
		filterBy_name: '',
		filterBy_idRange: [parseInt(<string>request.params.id)],
		devicesIds: String(request.query.devices || '').split(',').map((id: string) => parseInt(id)).filter((id: number) => !isNaN(id))
	}
	getRooms(params)
		.then((result: ZoneType[]) => {
			response.send({status: 'SUCCESS', data: result.reduce(getLastElementOr, null), note: ''})
		})
		.catch((e: any) => {
			log('errore in roomRequest: lettura della stanza');
			log(e);
			response.status(400).send(e);
		})
}

/**
 * Creazione di una nuova room
 * @param request
 * @param response
 */
export const createRoomRequest = (request: Request, response: Response): any => {
	log('controller per POST roomRequest');
	createRoom(request.body)
		.then((result: ZoneType) => {
			response.send({status: 'SUCCESS', data: result, note: ''})
		})
		.catch((e: any) => {
			log('errore in createRoomRequest: creazione della stanza');
			log(e);
			response.status(400).send(e);
		})
}

/**
 * Modifica di una room
 * @param request
 * @param response
 */
export const editRoomRequest = (request: Request, response: Response): any => {
	log('controller per PUT roomRequest');
	editRoom(parseInt(''+ request.params.id), request.body)
		.then((result: ZoneType) => {
			response.send(result)
		})
		.catch((e: any) => {
			log('errore in editRoomRequest: modifica della stanza');
			log(e);
			response.status(400).send(e);
		})
}


/**
 * Eliminazione di una room
 * @param request
 * @param response
 */
export const deleteRoomsRequest = (request: Request, response: Response): any => {
	log('controller per DELETE roomRequest');
	deleteRooms((<string>request.query.ids))
		.then((result: ZoneType) => {
			response.send({status: 'SUCCESS', data: result, note: ''})
		})
		.catch((e: any) => {
			log('errore in deleteRoomsRequest: eliminazione delle stanze');
			log(e);
			response.status(400).send(e);
		})
}


/**
 * Eliminazione di una list di room
 * @param request
 * @param response
 */
export const deleteRoomRequest = (request: Request, response: Response): any => {
	log('controller per DELETE roomsRequest');
	deleteRoom(parseInt(<string>request.params.id))
		.then((result: ZoneType) => {
			response.send({status: 'SUCCESS', data: result, note: ''})
		})
		.catch((e: any) => {
			log('errore in deleteRoomRequest: eliminazione della stanza');
			log(e);
			response.status(400).send(e);
		})
}

