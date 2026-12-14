import {operateToDbByFile, readFromDbByFile} from "../../services/database";
// import crypto from 'crypto';
import {ProfileType} from "./user.model";
import sharp from 'sharp';
import moment from "moment";
import {randomUUID} from "node:crypto";
import * as jwt from 'jsonwebtoken';
import {
	CHECK_OTHER_USER_BY_EMAIL_MOBILE_ID_SQL,
	DELETE_ACCESS_TOKEN_SQL,
	DELETE_EXPIRED_ACCESS_TOKENS_SQL,
	GET_ACCESSTOKEN_BY_USER_ID_SQL,
	GET_ALL_USERS_SQL,
	GET_PERMISSIONS_PER_USER_ID_SQL,
	GET_USER_BY_ACCESS_TOKEN_SQL,
	GET_USER_BY_EMAIL_SQL,
	GET_USER_BY_ID_SQL,
	INSERT_NEW_ACCESS_TOKEN_SQL,
	INSERT_USER_SQL,
	SAVE_PUBLIC_DATA_USER_SQL,
	SAVE_USER_SQL,
	SET_ROLE_PER_USER_SQL, UPDATE_USER_PASSWORD_SQL
} from "./user.sql";
import {hashPassword, PasswordCheckType, verifyPassword} from "./user.password";
import {log, requireEnvironmentVariable} from "../../utils/utils";


export const getUserByToken = (accessToken: string) => {
	return (
		
		// controlla esistenza per email o per numero telefonico -------------------------------------------------------
		readFromDbByFile(GET_USER_BY_ACCESS_TOKEN_SQL, {token: accessToken.split('Bearer ').join('')})
			.then((users: any[]) => {
				if (!users || (users.length === 0)) {
					// nessun utente
					return Promise.reject('user by token NON esistente!!');
				} else {
					const user = users.reduce((final: any, current: any) => current, users[0]);
					log('dentro getUserByToken siamo nel middleware');
					// log('user');
					// log(user);
					return (
						prepareProfileByRawEntity(user)
							.then((profile: ProfileType) => ({profile: profile, accessToken: accessToken}))
							.catch((e: any) => {
								log('errore in getUserByToken');
								log(e);
								return Promise.reject(e);
							})
					)
				}
			})
			
			.catch((e: any) => {
				log('catch di getUser by token');
				log(e);
				// log(e.toString());
				
				
				log(e.code);
				log(e.message);
				log(e.stack);
				
				
				// log(e.split('\n')[0] || e);
				
				if (!!e.code) {
					return Promise.reject(e.code + ' - ' + e.message)
				} else {
					return Promise.reject(e)
				}
				
			})
	);
}


export const getUser = (profileData: { email: string; password: string }): Promise<any> => {
	
	return (
		
		// controlla esistenza per email o per numero telefonico -------------------------------------------------------
		readFromDbByFile(GET_USER_BY_EMAIL_SQL, {email: profileData.email})
			.then((users: any[]) => {
				if (!users || (users.length === 0)) {
					// nessun utente
					return Promise.reject('email NON esistente!!');
				} else {
					// email esiste, adesso controlliamo la password
					const user = users.reduce((final: any, current: any) => current, users[0]);
					return (
						verifyPassword(profileData.password, user.password)
							.then(({valid, needsRehash}: PasswordCheckType) => {
								if (!valid) {
									return Promise.reject('credenziali non valide');
								}
								// password ancora nel formato precedente: si converte ora che è nota in chiaro
								if (!needsRehash) {
									return user;
								}
								return (
									hashPassword(profileData.password)
										.then((passwordHash: string) => operateToDbByFile(UPDATE_USER_PASSWORD_SQL, {id: user.id, password: passwordHash}))
										.then(() => user)
										.catch((e: any) => {
											// la conversione fallita non deve impedire l'accesso
											log('errore in getUser: conversione della password');
											log(e?.name);
											return user;
										})
								);
							})
							.then((user: any) => {
								delete user.password;
								return (
									prepareProfileByRawEntity(user)
										.then((profile: ProfileType) => (
											readFromDbByFile(GET_ACCESSTOKEN_BY_USER_ID_SQL, {id: profile.id})
												.then((accessTokensResponse: { token: string }[]) => {

													if(
														!accessTokensResponse
														|| (accessTokensResponse.length === 0)
													) {
														// access token dell'utenza é stata eliminata
														return (
															createAccesToken( profile.id )
																.then((accessToken: string) => {
																	return ({
																		accessToken: accessToken,
																		profile: profile
																	});
																})
																.catch((e: any) => {
																	log('errore in getUser: creazione del token di accesso');
																	log(e);
																	return Promise.reject(e);
																})
														)
													}
													else {
														const accessToken: string =
															accessTokensResponse
																.reduce((final: { token: string }, current: {
																	token: string
																}) => current, {token: ''})
																.token
														;
														return Promise.resolve({profile: profile, accessToken: accessToken});
													}
													
												})
												.then((userResult: {profile: any; accessToken: string;}) => userResult)
												.catch((e: any) => {
													log('catch in readFromDbByFile | errore in getUser');
													log(e);
													return Promise.reject(e);
												})
										))
										.catch((e: any) => {
											log('errore in getUser: preparazione del profilo');
											log(e);
											return Promise.reject(e);
										})
								);
							})
					)
					
				}
			})
			
			.catch((e: any) => {
				log('catch di getUser');
				log(e);
				// log(e.toString());
				
				
				log(e.code);
				log(e.message);
				log(e.stack);
				
				
				// log(e.split('\n')[0] || e);
				
				if (!!e.code) {
					return Promise.reject(e.code + ' - ' + e.message)
				} else {
					return Promise.reject(e)
				}
				
			})
	);
	
}

