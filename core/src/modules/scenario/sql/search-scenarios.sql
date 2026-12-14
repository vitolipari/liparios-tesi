/* ricerca degli scenari: una riga per ogni coppia evento-azione, null se lo scenario non ha eventi o azioni.
	Filtri e paginazione si applicano agli id degli scenari (sottoquery), così ogni scenario arriva intero */
/*
	parametri, null quando il filtro manca (searchScenarios):
	id: number;
	ids: string;			JSON di id per json_each
	idf: number;			intervallo di id, da
	idt: number;			intervallo di id, a
	name: string;			parte del nome
	enabled: number;		1 o 0
	isImmediate: number;	1 o 0
	deviceTrigger: string;	JSON di id dei dispositivi negli eventi
	deviceAction: string;	JSON di id dei dispositivi nelle azioni
	pagesize: number;		-1 senza limite
	pagenumber: number;		parte da 1
*/
SELECT
	s.*,
	tr.id AS trigger_id,
	tr.event_value_from,
	tr.event_value_to,
	tr.event_value_at,

	trch.id AS trigger_channel,
	trch.channel_key AS trigger_channel_name,
	trch.kind AS trigger_kind,
	trch.value_type AS trigger_value_type,
	trch.unit AS trigger_unit,

	acch.id AS action_channel,
	acch.channel_key AS action_channel_name,
	acch.kind AS action_kind,
	acch.value_type AS action_value_type,
	acch.unit AS action_unit,

	trd.id AS trigger_device,
	acd.id AS action_device,

	ac.id AS action_id,
	ac.action

FROM scenarios s
LEFT JOIN scenario_triggers tr
	ON tr.scenario = s.id
LEFT JOIN scenario_actions ac
	ON ac.scenario = s.id
LEFT JOIN device_channels trch
	ON trch.id = tr.channel
LEFT JOIN device_channels acch
	ON acch.id = ac.channel
LEFT JOIN devices trd
	ON trd.id = trch.device
LEFT JOIN devices acd
	ON acd.id = acch.device
WHERE
	s.id IN (
		SELECT
			ss.id
		FROM scenarios ss
		WHERE
			( @id IS NULL OR ss.id = @id )
			AND ( @ids IS NULL OR ss.id IN (SELECT value FROM json_each(@ids)) )
			AND ( @idf IS NULL OR ss.id >= @idf )
			AND ( @idt IS NULL OR ss.id <= @idt )
			AND ( @name IS NULL OR ss.name LIKE '%' || @name || '%' )
			AND ( @enabled IS NULL OR ss.enabled = @enabled )
			AND ( @isImmediate IS NULL OR ss.is_immediate = @isImmediate )
			/* scenari con almeno un evento su uno dei dispositivi indicati: lo scenario resta con tutti i suoi eventi */
			AND (
				@deviceTrigger IS NULL
				OR ss.id IN (
					SELECT
						sstr.scenario
					FROM scenario_triggers sstr
					INNER JOIN device_channels sstrch
						ON sstrch.id = sstr.channel
					WHERE sstrch.device IN (SELECT value FROM json_each(@deviceTrigger))
				)
			)
			/* scenari con almeno un'azione su uno dei dispositivi indicati */
			AND (
				@deviceAction IS NULL
				OR ss.id IN (
					SELECT
						ssac.scenario
					FROM scenario_actions ssac
					INNER JOIN device_channels ssacch
						ON ssacch.id = ssac.channel
					WHERE ssacch.device IN (SELECT value FROM json_each(@deviceAction))
				)
			)
		ORDER BY
			ss.name ASC,
			ss.id ASC
		/* @pagenumber parte da 1 */
		LIMIT @pagesize
		OFFSET (@pagenumber - 1) * @pagesize
	)
/* eventi e azioni in ordine di id: le azioni partono in quest'ordine */
ORDER BY
	s.name ASC,
	s.id ASC,
	tr.id ASC,
	ac.id ASC
