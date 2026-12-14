import path from 'path';
import dotenv from "dotenv";
import {getLastElementOr, log} from "./utils/utils";

// config ============================================================================================================================
// la configurazione resta prima degli altri import: alcuni moduli leggono process.env appena vengono caricati
// (per esempio services/database.ts con LIPARIOS_DB), e con module commonjs gli import si eseguono nell'ordine del file

dotenv.config({path: './.env'});
if (process.env.DEBUG === "1") {
	log('################## DEV ##################');
	dotenv.config({path: './.env.dev'});
} else {
	
	if (process.env.DEBUG === "2") {
		log('################## DEV LOCAL ##################');
		dotenv.config({path: './.env.dev.local'});
	}
}

// securecon module
dotenv.config({path: './.env.securecon'});


const envFile = process.env.LIPARIOS_ENV_FILE || path.resolve(process.cwd(), 'liparios.env');

dotenv.config({
	path: envFile,
	override: true
});




// viene salvata una variabile d'ambiente dall'installer
// const envPath = path.resolve(process.cwd(), 'liparios.env');
// dotenv.config({
// 	path: envPath,
// 	override: true
// });




export const FREE_PATHS: string[] =
	process.env.FREE_PATHS
		?.split(',')
		.map(path => path.trim())
		.filter(Boolean)
	?? [];


export const NOT_AUTHORIZED_PATHS: string[] =
	process.env.NOT_AUTHORIZED_PATHS
		?.split(',')
		.map(path => path.trim())
		.filter(Boolean)
	?? [];


import express, {NextFunction, Request, Response} from 'express';
import cors from 'cors';
import * as http from "http";
// import * as https from "https";

import {notFound, universalErrorHandler} from "./controllers/web";

import { sessionHandShake } from './modules/secure/secure.controller';
import {
	decryptRequestSecureConMiddleware,
	encryptResponseSecureConMiddleware,
	getSessionSecureConMiddleware, handshakeRateLimitMiddleware
} from "./modules/secure/secure.middleware";
import {
	editProfile,
	getAllUsers,
	getProfileByAccessToken,
	signin,
	signout,
	signup
} from "./modules/user/user.controller";
import {uploadProfileImage} from "./services/uploadProfileImage";
import {isServerUp} from "./modules/system";
import {
	authRequestMiddleware,
	checkOptionMiddleware,
	externalAccessMiddleware,
	jsonRequestLimitMiddleware,
	logRequestMiddleware,
	textRequestLimitMiddleware
} from "./middleware";
import fs from "fs";
import {webApp} from "./modules/webApp";
import {
	getDeviceIntegrations,
	getDevices,
	getDeviceRequest,
	getCatalog,
	getTaxonomy,
	getMatterCommissionJob,
	getMatterBridge,
	postMatterBridgePairing,
	deleteMatterBridgeFabric,
	initializeDeviceModule,
	netScan,
	postDeviceDiscovery,
	refreshMacIpRequest,
	postMatterCommission,
	addNewDevice,
	retrieveDeviceStatusRequest,
	retrieveDeviceConfigAndStatusRequest,
	retrieveDeviceConfigRequest, netScanUnknownDevices,
	deviceActionRequest,
	deleteDevicesRequest,
	editDeviceRequest,
	retrieveDeviceTimersRequest,
	retrieveDeviceScenariosRequest, retrieveDeviceGroupsRequest, retrieveDeviceRoomsRequest,
    deviceStoricalDataRequest
} from './modules/device';
import {createRoomRequest, deleteRoomRequest, deleteRoomsRequest, editRoomRequest,
	roomDeviceChannelRequest, roomRequest, roomsRequest} from "./modules/room/room.controller";
