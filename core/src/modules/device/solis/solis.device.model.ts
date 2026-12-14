import {DeviceFamilyType} from "../device.model";

/**
 * Identità dell'inverter letta dagli input register 33000-33019: codice del modello in esadecimale (es. `3173`),
 * versioni di DSP e display e numero di serie, che è l'external_id dell'hardware.
 */
export type SolisIdentityType = {
	model: string;
	dspVersion: number;
	lcdVersion: number;
	serialNumber: string;
};

/**
 * Valori correnti già convertiti nelle unità dei canali. Convenzioni di segno di LipariOS:
 * `batteryPower` positivo in carica e negativo in scarica, `gridPower` positivo in prelievo e negativo in immissione.
 */
export type SolisStatusSnapshot = {
	pvPower: number;
	batteryPower: number;
	batterySoc: number;
	batterySoh: number;
	batteryVoltage: number;
	loadPower: number;
	gridPower: number;
};

export type SolisFamilyType = DeviceFamilyType & {
	id: number | string;
	status: SolisStatusSnapshot | Record<string, never>;
}
