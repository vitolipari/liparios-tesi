import fs from "fs";
import path from "node:path";
import {Request, Response, NextFunction, RequestHandler} from 'express';
import {log} from "../../utils/utils";


/*
export const getAngularStaticFile = (request: any, response: any, next: any) => {
	try {
		// log('getAngularStaticFile');
		let requestPath: string = request.path.replace('angular', '');
		const projectName: string = requestPath.split('/').filter(((path: string) => !!path))[0];
		const fileName: string = requestPath.split('/').filter(((path: string) => !!path)).reduce( getLastElementOr, '' );
		const webFE_projectBasePath: string = __dirname +'/../../../../web/';
		// log('file di angular '+ `${ projectName }/dist/${ projectName }/${ fileName }`);
		response.sendFile(path.resolve( webFE_projectBasePath +`${ projectName }/dist/${ projectName }/${ fileName }`))
	}
	catch (e: any) {
		// TODO deve ritornare la web page di errore
		log('try-catch web');
		log(e);
		log(e.valueOf());
		log(e.toString());
		return response.status(500).send({status: STATUS_FAILED, error: {reason: e, message: e.toString(), cause: e.valueOf()}});
	}
}


export const getStaticFile = (request: any, response: any, next: any) => {
	try {
		return response.sendFile(path.resolve( '.'+ request.path ));
	}
	catch (e: any) {
		// TODO deve ritornare la web page di errore
		log('try-catch web');
		log(e);
		log(e.valueOf());
		log(e.toString());
		return response.status(500).send({status: STATUS_FAILED, error: {reason: e, message: e.toString(), cause: e.valueOf()}});
	}
}


export const getImageRequest = (request: any, response: any, next: any) => {
	try {
		// log('cerco immagine '+ request.path);
		let imageFilePath: string = '.'+ request.path;
		if(
			( request.path.indexOf('/imgs/') === 0 )
			|| ( request.path.indexOf('/assets/images/') === 0 )
			|| ( request.path.indexOf('/images/') === 0 )
		) {
			const fileName: string = request.path.split('/').reduce(getLastElementOr, '');
			if( !fileName ) {
				next(`Image file name is invalid [${ fileName }]`);
			}
			else {
				imageFilePath = `./static/images/${ fileName }`;
				// log('prendo il file '+ path.resolve( imageFilePath ));
				return response.sendFile(path.resolve( imageFilePath ));
			}
		}
		else {
			next('Image file name not exists');
		}
		
	}
	catch (e: any) {
		// TODO deve ritornare la web page di errore
		log('try-catch web');
		log(e);
		log(e.valueOf());
		log(e.toString());
		return response.status(500).send({status: STATUS_FAILED, error: {reason: e, message: e.toString(), cause: e.valueOf()}});
	}
}


export const getCompanyLogoRequest = (request: any, response: any, next: any) => {
	try {
		response.redirect( request.platform.logo_url );
	}
	catch (e: any) {
		// TODO deve ritornare la web page di errore
		log('try-catch web');
		log(e);
		log(e.valueOf());
		log(e.toString());
		return response.status(500).send({status: STATUS_FAILED, error: {reason: e, message: e.toString(), cause: e.valueOf()}});
	}
}


export const getCompanyLogoByIdRequest = (request: any, response: any, next: any) => {
	try {
	
	}
	catch (e: any) {
		// TODO deve ritornare la web page di errore
		log('try-catch web');
		log(e);
		log(e.valueOf());
		log(e.toString());
		return response.status(500).send({status: STATUS_FAILED, error: {reason: e, message: e.toString(), cause: e.valueOf()}});
	}
}


export const extractLanguagePackFromRequest = (request: any): Promise<{code: string; data: any}> => {
	
	
	// const DEFAULT_LANGUAGE_CODE: string = 'en-US';
	let langPackFile: string = DEFAULT_LANGUAGE_CODE;
	
	try {
		
		langPackFile =
			request.headers['accept-language']
				.split(',')
				.reverse()
				.reduce(getLastElementOr, DEFAULT_LANGUAGE_CODE)
		;
		
	} catch (e: any) {
		// puo succedere se fai test con postman
		// puo succedere se la lingua richiesta non e presente
		
	}
	
	if (!!request.headers && !!request.headers.cookie) {
		langPackFile =
			request.headers.cookie
				.split(";")
				.map((cookie: string) => {
					if (cookie.split("=")[0].trim() === "lang") {
						return cookie.split("=")[1];
					}
					return null;
				})
				.filter((cookie: string) => !!cookie)
				.reduce((final: string, current: string) => current, DEFAULT_LANGUAGE_CODE)
		;
	}
	
	
	let languageCode: string = langPackFile || DEFAULT_LANGUAGE_CODE;
	
	
	return (
		new Promise((onEnd, onError) => {
			
			new Promise((onSuccess, onFail) => {
				fs.readFile('./static/i18n/' + languageCode + '/index.json', (err, languagePack) => {
					
					if (!!err) {
						
						
						log('errore alla presa del file per la lingua '+ languageCode);
						log( err );
						log( err.toString() );
						log( err.valueOf() );
						
						// controllo prima parte lingua principale
						// es.: en-CH
						
						let mainLanguageCode: string = languageCode.split('-')[0];
						fs.readdir('./static/i18n/', (err, files) => {
							
							if (!!err) {
								
								// assenza totale della lingua cercata es.: hindy
								onFail('missing main language '+ languageCode);
							}
							else {
								
								let alternativaLanguageCode =
									files
										.filter( (file: string) => {
											let mainLanguageCodeInSystem: string = file.split('-')[0];
											return ( mainLanguageCode === mainLanguageCodeInSystem );
										})
										.reverse()
										.reduce( getLastElementOr, null )
								;
								
								fs.readFile(`./static/i18n/${ alternativaLanguageCode }/index.json`, (err1, languagePack) => {
									if (!!err1) {
										log('errore alla presa del file per la lingua alternativa '+ alternativaLanguageCode);
										log( err1 );
										log( err1.toString() );
										log( err1.valueOf() );
										onFail(err1);
									} else {
										languageCode = alternativaLanguageCode;
										onSuccess(languagePack);
									}
								})
								
							}
							
						});
						
					} else {
						onSuccess(languagePack);
					}
					
				})
			})
				.then((languagePack: any) => {
					onEnd({
						code: languageCode,
						data: JSON.parse(languagePack.toString())
					});
				})
				.catch((e: any) => {
					
					fs.readFile(`./static/i18n/${ DEFAULT_LANGUAGE_CODE }/index.json`, (err2, languagePack) => {
						if (!!err2) {
							log('errore alla presa del file per la lingua di default '+ DEFAULT_LANGUAGE_CODE);
							log( e );
							log( e.toString() );
							log( e.valueOf() );
							log( err2 );
							log( err2.toString() );
							log( err2.valueOf() );
							onError({status: STATUS_FAILED, err: err2});
						} else {
							onEnd({
								code: DEFAULT_LANGUAGE_CODE,
								data: JSON.parse(languagePack.toString())
							});
						}
					})
				})
			
		})
	)
	
}


export const sendMultiDataHTML = (filePath: string, data?: any, langJsonString?: string): Promise<string> => {
	
	// log("sendMultiDataHTML");
	// log( data );
	
	return (
		
		new Promise((success, fail) => {
			
			try {
				
				fs.readFile(filePath, (err, html) => {
					
					if(!!err) {
						log("errore alla presa del file "+ filePath);
						log( err );
						fail( err );
					}
					else {
						
						let processedHTML = html.toString().replace(/(\{\{){1}(\s)*([a-zA-Z_\-]+)([a-zA-Z_\-0-9]*)(\s)*(\}\}){1}/g, "{{$3$4}}" );
						
						// language-pack & variables ---------------------------------------------------------------
						if(!!data) {
							Object.keys( data )
								.map( key => {
									while ( processedHTML.indexOf( "{{"+ key + "}}" ) !== -1 ) {
										
										// log('processing html');
										// log(key);
										// log(data[key]);
										
										processedHTML = processedHTML.replace( "{{"+ key + "}}", data[ key ] )
									}
								})
							;
						}
						
						if(!!langJsonString && (typeof langJsonString === 'string')) {
							processedHTML = processedHTML.replace('__languagePack__', langJsonString);
						}
						
						// log('process page done');
						
						log('invio questo html '+ filePath);
						// log( data )
						
						success( processedHTML );
						
					}
					
					
				})
				
			}
			catch (e: any) {
				log("catch");
				fail( e );
			}
			
			
		})
	
	
	
	);
}


export const webPipeLine = (request: any, response: any, next: any, webPageHtmlFilePath: string, toReturnPacketData: any = {}) => {
	try {
		
		// start -------------------------------------------------------------------------------------------------------
		Promise.resolve()
			
			
			// profile ------------------------------------------------------------------------------------------------------
			.then( () => {
				toReturnPacketData.profile = request.platform;   // la piattaforma
				toReturnPacketData.forAction = request.forAction;  // la azione richiesta
			})
			
			
			// language ----------------------------------------------------------------------------------------------------
			.then( () => extractLanguagePackFromRequest(request) )
			
			
			// html --------------------------------------------------------------------------------------------------------
			.then( (packet: {code: string; data: any}) => {
				toReturnPacketData.language = packet.code;
				toReturnPacketData.languagePack = packet.data;
				// return processPortalHtml(webPageHtmlFilePath, toReturnPacketData);
				return (
					sendMultiDataHTML(
						webPageHtmlFilePath,
						{},
						JSON.stringify(packet.data)
					)
						.then(html => ({
							content: html
						}))
						.catch((e: any) => Promise.reject(e))
				)
			})
			
			
			// end ---------------------------------------------------------------------------------------------------------
			.then( (data: {content: string}) => {
				log('webPortalPipeLine | finish');
				return response.send(data.content);
			})
			
			
			// error -------------------------------------------------------------------------------------------------------
			.catch((e: any) => {
				log('catch web');
				log(e);
				log(e.valueOf());
				log(e.toString());
				return response.status(500).send({status: STATUS_FAILED, error: {reason: e, message: e.toString(), cause: e.valueOf()}});
			})
		
	}
	catch (e: any) {
		// TODO deve ritornare la web page di errore
		log('try-catch web');
		log(e);
		log(e.valueOf());
		log(e.toString());
		return response.status(500).send({status: STATUS_FAILED, error: {reason: e, message: e.toString(), cause: e.valueOf()}});
	}
}


*/

export const universalErrorHandler = (err: any, request: any, response: any, nextAction: any) => {
	
	log('errore universale');
	log( err );
	response.status(500).send(err);
	// nextAction();
	
	
};



export const notFound = (req: Request, res: Response, next: NextFunction) => {
	res.status(404).json({
		error: 'Not Found',
		path: req.originalUrl
	});
}


