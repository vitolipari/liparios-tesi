import {Request, Response} from "express";
import {calculateSunTimes, dateInTimeZone, readHousePosition} from "./sun.service";
import {log} from "../../utils/utils";

/**
 * Alba e tramonto di un giorno della casa: GET /sun?date=AAAA-MM-GG (senza data: oggi nel fuso della casa)
 * @param request
 * @param response
 */
export const sunTimesRequest = (request: Request, response: Response): any => {
	log('controller per GET sunTimesRequest');

	const position = readHousePosition();

	if (position === null) {
		// coordinate assenti in liparios.env: dato assente, non un errore
		response.send({status: 'SUCCESS', data: null, note: 'coordinate della casa non configurate'});
		return;
	}

	const date = <string>request.query.date || dateInTimeZone(new Date(), position.timeZone);
	const sunTimes = calculateSunTimes(date, position);

	if (sunTimes === null) {
		log('sunTimesRequest: data non valida nella richiesta');
		response.status(400).send({status: 'ERROR', data: null, note: 'data non valida: usare AAAA-MM-GG'});
		return;
	}

	response.send({status: 'SUCCESS', data: sunTimes, note: ''});
};
