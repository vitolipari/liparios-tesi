const PERMISSION_SQL_ROOT: string = './src/modules/role/sql';
const USER_SQL_ROOT: string = './src/modules/user/sql';

export const GET_ROLES: string = `${PERMISSION_SQL_ROOT}/get-all-roles.sql`;
export const GET_PERMISSION_BY_ROLE_SQL: string = `${USER_SQL_ROOT}/get-permission-by-role.sql`;
export const DELETE_USER_ROLES_SQL: string = `${PERMISSION_SQL_ROOT}/delete-user-roles.sql`;
export const INSERT_USER_ROLES_SQL: string = `${PERMISSION_SQL_ROOT}/insert-user-roles.sql`;
