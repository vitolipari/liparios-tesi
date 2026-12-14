import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test, {after, before} from 'node:test';
import sharp from 'sharp';
import {ZoneType} from '../../device/device.model';
import {ENSURE_DEVICE_PERSISTENCE_SQL} from '../../device/device.sql';

// services/database apre il database già all'import: percorso temporaneo prima di caricare il service
const testDirectory = mkdtempSync(path.join(tmpdir(), 'liparios-room-picture-test-'));
process.env.LIPARIOS_DB = path.join(testDirectory, 'house.db');

// stanze e tabelle dei dispositivi che il riallineamento della cache legge; hardware, binding e canali
// da ensure-device-persistence.sql
const SCHEMA = `
CREATE TABLE category_devices (id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT);
CREATE TABLE devices_types (id TEXT PRIMARY KEY, name TEXT NOT NULL, category TEXT NOT NULL, description TEXT);
CREATE TABLE devices_usages (id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT);
CREATE TABLE zones (id INTEGER PRIMARY KEY, name TEXT NOT NULL, device_list TEXT, on_map TEXT, picture TEXT);
CREATE TABLE devices (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, address TEXT, family TEXT, family_id TEXT, matter_id TEXT,
    place TEXT, description TEXT, type TEXT, usage TEXT, mac TEXT, on_map TEXT
);
`;

const loadDatabase = () => import('../../../services/database');
const loadService = () => import('../room.service');

// foto come quella del telefono: 3000×2000 in JPEG, con l'orientamento EXIF 6 (va ruotata di 90°)
const phonePicture = (): Promise<string> => (
	sharp({create: {width: 3000, height: 2000, channels: 3, background: {r: 40, g: 120, b: 200}}})
		.jpeg()
		.withMetadata({orientation: 6})
		.toBuffer()
		.then((buffer: Buffer) => 'data:image/jpeg;base64,'+ buffer.toString('base64'))
);

// formato e dimensioni della foto salvata nella stanza
const savedPictureInfo = (roomID: number | string): Promise<{prefix: string; format?: string; width?: number; height?: number}> => (
	loadDatabase()
		.then(database => database.readFromDb(`SELECT picture FROM zones WHERE id = ${ roomID }`))
		.then((rows: any[]) => {
			let picture: string = ''+ rows[0].picture;
			let base64: string = picture.split(',')[1];
			return Promise.all([
				picture.split(',')[0],
				sharp(Buffer.from(base64, 'base64')).metadata()
			]);
		})
		.then(([prefix, metadata]: [string, sharp.Metadata]) => ({
			prefix,
			format: metadata.format,
			width: metadata.width,
			height: metadata.height
		}))
);

before(() => (
	loadDatabase()
		.then(database => Promise.all([database, database.executeScriptToDb(SCHEMA)]))
		.then(([database]) => database.executeScriptToDb(readFileSync(path.resolve(ENSURE_DEVICE_PERSISTENCE_SQL), 'utf8')))
));

after(() => {
	rmSync(testDirectory, {recursive: true, force: true});
});

test('la foto di una stanza nuova si salva raddrizzata e ridotta a 1024 pixel in JPEG', () => (
	Promise.all([loadService(), phonePicture()])
		.then(([roomService, picture]) => roomService.createRoom({name: 'Soggiorno', device_list: '', picture} as ZoneType))
		.then((saved: ZoneType) => Promise.all([saved, savedPictureInfo(saved.id)]))
		.then(([saved, info]) => {

			assert.equal(saved.name, 'Soggiorno');
			assert.equal(info.prefix, 'data:image/jpeg;base64');
			assert.equal(info.format, 'jpeg');
			assert.equal(info.width, 683);
			assert.equal(info.height, 1024);
		})
));

test('modificando la stanza la foto si riduce, senza foto resta vuota', () => (
	Promise.all([loadService(), phonePicture()])
		.then(([roomService, picture]) => Promise.all([
			roomService,
			roomService.createRoom({name: 'Cucina', device_list: ''} as ZoneType),
			picture
		]))
		.then(([roomService, saved, picture]) => Promise.all([
			roomService,
			saved,
			picture,
			loadDatabase().then(database => database.readFromDb(`SELECT picture FROM zones WHERE id = ${ saved.id }`))
		]))
		.then(([roomService, saved, picture, rowsBefore]) => Promise.all([
			saved,
			rowsBefore,
			roomService.editRoom(parseInt(''+ saved.id), {...saved, picture} as ZoneType)
		]))
		.then(([saved, rowsBefore, edited]) => Promise.all([saved, rowsBefore, edited, savedPictureInfo(saved.id)]))
		.then(([saved, rowsBefore, edited, info]) => {

			assert.equal(rowsBefore[0].picture, null);
			assert.equal(edited.id, saved.id);
			assert.equal(info.format, 'jpeg');
			assert.equal(info.width, 683);
			assert.equal(info.height, 1024);
		})
));
