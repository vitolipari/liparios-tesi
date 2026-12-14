import {
	ScenarioActionEntity,
	ScenarioActionRow, ScenarioActionRowEntity,
	ScenarioChannelRow,
	ScenarioDeviceAction, ScenarioDTOType,
	ScenarioEntity, ScenarioRowEntity,
	ScenarioTriggerEntity,
	ScenarioTriggerRow, ScenarioTriggerRowEntity,
	ScenarioTriggerType,
	ScenarioType
} from "./scenario.models";
import {DeviceType} from "../device/device.model";
import {getLastElementOr} from "../../utils/array-util";
import {ChannelType} from "@matter/main";
import {getDeviceFromCacheOrDb} from "../device/device.service";
import {getScenarioChannels} from "./scenario.repository";
import {weekDaysToWeeks, weeksToWeekDays} from "../timer/timer.service";
import {log} from "../../utils/utils";





export const traduceScenarioEntityToObject = (
	scenarios: ScenarioEntity[],
	triggerDevices: DeviceType[],
	actionDevices: DeviceType[]
): ScenarioType => {
	
	
	let scenario = scenarios.reduce(getLastElementOr, null);
	
	let scenarioObj: ScenarioType = {
		id: scenario.id,
		name: scenario.name,
		enabled: (scenario.enabled === 1) || (scenario.enabled === '1'),
		description: scenario.description,
		isImmediate: !!scenario.is_immediate,
		// giorni dalla maschera di bit, come nei timer
		weekDays: weeksToWeekDays(scenario.weeks),
		isHolidays: !!scenario.is_holidays,
		beginTime: scenario.begin_time,
		endTime: scenario.end_time,
		triggers: [],
		actions: []
	}
	
	// la query ripete ogni evento per ogni azione (e viceversa): ognuno si prende una volta sola, e non c'è se l'id
	// è null (scenario senza eventi o senza azioni)
	scenarios
		.forEach((sc: ScenarioEntity) => {
			
			let triggerIDs: number[] =
				scenarioObj.triggers
					.map((trigger: ScenarioTriggerType) => trigger.id)
			;
			
			// prende l'oggetto triggers
			if( !!sc.trigger_id && !triggerIDs.includes(sc.trigger_id) ) {
				scenarioObj.triggers.push({
					id: sc.trigger_id,
					device: triggerDevices.find((td: DeviceType) => td.id === sc.trigger_device)!,
					channel: {id: sc.trigger_channel, name: sc.trigger_channel_name}!,
					eventValueFrom: sc.event_value_from,
					eventValueUpTo: sc.event_value_to,
					eventValueAt: sc.event_value_at,
					unit: sc.trigger_unit,
					valueType: sc.trigger_value_type
				})
			}
			
			let actionIDs: number[] =
				scenarioObj.actions
					.map((action: ScenarioDeviceAction) => action.id)
			;
			
			if( !!sc.action_id && !actionIDs.includes(sc.action_id) ) {
				scenarioObj.actions.push({
					id: sc.action_id,
					device: actionDevices.find((ad: DeviceType) => ad.id === sc.action_device)!,
					channel: {id: sc.action_channel, name: sc.action_channel_name}!,
					action: sc.action,
					unit: sc.action_unit,
					valueType: sc.action_value_type
				})
			}
		})
	;
	
	return scenarioObj;
	
};