export const prepareProfileByRawEntity = (rawProfile: ProfileType): Promise<ProfileType> => {
	
	try {
		let profile: ProfileType = rawProfile;
		// log('prepareProfileByRawEntity');
		// log(rawProfile);
		
		profile.roles = (profile.roles as string).split(',');
		profile.authorizations = (profile.authorizations as string).split(',');
		delete (rawProfile as any).password;
		
		
		return (
			// controllo permessi
			Promise.resolve()
				
				.then(() => {
					
					if (!profile.permissions) {
						return readFromDbByFile(GET_PERMISSIONS_PER_USER_ID_SQL, {user: profile.id})
							.then((permissions: any[]) => {
								profile.permissions = permissions.map((p: {
									name: string;
									description: string;
								}) => p.name);
								
								// correzione
								// if(typeof profile.permissions === 'string') {
								// 	profile.permissions = (profile.permissions as string).split(',');
								// }
								
								return;
							})
							.catch((e: any) => {
								log('errore in prepareProfileByRawEntity: lettura dei permessi');
								log(e);
								return Promise.reject(e);
							})
						
					} else {
						
						if( (typeof profile.permissions === 'string') ) {
							profile.permissions = profile.permissions.split(',');
						}
						
						return Promise.resolve();
					}
				})
				.then(() => {
					
					
					log('caricamento immagini di profilo');
					// trim
					delete (profile as any).password;
					
					// rimuove eventuale prefisso data:image/...
					const matches = profile.picture.match(/^data:(.+);base64,(.+)$/);
					
					const mimeType = matches ? matches[1] : 'image/png';
					const base64Data = matches ? matches[2] : profile.picture;
					
					// converte base64 -> buffer
					const inputBuffer = Buffer.from(base64Data, 'base64');
					
					return (
						// autoOrient raddrizza la foto con l'orientamento EXIF del telefono, che il resize altrimenti scarta
						sharp(inputBuffer)
							.autoOrient()
							.resize(256, 256, {
								fit: 'cover'
							})
							.toBuffer()
							.then((outputBuffer: Buffer<ArrayBufferLike>) => {
								const outputBase64 = outputBuffer.toString('base64');
								
								profile.picture = `data:${mimeType};base64,${outputBase64}`;
								
								
								return profile;
								
							})
							.catch((e: any) => {
								log('errore in prepareProfileByRawEntity: elaborazione dell\'immagine');
								log(e);
								return Promise.reject(e);
							})
					);
				})
				
				.catch((e: any) => {
					log('errore in prepareProfileByRawEntity: catena di permessi e immagine');
					log(e);
					return Promise.reject(e);
				})
		)
		
		
		
	} catch (e: any) {
		log('errore sincrono in prepareProfileByRawEntity');
		return Promise.reject(e);
	}
	
}

