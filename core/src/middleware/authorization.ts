import {NextFunction, Request, Response} from "express";
import {NOT_AUTHORIZED_PATHS} from "../index";
import {getUserByRequest} from "../modules/user/user.controller";
import {log} from "../utils/utils";

export const authRequestMiddleware = (request: Request, response: Response, nextAction: NextFunction) => {
	// request autorizzata
	log('controllo authorized request');
	log(request.path);
	log(NOT_AUTHORIZED_PATHS);
	log('da autorizzare? ' + (!NOT_AUTHORIZED_PATHS.includes(request.path)));
	if (!NOT_AUTHORIZED_PATHS.includes(request.path)) {
		log('richiesta necessaria autorizzazione ' + request.path);
		getUserByRequest(request, response, nextAction);
	} else {
		// request libera
		log('richiesta free-authorization ' + request.path);
		nextAction();
	}
}
