update zones
set
	name = @name,
	device_list = @device_list,
	on_map = @on_map,
	picture = @picture
where
	id = @id
;