export const editUser = (id: number, profile: any): Promise<ProfileType> => {
	// controllo password
	if (profile.newPassword !== profile.confirmPassword) {
		// errore le password non coincidono
		return Promise.reject('errore le password non coincidono in editUser');
	}

	// L'id autorevole e quello della route, non quello ricevuto nel body.
	profile = {...profile, id};

	return (
		
		// controlla esistenza per id -------------------------------------------------------
		readFromDbByFile(GET_USER_BY_ID_SQL, {
			id: id
		})
			.then((users: any[]) => {
				if (!!users && (users.length > 0)) {
					
					if( !!profile.isInChangePassword ) {
						return (
							verifyPassword(profile.currentPassword, users[0].password)
								.then(({valid}: PasswordCheckType) => (valid ? users : []))
						);
					}
					else {
						return users;
					}
					
					
					
				} else {
					log(`user con id = ${id} inesistente`);
					return Promise.reject(`user con id = ${id}`);
				}
			})
		
		
			.then((users: any[]) => {
				if (!!users && (users.length > 0)) {
					return readFromDbByFile(CHECK_OTHER_USER_BY_EMAIL_MOBILE_ID_SQL, {...profile, mobile: profile.mobilenumber})
				} else {
					log(`password errata`);
					return Promise.reject(`password errata`);
				}
			})
			.then((checkProfileResult: any[]) => {
				if (checkProfileResult.length === 0) {
					
					if (!!profile.isInChangePassword) {
						return (
							hashPassword(profile.newPassword)
								.then((passwordHash: string) => {
									profile.password = passwordHash;
									profile.newPassword = passwordHash;
									return operateToDbByFile(SAVE_USER_SQL, profile);
								})
						);
					}
					else {
						return operateToDbByFile(SAVE_PUBLIC_DATA_USER_SQL, profile)
					}
					
				} else {
					log('email o telefono già usati da un altro utente');
					return Promise.reject('email o telefono già usati da un altro utente');
				}
			})
			.then((profileResult: any) => {

				if (profileResult.changes !== 1) {
					return Promise.reject(`profilo con id = ${id} non aggiornato`);
				}

				return readFromDbByFile(GET_USER_BY_ID_SQL, {id});
			})
			.then((users: ProfileType[]) => {
				if (!users || users.length !== 1) {
					return Promise.reject(`profilo aggiornato con id = ${id} non trovato`);
				}

				return prepareProfileByRawEntity(users[0]);
			})
			.catch((e: any) => {
				log('errore in editUser');
				log(e);
				return Promise.reject(e);
			})
	
	
	)
	//////////////////////////////////////////////////////////////////////////
	
}



export const getAllUsersInDB = (me: any): Promise<ProfileType[]> => {
	
	return (
		
		// controlla esistenza per email o per numero telefonico -------------------------------------------------------
		readFromDbByFile(GET_ALL_USERS_SQL)
			.then((users: (ProfileType & {password: string;})[]) => {
				log('result di get all users');
				let usersDTO: ProfileType[] = [];
				if( !!me ) {
					log(`io sono: ${ me.profile.id }`);
					usersDTO = users
						.filter((user: any) => user.id != me.profile.id )
						.map((user: any) => ({
							id: user.id,
							username: user.username,
							email: user.email,
							mobile: user.mobile,
							picture: user.picture,
							authorizations: user.authorizations.split(','),
							roles: user.roles.split(','),
							permissions: user.permissions.split(',')
						}))
					;
					usersDTO.forEach((user: any) => log({
						id: user.id,
						username: user.username,
						email: user.email,
						mobile: user.mobile,
						authorizations: user.authorizations,
						roles: user.roles,
						permissions: user.permissions
					}));
				}
				
				
				return usersDTO;
			})
			
			
			.catch((e: any) => {
				log('catch di getAllUsersInDB');
				log(e);
				// log(e.toString());
				
				
				log(e.code);
				log(e.message);
				log(e.stack);
				
				
				// log(e.split('\n')[0] || e);
				
				if (!!e.code) {
					return Promise.reject(e.code + ' - ' + e.message)
				} else {
					return Promise.reject(e)
				}
				
			})
	)
}


