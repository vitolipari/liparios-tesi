import {changeUserRoles, getAllRoles} from "./role.repository";
import {RoleType} from "./role.model";
import {log} from "../../utils/utils";


export const retrieveAllRoles = (): Promise<RoleType[]> => getAllRoles();

// sostituisce i ruoli dell'utente con quelli scelti nella PWA: devono essere nel catalogo e MASTER non si assegna
export const updateUserRoles = (userID: number, roleNames: string[]): Promise<number> => (
	
	getAllRoles()
		.then((catalog: RoleType[]) => {
			
			let catalogNames: string[] =
				catalog
					.map((role: RoleType) => role.name)
			;
			
			let unknownRoles: string[] =
				roleNames
					.filter((roleName: string) => !catalogNames.includes(roleName))
			;
			
			if( roleNames.includes('MASTER') ) {
				return Promise.reject(new Error('Ruoli non validi: il ruolo MASTER non si assegna'));
			}
			
			if( unknownRoles.length > 0 ) {
				return Promise.reject(new Error(`Ruoli non validi, assenti dal catalogo: ${ unknownRoles.join(',') }`));
			}
			
			return changeUserRoles(userID, roleNames);
		})
		.then((writtenRoles: number) => writtenRoles)
		.catch((e: any) => {
			log(`errore in updateUserRoles: ruoli dell'utente ${ userID }`);
			log(e);
			return Promise.reject(e);
		})
);

