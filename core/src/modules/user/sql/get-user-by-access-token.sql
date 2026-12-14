WITH
role_agg AS (
    SELECT
        pr.profile,
        GROUP_CONCAT(DISTINCT r.name) AS roles
    FROM profiles_roles pr
    JOIN roles r
        ON r.name = pr.role
    GROUP BY pr.profile
),

permission_agg AS (
    SELECT
        pr.profile,
        GROUP_CONCAT(DISTINCT per.name) AS permissions
    FROM profiles_roles pr
    JOIN roles r
        ON r.name = pr.role
    JOIN permissions_roles pero
        ON pero.role = r.name
    JOIN permissions per
        ON per.name = pero.permission
    GROUP BY pr.profile
),

authorization_rows AS (
    /* autorizzazioni ottenute tramite grant request */
    SELECT
        gr.subscriber AS profile,
        grp.permission AS permission,
        gr.exp AS exp
    FROM grant_requests gr
    JOIN grant_requests_permissions grp
        ON grp.request = gr.id
    WHERE gr.exp >= strftime('%Y%m%d', 'now', 'localtime')
      AND grp.delegator IS NOT NULL

    UNION

    /* autorizzazioni ottenute tramite grant delegation */
    SELECT
        gdp.subscriber AS profile,
        gdp.permission AS permission,
        gd.exp AS exp
    FROM grant_delegations gd
    JOIN grant_delegations_permissions gdp
        ON gdp.delegation = gd.id
    WHERE gd.exp >= strftime('%Y%m%d', 'now', 'localtime')
),

authorization_agg AS (
    SELECT
        profile,
        GROUP_CONCAT(DISTINCT permission || '@' || exp) AS authorizations,
        GROUP_CONCAT(DISTINCT permission) AS authorization_permissions
    FROM authorization_rows
    GROUP BY profile
),

photo_agg AS (
    SELECT
        pp.profile,
        GROUP_CONCAT(DISTINCT pic.path) AS photos
    FROM profile_pictures pp
    JOIN pictures pic
        ON pic.id = pp.picture
    GROUP BY pp.profile
)

SELECT
    u.*,

    COALESCE(ra.roles, '') AS roles,

    COALESCE(pa.permissions, '') AS permissions,

    COALESCE(aa.authorizations, '') AS authorizations,

    COALESCE(ph.photos, '') AS photos

FROM profiles u

LEFT JOIN role_agg ra
    ON ra.profile = u.id

LEFT JOIN permission_agg pa
    ON pa.profile = u.id

LEFT JOIN authorization_agg aa
    ON aa.profile = u.id

LEFT JOIN photo_agg ph
    ON ph.profile = u.id

LEFT JOIN accesstokens at
	ON at.user = u.id

WHERE at.token = @token
	AND at.exp >= strftime('%Y%m%d', 'now', 'localtime')

ORDER BY u.id;