export const saveUser = (profile: any): Promise<any> => {
	
	
	// controllo password
	if (profile.password !== profile.confirmPassword) {
		// errore le password non coincidono
		return Promise.reject('errore le password non coincidono');
	}
	
	return (
		
		// controlla esistenza per email o per numero telefonico -------------------------------------------------------
		readFromDbByFile(GET_USER_BY_EMAIL_SQL, {
			email: profile.email,
			mobile: profile.mobilenumber.split(' ').join('').split('+').join('').split('.').join('').split('-').join('')
		})
			.then((users: any[]) => {
				if (!!users && users.length > 0) {
					// utente esistente
					return Promise.reject('email esistente!!');
				}
				return null;
			})
			
			
			// salvataggio profilo --------------------------------------------------------------------------------------
			// .then(() => {
			//
			// 	let profileDataPack: any = {
			// 		...profile,
			// 		username: profile.fullName,
			// 		mobile: profile.mobilenumber.split(' ').join('').split('+').join('').split('.').join('').split('-').join(''),
			// 		password: `{sha256}${crypto.createHash('sha256').update(profile.password, 'utf8').digest('hex')}`,
			// 		picture: profile.profilePicture,
			// 		authorizations: ''
			// 		// roles: [ role ]
			// 	};
			//
			// 	return operateToDbByFile(INSERT_USER_SQL, profileDataPack)
			// })
			.then(() => hashPassword(profile.password))
			.then((passwordHash: string) => {
				let profileDataPack: any = {
					...profile,
					username: profile.fullName,
					mobile: profile.mobilenumber.split(' ').join('').split('+').join('').split('.').join('').split('-').join(''),
					password: passwordHash,
					picture: profile.profilePicture,
					authorizations: ''
				};
				return operateToDbByFile(INSERT_USER_SQL, profileDataPack);
			})
			
			
			// controllo primo utente ----------------------------------------------------------------------------------
			.then((result: any) => (
				readFromDbByFile(GET_ALL_USERS_SQL)
					.then((users: any[]) => {

						let role: string = 'UNKNOWN';
						if (!!users && users.length > 1) {
							role = 'HOST';
						} else {
							role = 'MASTER';
						}
						
						
						return {...result, role: role};
						
					})
					.catch((e: any) => {
						log('errore in saveUser: lettura degli utenti per il ruolo');
						log(e);
						return Promise.reject(e);
					})
			))
			
			
			
			// salvataggio ruolo ---------------------------------------------------------------------------------------
			.then((result: any) => (
				operateToDbByFile(SET_ROLE_PER_USER_SQL, {
					roleName: result.role,
					user: result.lastInsertRowid
				})
					.then((roleProfileResult: any) => {
						
						log('result di set role');  //
						log(roleProfileResult);
						
						return result;
						
					})
					.catch((e: any) => {
						log('errore in saveUser: assegnazione del ruolo');
						log(e);
						return Promise.reject(e);
					})
			))
			
			
			// pacchetto profilo e accessToken ---------------------------------------------------------------------------------------
			.then((result: any) => (
				
				readFromDbByFile(GET_USER_BY_ID_SQL, {id: result.lastInsertRowid})
					.then((users: any[]) => {
						
						try {
							
							return (
								
								// profilo
								prepareProfileByRawEntity(users.reduce((final: string, current: string) => current, null))
									
									.then((profile: ProfileType) => {
										return (
											createAccesToken( profile.id )
												.then((accessToken: string) => {
													return ({
														accessToken: accessToken,
														user: profile
													});
												})
												.catch((e: any) => {
													log('errore in saveUser: creazione del token di accesso');
													log(e);
													return Promise.reject(e);
												})
										)
									})
									.catch((e: any) => {
										log('errore in saveUser: preparazione del profilo');
										log(e);
										return Promise.reject(e);
									})
							);
							
						} catch (ee: any) {
							log('errore sincrono in saveUser');
							log(ee);
							return Promise.reject(ee);
						}
						
					})
					.catch((e: any) => {
						log('errore in saveUser: lettura del profilo salvato');
						log(e);
						return Promise.reject(e);
					})
			
			))
			
			
			.catch((e: any) => {
				log('catch di saveUser');
				log(e);
				// log(e.toString());
				
				
				log(e.code);
				log(e.message);
				log(e.stack);
				
				
				// log(e.split('\n')[0] || e);
				
				if (!!e.code) {
					return Promise.reject(e.code + ' - ' + e.message)
				} else {
					return Promise.reject(e)
				}
				
			})
	)
}



export const createAccesToken = (userID: number | string): Promise<string> => {
	
	const ACCESS_TOKEN_DAYS: number = Number(requireEnvironmentVariable('LIPARIOS_ACCESS_TOKEN_DAYS'));   // es. 30
	
	// chiave
	const randomKey: string = randomUUID().valueOf();
	
	const now = Math.floor(Date.now() / 1000);
	const payload = {
		sub: userID,
		iat: now,
		exp: now + (ACCESS_TOKEN_DAYS * 24 * 60 * 60 * 1)
	}
	
	const jwtToken = jwt.sign(payload, randomKey, {
		algorithm: 'HS256'
	});
	
	return (
		operateToDbByFile(INSERT_NEW_ACCESS_TOKEN_SQL, {
			user: userID,
			token: jwtToken,
			exp: moment((new Date()).getTime()).add(ACCESS_TOKEN_DAYS, 'days').format('YYYYMMDD')
		})
			.then((newAccessTokenResult: any) => jwtToken)
			.catch((e: any) => {
				log('errore in createAccesToken');
				log(e);
				return Promise.reject(e);
			})
	);
	
}



/**
 * Revoca un token di accesso eliminandolo dal database (logout).
 */
export const deleteAccessToken = (accessToken: string): Promise<void> => (
	operateToDbByFile(DELETE_ACCESS_TOKEN_SQL, {token: accessToken.split('Bearer ').join('')})
		.then(() => undefined)
		.catch((e: any) => {
			log('errore in deleteAccessToken');
			log(e);
			return Promise.reject(e);
		})
);


/**
 * Elimina i token di accesso scaduti: non sono più accettati, ma senza pulizia
 * la tabella crescerebbe a ogni login.
 */
export const purgeExpiredAccessTokens = (): Promise<void> => (
	operateToDbByFile(DELETE_EXPIRED_ACCESS_TOKENS_SQL, {})
		.then(() => undefined)
		.catch((e: any) => {
			log('errore in purgeExpiredAccessTokens');
			log(e);
			return Promise.reject(e);
		})
);
