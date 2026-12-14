import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test, {after, before} from 'node:test';
import moment from 'moment';

// database temporaneo con le tabelle dell'installer per permessi, profili e concessioni
const testDirectory = mkdtempSync(path.join(tmpdir(), 'liparios-permission-test-'));
process.env.LIPARIOS_DB = path.join(testDirectory, 'house.db');

const PERMISSION_SCHEMA = `
CREATE TABLE IF NOT EXISTS permissions (
    name        TEXT PRIMARY KEY,
    description TEXT
);
CREATE TABLE IF NOT EXISTS roles (
    name        TEXT PRIMARY KEY,
    description TEXT
);
CREATE TABLE IF NOT EXISTS permissions_roles (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    role        TEXT NOT NULL,
    permission  TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS profiles (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    username        TEXT NOT NULL,
    email           TEXT UNIQUE NOT NULL,
    password        TEXT,
    mobile          TEXT UNIQUE NOT NULL,
    picture         TEXT,
    authorizations  TEXT
);
CREATE TABLE IF NOT EXISTS profiles_roles (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    role        TEXT NOT NULL,
    profile     INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS grant_delegations (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    delegator       INTEGER NOT NULL,
    exp             TEXT
);
CREATE TABLE IF NOT EXISTS grant_requests (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    subscriber      INTEGER NOT NULL,
    exp             TEXT
);
CREATE TABLE IF NOT EXISTS grant_delegations_permissions (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    delegation      INTEGER NOT NULL,
    permission      TEXT NOT NULL,
    subscriber      INTEGER
);
CREATE TABLE IF NOT EXISTS grant_requests_permissions (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    request         INTEGER NOT NULL,
    permission      TEXT NOT NULL,
    delegator       INTEGER
);
INSERT INTO permissions (name, description) VALUES
    ('A_READ', 'leggere'),
    ('B_EDIT', 'modificare'),
    ('C_DELETE', 'eliminare');
INSERT INTO roles (name, description) VALUES ('HOST', 'ospite');
INSERT INTO permissions_roles (role, permission) VALUES ('HOST', 'C_DELETE');
INSERT INTO profiles (username, email, mobile) VALUES
    ('Vito', 'vito@example.test', '1'),
    ('Ospite', 'ospite@example.test', '2'),
    ('Altro', 'altro@example.test', '3');
INSERT INTO profiles_roles (role, profile) VALUES ('HOST', 2);
`;

const EXP: string = moment().add(10, 'days').format('YYYY-MM-DD');
const YESTERDAY: string = moment().subtract(1, 'day').format('YYYY-MM-DD');

// il messaggio dell'errore rifiutato, per i controlli
const rejectionOf = (promise: Promise<any>): Promise<string> => (
	promise
		.then(() => 'nessun errore')
		.catch((e: any) => ''+ e?.message)
);

// permessi effettivi letti con la query del modulo utenti (ruoli e concessioni non scadute)
const effectivePermissions = (userID: number): Promise<string[]> => (
	import('../../../services/database')
		.then(database => database.readFromDbByFile('./src/modules/user/sql/get-permissions-per-user-id.sql', {user: userID}))
		.then((rows: any[]) => rows.map((row: any) => row.name))
);

before(() => (
	import('../../../services/database')
		.then(database => database.executeScriptToDb(PERMISSION_SCHEMA))
));

after(() => rmSync(testDirectory, {recursive: true, force: true}));

