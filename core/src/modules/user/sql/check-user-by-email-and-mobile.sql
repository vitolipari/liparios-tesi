select
	*
from profiles
where email = @email or mobile = @mobilenumber
;
