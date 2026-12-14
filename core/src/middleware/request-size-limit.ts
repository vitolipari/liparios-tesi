import express, {NextFunction, Request, Response} from "express";

export const textRequestLimitMiddleware = (request: Request, response: Response, nextAction: NextFunction) => {
	if (request.is('multipart/form-data')) {
		return nextAction();
	}
	express.text()(request, response, nextAction);
}

export const jsonRequestLimitMiddleware = (request: Request, response: Response, nextAction: NextFunction) => {
	if (request.is('multipart/form-data')) {
		return nextAction();
	}
	express.json({limit: '10mb'})(request, response, nextAction);
	
}
