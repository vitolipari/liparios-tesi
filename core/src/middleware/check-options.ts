import {NextFunction, Request, Response} from "express";

export const checkOptionMiddleware = (request: Request, response: Response, nextAction: NextFunction) => {
	if (request.method === 'OPTIONS') {
		return response.sendStatus(204);
	}
	nextAction();
}
