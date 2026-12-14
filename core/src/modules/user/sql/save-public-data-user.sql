update profiles
set
	username = @fullName,
    email = @email,
    mobile = @mobilenumber,
    picture = @profilePicture
where
	id = @id
;
