/**
 * Gruppo di dispositivi come lo vede la PWA: device_list è la lista di id
 * separati da virgola, come per le stanze (ZoneType).
 */
export type GroupType = {
	id: number | string;
	name: string;
	description: string;
	device_list: string; // as id list
}
