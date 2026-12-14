/* una concessione di permessi: una riga per ogni permesso concesso */
/*
	id: number;				id della concessione
*/
SELECT
	gd.id AS delegation_id,
	gd.delegator AS delegation_delegator,
	gd.exp AS delegation_exp,
	pr.username AS delegator_name,

	gdp.permission AS permission_name,
	per.description AS permission_description,
	gdp.subscriber AS permission_subscriber

FROM grant_delegations gd

JOIN grant_delegations_permissions gdp
	ON gdp.delegation = gd.id

LEFT JOIN permissions per
	ON per.name = gdp.permission

LEFT JOIN profiles pr
	ON pr.id = gd.delegator

WHERE gd.id = @id

ORDER BY gdp.permission;