import {createGroupRequest, deleteGroupRequest, deleteGroupsRequest, editGroupRequest, groupRequest, groupsRequest} from "./modules/group/group.controller";
import {requirePermission} from "./middleware/permission";
import {
	acquireDelegationRequest,
	confirmGrantRequestRequest,
	createDelegationRequest,
	createGrantRequestRequest,
	searchGrantRequestsRequest,
	searchPermissionsRequest
} from "./modules/permission/permission.controller";
import {purgeExpiredAccessTokens} from "./modules/user/user.service";
import {
	createTimerRequest,
	deleteTimerRequest,
	deleteTimersRequest,
	getRunningTimerRequest,
	getTimerRequest,
	searchTimersRequest,
	toggleTimerRequest,
	updateTimerDevicesRequest,
	updateTimerRequest
} from "./modules/timer";
import {startTimerScheduler} from "./modules/timer/timer.scheduler";
import {sunTimesRequest} from "./modules/sun/sun.controller";
import {
	createScenariosRequest, deleteScenariosRequest, editScenariosRequest,
	getRunningScenariosRequest, searchScenariosRequest
} from "./modules/scenario";
import {startScenarioEngine} from "./modules/scenario/scenario.engine";
import {WebSocket, WebSocketServer} from 'ws';
import {addDeviceCacheListener} from "./modules/device/device.cache";
import {DeviceType, SensorType} from "./modules/device/device.model";
import {editRoleUserRequest, searchAllRolesRequest} from "./modules/role/role.controller";




const app = express();


const pwaPath = process.env.LIPARIOS_CORE_PWA_PATH;

if (!pwaPath) {
	throw new Error('LIPARIOS_CORE_PWA_PATH non configurata');
}

const resolvedPwaPath = path.resolve(pwaPath);
const pwaIndexPath = path.join(resolvedPwaPath, 'index.html');

if (!fs.existsSync(pwaIndexPath)) {
	throw new Error(`Build PWA non trovata: ${pwaIndexPath}`);
}





export let cache: any = {
	sessions: {},
	clients: []
}




app.enable('trust proxy');



app
	
	
	// Middleware ============================================================================================================================
	// CORS ------------------------------------------------------------------------------------------------------------
	.use(cors({
		origin: [
			'http://localhost:4200',
			'https://localhost:4200',
			'https://liparios.example.org'
		],
		methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
		allowedHeaders: [
			'Content-Type',
			'Authorization',
			'Session',
			'User',
			'Profile',
			'X-Session-Id',
			'X-Request-Id'
		]
	}))
	
	
	// File statici della PWA: prima dei middleware di sicurezza -------------------------------------------------------
	.use(express.static(resolvedPwaPath, {
		index: false
	}))
	
	.use( checkOptionMiddleware )
	
	// request log middleware ------------------------------------------------------------------------------------------
	.use( logRequestMiddleware )
	
	
	// Size Limit ------------------------------------------------------------------------------------------------------
	.use( textRequestLimitMiddleware )
	.use( jsonRequestLimitMiddleware )
	
	
	// Authorized Request ------------------------------------------------------------------------------------------------------------
	.use( authRequestMiddleware )
	
	
	// External Access -------------------------------------------------------------------------------------------------
	.use( externalAccessMiddleware )
	
	// SecureCon Request ------------------------------------------------------------------------------------------------------------
	.use(
		getSessionSecureConMiddleware,
		decryptRequestSecureConMiddleware,
		encryptResponseSecureConMiddleware
	)
	
;

app.set('strict routing', true);




// SECURE-CON ##########################################################################################################
app.post(['/session/handshake'], handshakeRateLimitMiddleware, sessionHandShake)
// ##################################################################################################### SECURE-CON ####







// REST API ############################################################################################################



// users =================================================================================
app.get('/users', getAllUsers)




// SYSTEM ==============================================================================================================
app.get([
		'/areyouactive',
		'/isup',
	],
	(request: Request, response: Response, nextAction: NextFunction) => {
		
		log('http request for: is system up?');
		
		nextAction();
	},
	isServerUp
)

