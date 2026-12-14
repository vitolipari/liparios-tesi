/* ATTENZIONE non vengono viste le autorizzazioni */
select
    p.*
from profiles u
join profiles_roles pu
on pu.profile = u.id
join roles r
	on r.name = pu.role
join permissions_roles pr
	on pr.role = r.name
join permissions p
	on p.name = pr.permission
where u.email = @email
group by p.name
;
