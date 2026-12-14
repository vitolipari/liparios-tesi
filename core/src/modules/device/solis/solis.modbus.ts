/* Modbus TCP, solo lettura ==============================================================================================
Client minimo per gli input register (funzione 4), senza dipendenze esterne: il Core legge e basta, nessuna
funzione di scrittura è prevista. Su una connessione si inviano le richieste una alla volta, nell'ordine dei blocchi:
il dongle Wi-Fi dell'inverter è piccolo e non regge richieste in parallelo.
*/

import {Socket} from 'node:net';

// funzione Modbus «Read Input Registers»
const MODBUS_READ_INPUT_REGISTERS: number = 4;

// intestazione MBAP: transaction id, protocol id, length (2 byte ciascuno)
const MODBUS_MBAP_LENGTH: number = 6;

export type ModbusBlockType = {
	address: number;
	count: number;
};

// richiesta di lettura di un blocco: intestazione MBAP, unit id, funzione, indirizzo e numero di registri
const buildReadRequest = (transactionID: number, unitID: number, block: ModbusBlockType): Buffer => {
	
	let request: Buffer = Buffer.alloc(12);
	
	request.writeUInt16BE(transactionID, 0);
	request.writeUInt16BE(0, 2);
	request.writeUInt16BE(6, 4);
	request.writeUInt8(unitID, 6);
	request.writeUInt8(MODBUS_READ_INPUT_REGISTERS, 7);
	request.writeUInt16BE(block.address, 8);
	request.writeUInt16BE(block.count, 10);
	
	return request;
};

// registri di una risposta completa; un'eccezione Modbus o una risposta incoerente diventano un errore
const parseReadResponse = (frame: Buffer, transactionID: number, block: ModbusBlockType): number[] | Error => {
	
	let functionCode: number = frame.readUInt8(7);
	
	if( frame.readUInt16BE(0) !== transactionID ) {
		return new Error(`Modbus: risposta con transaction id ${ frame.readUInt16BE(0) } invece di ${ transactionID }`);
	}
	
	if( (functionCode & 0x80) !== 0 ) {
		return new Error(`Modbus: eccezione ${ frame.readUInt8(8) } sul blocco ${ block.address }+${ block.count }`);
	}
	
	let registers: number[] = Array
		.from({length: frame.readUInt8(8) / 2})
		.map((_value: unknown, index: number) => frame.readUInt16BE(9 + 2 * index))
	;
	
	if( registers.length !== block.count ) {
		return new Error(`Modbus: ${ registers.length } registri invece di ${ block.count } dal blocco ${ block.address }`);
	}
	
	return registers;
};

// Legge in sequenza i blocchi di input register su una sola connessione e restituisce i registri nello stesso ordine.
// La connessione si chiude alla fine, al primo errore o se il dispositivo tace per timeoutMs.
export const readModbusInputRegisters = (
	host: string,
	port: number,
	unitID: number,
	blocks: ModbusBlockType[],
	timeoutMs: number
): Promise<number[][]> => (
	new Promise<number[][]>((resolve: (registers: number[][]) => void, reject: (error: Error) => void) => {
		
		let socket: Socket = new Socket();
		let received: Buffer = Buffer.alloc(0);
		let results: number[][] = [];
		let closed: boolean = false;
		
		// chiude la connessione una sola volta, con i registri letti o con l'errore
		const finish = (error: Error | null): void => {
			if( closed ) {
				return;
			}
			closed = true;
			socket.destroy();
			
			if( !!error ) {
				reject(error);
				return;
			}
			resolve(results);
		};
		
		const sendNextRequest = (): void => {
			if( results.length === blocks.length ) {
				finish(null);
				return;
			}
			socket.write(buildReadRequest(results.length + 1, unitID, blocks[results.length]));
		};
		
		socket.setTimeout(timeoutMs);
		socket.on('timeout', () => finish(new Error(`Modbus ${ host }:${ port }: nessuna risposta entro ${ timeoutMs } ms`)));
		socket.on('error', (error: Error) => finish(error));
		socket.on('close', () => finish(new Error(`Modbus ${ host }:${ port }: connessione chiusa prima delle risposte`)));
		
		// una risposta può arrivare in più pezzi: si accumula finché la lunghezza dell'intestazione è coperta
		socket.on('data', (chunk: Buffer) => {
			
			received = Buffer.concat([received, chunk]);
			
			if( received.length < MODBUS_MBAP_LENGTH ) {
				return;
			}
			
			let frameLength: number = MODBUS_MBAP_LENGTH + received.readUInt16BE(4);
			
			if( received.length < frameLength ) {
				return;
			}
			
			let response: number[] | Error = parseReadResponse(
				received.subarray(0, frameLength),
				results.length + 1,
				blocks[results.length]
			);
			received = received.subarray(frameLength);
			
			if( response instanceof Error ) {
				finish(response);
				return;
			}
			
			results.push(response);
			sendNextRequest();
		});
		
		socket.connect(port, host, () => sendNextRequest());
	})
);
