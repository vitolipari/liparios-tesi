import {readFromDbByFile} from "../../services/database";
import {
	SEARCH_STORICAL_DATA_BY_DEVICE,
	SEARCH_STORICAL_MEASURE_AVERAGE_BY_DEVICE,
	SEARCH_STORICAL_MEASURE_BY_DEVICE
} from "./storical.sql";
import moment from "moment";
import {SHELLY_RELAY_CURTAIN_TYPES} from "../device/device.mapper";
import {log} from "../../utils/utils";


// fasce di tempo in cui si divide il range di un grafico: una media per fascia e per canale
const STORICAL_MEASURE_POINTS: number = 360;


export const getDeviceStoricalDataRequest = ( searchParams: {
	device: number;
	pagesize: number;
	pagenumber: number;
	from: string | number | Date;
	to: string | number | Date;
	measures?: number;
	range?: string;
	points?: number;
	relayCurtainTypes?: any;
} ): Promise<any[]> => {

	searchParams.from = moment(searchParams.from, 'YYYY-MM-DD').unix() * 1000;
	searchParams.to = moment(searchParams.to, 'YYYY-MM-DD').endOf('day').unix() * 1000;
	searchParams.relayCurtainTypes = JSON.stringify(SHELLY_RELAY_CURTAIN_TYPES);

	// con un range ('24h', '7d', '30d', '1y': numero e unità di moment; 'inf' tutto lo storico) le misure sono le
	// medie di STORICAL_MEASURE_POINTS fasce di tempo, dall'inizio del range a ora
	let measureQuery: string = SEARCH_STORICAL_MEASURE_BY_DEVICE;
	if( !!searchParams.range ) {
		searchParams.from = 0;
		if( searchParams.range !== 'inf' ) {
			searchParams.from = moment().subtract(parseInt(searchParams.range), searchParams.range.slice(-1) as moment.unitOfTime.DurationConstructor).valueOf();
		}
		searchParams.to = moment().valueOf();
		searchParams.points = STORICAL_MEASURE_POINTS;
		measureQuery = SEARCH_STORICAL_MEASURE_AVERAGE_BY_DEVICE;
	}

	return (
		// measures=1 legge solo le misure, measures=0 solo gli eventi
		Promise.all([
				(searchParams.measures === 1) ? [] : readFromDbByFile(SEARCH_STORICAL_DATA_BY_DEVICE, searchParams, {log: true}),
				(searchParams.measures === 0) ? [] : readFromDbByFile(measureQuery, searchParams, {log: true})
			])
			.then(([events, measures]: [any[], any[]]) => ([...events, ...measures]))
			.catch((e: any) => {
				log('errore in getDeviceStoricalDataRequest: lettura di eventi e misure');
				log(e);
				return Promise.reject(e);
			})
	);
};

