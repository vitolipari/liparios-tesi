INSERT INTO profiles_roles (role, profile)
SELECT
    r.name,
    @user
FROM roles r
WHERE r.name = @roleName;
