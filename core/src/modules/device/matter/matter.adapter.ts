import fs from 'node:fs';
import path from 'node:path';
import type {DiscoveredDevice, MatterIntegrationStatus} from '../device.model';
import {log} from "../../../utils/utils";

// matter.js con require, come nel Bridge: nel bundle di produzione resta così una sola copia del pacchetto
const {ControllerBehavior, Environment, Seconds, ServerNode} = require('@matter/main');

const toOptionalNumber = (value: unknown): number | null => {
	if (value === null || value === undefined) return null;
	const result = Number(value);
	return Number.isFinite(result) ? result : null;
};

const toOptionalString = (value: unknown): string | null => {
	if (value === null || value === undefined || value === '') return null;
	return String(value);
};

const firstNetworkAddress = (state: Record<string, any>): string | null => {
	const address = Array.isArray(state.addresses) ? state.addresses[0] : undefined;
	if (!address) return null;
	if (typeof address === 'string') return address;
	if (!address.ip) return null;
	return address.port ? `${address.ip}:${address.port}` : String(address.ip);
};

const commissioningState = (node: any): Record<string, any> => {
	try { return node.stateOf('commissioning') ?? {}; } catch { return {}; }
};

const mapMatterNode = (node: any): DiscoveredDevice => {
	const state = commissioningState(node);
	const nodeId = toOptionalString(node.peerAddress?.nodeId);
	const vendorId = toOptionalNumber(state.vendorId);
	const productId = toOptionalNumber(state.productId);
	const discriminator = toOptionalNumber(state.discriminator);
	const externalId = nodeId
		?? toOptionalString(state.deviceIdentifier)
		?? toOptionalString(state.rotatingIdentifier)
		?? `commissionable:${vendorId ?? 'unknown'}:${productId ?? 'unknown'}:${discriminator ?? node.id}`;
	const address = firstNetworkAddress(state);
	const alreadyCommissioned = nodeId !== null;

	return {
		discoveryId: `matter:${externalId}`,
		protocol: 'matter',
		integration: 'matter',
		externalId,
		name: toOptionalString(state.deviceName)
			?? (vendorId !== null && productId !== null
				? `Dispositivo Matter ${vendorId}:${productId}`
				: 'Dispositivo Matter'),
		address,
		matterNodeId: nodeId,
		detectedDeviceType: toOptionalString(state.deviceType),
		vendorId,
		productId,
		commissionable: !alreadyCommissioned,
		alreadyCommissioned,
		reachable: alreadyCommissioned ? Boolean(node.lifecycle?.isOnline) : address !== null,
		pairingHint: toOptionalNumber(state.pairingHint),
		pairingInstructions: toOptionalString(state.pairingInstructions)
	};
};

// stato di un endpoint senza bigint (energia, id di fabric), così entra in JSON, cache e DTO
const plainState = (state: unknown): Record<string, any> => (
	JSON.parse(JSON.stringify(state ?? {}, (_key: string, value: unknown) => (
		typeof value === 'bigint' ? Number(value) : value
	)))
);

class MatterAdapter {
	private controller: any | null = null;
	// nodi già osservati, per non registrare due volte gli stessi listener
	private watchedNodes = new Set<string>();
	private initialization: Promise<void> | null = null;
	private reason: string | null = null;

	private get enabled(): boolean {
		return process.env.LIPARIOS_MATTER_ENABLED !== 'false';
	}

	status(): MatterIntegrationStatus {
		return {
			id: 'matter',
			enabled: this.enabled,
			ready: this.controller !== null,
			commissioningOverIp: this.controller !== null,
			commissioningOverBle: false,
			reason: this.reason
		};
	}

	// avvia il controller Matter una sola volta, anche se arrivano più richieste insieme
	initialize(): Promise<void> {
		if (!this.enabled) {
			this.reason = 'Matter disabilitato dalla configurazione';
			return Promise.resolve();
		}
		if (this.controller) return Promise.resolve();
		if (this.initialization) return this.initialization;

		this.initialization = this.initializeRuntime()
			.then(() => undefined)
			.catch((error: unknown) => {
				this.reason = error instanceof Error ? error.message : String(error);
				console.error('Matter runtime non disponibile:', this.reason);
			})
			.finally(() => { this.initialization = null; });

		return this.initialization;
	}