app.get('/img/default.jpg', (request: Request, response: Response) => {
	log('request data');
	log(request.path);
	log(request.url);
	log(request.query);
	response.sendFile(path.resolve(__dirname, '../icon-512x512.png'));
})


// profile ==============================================================================================================
app.post('/profile/signin', signin)
app.post('/profile/signup', uploadProfileImage.single('profileImage'), signup)  // TODO controlla il file immagine
app.put('/profile/:id', uploadProfileImage.single('profileImage'), editProfile)      // TODO controlla il file immagine
app.get('/profile/me', getProfileByAccessToken)
app.post('/profile/signout', signout)


// Permessi: richieste e concessioni con il QR =========================================================================
// i percorsi del QR (/grant-permission-request/:requestID, /delegate-permission/:delegationID) sono pagine della PWA:
// qui hanno solo PUT, la lettura della richiesta è la ricerca GET /grant-permission-requests?id=
app.get(    '/roles',                                                                               searchAllRolesRequest    )
app.get(    '/permissions',                                                                         searchPermissionsRequest    )
app.post(   '/user/:id/grant-permission-request',   requirePermission(['ACCESS_PROFILE_PAGE']),     createGrantRequestRequest   )
app.put(   '/user/:id/roles',                       requirePermission(['CHANGE_USER_ROLE']),        editRoleUserRequest   )
app.get(    '/grant-permission-requests',           requirePermission(['GIVE_AUTHORIZATIONS']),     searchGrantRequestsRequest  )
app.put(    '/grant-permission-request/:requestID', requirePermission(['GIVE_AUTHORIZATIONS']),     confirmGrantRequestRequest  )
app.post(   '/user/:id/delegate-permission',        requirePermission(['GIVE_AUTHORIZATIONS']),     createDelegationRequest     )
app.put(    '/delegate-permission/:delegationID',   requirePermission([]),                          acquireDelegationRequest    )


// Devices =============================================================================================================
// Devices -------------------------------------------------------------------------------------------------------------
app.get('/netscan', netScan)
app.get('/devices/unknown', requirePermission(['READ_NETWORK_DEVICES']), netScanUnknownDevices)
app.get('/devices', requirePermission(['READ_HOUSE_DEVICES']), getDevices)
app.get('/device/:id', requirePermission(['READ_HOUSE_DEVICES_DETAILS']), getDeviceRequest)
app.get('/device/:id/status', retrieveDeviceStatusRequest)
app.get('/device/:id/config', retrieveDeviceConfigRequest)
app.get('/device/config_and_status/:id', retrieveDeviceConfigAndStatusRequest)
app.get('/device/:id/timers', requirePermission(['READ_HOUSE_DEVICES_DETAILS']), retrieveDeviceTimersRequest)
app.get('/device/:id/scenarios', requirePermission(['READ_HOUSE_DEVICES_DETAILS']), retrieveDeviceScenariosRequest)
app.get('/device/:id/groups', requirePermission(['READ_HOUSE_DEVICES_DETAILS']), retrieveDeviceGroupsRequest)
app.get('/device/:id/rooms', requirePermission(['READ_HOUSE_DEVICES_DETAILS']), retrieveDeviceRoomsRequest)
app.get('/device/:id/data', requirePermission(['READ_HOUSE_DEVICES_DETAILS']), deviceStoricalDataRequest)
app.post('/device/:family', requirePermission(['ADD_HOUSE_DEVICES']), addNewDevice)
app.put('/device/:id', requirePermission(['EDIT_HOUSE_DEVICES']), editDeviceRequest)
app.delete('/devices', requirePermission(['DELETE_HOUSE_DEVICES']), deleteDevicesRequest)



