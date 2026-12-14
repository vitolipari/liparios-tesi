/* Solis (Ginlong), inverter ibrido via Modbus TCP ======================================================================
Indagine del 24/10/2026 sull'inverter di casa (`0x3173`, monofase con accumulo a 48 V): dongle Wi-Fi con la sola
porta 502, unit id 1, input register della mappa Solis per gli ibridi. Si legge e basta: gli holding register
comandano modalità e carica della batteria e non vengono mai toccati.

Registri usati (indirizzi della mappa, base zero):
- 33000-33019: modello, versioni, numero di serie (ASCII, due caratteri per registro);
- 33049-33058: tensione e corrente delle stringhe (0,1 V, 0,1 A), potenza DC totale (U32, W);
- 33133-33150: batteria (tensione 0,1 V, verso 0 carica e 1 scarica, SOC e SOH in %), carico della casa (W),
  potenza della batteria (U32, W, senza segno);
- 33263-33264: potenza del contatore (S32, W), negativa in prelievo: il segno si inverte per la convenzione LipariOS.
*/

import {DeviceType} from '../device.model';
import {applyDeviceStatusSnapshot, DeviceChannelStatusRead, DeviceStatusChannel, readPropertyPath} from '../device.utils';
import {ModbusBlockType, readModbusInputRegisters} from './solis.modbus';
import {SolisFamilyType, SolisIdentityType, SolisStatusSnapshot} from './solis.device.model';
import {log} from "../../../utils/utils";

const SOLIS_IDENTITY_BLOCK: ModbusBlockType = {address: 33000, count: 20};
const SOLIS_PV_BLOCK: ModbusBlockType = {address: 33049, count: 10};
const SOLIS_BATTERY_BLOCK: ModbusBlockType = {address: 33133, count: 18};
const SOLIS_METER_BLOCK: ModbusBlockType = {address: 33263, count: 2};

// attesa massima della risposta del dongle per ogni lettura
const SOLIS_MODBUS_TIMEOUT_MS: number = 4000;

// verso della batteria nel registro 33135
const SOLIS_BATTERY_DISCHARGING: number = 1;

// porta Modbus e unit id dall'ambiente, con i valori dell'inverter di casa
const solisModbusPort = (): number => parseInt(''+ process.env.LIPARIOS_SOLIS_MODBUS_PORT) || 502;
const solisUnitID = (): number => parseInt(''+ process.env.LIPARIOS_SOLIS_UNIT_ID) || 1;

const unsigned32 = (high: number, low: number): number => high * 65536 + low;

const signed32 = (high: number, low: number): number => {
	let value: number = unsigned32(high, low);
	return value >= 2147483648
		? value - 4294967296
		: value
	;
};

// numero di serie: due caratteri ASCII per registro, senza i NUL e gli spazi di riempimento
const registersToText = (registers: number[]): string => (
	Buffer
		.concat(
			registers
				.map((register: number) => Buffer.from([register >> 8, register & 0xff]))
		)
		.toString('ascii')
		.split('\u0000')
		.join('')
		.trim()
);

// identità dai registri 33000-33019
export const decodeSolisIdentity = (registers: number[]): SolisIdentityType => ({
	model: registers[0].toString(16).toUpperCase(),
	dspVersion: registers[1],
	lcdVersion: registers[2],
	serialNumber: registersToText(registers.slice(4, 20))
});

// valori correnti dai tre blocchi di registri, nelle unità dei canali e con i segni di LipariOS
export const decodeSolisStatus = (
	pvRegisters: number[],
	batteryRegisters: number[],
	meterRegisters: number[]
): SolisStatusSnapshot => {
	
	let batteryPower: number = unsigned32(batteryRegisters[16], batteryRegisters[17]);
	
	// i cambi di segno sono sottrazioni da zero: con -x un valore nullo diventerebbe -0
	return {
		pvPower: unsigned32(pvRegisters[8], pvRegisters[9]),
		batteryPower: batteryRegisters[2] === SOLIS_BATTERY_DISCHARGING
			? 0 - batteryPower
			: batteryPower,
		batterySoc: batteryRegisters[6],
		batterySoh: batteryRegisters[7],
		batteryVoltage: batteryRegisters[0] / 10,
		loadPower: batteryRegisters[14],
		gridPower: 0 - signed32(meterRegisters[0], meterRegisters[1])
	};
};