	// crea il nodo controller con la fabric LipariOS e lo avvia; se l'avvio fallisce lo richiude
	private initializeRuntime(): Promise<void> {
		return (
			Promise.resolve()
				.then(() => {
					const storagePath = process.env.LIPARIOS_MATTER_STORAGE_PATH
						?? path.join(path.dirname(process.env.LIPARIOS_DB!), 'matter');
					fs.mkdirSync(storagePath, {recursive: true});

					Environment.default.vars.set('storage.path', storagePath);

					const ControllerRoot = ServerNode.RootEndpoint.with(
						ControllerBehavior
					);
					return ServerNode.create(ControllerRoot, {
						id: 'liparios-matter-controller',
						// porta del controller; il Bridge ne usa un'altra (LIPARIOS_MATTER_BRIDGE_PORT)
						network: {port: Number(process.env.LIPARIOS_MATTER_PORT) || 5540},
						controller: {
							adminFabricLabel: process.env.LIPARIOS_MATTER_FABRIC_LABEL || 'LipariOS Home',
							ip: true,
							ble: false,
							nodeIdAssignment: 'sequential'
						}
					});
				})
				.then((controller: any) => (
					controller.start()
						.then(() => {
							this.controller = controller;
							this.reason = null;
						})
						.catch((error: unknown) => {
							log('errore all\'avvio del controller Matter');
							log(error);
							return Promise.resolve(controller.close?.())
								.catch((closeError: unknown) => {
									log('errore alla chiusura del controller Matter');
									log(closeError);
								})
								.then(() => Promise.reject(error));
						})
				))
				.catch((e: any) => {
					log('errore in initializeRuntime: creazione del controller Matter');
					log(e);
					return Promise.reject(e);
				})
		);
	}

	private readyController(): Promise<any> {
		return (
			this.initialize()
				.then(() => (
					this.controller
						?? Promise.reject(new Error(this.reason || 'Matter runtime non disponibile'))
				))
				.catch((e: any) => {
					log('errore in readyController: controller Matter non pronto');
					log(e);
					return Promise.reject(e);
				})
		);
	}

	// nodi già presenti nella fabric LipariOS
	commissionedDevices(): Promise<DiscoveredDevice[]> {
		return (
			this.readyController()
				.then((controller: any) => (
					Array.from(controller.peers as Iterable<any>)
						.filter((node: any) => node.peerAddress !== undefined)
						.map(mapMatterNode)
				))
				.catch((e: any) => {
					log('errore in commissionedDevices: elenco dei nodi della fabric');
					log(e);
					return Promise.reject(e);
				})
		);
	}

	// cerca i dispositivi Matter in rete IP e li unisce a quelli già noti, senza doppioni
	discover(timeoutSeconds = 8): Promise<DiscoveredDevice[]> {
		const requestedTimeout = Number(timeoutSeconds);
		const timeout = Number.isFinite(requestedTimeout)
			? Math.min(30, Math.max(2, Math.round(requestedTimeout)))
			: 8;

		return (
			this.readyController()
				.then((controller: any) => Promise.all([
					controller,
					controller.peers.discover({timeout: Seconds(timeout)})
				]))
				.then(([controller, discovered]) => {
					const nodes = [
						...Array.from(controller.peers as Iterable<any>),
						...Array.from(discovered as Iterable<any>)
					];
					const unique = new Map<string, DiscoveredDevice>();
					for (const node of nodes) {
						const item = mapMatterNode(node);
						unique.set(item.discoveryId, item);
					}
					return Array.from(unique.values());
				})
				.catch((e: any) => {
					log('errore in discover: ricerca dei dispositivi Matter in rete');
					log(e);
					return Promise.reject(e);
				})
		);
	}

	// fabric ID della fabric LipariOS, null finché il controller non ne ha una
	fabricId(): string | null {
		const fabrics = Object.values(this.controller?.state.commissioning.fabrics ?? {}) as any[];
		return fabrics.length > 0 ? String(fabrics[0].fabricId) : null;
	}

	// nodo commissionato con questo node ID; rifiuta se il controller non lo conosce
	private peer(nodeId: string): Promise<any> {
		return (
			this.readyController()
				.then((controller: any) => (
					Array.from(controller.peers as Iterable<any>)
						.find((node: any) => String(node.peerAddress?.nodeId) === String(nodeId))
					?? Promise.reject(new Error(`Nodo Matter ${nodeId} non trovato nella fabric LipariOS`))
				))
				.catch((e: any) => {
					log(`errore in peer: ricerca del nodo Matter ${nodeId}`);
					log(e);
					return Promise.reject(e);
				})
		);
	}

	// stato del nodo per endpoint ({"<endpoint>": {"<cluster>": {...}}}) e raggiungibilità.
	// È l'ultimo stato ricevuto dalla subscription, quindi non interroga il dispositivo
	nodeStatus(nodeId: string): Promise<{status: Record<string, any>; online: boolean}> {
		return (
			this.peer(nodeId)
				.then((node: any) => ({
					status: Object.fromEntries(
						Array.from(node.endpoints as Iterable<any>)
							.map((endpoint: any) => [String(endpoint.number), plainState(endpoint.state)])
					),
					online: Boolean(node.lifecycle?.isOnline)
				}))
				.catch((e: any) => {
					log(`errore in nodeStatus: stato del nodo Matter ${nodeId}`);
					log(e);
					return Promise.reject(e);
				})
		);
	}