// Matter --------------------------------------------------------------------------------------------------------------
app.get('/devices/integrations', getDeviceIntegrations)
app.get('/devices/taxonomy', getTaxonomy)
app.get('/devices/catalog', getCatalog)
app.post('/devices/discover', requirePermission(['READ_NETWORK_DEVICES']), postDeviceDiscovery)
// controllo di MAC e IP dei dispositivi, chiesto dalla PWA a ogni avvio o refresh
app.post('/devices/addresses', requirePermission(['READ_HOUSE_DEVICES']), refreshMacIpRequest)
app.post('/devices/matter/commission', requirePermission(['ADD_HOUSE_DEVICES']), postMatterCommission)
app.get('/devices/matter/commission/:jobId', requirePermission(['ADD_HOUSE_DEVICES']), getMatterCommissionJob)
// Bridge Matter: i codici di pairing servono solo a chi può aggiungere dispositivi
app.get('/devices/matter/bridge', requirePermission(['ADD_HOUSE_DEVICES']), getMatterBridge)
app.post('/devices/matter/bridge/pairing', requirePermission(['ADD_HOUSE_DEVICES']), postMatterBridgePairing)
app.delete('/devices/matter/bridge/fabric/:fabricIndex', requirePermission(['ADD_HOUSE_DEVICES']), deleteMatterBridgeFabric)

// Actions -------------------------------------------------------------------------------------------------------------
app.put(
	'/device/:id/action',
	requirePermission([
		'COMAND_HOUSE_DEVICES_DETAILS',
		'READ_HOUSE_DEVICES',
		'READ_HOUSE_DEVICES_DETAILS'
	]),
	deviceActionRequest
)



// Timers ==============================================================================================================
app.get(    '/timers',      requirePermission(['READ_TIMERS']),     searchTimersRequest)
app.get(    '/timer/:id',   requirePermission(['READ_TIMER']),      getTimerRequest )
app.get('/current-timer', requirePermission(['READ_SCENARIOS', 'READ_SCENARIO']), getRunningTimerRequest)
app.get(    '/sun',         requirePermission(['READ_TIMERS']),     sunTimesRequest)
app.post(   '/timer',       requirePermission(['CREATE_TIMER']),    createTimerRequest)
app.put(    '/timer/:id',   requirePermission(['EDIT_TIMER']),      updateTimerRequest)
app.put(    '/toggle-timer/:id',   requirePermission(['EDIT_TIMER']),     toggleTimerRequest)
app.put(    '/timer/:id/devices',  requirePermission(['EDIT_TIMER']),     updateTimerDevicesRequest)
app.delete( '/timer/:id',   requirePermission(['DELETE_TIMER']),    deleteTimerRequest)
app.delete( '/timers',      requirePermission(['DELETE_TIMERS']),   deleteTimersRequest)

// Scenarios ===========================================================================================================
app.get('/scenarios', requirePermission(['READ_SCENARIOS', 'READ_SCENARIO']), searchScenariosRequest)
app.get('/running-scenario', requirePermission(['READ_SCENARIOS', 'READ_SCENARIO']), getRunningScenariosRequest)
app.post('/scenario', requirePermission(['READ_SCENARIOS', 'CREATE_SCENARIO']), createScenariosRequest)
app.put('/scenario/:id', requirePermission(['READ_SCENARIOS', 'READ_SCENARIO', 'EDIT_SCENARIO']), editScenariosRequest)
app.delete('/scenarios', requirePermission(['READ_SCENARIOS', 'READ_SCENARIO', 'DELETE_SCENARIO']), deleteScenariosRequest)


// Zones and Rooms ===============================================================================================================
app.get(    '/rooms',               requirePermission(['READ_ROOMS']),                              roomsRequest                )
app.get(    '/room/:id',            requirePermission(['READ_ROOM']),                               roomRequest                 )
app.get(    '/room/:id/channels',  requirePermission(['READ_ROOM', 'READ_HOUSE_DEVICES_DETAILS']), roomDeviceChannelRequest    )
app.post(   '/room',                requirePermission(['READ_ROOMS', 'READ_ROOM', 'CREATE_ROOMS']), createRoomRequest           )
app.put(    '/room/:id',            requirePermission(['READ_ROOMS', 'READ_ROOM', 'EDIT_ROOM']),    editRoomRequest             )
app.delete( '/room/:id',            requirePermission(['READ_ROOMS', 'READ_ROOM', 'DELETE_ROOM']),  deleteRoomRequest           )
app.delete( '/rooms',               requirePermission(['READ_ROOMS', 'DELETE_ROOM']),               deleteRoomsRequest          )

