import {NextFunction, Request, Response} from "express";
import {log} from "../../utils/utils";

export const isServerUp = (request: Request, response: Response, nextAction: NextFunction) => {
	
	log('controller system is up');
	
	response.send({iat: (new Date()).getTime()})
}
