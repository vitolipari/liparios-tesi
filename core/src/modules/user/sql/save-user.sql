update profiles
set
	username = @fullName,
    email = @email,
    password = @newPassword,
    mobile = @mobilenumber,
    picture = @profilePicture
where
	id = @id
;