// Devices Groups ======================================================================================================
app.get(    '/groups',      requirePermission(['READ_GROUPS']),                               groupsRequest       )
app.get(    '/group/:id',   requirePermission(['READ_GROUP']),                                groupRequest        )
app.post(   '/group',       requirePermission(['READ_GROUPS', 'READ_GROUP', 'CREATE_GROUPS']), createGroupRequest  )
app.put(    '/group/:id',   requirePermission(['READ_GROUPS', 'READ_GROUP', 'EDIT_GROUP']),    editGroupRequest    )
app.delete( '/group/:id',   requirePermission(['READ_GROUPS', 'READ_GROUP', 'DELETE_GROUP']),  deleteGroupRequest  )
app.delete( '/groups',      requirePermission(['READ_GROUPS', 'DELETE_GROUP']),               deleteGroupsRequest )


// Settings ============================================================================================================


// TV ==================================================================================================================
// Console =============================================================================================================


// WEB =================================================================================================================
// HTML ----------------------------------------------------------------------------------------------------
app.get([
	'/',
	'/access',
	'/access/sign-in',
	'/access/sign-up',
	'/dashboard',
	'/profile',
	'/profile/page',
	'/unauthorized',
	'/error',
	'/users-page',
	'/devices-page',
	'/rooms-page',
	'/matter-bridge',
	'/new-device',
	'/device-details',
	'/device-details/:id',
	'/room-page/:id',
	'/room-page',
	'/new-room',
	'/group-page/:id',
	'/group-page',
	'/new-group',
	'/timers-page',
	'/timer-page',
	'/timer-page/:id',
	'/new-timer',
	'/scenarios-page',
	'/scenario-page/:id',
	'/scenario-page',
	'/new-scenario',
	'/grant-permission-request/:requestID',
	'/delegate-permission/:delegationID',
	'/users-page/grant-permissions/:requestID',
	'/users-page/acquire-permissions/:delegationID'
], webApp);

// Static ----------------------------------------------------------------------------------------------------



// error ===============================================================================================================
app.use(notFound);
app.use(universalErrorHandler);



