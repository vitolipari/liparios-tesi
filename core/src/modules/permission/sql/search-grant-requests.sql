/* ricerca delle richieste di permessi: una riga per ogni permesso richiesto */
/*
	parametri, null quando il filtro manca (searchGrantRequests):
	id: number;				id della richiesta
*/
SELECT
	gr.id AS request_id,
	gr.subscriber AS request_subscriber,
	gr.exp AS request_exp,
	pr.username AS subscriber_name,

	grp.permission AS permission_name,
	per.description AS permission_description,
	grp.delegator AS permission_delegator

FROM grant_requests gr

JOIN grant_requests_permissions grp
	ON grp.request = gr.id

LEFT JOIN permissions per
	ON per.name = grp.permission

LEFT JOIN profiles pr
	ON pr.id = gr.subscriber

WHERE (@id IS NULL OR gr.id = @id)

ORDER BY gr.id, grp.permission;