test('richiesta di permessi: controlli, conferma dei soli permessi dell\'autorizzatore, una conferma sola', () => (
	import('../permission.service')
		.then(service => (
			Promise.all([
				service,
				rejectionOf(service.createGrantRequest(2, {permissions: [], exp: EXP})),
				rejectionOf(service.createGrantRequest(2, {permissions: ['A_READ', 'X_UNKNOWN'], exp: EXP})),
				rejectionOf(service.createGrantRequest(2, {permissions: ['A_READ'], exp: YESTERDAY})),
				rejectionOf(service.createGrantRequest(2, {permissions: ['A_READ'], exp: '20/11/2026'}))
			])
		))
		.then(([service, empty, unknown, past, badDate]) => {
			assert.match(empty, /Permessi non validi/);
			assert.match(unknown, /X_UNKNOWN/);
			assert.match(past, /già passata/);
			assert.match(badDate, /AAAA-MM-GG/);
			return Promise.all([service, service.createGrantRequest(2, {permissions: ['A_READ', 'B_EDIT', 'A_READ'], exp: EXP})]);
		})
		.then(([service, requestID]) => {
			assert.equal(requestID, 1);
			return Promise.all([service, service.getGrantRequests({id: 1})]);
		})
		.then(([service, [grantRequest]]) => {
			assert.deepEqual(grantRequest, {
				id: 1,
				subscriber: 2,
				subscriberName: 'Ospite',
				exp: EXP,
				permissions: [{name: 'A_READ', description: 'leggere'}, {name: 'B_EDIT', description: 'modificare'}],
				confirmedPermissions: [],
				delegator: null
			});
			return Promise.all([
				service,
				rejectionOf(service.confirmGrantRequest(1, 2, ['A_READ', 'B_EDIT'])),
				rejectionOf(service.confirmGrantRequest(1, 1, ['C_DELETE'])),
				rejectionOf(service.confirmGrantRequest(99, 1, ['A_READ'])),
				rejectionOf(service.confirmGrantRequest(NaN, 1, ['A_READ']))
			]);
		})
		.then(([service, ownRequest, nothingToGrant, missing, badID]) => {
			assert.match(ownRequest, /dell'autorizzatore stesso/);
			assert.match(nothingToGrant, /nessuno dei permessi/);
			assert.match(missing, /non trovata/);
			assert.match(badID, /requestID non valido/);
			return Promise.all([service, service.confirmGrantRequest(1, 1, ['A_READ', 'C_DELETE'])]);
		})
		.then(([service, confirmed]) => {
			assert.deepEqual(confirmed.confirmedPermissions, ['A_READ']);
			assert.equal(confirmed.delegator, 1);
			return Promise.all([
				service,
				rejectionOf(service.confirmGrantRequest(1, 3, ['A_READ', 'B_EDIT'])),
				service.getGrantRequests({id: 1}),
				effectivePermissions(2)
			]);
		})
		.then(([service, secondConfirm, [stored], permissions]) => {
			assert.match(secondConfirm, /già stata confermata/);
			assert.deepEqual(stored.confirmedPermissions, ['A_READ']);
			assert.deepEqual(permissions, ['A_READ', 'C_DELETE']);
			// richiesta scaduta scritta direttamente, come se fosse passato il giorno
			return (
				import('../permission.repository')
					.then(repository => repository.insertGrantRequest(3, ['A_READ'], '20200101'))
					.then((expiredID: number) => rejectionOf(service.confirmGrantRequest(expiredID, 1, ['A_READ'])))
			);
		})
		.then((expired: string) => {
			assert.match(expired, /scaduta/);
		})
));

test('concessione di permessi: solo i propri, un solo ricevente, il ricevente può riaprire il link', () => (
	import('../permission.service')
		.then(service => (
			Promise.all([
				service,
				rejectionOf(service.createDelegation(1, {permissions: ['B_EDIT', 'C_DELETE'], exp: EXP}, ['B_EDIT'])),
				rejectionOf(service.createDelegation(1, {permissions: ['B_EDIT'], exp: YESTERDAY}, ['B_EDIT']))
			])
		))
		.then(([service, notOwned, past]) => {
			assert.match(notOwned, /il concedente non li ha: C_DELETE/);
			assert.match(past, /già passata/);
			return Promise.all([service, service.createDelegation(1, {permissions: ['B_EDIT'], exp: EXP}, ['B_EDIT', 'C_DELETE'])]);
		})
		.then(([service, delegationID]) => {
			assert.equal(delegationID, 1);
			return Promise.all([
				service,
				rejectionOf(service.acquireDelegation(1, 1)),
				rejectionOf(service.acquireDelegation(99, 2))
			]);
		})
		.then(([service, ownDelegation, missing]) => {
			assert.match(ownDelegation, /del concedente stesso/);
			assert.match(missing, /non trovata/);
			return Promise.all([service, service.acquireDelegation(1, 2)]);
		})
		.then(([service, acquired]) => {
			assert.deepEqual(acquired, {
				id: 1,
				delegator: 1,
				delegatorName: 'Vito',
				exp: EXP,
				permissions: [{name: 'B_EDIT', description: 'modificare'}],
				subscriber: 2
			});
			return Promise.all([
				service,
				service.acquireDelegation(1, 2),
				rejectionOf(service.acquireDelegation(1, 3)),
				effectivePermissions(2),
				effectivePermissions(3)
			]);
		})
		.then(([service, reopened, otherUser, subscriberPermissions, otherPermissions]) => {
			assert.equal(reopened.subscriber, 2);
			assert.match(otherUser, /già stati ricevuti da un altro utente/);
			assert.deepEqual(subscriberPermissions, ['A_READ', 'B_EDIT', 'C_DELETE']);
			assert.deepEqual(otherPermissions, []);
			// concessione scaduta scritta direttamente
			return (
				import('../permission.repository')
					.then(repository => repository.insertDelegation(1, ['A_READ'], '20200101'))
					.then((expiredID: number) => rejectionOf(service.acquireDelegation(expiredID, 3)))
			);
		})
		.then((expired: string) => {
			assert.match(expired, /scaduta/);
		})
));
