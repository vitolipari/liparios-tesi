import {NextFunction, Request, Response} from "express";
import {FREE_PATHS, NOT_AUTHORIZED_PATHS} from "../index";
import {getClientAddress, isLocalAddress} from "./client-address";
import {hasPermission} from "./permission";
import {log} from "../utils/utils";

export const externalAccessMiddleware = (request: Request, response: Response, nextAction: NextFunction) => {
	
	if(
		[
			...NOT_AUTHORIZED_PATHS,
			...FREE_PATHS
		].includes(request.path)
	) {
		nextAction();
	}
	else {
		
		// Solo X-Real-IP o l'ultimo elemento di X-Forwarded-For scritti dal Nginx
		// locale: il primo elemento di X-Forwarded-For lo sceglie il client.
		const ip: string = getClientAddress(request.headers, request.socket.remoteAddress);
		const isLocal: boolean = isLocalAddress(ip);
		
		
		
		if (!isLocal) {
			log(`request NON locale ${ ip }`);
			if (!(request as any).user?.profile) {
				return response.status(401).json({error: 'utente non autenticato'});
			}
			if (!hasPermission(request, ['REMOTE_ACCESS'])) {
				return response.status(401).json({error: 'accesso da remoto non consentito'});
			}
		}
		
		nextAction();
	}

}
