INSERT INTO permissions_roles( role, permission )
VALUES
    -- FAMILY
    ('FAMILY', 'ACCESS_DASHBOARD'),
    ('FAMILY', 'READ_WATER_LEVEL'),
    ('FAMILY', 'ACCESS_PROFILE_PAGE'),
    ('FAMILY', 'READ_PROFILE'),
    ('FAMILY', 'EDIT_PROFILE'),
    ('FAMILY', 'DELETE_PROFILE'),
    ('FAMILY', 'LIST_USERS'),
    ('FAMILY', 'READ_USERS'),
    ('FAMILY', 'EDIT_USERS'),
    ('FAMILY', 'DELETE_USERS'),

    -- FRIEND

    -- HOST
    ('HOST', 'ACCESS_DASHBOARD'),
    ('HOST', 'ACCESS_PROFILE_PAGE'),
    ('HOST', 'READ_PROFILE')

    -- VISITOR

    -- UNKNOWN
;


-- MASTER: tutti i permessi presenti nel catalogo
INSERT INTO permissions_roles( role, permission )
SELECT 'MASTER', permissions.name
FROM permissions;

-- OWNER: tutti i permessi tranne l'invito di nuovi utenti
INSERT INTO permissions_roles( role, permission )
SELECT 'OWNER', permissions.name
FROM permissions
WHERE permissions.name NOT IN (
    'INVITE_USER'
);

-- FAMILY: tutti i permessi tranne quelli riservati; evita di reinserire
-- le assegnazioni FAMILY dichiarate esplicitamente sopra.
-- GIVE_AUTHORIZATIONS è di FAMILY dal 13/11/2026 (Vito): conferma le richieste
-- di permessi e concede i propri permessi con il QR.
INSERT INTO permissions_roles( role, permission )
SELECT 'FAMILY', permissions.name
FROM permissions
WHERE permissions.name NOT IN (
    'INVITE_USER',
    'CHANGE_USER_ROLE',
    'DELETE_HOUSE_DEVICES'
)
AND NOT EXISTS (
    SELECT 1
    FROM permissions_roles
    WHERE permissions_roles.role = 'FAMILY'
      AND permissions_roles.permission = permissions.name
);