export const traduceScenarioDtoToObj = (dto: ScenarioDTOType): Promise<ScenarioType> => (
	
	
	Promise.all([
			Promise.all(
				[
					...dto.triggers.map((dtoTR: any) => dtoTR.device),
					...dto.actions.map((dtoAC: any) => dtoAC.device)
				]
				.map((deviceID: number) => getDeviceFromCacheOrDb( deviceID ))
			),
			// canali di eventi e azioni da device_channels, per i controlli e per il tipo dei comandi: lo stato in cache
			// può essere null (dispositivo non letto)
			getScenarioChannels(
				[
					...dto.triggers.map((dtoTR: any) => parseInt(''+ dtoTR.device)),
					...dto.actions.map((dtoAC: any) => parseInt(''+ dtoAC.device))
				]
			)
		])
		.then(([devices, channels]: [DeviceType[], ScenarioChannelRow[]]) => {
			
			log('traduceScenarioDtoToObj');
			log(dto);
			// log(dto.triggers[0].channel);
			// log('controllo ricerca del channel al primo trigger');
			// log(
			// 	devices
			// 		.find((d: DeviceType) => d.id === dto.triggers[0].device)!
			// );
			// log(
			// 	devices
			// 		.find((d: DeviceType) => d.id === dto.triggers[0].device)!
			// 		.channel
			// );
			// log(
			// 	devices
			// 		.find((d: DeviceType) => d.id === dto.triggers[0].device)!
			// 		.channel
			// 		.find((c: any) => c === dto.triggers[0].channel)
			// );

			// controlli prima della traduzione, ripresi da resolveScenarioRows (82d8ddc): il canale di ogni evento e di
			// ogni azione esiste sul suo dispositivo; il canale di un'azione riceve comandi (writable) e il comando
			// TIPO:VALORE si può ricavare, cioè il valore c'è e il tipo del canale è BOOLEAN, NUMBER o STRING
			let missingTriggerChannels: string[] = [];
			let missingActionChannels: string[] = [];
			let notWritableChannels: string[] = [];
			let invalidCommandChannels: string[] = [];

			dto.triggers
				.forEach((dtoTR: any) => {

					let channelRow: ScenarioChannelRow =
						channels
							.filter((ch: ScenarioChannelRow) => ch.device === parseInt(''+ dtoTR.device))
							.filter((ch: ScenarioChannelRow) => ch.channel_key === dtoTR.channel)
							.reduce(getLastElementOr, null)
					;

					if( !channelRow ) {
						missingTriggerChannels.push(dtoTR.device +':'+ dtoTR.channel);
					}
				})
			;

			dto.actions
				.forEach((dtoAC: any) => {

					let channelRow: ScenarioChannelRow =
						channels
							.filter((ch: ScenarioChannelRow) => ch.device === parseInt(''+ dtoAC.device))
							.filter((ch: ScenarioChannelRow) => ch.channel_key === dtoAC.channel)
							.reduce(getLastElementOr, null)
					;

					if( !channelRow ) {
						missingActionChannels.push(dtoAC.device +':'+ dtoAC.channel);
						return;
					}

					if( !channelRow.writable ) {
						notWritableChannels.push(dtoAC.device +':'+ dtoAC.channel);
						return;
					}

					// senza valore il comando sarebbe SET:null o POWER:OFF
					let value: string = ((dtoAC.value === null) || (dtoAC.value === undefined)) ? '' : (''+ dtoAC.value).trim();
					if( value === '' ) {
						invalidCommandChannels.push(dtoAC.device +':'+ dtoAC.channel);
						return;
					}

					// con un altro tipo la traduzione qui sotto lascerebbe il comando vuoto
					if( !['BOOLEAN', 'NUMBER', 'STRING'].includes(channelRow.value_type) ) {
						invalidCommandChannels.push(dtoAC.device +':'+ dtoAC.channel);
					}
				})
			;

			if( missingTriggerChannels.length > 0 ) {
				return Promise.reject(new Error(`canali inesistenti per gli eventi dello scenario: ${ missingTriggerChannels.join(',') }`));
			}

			if( missingActionChannels.length > 0 ) {
				return Promise.reject(new Error(`canali inesistenti per le azioni dello scenario: ${ missingActionChannels.join(',') }`));
			}

			if( notWritableChannels.length > 0 ) {
				return Promise.reject(new Error(`canali che non ricevono comandi nelle azioni dello scenario: ${ notWritableChannels.join(',') }`));
			}

			if( invalidCommandChannels.length > 0 ) {
				return Promise.reject(new Error(`azioni dello scenario senza un comando TIPO:VALORE: ${ invalidCommandChannels.join(',') }`));
			}

			return ({
				id: dto.id,
				name: dto.name,
				description: dto.description,
				isImmediate: dto.isImmediate,
				enabled: dto.enabled,
				isHolidays: dto.isHolidays,
				weekDays: dto.weekDays,
				beginTime: dto.beginTime,
				endTime: dto.endTime,
				triggers:
					dto.triggers
						.map((dtoTR: any) => {
							
							
							if(typeof dtoTR.valueAt === 'boolean') {
								dtoTR.valueAt = !!dtoTR.valueAt ? '1' : '0';
							}
							
							return ({
								
								/*
								questo -------------------------------------------
								{
									"device": number;
									"valueAt": number | string | boolean | null;
									"valueBy": number | string | boolean | null;
									"valueUpTo": number | string | boolean | null;
									"channel": string;
								}
								
								in questo -------------------------------------------
								{
									id: number;
									device: DeviceType,
									channel: {id: number; name: string;};
									eventValueFrom: string | null;
									eventValueUpTo: string | null;
									eventValueAt: string | null;
									unit: string;
								}
								*/
								
								id: dtoTR.id || 0,
								device: devices.find((d: DeviceType) => d.id === dtoTR.device) || null,
								channel: {
									id: 0,
									name:
										devices
											.find((d: DeviceType) => d.id === dtoTR.device)!
											.channel
											.find((c: any) => c === dtoTR.channel)
								},
								eventValueFrom: ((dtoTR.valueBy !== null) && (dtoTR.valueBy !== undefined)) ? dtoTR.valueBy : null,
								eventValueUpTo: ((dtoTR.valueUpTo !== null) && (dtoTR.valueUpTo !== undefined)) ? dtoTR.valueUpTo : null,
								eventValueAt: ((dtoTR.valueAt !== null) && (dtoTR.valueAt !== undefined)) ? dtoTR.valueAt : null,
								unit: dtoTR.unit || null
								
							})
						}),
				actions: dto.actions
					.map((dtoAC: any) => {
						
						// mappatura channel, value in act
						// es.: output, true --> POWER:ON
						// es.: brightness, 10 --> SET:10
						
						let action: string = '';
						let device: DeviceType = devices.find((d: DeviceType) => d.id === dtoAC.device) as DeviceType;
						if( !!device ) {
							
							// canale del dispositivo con la chiave indicata, null se il dispositivo non lo ha
							let channelRow: ScenarioChannelRow =
								channels
									.filter((ch: ScenarioChannelRow) => ch.device === parseInt(''+ device.id))
									.filter((ch: ScenarioChannelRow) => ch.channel_key === dtoAC.channel)
									.reduce(getLastElementOr, null)
							;

							if( !!channelRow ) {

								// tipo del valore del canale, come nel motore
								switch (channelRow.value_type) {
									case 'BOOLEAN':
										action = `POWER:${dtoAC.value ? 'ON' : 'OFF'}`;
										break;
									case 'NUMBER':
										action = `SET:${dtoAC.value}`;
										break;
									case 'STRING':
										action = `SET:${dtoAC.value}`;
										break;
								}
								
								// ritardo e durata in secondi (Vito, 05/11): POWER:ON;delay=30;duration=60
								if( parseInt(''+ dtoAC.delay) > 0 ) {
									action = action +';delay='+ parseInt(''+ dtoAC.delay);
								}
								
								if( parseInt(''+ dtoAC.duration) > 0 ) {
									action = action +';duration='+ parseInt(''+ dtoAC.duration);
								}
								
							}
							
						}
						
						
						return ({
							/*
							questo -------------------------------------------
								{
									"device": number;
									"value": number | string | boolean | null;
									"channel": string;
								}
								
								in questo -------------------------------------------
								{
									id: number;
									device: DeviceType,
									channel: {id: number; name: string; };
									action: string;
									unit: string;
								}
							 */
							
							id: dtoAC.id || 0,
							device: devices.find((d: DeviceType) => d.id === dtoAC.device) || null,
							channel: {
								id: 0,
								name:
									devices
										.find((d: DeviceType) => d.id === dtoAC.device)!
										.channel
										.find((c: any) => c === dtoAC.channel)
							},
							action: action,
							unit: dtoAC.unit || ''
							
						})
					})
				
			}) as ScenarioType;
		
		})
		.catch((e: any) => {
			log('errore in traduceScenarioDtoToObj: dispositivi e canali di eventi e azioni');
			log(e);
			return Promise.reject(e);
		})
	


)


