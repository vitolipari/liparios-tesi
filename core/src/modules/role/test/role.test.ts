import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test, {after, before} from 'node:test';

// database temporaneo con le tabelle dell'installer per ruoli, permessi e profili
const testDirectory = mkdtempSync(path.join(tmpdir(), 'liparios-role-test-'));
process.env.LIPARIOS_DB = path.join(testDirectory, 'house.db');

const ROLE_SCHEMA = `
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
INSERT INTO permissions (name, description) VALUES
    ('A_READ', 'leggere'),
    ('B_EDIT', 'modificare');
INSERT INTO roles (name, description) VALUES
    ('MASTER', 'Utente principale'),
    ('OWNER', 'Proprietario'),
    ('FAMILY', 'Membro famiglia'),
    ('HOST', 'Ospite');
INSERT INTO permissions_roles (role, permission) VALUES
    ('FAMILY', 'A_READ'),
    ('FAMILY', 'B_EDIT'),
    ('HOST', 'A_READ');
INSERT INTO profiles (username, email, mobile) VALUES
    ('Vito', 'vito@example.test', '1'),
    ('Ospite', 'ospite@example.test', '2');
INSERT INTO profiles_roles (role, profile) VALUES
    ('MASTER', 1),
    ('OWNER', 1),
    ('HOST', 2);
`;

// il messaggio dell'errore rifiutato, per i controlli
const rejectionOf = (promise: Promise<any>): Promise<string> => (
	promise
		.then(() => 'nessun errore')
		.catch((e: any) => ''+ e?.message)
);

// ruoli dell'utente scritti in profiles_roles, in ordine alfabetico
const rolesOf = (userID: number): Promise<string[]> => (
	import('../../../services/database')
		.then(database => database.readFromDb('SELECT role FROM profiles_roles WHERE profile = @profile ORDER BY role', {profile: userID}))
		.then((rows: any[]) => rows.map((row: any) => row.role))
);

before(() => (
	import('../../../services/database')
		.then(database => database.executeScriptToDb(ROLE_SCHEMA))
));

after(() => rmSync(testDirectory, {recursive: true, force: true}));

test('catalogo dei ruoli: ogni ruolo con i suoi permessi', () => (
	import('../role.service')
		.then(service => service.retrieveAllRoles())
		.then((roles: any[]) => {
			assert.deepEqual(
				roles.find((role: any) => role.name === 'FAMILY'),
				{
					name: 'FAMILY',
					description: 'Membro famiglia',
					permissions: [{name: 'A_READ', description: 'leggere'}, {name: 'B_EDIT', description: 'modificare'}]
				}
			);
			assert.deepEqual(roles.find((role: any) => role.name === 'OWNER')?.permissions, []);
		})
));

test('cambio dei ruoli: controlli, sostituzione, MASTER conservato, utente assente', () => (
	import('../role.service')
		.then(service => (
			Promise.all([
				service,
				rejectionOf(service.updateUserRoles(2, ['MASTER'])),
				rejectionOf(service.updateUserRoles(2, ['HOST', 'X_UNKNOWN']))
			])
		))
		.then(([service, master, unknown]) => {
			assert.match(master, /MASTER non si assegna/);
			assert.match(unknown, /X_UNKNOWN/);
			return Promise.all([service, rolesOf(2), service.updateUserRoles(1, ['FAMILY', 'HOST', 'FAMILY'])]);
		})
		.then(([service, untouchedRoles, writtenRoles]) => {
			// i rifiuti non hanno cambiato nulla; i doppioni si scrivono una volta sola
			assert.deepEqual(untouchedRoles, ['HOST']);
			assert.equal(writtenRoles, 2);
			return Promise.all([service, rolesOf(1), service.updateUserRoles(2, []), service.updateUserRoles(99, ['HOST'])]);
		})
		.then(([service, masterRoles, emptyRoles, missingUser]) => {
			// OWNER tolto, MASTER rimasto
			assert.deepEqual(masterRoles, ['FAMILY', 'HOST', 'MASTER']);
			assert.equal(emptyRoles, 0);
			assert.equal(missingUser, 0);
			return Promise.all([rolesOf(2), rolesOf(99)]);
		})
		.then(([guestRoles, missingRoles]) => {
			assert.deepEqual(guestRoles, []);
			assert.deepEqual(missingRoles, []);
		})
));
