import Database from 'better-sqlite3';
import moment from "moment";
import fs, {existsSync} from "fs";
import path, {resolve, sep, isAbsolute} from "path";
import {QUERY_LOG_MAX_LEN} from "../constants";
import * as querystring from "node:querystring";
import dotenv from "dotenv";
import {isNumber, isString} from "../utils/string-utils";
import {log} from "../utils/utils";
// import {isNumberObject, isStringObject} from "node:util/types";


log('path attuale');
log(process.cwd());


if (!(process.env.LIPARIOS_DB)) {
	log(`Database file not found: ${process.env.LIPARIOS_DB}`);
}

log('path database');
log(process.env.LIPARIOS_DB);
// log(process.env);
// log('SQLite DB path:', dbPath);

const dbPath = path.resolve(process.env.LIPARIOS_DB!);
const db = new Database( process.env.LIPARIOS_DB );
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');



export const flatQueryString = (query: string): string => (
	query
		.trim()
		.split("\n\r").join(" ")
		.split("\n").join(" ")
		.split("\r").join(" ")
		.split("\t").join(" ")
		.split("    ").join(" ")
		.split("  ").join(" ")
);


export const loadQuery = (queryFilePath: string, options?: {log: boolean;}): Promise<any> => {
	return (
		new Promise((onFinish, onError) => {
			fs.readFile(resolve(queryFilePath), (err, sql) => {
				if (!!err) {
					log("errore alla presa del file");
					log(err);
					
					onError(err);
				} else {
					if(!!options?.log) {
						log('query dal file ' + queryFilePath);
					}
					onFinish(flatQueryString(sql.toString()))
				}
			})
		})
	)
}


export const readFromDb = (sql: string, params?: any, options?: {log: boolean;}): Promise<any> => {
	return (
		new Promise((onFinish, onError) => {
			try {
				if(!!options?.log) {
					log('parametri');
					log(params);
				}
				// log('full query');
				// log(sql);
				
				let fullSQL: string = sql;
				if(!!params) {
					Object.keys(params)
						.forEach((field: string) => {
							let paramField = params[field];
							if( isString(params[field]) ) {
								paramField = `'`+ paramField +`'`;
							}
							else {
								if (isNumber(params[field])) {
								
								} else {
									// attenzione qui
								}
							}
							if(!!options?.log) {
								log(`@${field} -> ${paramField}`);
							}
							fullSQL = fullSQL.replaceAll(`@${field}`, paramField);
						})
					;
				}
				
				if(!!options?.log) {
					log(fullSQL);
				}
				
				let rows: any[] = [];
				if(
					!params
					|| (typeof params === 'undefined')
					|| (params === undefined)
					|| params === null
				) {
					rows = db.prepare( sql ).all();
				}
				else {
					
					// log('parametri passati alkla query');
					// log(params);
					
					rows = db.prepare( sql ).all(params);
				}
				
				onFinish(rows)
			}
			catch (e: any) {
				log('errore in readFromDb');
				log(sql);
				log(params);
				log(e);
				onError(e);
			}
		})
	)
}

export const operateToDb = (sql: string, params?: any): Promise<any> => {
	
	log('full query');
	// log(sql);
	
	let fullSQL: string = sql;
	if(!!params) {
		Object.keys(params)
			.forEach((field: string) => {
				let paramField = params[field];
				if( isString(params[field]) ) {
					paramField = `'`+ paramField +`'`;
				}
				else {
					if (isNumber(params[field])) {
					
					} else {
						// attenzione qui
					}
				}
				log(`@${field} -> ${paramField}`);
				fullSQL = fullSQL.replaceAll(`@${field}`, paramField);
			})
		;
	}
	log(fullSQL);
	
	
	return (
		new Promise((onFinish, onError) => {
			try {
				let result: any = db.prepare( sql ).run( params );
				onFinish(result)
			}
			catch (e: any) {
				log('catch del try di operatoToDB');
				log(e);
				onError(e);
			}
		})
	)
}

export const executeScriptToDb = (sql: string): Promise<void> => (
	new Promise((onFinish, onError) => {
		try {
			db.exec(sql);
			onFinish();
		}
		catch (error) {
			log('errore in executeScriptToDb');
			log(error);
			onError(error);
		}
	})
)

export type DatabaseOperation = {
	sql: string;
	params?: any;
};

/**
 * Esegue un gruppo di scritture SQLite in modo atomico.
 *
 * La persistenza dei dispositivi coinvolge dispositivo logico, hardware,
 * binding e canali: senza una transazione un errore intermedio lascerebbe un
 * aggregato incompleto.
 */
export const operateTransactionToDb = (operations: DatabaseOperation[]): Promise<any[]> => (
	new Promise((onFinish, onError) => {
		try {
			const execute = db.transaction((items: DatabaseOperation[]) => (
				items.map(({sql, params}) => (
					params === undefined
						? db.prepare(sql).run()
						: db.prepare(sql).run(params)
				))
			));

			operations
				.forEach(({sql, params}) => {
					if(sql.indexOf('storical_device_data') === -1) {
						log('operazione transazionale sul DB');
						log(sql, params);
					}
				})
			;
			onFinish(execute(operations));
		}
		catch (error) {
			log('errore in operateTransactionToDb');
			log(error);
			onError(error);
		}
	})
)


export const readFromDbByFile = (queryFilePath: string, params?: any, options?: {log: boolean;}): Promise<any> => {
	return (
		loadQuery( queryFilePath )
			.then((query: string) => readFromDb( query, params, options ))
			.catch((e: any) => Promise.reject(e))
	)
}

export const operateToDbByFile = (queryFilePath: string, params?: any): Promise<any> => {
	return (
		loadQuery( queryFilePath )
			.then((query: string) => operateToDb( query, params ))
			.catch((e: any) => Promise.reject(e))
	)
}


export const logQuery = (): Promise<void> => (
	new Promise((onFinish, onError) => onFinish())
)
