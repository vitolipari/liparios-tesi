import {loadQuery, operateTransactionToDb, readFromDbByFile} from "../../services/database";
import {DELETE_USER_ROLES_SQL, GET_PERMISSION_BY_ROLE_SQL, GET_ROLES, INSERT_USER_ROLES_SQL} from "./role.sql";
import {RoleType} from "./role.model";
import {PermissionType} from "../permission/permission.model";
import {log} from "../../utils/utils";

export const getAllRoles = (): Promise<RoleType[]> => (
	readFromDbByFile(GET_ROLES)
		.then((roles: {name: string; description: string;}[]) => {
			
			return (
				Promise.all( roles.map(role => readFromDbByFile(GET_PERMISSION_BY_ROLE_SQL, {role: role.name}) ) )
					.then((result: any[]) => (
						result
							.map((perm: PermissionType[], index: number) => {
								
								let roleDTO = {
									name: roles[index].name,
									description: roles[index].description,
									permissions: perm
								}
								
								return roleDTO;
							})
					
					))
					.catch((e: any) => {
						log('errore in getAllRoles: lettura di get-permission-by-role.sql');
						log(e);
						return Promise.reject(e);
					})
			)

		})
		.catch((e: any) => {
			log('errore in getAllRoles: lettura di get-all-roles.sql');
			log(e);
			return Promise.reject(e);
		})
)


// sostituisce in una transazione i ruoli dell'utente e restituisce quanti ne ha scritti; MASTER resta com'è
export const changeUserRoles = (userID: number, roleNames: string[]): Promise<number> => (
	
	Promise.all([
		loadQuery(DELETE_USER_ROLES_SQL),
		loadQuery(INSERT_USER_ROLES_SQL)
	])
		.then(([deleteSql, insertSql]: string[]) => operateTransactionToDb([
			{sql: deleteSql, params: {profile: userID}},
			{sql: insertSql, params: {profile: userID, roles: JSON.stringify(roleNames)}}
		]))
		// il secondo risultato è la INSERT su profiles_roles
		.then((results: any[]) => results[1].changes)
		.catch((e: any) => {
			log(`errore in changeUserRoles: transazione dei ruoli dell'utente ${ userID }`);
			log(e);
			return Promise.reject(e);
		})
);