try {



	
	
	// check Database ==================================================================================================
	
	
	// Start REST Server ///////////////////////////////////////////////////////////////////////////////////////////////
	const server = http.createServer({
		// key: fs.readFileSync(process.env.PRIVATE_KEY_FILE!),
		// cert: fs.readFileSync(process.env.CERTIFICATE_FILE!),
		// ca: fs.readFileSync(process.env.CA_CERTIFICATE_FILE!)
	}, app);
	
	server.listen(
		process.env.NODE_PORT,
		// '0.0.0.0',
		() => {
			log(`server portal access webserver partito alla porta ${process.env.NODE_PORT}`)
			
		})
	;
	
	
	
	// WebSocket ##########################################################################################################
	const wss = new WebSocketServer({ server });
	
	wss.on('connection', (connection: any, connectionRequest: any) => {
		
		let connectionID: string = connectionRequest.headers['sec-websocket-key'];
		let client =
			cache.clients
				.filter((client: any) => client.id === connectionID)
				.reduce( getLastElementOr, null)
		;
		
		if( !client ) {
			cache.clients.push({
				id: connectionID,
				connection: connection
			});
			client = cache.clients.reduce( getLastElementOr, null );
		}
		
		connection.on('message', (data: any) => {
			
			try {
				log('websocket connection incoming message da '+ connectionID);
				log( data.toString() );
				
				let connectionContent = {};
				try {
					connectionContent = JSON.parse(data.toString());
				}
				catch (e: any) {
					connectionContent = data.toString();
				}
				log( connectionContent );
				
				cache.clients =
					cache.clients
						.map((client: any) => {
							if( client.id === connectionID ) {
								client = {...client, ...connectionContent, id: connectionID};
							}
							return client;
						})
				;
				
			}
			catch (e: any) {
				log('errore a on message del channel');
				log(e);
				log(e.toString());
				log(e.valueOf());
			}

		})

		// senza un listener di `error` un errore della connessione (per esempio un frame non valido) farebbe cadere il Core
		connection.on('error', (e: any) => {
			log(`errore nella WebSocket verso la PWA: connessione ${connectionID}`);
			log(e);
		});

		// connessione chiusa (pagina lasciata, PWA chiusa, rete persa): il client esce dalla cache
		connection.on('close', () => {
			cache.clients =
				cache.clients
					.filter((client: any) => client.id !== connectionID)
			;
		});

	});

	// Core → PWA: quando cambiano lo stato o il valore di un canale, i valori del dispositivo vanno a tutte le PWA
	// collegate, che li uniscono al DeviceType che hanno già; il confronto è con il dispositivo di prima in cache
	addDeviceCacheListener((deviceID: string, device: DeviceType | null, previous: DeviceType | null) => {

		// dispositivo rimosso, oppure appena entrato in cache e quindi non ancora nella lista della PWA
		if( !device || !previous ) {
			return;
		}

		// stati e valori dei canali stanno in `status`, uno per canale nello stesso ordine di `channel`
		if( JSON.stringify(device.status) === JSON.stringify(previous.status) ) {
			return;
		}

		// un errore dell'invio non deve fermare chi ha scritto nella cache (code dei messaggi, scenari, Bridge Matter)
		try {

			// solo i campi che cambiano con lo stato: il DeviceType intero pesa 4-5 KB per uno Shelly
			let deviceValues: Partial<SensorType> = {
				id: device.id,
				status: device.status,
				lastTime: device.lastTime,
				value: (device as SensorType).value,
				availability: device.availability,
				signalStatus: device.signalStatus,
				battery: device.battery
			};
			let message: string = JSON.stringify(deviceValues);

			wss.clients
				.forEach((client: WebSocket) => {
					if( client.readyState === WebSocket.OPEN ) {
						client.send(message);
					}
				})
			;
		}
		catch (e: any) {
			log(`errore nella WebSocket verso la PWA: invio del dispositivo ${deviceID}`);
			log(e);
		}
	});
	
	
	
	
	// Init ##########################################################################################################
	
	
	
	initializeDeviceModule()
		.then(() => log('modulo dispositivi inizializzato'))
		.catch(error => console.error(
			'inizializzazione modulo dispositivi fallita',
			error
		))
	;
	
	startTimerScheduler()
		.then(() => log('modulo timer inizializzato'))
		.catch((error: any) => console.error('avvio dello scheduler dei timer fallito', error));

	startScenarioEngine()
		.then(() => log('modulo scenari inizializzato'))
		.catch((error: any) => console.error('avvio del motore degli scenari fallito', error));

	// token di accesso scaduti: rimossi all'avvio e poi una volta al giorno
	purgeExpiredAccessTokens()
		.then(() => log('token di accesso scaduti rimossi all\'avvio'))
		.catch((error: any) => console.error('pulizia dei token di accesso all\'avvio fallita', error));
	
	setInterval(() => {
		purgeExpiredAccessTokens()
			.catch((error: any) => console.error('pulizia periodica dei token di accesso fallita', error));
	}, 24 * 60 * 60 * 1000).unref();
	
	
	
	///////////////////////////////////////////////////////////////////////////////////////////// Start REST Server ////
	
} catch (e: any) {
	log('errore all\'avvio del server REST');
	log(e);
	log(e.toString());
	log(e.valueOf());
}
