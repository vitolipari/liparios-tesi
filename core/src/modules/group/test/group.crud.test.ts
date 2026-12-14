import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test, {after, before} from 'node:test';

// database temporaneo con lo schema dell'installer per devices_groups
const testDirectory = mkdtempSync(path.join(tmpdir(), 'liparios-groups-test-'));
process.env.LIPARIOS_DB = path.join(testDirectory, 'house.db');

const GROUPS_SCHEMA = `
CREATE TABLE IF NOT EXISTS devices_groups (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT,
    description TEXT,
    devicesIds  TEXT
);
`;

const ALL = {pageSize: 100, pageNumber: 1, filterBy_name: '', filterBy_idRange: [1, Math.pow(2, 30)], devicesIds: []};

before(() => (
	import('../../../services/database')
		.then(database => database.executeScriptToDb(GROUPS_SCHEMA))
));

after(() => rmSync(testDirectory, {recursive: true, force: true}));

test('crea, cerca, modifica ed elimina i gruppi', () => (
	import('../group.service')
		// in sequenza: in parallelo l'ordine degli INSERT, e quindi degli id, non è garantito
		.then(groups => (
			Promise.all([
				groups,
				groups.createGroup({id: 0, name: 'Luci soggiorno', description: 'tutte le luci', device_list: '1,2'})
			])
		))
		.then(([groups, first]) => (
			Promise.all([
				groups,
				first,
				groups.createGroup({id: 0, name: 'Prese', description: '', device_list: '3'})
			])
		))
		.then(([groups, first, second]) => {
			assert.equal(first.id, 1);
			assert.equal(second.id, 2);
			return Promise.all([groups, groups.getGroups(ALL), groups.getGroups({...ALL, devicesIds: [2]})]);
		})
		.then(([groups, all, withDevice2]) => {
			assert.deepEqual(all.map(g => g.name), ['Luci soggiorno', 'Prese']);
			assert.deepEqual(withDevice2, [{id: 1, name: 'Luci soggiorno', description: 'tutte le luci', device_list: '1,2'}]);
			return Promise.all([groups, groups.editGroup(1, {id: 99, name: 'Luci', description: '', device_list: '1'})]);
		})
		.then(([groups, edited]) => {
			assert.equal(edited.id, 1);
			return Promise.all([groups, groups.getGroups({...ALL, filterBy_idRange: [1, 1]})]);
		})
		.then(([groups, [edited]]) => {
			assert.deepEqual(edited, {id: 1, name: 'Luci', description: '', device_list: '1'});
			return Promise.all([groups, groups.deleteGroup(1)]);
		})
		.then(([groups, deleted]) => {
			assert.equal(deleted?.name, 'Luci');
			return Promise.all([groups, groups.createGroup({id: 0, name: 'Terzo', description: '', device_list: ''})]);
		})
		.then(([groups]) => Promise.all([groups, groups.deleteGroups('2,3')]))
		.then(([groups]) => groups.getGroups(ALL))
		.then(all => assert.deepEqual(all, []))
));

test('rifiuta un gruppo senza nome', () => (
	import('../group.service')
		.then(groups => assert.rejects(
			groups.createGroup({id: 0, name: '  ', description: '', device_list: ''}),
			/nome del gruppo/
		))
));
