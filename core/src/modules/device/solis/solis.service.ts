import {DeviceCatalogItem, DeviceType} from "../device.model";
import {DeviceEntityWriteSet} from "../device.entity";
import {deviceTypeToEntities} from "../device.mapper";
import {persistDeviceEntities} from "../device.repository";
import {refreshDeviceInCache} from "../device.cache";
import {SolisFamilyType, SolisIdentityType, SolisStatusSnapshot} from "./solis.device.model";
import {applySolisStatus, readSolisIdentity, readSolisStatus} from "./solis.sdk";
import {readNeighborMac} from "../device.service";
import {log} from "../../../utils/utils";

// Registra un inverter Solis: la PWA manda solo l'indirizzo IP, il Core legge identità e valori correnti via
// Modbus, salva in transazione e mette in cache solo dopo il commit. Il numero di serie è l'external_id; il MAC del
// dongle, letto dalla tabella dei vicini, serve a ritrovarlo se il router gli cambia indirizzo (refreshMacIp)
export const addNewSolisDevice = (data: DeviceType, catalogItem: DeviceCatalogItem): Promise<DeviceType> => {
	
	let ip: string = (''+ (data.ip ?? '')).trim();
	
	if( !ip ) {
		return Promise.reject(new Error('Indirizzo IP dell\'inverter Solis obbligatorio'));
	}
	
	return (
		// letture in sequenza: il dongle regge una connessione alla volta
		readSolisIdentity(ip)
			.then((identity: SolisIdentityType) => Promise.all([identity, readSolisStatus(ip)]))
			// il MAC è un dato in più: se manca si registra senza (readNeighborMac non rifiuta)
			.then(([identity, snapshot]: [SolisIdentityType, SolisStatusSnapshot]) => Promise.all([identity, snapshot, readNeighborMac(ip)]))
			.then(([identity, snapshot, mac]: [SolisIdentityType, SolisStatusSnapshot, string | null]) => {
				
				let dataPack: DeviceType = {
					...data,
					ip,
					mac: mac ?? '',
					model: identity.model,
					productName: 'Solis '+ identity.model,
					firmware: 'DSP '+ identity.dspVersion +' / LCD '+ identity.lcdVersion,
					hardware: {
						...(data.hardware as SolisFamilyType),
						id: identity.serialNumber,
						name: 'Solis '+ identity.model,
						gen: '',
						config: {},
						status: snapshot
					} as SolisFamilyType
				};
				
				let entities: DeviceEntityWriteSet = deviceTypeToEntities(dataPack, catalogItem);
				let normalizedDevice: DeviceType = applySolisStatus(dataPack, entities.channels, snapshot, Date.now());
				
				return Promise.all([normalizedDevice, persistDeviceEntities(entities)]);
			})
			
			// Salvataggio nella cache soltanto dopo il commit -----------------------------------------------------------
			.then(([normalizedDevice, deviceID]: [DeviceType, number]) => {
				
				let dataPack: DeviceType = {
					...normalizedDevice,
					id: deviceID
				};
				
				refreshDeviceInCache(dataPack);
				
				return dataPack;
			})
			.catch((e: any) => {
				log('errore in addNewSolisDevice');
				log(e);
				return Promise.reject(e);
			})
	);

};
