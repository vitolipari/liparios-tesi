/**
 * Percorsi dei file SQL del modulo utenti.
 *
 * I percorsi restano relativi alla working directory del processo: il deploy
 * copia i file SQL del Core conservando la struttura `src/...` usata qui, e
 * l'installer verifica la presenza della query di autenticazione prima di
 * avviare il servizio. Non vanno quindi risolti rispetto al bundle.
 */

const USER_SQL_ROOT: string = './src/modules/user/sql';

export const CHECK_OTHER_USER_BY_EMAIL_MOBILE_ID_SQL: string =
	`${USER_SQL_ROOT}/check-other-user-by-email-mobile-id.sql`;

export const CHECK_USER_BY_EMAIL_AND_MOBILE_SQL: string =
	`${USER_SQL_ROOT}/check-user-by-email-and-mobile.sql`;

export const GET_ACCESSTOKEN_BY_USER_ID_SQL: string =
	`${USER_SQL_ROOT}/get-accesstoken-by-user-id.sql`;

export const GET_ALL_USERS_SQL: string =
	`${USER_SQL_ROOT}/get-all-users.sql`;

export const GET_PERMISSION_BY_ROLES_SQL: string =
	`${USER_SQL_ROOT}/get-permission-by-roles.sql`;

export const GET_PERMISSIONS_PER_USER_ID_SQL: string =
	`${USER_SQL_ROOT}/get-permissions-per-user-id.sql`;

export const GET_PERMISSIONS_PER_USER_SQL: string =
	`${USER_SQL_ROOT}/get-permissions-per-user.sql`;

export const GET_USER_BY_ACCESS_TOKEN_SQL: string =
	`${USER_SQL_ROOT}/get-user-by-access-token.sql`;

export const GET_USER_BY_EMAIL_SQL: string =
	`${USER_SQL_ROOT}/get-user-by-email.sql`;

export const GET_USER_BY_ID_AND_PASSWORD_SQL: string =
	`${USER_SQL_ROOT}/get-user-by-id-and-password.sql`;

export const GET_USER_BY_ID_SQL: string =
	`${USER_SQL_ROOT}/get-user-by-id.sql`;

export const INSERT_NEW_ACCESS_TOKEN_SQL: string =
	`${USER_SQL_ROOT}/insert-new-access-token.sql`;

export const INSERT_USER_SQL: string =
	`${USER_SQL_ROOT}/insert-user.sql`;

export const SAVE_PUBLIC_DATA_USER_SQL: string =
	`${USER_SQL_ROOT}/save-public-data-user.sql`;

export const SAVE_USER_SQL: string =
	`${USER_SQL_ROOT}/save-user.sql`;

export const SET_ROLE_PER_USER_SQL: string =
	`${USER_SQL_ROOT}/set-role-per-user.sql`;

export const UPDATE_USER_PASSWORD_SQL: string =
	`${USER_SQL_ROOT}/update-user-password.sql`;

export const DELETE_ACCESS_TOKEN_SQL: string =
	`${USER_SQL_ROOT}/delete-access-token.sql`;

export const DELETE_EXPIRED_ACCESS_TOKENS_SQL: string =
	`${USER_SQL_ROOT}/delete-expired-access-tokens.sql`;
