import {Request, Response, NextFunction, RequestHandler} from 'express';
import x509 from 'js-x509-utils';
import {generateSession, getSessionById, registerSessionToken, SessionDataPackType} from "./secure.service";
import {uint8ArrayToBase64Url} from "./secure.utility";
import * as jwt from 'jsonwebtoken';
import {log, requireEnvironmentVariable} from "../../utils/utils";


// letta a ogni verifica: il valore arriva da liparios.env
const sessionTokenMaxAgeSeconds = (): number => (
	Number(requireEnvironmentVariable('LIPARIOS_SECURECON_TOKEN_MAX_AGE_SECONDS'))
);



export const sessionHandShake = (request: Request, response: Response, nextAction: NextFunction) => {

	x509.toJwk( request.body )
		
		.then((rawClientPublicKey: JsonWebKey) => generateSession( rawClientPublicKey ))
		
		.then((session: SessionDataPackType) => {
			
			let body = {
				payload: '',
				data: {
					sessionId: session.id,
					publicKey: session.jsonPublicKey,
					salt: uint8ArrayToBase64Url(session.salt)
				}
			};
			
			response.send(body);
			
		})
		
		
		.catch((e: any) => {
			log('errore in sessionHandShake');
			log(e);
			nextAction( e );
		})
	;
	
	

	
	
};










/**
 * Legge il token di autorizzazione
 * ne ricava la sessione
 *
 * @param request
 * @param response
 * @param nextAction
 */
export const getSessionByRequest = (request: Request, response: Response, nextAction: NextFunction) => {
	
	// log('controllo sessione nel middleware');
	// log(request.headers.session);
	
	
	try {
		
		
		if(!request.headers.session) {
			// la sessione non esiste
			// log('la sessione manca');
			nextAction('la sessione manca');
			return;
		}
		
		// estraggo dati della sessione
		const sessionClaims =
			JSON.parse(
				Buffer
					.from((request.headers.session as string).split('.')[1], 'base64')
					.toString('utf8')
			)
		;
		
		// cerco la sessione
		const session: SessionDataPackType | undefined = getSessionById(sessionClaims.sub);
		if( !!session ) {
			
			let sessionSecret: string =
				Buffer
					.from(session.secret)
					.toString('base64')
				+ '@'
				+ sessionClaims.iat
			;
			
			
			
			const claims = jwt.verify(
				request.headers.session as string,
				sessionSecret,
				{
					algorithms: ['HS256'],
					maxAge: sessionTokenMaxAgeSeconds(),   // età massima rispetto a iat
					clockTolerance: 30                      // tolleranza fra orologio del client e del server
				}
			) as jwt.JwtPayload;
			
			if (!claims.jti || !claims.exp) {
				log('token di sessione senza jti o exp');
				nextAction('token di sessione non valido');
				return;
			}
			
			if (!registerSessionToken(session, String(claims.jti), Number(claims.exp))) {
				log('token di sessione già usato per la sessione ' + session.id);
				nextAction('token di sessione già usato');
				return;
			}
			
			(request as any).session = session;
			
			// log('jwt verified');
			// log( claims );
			
			nextAction();
			
		}
		else {
			// la sessione non esiste
			log('la sessione '+ sessionClaims.sub +' non esiste');
			nextAction('la sessione '+ sessionClaims.sub +' non esiste');
		}
		
	}
	catch(e: any) {
		log('catch in getSessionByRequest '+ e);
		nextAction(e);
	}
	
	
	
	
	
};



export const decryptBodyRequest = (request: Request, response: Response, nextAction: NextFunction) => {
	try {
		
		// log('encrypted body');
		// log(request.body);
		
		
		let body: any = JSON.parse(JSON.stringify(request.body));
		
		let encryptedBody = body.payload.replace(/-/g, '+').replace(/_/g, '/');
		while (encryptedBody.length % 4) {
			encryptedBody += '=';
		}
		encryptedBody = Buffer.from(encryptedBody, 'base64');
		
		
		
		let iv = body.iv.replace(/-/g, '+').replace(/_/g, '/');
		while (iv.length % 4) {
			iv += '=';
		}
		iv = Buffer.from(iv, 'base64');
		
		
		
		//////////////////////////////////////////////////////////////////////////////
		
		crypto.subtle.decrypt(
			{
				name: 'AES-GCM',
				iv: iv
			},
			(request as any).session.key,
			encryptedBody
		)
		.then((clear: ArrayBuffer) => {
			try {
				
				// log('clear');
				// log(clear);
				
				const payload = JSON.parse(
					new TextDecoder().decode(
						new Uint8Array(clear)
					)
				);
				// log('payload');
				// log(payload);
				
				request.body = payload;
				
				nextAction();
			}
			catch (ee: any) {
				// l'errore di JSON.parse riporta un pezzo del body decifrato: nel log va solo il tipo
				log('errore in decryptBodyRequest: body decifrato non valido');
				log(ee?.name);
				nextAction(ee);
			}
		})
		.catch((e: any) => {
			log('errore in decryptBodyRequest: decifratura fallita');
			log(e?.name);
			nextAction(e);
		})
		
		
		
	} catch (e: any) {
		log('errore sincrono in decryptBodyRequest');
		log(e?.name);
		nextAction(e);
	}
}


export const encryptResponse = (request: Request, response: Response, nextAction: NextFunction) => {
	try {
		
		
		const originalJson = response.json.bind(response);
		
		response.json = ((body: any) => {
			
			const session = (request as any).session;
			
			if (!session?.key || body == null) {
				return originalJson(body);
			}
			
			const iv = crypto.getRandomValues(new Uint8Array(12));
			return (
				crypto.subtle.encrypt(
						{
							name: 'AES-GCM',
							iv
						},
						(request as any).session.key,
						new TextEncoder().encode(JSON.stringify(body))
					)
					.then((encrypted: ArrayBuffer) => {
						
						log('encrypt response di '+ request.path);
						// log( body );
						// log( Buffer.from(encrypted).toString('base64') );
						
						return originalJson({iv: Buffer.from(iv).toString('base64'), payload: Buffer.from(encrypted).toString('base64')});
						
						
					})
					.catch((e: any) => {
						log('errore in encryptResponse: cifratura del body');
						log(e);
						return Promise.reject(e);
					})
				
			)
			
			
			return response;
		}) as any;
		
		return nextAction();
		
		
		
	} catch (e: any) {
		log('errore sincrono in encryptResponse');
		log(e);
		nextAction(e);
	}
}
