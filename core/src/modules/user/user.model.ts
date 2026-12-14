import {RoleType} from "../role/role.model";
import {PermissionType} from "../permission/permission.model";

/**
 * Modello legato al database (entity)
 */
export type UserType = {
	id: number;
	username?: string;
	email: string;
	password: string;
};

/**
 * Modello legato al trasporto (DTO)
 */
export type ProfileType = {
	id: number;
	username?: string;
	email: string;
	mobile: string;
	picture: string;
	roles: string | string[];
	permissions: string | string[];
	authorizations: string | string[];
	photos?: string | string[];
	// roles: RoleType[];
	// permissions: PermissionType[];
	// authorizations: PermissionType[];
}