export const translateScenarioRowEntityToScenarioEntity = ( scenario: ScenarioRowEntity ) => {
	/*
	arriva ----------------------------------------------------------------
	{
		id: number;
		name: string;
		enabled?: number;
		description: string;
		is_immediate?: number;
	}
	
	deve uscire ----------------------------------------------------------------
	
	 */
}


// valore di un evento come lo salva il Core: testo, null se assente (null, undefined o testo vuoto); lo 0 resta '0'
const traduceScenarioEventValue = (value: unknown): string | null => {

	if( value === null || value === undefined ) {
		return null;
	}

	let text: string = (''+ value).trim();

	if( text === '' ) {
		return null;
	}

	return text;
};

// ScenarioType della PWA → riga di scenarios; l'id è quello della rotta, 0 per uno scenario nuovo
export const traduceScenarioObjectToEntity =
	(scenario: ScenarioType, scenarioID?: number): {
		scenarioEntity: ScenarioRowEntity,
		triggerEntity: ScenarioTriggerRowEntity[],
		actionEntity: ScenarioActionRowEntity[]
	} => {
	
	
	let scenarioEntity: ScenarioRowEntity = {
		id: scenarioID || scenario.id,
		name: scenario.name,
		enabled: (scenario.enabled !== undefined) ? (!!scenario.enabled ? 1 : 0) : 1,
		description: scenario.description,
		is_immediate: !!scenario.isImmediate ? 1 : 0,
		// giorni come maschera di bit, come nei timer
		weeks: weekDaysToWeeks(scenario.weekDays),
		is_holidays: !!scenario.isHolidays ? 1 : 0,
		begin_time: scenario.beginTime,
		end_time: scenario.endTime
	};
	
	log('controllo scenario triggers');
	log(scenario.triggers);
	let scenarioTriggersEntity: ScenarioTriggerRowEntity[] =
		scenario.triggers
			.map((tr: ScenarioTriggerType) => ({
				id: tr.id,
				device: parseInt(''+ tr.device.id),
				scenario: scenarioID || scenario.id,
				event_value_from: traduceScenarioEventValue(tr.eventValueFrom),
				event_value_to: traduceScenarioEventValue(tr.eventValueUpTo),
				event_value_at: traduceScenarioEventValue(tr.eventValueAt),
				channel: tr.channel.name
			}))
	;
	log(scenarioTriggersEntity);
	
	let scenarioActionsEntity: ScenarioActionRowEntity[] =
		scenario.actions
			.map((ac: ScenarioDeviceAction) => ({
				id: ac.id,
				device: parseInt(''+ ac.device.id),
				scenario: scenarioID || scenario.id,
				action: ac.action,
				channel: ac.channel.name
			}))
	;
	
	
	return ({
		scenarioEntity: scenarioEntity,
		triggerEntity: scenarioTriggersEntity,
		actionEntity: scenarioActionsEntity,
	});
};


// comando dell'azione come lo salva il Core: senza spazi ai lati e in maiuscolo (POWER:ON)
export const traduceScenarioActionCommand = (action: ScenarioDeviceAction): string => (
	(''+ (action?.action || '')).trim().toUpperCase()
);

