WITH effective_permissions AS (

    /* permessi derivanti dai ruoli */
    SELECT
        p.name,
        p.description
    FROM profiles u
    JOIN profiles_roles pr
        ON pr.profile = u.id
    JOIN roles r
        ON r.name = pr.role
    JOIN permissions_roles rp
        ON rp.role = r.name
    JOIN permissions p
        ON p.name = rp.permission
    WHERE u.id = @user

    UNION

    /* permessi aggiuntivi ottenuti tramite grant request */
    SELECT
        p.name,
        p.description
    FROM grant_requests gr
    JOIN grant_requests_permissions grp
        ON grp.request = gr.id
    JOIN permissions p
        ON p.name = grp.permission
    WHERE gr.subscriber = @user
      AND gr.exp >= strftime('%Y%m%d', 'now', 'localtime')
      AND grp.delegator IS NOT NULL

    UNION

    /* permessi aggiuntivi ottenuti tramite grant delegation */
    SELECT
        p.name,
        p.description
    FROM grant_delegations gd
    JOIN grant_delegations_permissions gdp
        ON gdp.delegation = gd.id
    JOIN permissions p
        ON p.name = gdp.permission
    WHERE gdp.subscriber = @user
      AND gd.exp >= strftime('%Y%m%d', 'now', 'localtime')
)

SELECT
    *
FROM effective_permissions
ORDER BY name;