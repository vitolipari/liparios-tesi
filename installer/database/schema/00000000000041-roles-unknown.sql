-- Correzione del refuso UNWNOWN nel ruolo "sconosciuto" (03/10/2026).
-- I ruoli vengono ricreati dal popolamento; profiles_roles invece è recuperata
-- dal database precedente, quindi le associazioni vecchie vanno riallineate.
-- Idempotente: alla creazione la tabella è vuota, nel post-ripristino corregge.
UPDATE profiles_roles SET role = 'UNKNOWN' WHERE role = 'UNWNOWN';
