UPDATE scenarios SET
	name         = @name,
	enabled      = @enabled,
	description  = @description,
	is_immediate = @is_immediate,
	weeks        = @weeks,
	is_holidays  = @is_holidays,
	begin_time   = @begin_time,
	end_time     = @end_time
WHERE id = @id;
