import {GroupType} from "./group.model";
import {eraseGroup, eraseGroups, newGroup, searchGroups, updateGroup} from "./group.repository";


export const createGroup = (group: GroupType): Promise<GroupType> => {
	
	// aggiustamenti e default
	let newGroupData: GroupType = {
		id: 0,
		name: (group as any).name,
		description: (group as any).description || '',
		device_list: (group as any).device_list || ''
	}
	
	if(!newGroupData.name || ('' + newGroupData.name).trim() === '') {
		return Promise.reject(new Error('il nome del gruppo è obbligatorio'));
	}
	
	return (
		newGroup(newGroupData)
	);
}

export const getGroups = (params: {pageSize: number; pageNumber: number; filterBy_name: string; filterBy_idRange: number[]; devicesIds: number[]}): Promise<GroupType[]> => {
	// adjust params
	
	let parameters = {
		idf: params.filterBy_idRange[0],
		idt: params.filterBy_idRange[1],
		name: params.filterBy_name,
		pagesize: params.pageSize,
		pagenumber: params.pageNumber,
		devices: ((!params.devicesIds) || (params.devicesIds.length === 0)) ? null : params.devicesIds.join(',')
	}
	return (
		searchGroups(parameters)
	)
};

// Modifica il gruppo indicato dalla rotta: l'id del body non conta.
export const editGroup = (id: number, group: GroupType): Promise<GroupType> => {
	const groupData: GroupType = {
		...group,
		id: id,
		description: group.description || '',
		device_list: group.device_list || ''
	};
	
	return (
		updateGroup(groupData)
	);
}

export const deleteGroup = (id: number): Promise<GroupType | null> => (
	eraseGroup(id)
);

// Come deleteGroup, per più gruppi: ids è la lista '1,2,3' della query string.
export const deleteGroups = (ids: string): Promise<any> => (
	eraseGroups(ids)
);