// Legge modello e numero di serie: serve alla registrazione, per riconoscere l'inverter e la sua identità stabile
export const readSolisIdentity = (ip: string): Promise<SolisIdentityType> => (
	readModbusInputRegisters(ip, solisModbusPort(), solisUnitID(), [SOLIS_IDENTITY_BLOCK], SOLIS_MODBUS_TIMEOUT_MS)
		.then(([registers]: number[][]) => {
			
			let identity: SolisIdentityType = decodeSolisIdentity(registers);
			
			if( !identity.serialNumber ) {
				return Promise.reject(new Error(`Inverter Solis ${ ip }: numero di serie non valido`));
			}
			
			return identity;
		})
		.catch((e: any) => {
			log(`errore in readSolisIdentity: lettura dei registri di identità da ${ ip }`);
			log(e);
			return Promise.reject(e);
		})
);

// Controllo dell'indirizzo per la riconciliazione (refreshMacIp): all'IP noto risponde l'inverter con lo stesso
// numero di serie? Il router può dare l'indirizzo del dongle a un altro dispositivo; un errore vale come «no»
export const isSolisAddressConfirmed = (ip: string, serialNumber: string): Promise<boolean> => (
	readSolisIdentity(ip)
		.then((identity: SolisIdentityType) => identity.serialNumber === serialNumber)
		.catch((e: any) => {
			log(`errore in isSolisAddressConfirmed: inverter ${ serialNumber } non confermato a ${ ip }`);
			log(e);
			return false;
		})
);

// Legge in sequenza, su una connessione, i blocchi dei valori correnti
export const readSolisStatus = (ip: string): Promise<SolisStatusSnapshot> => (
	readModbusInputRegisters(
		ip,
		solisModbusPort(),
		solisUnitID(),
		[SOLIS_PV_BLOCK, SOLIS_BATTERY_BLOCK, SOLIS_METER_BLOCK],
		SOLIS_MODBUS_TIMEOUT_MS
	)
		.then(([pvRegisters, batteryRegisters, meterRegisters]: number[][]) => (
			decodeSolisStatus(pvRegisters, batteryRegisters, meterRegisters)
		))
		.catch((e: any) => {
			log(`errore in readSolisStatus: lettura dei valori correnti da ${ ip }`);
			log(e);
			return Promise.reject(e);
		})
);

// valore del canale: la proprietà dello snapshot indicata da vendorProperty (es. pvPower)
export const readSolisChannelStatus = (
	channel: DeviceStatusChannel,
	statusSnapshot: unknown
): DeviceChannelStatusRead => {
	
	if( !channel.vendorProperty ) {
		return {found: false};
	}
	
	return readPropertyPath(statusSnapshot, channel.vendorProperty);
};

// applica una lettura riuscita: canali, lastTime, dispositivo raggiungibile e snapshot in hardware.status
export const applySolisStatus = (
	device: DeviceType,
	channels: DeviceStatusChannel[],
	snapshot: SolisStatusSnapshot,
	readAt: number
): DeviceType => {
	
	let updatedDevice: DeviceType = applyDeviceStatusSnapshot(
		device,
		channels,
		snapshot,
		readAt,
		readSolisChannelStatus
	);
	
	return {
		...updatedDevice,
		availability: 'ONLINE',
		hardware: {
			...(updatedDevice.hardware as SolisFamilyType),
			status: snapshot
		} as SolisFamilyType
	};
};
