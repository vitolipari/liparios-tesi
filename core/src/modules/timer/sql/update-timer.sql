UPDATE timers SET
	name        = COALESCE(@name,        name),
	enabled     = COALESCE(@enabled,     enabled),
	is_holidays = COALESCE(@isHolidays,  is_holidays),
	weeks       = COALESCE(@weeks,       weeks),
	begin       = COALESCE(@begin,       begin),
	finish       = COALESCE(@finish,       finish),
	exclusions  = COALESCE(@exclusions,  exclusions),
	note        = COALESCE(@note,        note),
	payload     = COALESCE(@payload,     payload)
WHERE id = @id;
