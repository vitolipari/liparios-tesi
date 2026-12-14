import {NextFunction, Request, Response} from "express";
import fs from 'fs';
import path from 'path';

export const webApp = (request: Request, response: Response, nextAction: NextFunction) => {
	
	// const appContent = process.env.LIPARIOS_CORE_PWA_PATH || "<p>TODO da sostituire con percorso non impostato</p>";
	const appContent = path.join(
		process.env.LIPARIOS_CORE_PWA_PATH!,
		'index.html'
	);
	
	response.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
	
	return response.sendFile(appContent, error => {
		if (error) {
			nextAction(error);
		}
	});
	
	// let appContent: string = '';
	// const testValue: string | undefined = process.env.TEST_LIPARIOS_CORE_REACHABLE_VARIABLE;
	// appContent = testValue || "";
	
	
}


