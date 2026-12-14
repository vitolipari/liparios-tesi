update devices_groups
set
	name = @name,
	description = @description,
	devicesIds = @devicesIds
where
	id = @id
;
