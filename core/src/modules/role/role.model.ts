import {PermissionType} from "../permission/permission.model";

export type RoleType = {
	name: string;
	description: string;
	permissions: PermissionType[];
}
