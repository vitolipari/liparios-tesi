import {NextFunction, Request, Response} from "express";
import {retrieveAllRoles, updateUserRoles} from "./role.service";
import {RoleType} from "./role.model";
import {handleError} from "../permission/permission.controller";
import {log} from "../../utils/utils";

export const searchAllRolesRequest = (request: Request, response: Response, next: NextFunction) => {
	retrieveAllRoles()
		.then((roles: RoleType[]) => {
			response.send(roles);
		})
		.catch((e: any) => {
			log('errore in searchAllRolesRequest');
			log(e);
			next(e);
		})
}


// PUT /user/:id/roles: sostituisce i ruoli dell'utente con quelli spuntati nel drawer della PWA
export const editRoleUserRequest = (request: Request, response: Response, next: NextFunction) => {
	log('arrivo chiamata per cambio ruolo di un utente');
	log( request.body );
	/*
	{ roles: [{ name: ... }] }
	 */
	
	let roleNames: string[] =
		(Array.isArray(request.body?.roles) ? request.body.roles : [])
			.map((r: RoleType) => ''+ r.name)
	;
	
	updateUserRoles( parseInt(<string>request.params.id), roleNames )
		.then((writtenRoles: number) => {
			response.send({status: 'SUCCESS', data: writtenRoles, note: ''});
		})
		.catch((e: any) => {
			log('errore in editRoleUserRequest');
			log(e);
			handleError(e, response, next);
		})
	;
}

