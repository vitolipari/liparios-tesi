select * from permissions p
where p.name in (
	select rp.permission from permissions_roles rp
	where rp.role in (@roles)
);
