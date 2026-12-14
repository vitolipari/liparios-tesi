import {NextFunction, Request, Response} from "express";
import {deleteAccessToken, editUser, getAllUsersInDB, getUser, getUserByToken, saveUser} from "./user.service";
import {ProfileType} from "./user.model";
import {log} from "../../utils/utils";



export const getUserByRequest = (request: Request, response: Response, nextAction: NextFunction) => {
	try {
		
		
		// TODO i dati utenti devono stare in RAM come avviene per le sessioni
		
		getUserByToken( request.headers.authorization || '' )
			.then((result: any) => {
				
				log('\n\n\nquesto e l utente che ha fatto la request '+ request.path);
				log({id: result.profile.id, email: result.profile.email, username: result.profile.username});
				// log(result);
				
				(request as any).user = result;

				nextAction();
				// response.send(result)
			})
			.catch((e: any) => {
				
				log('errore in getUserByRequest: utente dal token');
				log(e);
				response.status(400).send(e);
			})
		
	}
	catch(e: any) {
		log('errore sincrono in getUserByRequest');
		log(e);
		nextAction(e);
	}
}

export const signin = (request: Request, response: Response, nextAction: NextFunction) => {
	
	log('controller signin');

	getUser( request.body )
		.then((result: any) => {
			
			response.send(result)
		})
		.catch((e: any) => {
			
			log('errore in signin');
			log(e);
			response.status(400).send(e);
		})
	;
	
}

export const editProfile = (request: Request, response: Response, nextAction: NextFunction) => {
	
	const profileId = Number(request.params.id);
	
	if (!Number.isInteger(profileId)) {
		return response.status(400).send({
			error: 'Invalid profile id'
		});
	}
	
	editUser( profileId, request.body )
		.then((result: any) => {

			response.json(result)
		})
		.catch((e: any) => {
			
			log('errore in editProfile');
			log(e);
			response.status(400).send(e);
		})
}

/**
 *
 * @param request
 * @param response
 * @param nextAction
 */
export const signup = (request: Request, response: Response, nextAction: NextFunction) => {
	
	log('controller signup');

	// registrazione utente
	saveUser( request.body )
		.then((result: any) => {
			
			response.send(result)
		})
		.catch((e: any) => {
			
			log('errore in signup');
			log(e);
			response.status(400).send(e);
		})
	
	
}


export const getProfileByAccessToken = (request: Request, response: Response, nextAction: NextFunction) => {
	
	
	log('controller getProfileByAccessToken');

	response.json( (request as any).user );
	
	
	
}

export const getAllUsers = (request: Request, response: Response, nextAction: NextFunction) => {
	
	
	log('controller getAllUsers');

	getAllUsersInDB( (request as any).user )
		.then((result: ProfileType[]) => {
			
			response.send(result)
		})
		.catch((e: any) => {
			
			log('errore in getAllUsers');
			log(e);
			response.status(400).send(e);
		})
	
	
	
	
}



/**
 * Logout: revoca sul server il token di accesso usato dalla richiesta.
 */
export const signout = (request: Request, response: Response, nextAction: NextFunction) => {
	deleteAccessToken(request.headers.authorization || '')
		.then(() => response.status(204).send())
		.catch((e: any) => {
			log('errore in signout');
			log(e);
			response.status(500).send('errore in signout');
		});
};
