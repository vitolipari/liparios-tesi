import {NextFunction, Request, RequestHandler, Response} from "express";
import moment from "moment";
import {log} from "../utils/utils";

const asList = (value: unknown): string[] => {
	if (Array.isArray(value)) return value.map(String).map(v => v.trim()).filter(Boolean);
	if (typeof value === 'string') return value.split(',').map(v => v.trim()).filter(Boolean);
	return [];
};

/**
 * Permessi effettivi: quelli dei ruoli più le concessioni non scadute.
 * Le concessioni arrivano dal profilo come "PERMESSO@AAAAMMGG".
 */
export const effectivePermissionsOf = (request: Request): Set<string> => {
	const profile = (request as any).user?.profile;
	const today: string = moment().format('YYYYMMDD');
	const fromRoles: string[] = asList(profile?.permissions);
	const fromGrants: string[] = asList(profile?.authorizations)
		.map((authorization: string) => authorization.split('@'))
		.filter(([permission, exp]: string[]) => !!permission && !!exp && exp >= today)
		.map(([permission]: string[]) => permission);
	return new Set<string>([...fromRoles, ...fromGrants]);
};

export const hasPermission = (request: Request, permissionsNeeded: string[]): boolean => {
	let profilePermissions = effectivePermissionsOf(request);
	return (
		permissionsNeeded
			.every((permissionNeeded: string) => profilePermissions.has(permissionNeeded))
	
	)
};

export const requirePermission = (permissionsNeeded: string[]): RequestHandler => (
	(request: Request, response: Response, nextAction: NextFunction) => {
			log('middleware requirePermission')
		if (!(request as any).user?.profile) {
			response.status(401).json({error: 'utente non autenticato'});
			return;
		}
		if (!hasPermission(request, permissionsNeeded)) {
			log(`permessi ${permissionsNeeded.join(',')} incompleti per il profilo ${(request as any).user.profile.id}`);
			response.status(403).json({error: `permessi ${permissionsNeeded.join(',')} incompleti`});
			return;
		}
		nextAction();
	}
);
