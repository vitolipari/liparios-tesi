import {NextFunction, Request, Response} from "express";
import {decryptBodyRequest, encryptResponse, getSessionByRequest} from "./secure.controller";
import {FREE_PATHS} from "../../index";
import {log, requireEnvironmentVariable} from "../../utils/utils";
import {getClientAddress} from "../../middleware/client-address";


// finestra di un'ora: un client legittimo negozia una volta per sessione
const HANDSHAKE_WINDOW_MS: number = 60 * 60 * 1000;
// letta alla chiamata e non al caricamento del modulo: in sviluppo dotenv
// popola l'ambiente dopo l'import dei moduli
const handshakeMaxPerWindow = (): number => Number(requireEnvironmentVariable('LIPARIOS_SECURECON_HANDSHAKES_PER_HOUR'));
const handshakesByAddress = new Map<string, {windowStart: number; count: number;}>();



/**
 * Finestra fissa per indirizzo: con pochi utenti domestici basta, senza
 * aggiungere dipendenze. L'indirizzo è quello garantito da client-address.
 */
export const handshakeRateLimitMiddleware = (request: Request, response: Response, nextAction: NextFunction) => {
	const address: string = getClientAddress(request.headers, request.socket.remoteAddress);
	const now: number = Date.now();
	const entry = handshakesByAddress.get(address);
	
	if (!entry || (now - entry.windowStart) >= HANDSHAKE_WINDOW_MS) {
		handshakesByAddress.set(address, {windowStart: now, count: 1});
		nextAction();
		return;
	}
	
	entry.count++;
	if (entry.count > handshakeMaxPerWindow()) {
		log('ATTENZIONE troppi handshake da ' + address);
		// response.status(429).json({error: 'troppe negoziazioni, riprovare più tardi'});
		// return;
	}
	nextAction();
};



// le finestre concluse vengono rimosse per non far crescere la mappa
setInterval(() => {
	const now: number = Date.now();
	handshakesByAddress.forEach((entry, address) => {
		if ((now - entry.windowStart) >= HANDSHAKE_WINDOW_MS) {
			handshakesByAddress.delete(address);
		}
	});
}, HANDSHAKE_WINDOW_MS).unref();



export const getSessionSecureConMiddleware = (request: Request, response: Response, nextAction: NextFunction) => {
	// request con sessione attiva
	if (!FREE_PATHS.includes(request.path)) {
		log('richiesta in-session ' + request.path);
		getSessionByRequest(request, response, nextAction);
	} else {
		// request libera
		log('richiesta free-session ' + request.path);
		nextAction();
	}
};

export const decryptRequestSecureConMiddleware = (request: Request, response: Response, nextAction: NextFunction) => {
	
	if (!FREE_PATHS.includes(request.path)) {
		log('decrypt request in-session ' + request.path);
		if (!!request.body && !!request.body.payload) {
			decryptBodyRequest(request, response, nextAction);
		} else {
			nextAction();
		}
	} else {
		nextAction();
	}
};


export const encryptResponseSecureConMiddleware = (request: Request, response: Response, nextAction: NextFunction) => {
	if (!FREE_PATHS.includes(request.path)) {
		log('encrypt response in-session ' + request.path);
		encryptResponse(request, response, nextAction)
	} else {
		nextAction();
	}
}
;