	// accende o spegne l'endpoint con i comandi del cluster OnOff
	setOnOff(nodeId: string, endpointNumber: number, on: boolean): Promise<void> {
		return (
			this.peer(nodeId)
				.then((node: any) => {
					const commands = node.endpoints.for(endpointNumber).commandsOf('onOff');
					return on ? commands.on() : commands.off();
				})
				.then(() => undefined)
				.catch((e: any) => {
					log(`errore in setOnOff: comando al nodo Matter ${nodeId}, endpoint ${endpointNumber}`);
					log(e);
					return Promise.reject(e);
				})
		);
	}

	// porta il dimmer al livello Matter (1-254) accendendolo; al minimo il cluster lo spegne
	setLevel(nodeId: string, endpointNumber: number, level: number): Promise<void> {
		return (
			this.peer(nodeId)
				.then((node: any) => (
					node.endpoints.for(endpointNumber).commandsOf('levelControl')
						.moveToLevelWithOnOff({level, transitionTime: null, optionsMask: {}, optionsOverride: {}})
				))
				.then(() => undefined)
				.catch((e: any) => {
					log(`errore in setLevel: livello ${level} al nodo Matter ${nodeId}, endpoint ${endpointNumber}`);
					log(e);
					return Promise.reject(e);
				})
		);
	}

	// comando di un cluster dell'endpoint (robot: pause, resume, goHome di rvcOperationalState, changeToMode di
	// rvcRunMode e rvcCleanMode). I cluster dei robot rispondono con un esito: un rifiuto diventa un errore;
	// la risposta resta qui, come per setOnOff e setLevel, così alla PWA non arriva il dato di Matter
	command(nodeId: string, endpointNumber: number, behavior: string, name: string, request?: Record<string, unknown>): Promise<void> {
		return (
			this.peer(nodeId)
				.then((node: any) => node.endpoints.for(endpointNumber).commandsOf(behavior)[name](request))
				.then((response: any) => {

					// changeToMode: status 0 è Success
					if( response?.status !== undefined && response.status !== 0 ) {
						return Promise.reject(new Error(`Comando ${behavior}.${name} rifiutato dal nodo Matter ${nodeId}: esito ${response.status} ${response.statusText ?? ''}`));
					}

					// pause, resume, goHome: errorStateId 0 è NoError
					if( response?.commandResponseState?.errorStateId !== undefined && response.commandResponseState.errorStateId !== 0 ) {
						return Promise.reject(new Error(`Comando ${behavior}.${name} rifiutato dal nodo Matter ${nodeId}: errore ${response.commandResponseState.errorStateId} ${response.commandResponseState.errorStateLabel ?? ''}`));
					}

					return undefined;
				})
				.catch((e: any) => {
					log(`errore in command: ${behavior}.${name} al nodo Matter ${nodeId}, endpoint ${endpointNumber}`);
					log(e);
					return Promise.reject(e);
				})
		);
	}

	// chiama onChange a ogni attributo cambiato e quando il nodo va online o offline
	watch(nodeId: string, onChange: () => void): Promise<void> {
		if (this.watchedNodes.has(String(nodeId))) return Promise.resolve();

		return (
			this.peer(nodeId)
				.then((node: any) => {
					this.watchedNodes.add(String(nodeId));
					// gli eventi <attributo>$Changed si creano quando li si chiede: i nomi vengono dallo stato
					for (const endpoint of node.endpoints as Iterable<any>) {
						for (const [behavior, attributes] of Object.entries(endpoint.state ?? {}) as [string, any][]) {
							Object.keys(attributes ?? {})
								.forEach((attribute: string) => endpoint.events[behavior]?.[`${attribute}$Changed`]?.on(onChange));
						}
					}
					node.lifecycle?.online?.on(onChange);
					node.lifecycle?.offline?.on(onChange);
				})
				.catch((e: any) => {
					log(`errore in watch: osservazione del nodo Matter ${nodeId}`);
					log(e);
					return Promise.reject(e);
				})
		);
	}

	// porta il dispositivo nella fabric LipariOS con il codice manuale o il QR
	commission(pairingCode: string): Promise<DiscoveredDevice> {
		const normalizedCode = pairingCode.trim();
		if (!normalizedCode || !(/^[0-9-]+$/.test(normalizedCode) || normalizedCode.startsWith('MT:'))) {
			return Promise.reject(new Error('Codice Matter manuale o QR non valido'));
		}

		return (
			this.readyController()
				.then((controller: any) => controller.peers.commission({
					pairingCode: normalizedCode,
					timeout: Seconds(120),
					regulatoryCountryCode: process.env.LIPARIOS_MATTER_COUNTRY_CODE || 'IT'
				}))
				.then((node: any) => mapMatterNode(node))
				.catch((e: any) => {
					log('errore in commission: commissioning del nodo Matter');
					log(e);
					return Promise.reject(e);
				})
		);
	}
}

export const matterAdapter = new MatterAdapter();
