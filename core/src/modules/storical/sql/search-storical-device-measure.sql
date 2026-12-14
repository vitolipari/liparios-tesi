/*
    @device         number  id del dispositivo
    @from           number  inizio dell'intervallo, timestamp in millisecondi
    @to             number  fine dell'intervallo, timestamp in millisecondi
    @pagenumber     number  pagina, da 1
    @pagesize       number  righe per pagina, divise fra i canali
*/
WITH page AS (
    SELECT
        /* intero: better-sqlite3 passa i numeri come REAL e LIMIT non accetta 12,5 */
        MAX(1, CAST(@pagesize / COUNT( DISTINCT( dech.channel_key ) ) AS INTEGER)) AS size
    FROM device_channels dech
    WHERE
        dech.device = @device
        AND dech.kind = 'MEASUREMENT'
)
SELECT
    st.id
    , st.timestamp
    , dech.channel_key
    , dech.kind
    , dech.unit
    , dech.value_type
    , st.value
FROM device_channels dech
INNER JOIN storical_device_data st
    /* la pagina di ogni canale si legge sull'indice (channel, timestamp), senza scorrere tutto lo storico del canale */
    ON st.id IN (
        SELECT chst.id
        FROM storical_device_data chst
        WHERE
            chst.channel = dech.id
            AND chst.timestamp >= @from
            AND chst.timestamp <= @to
        ORDER BY chst.timestamp DESC, chst.id DESC
        LIMIT (SELECT p.size FROM page p)
        OFFSET CAST(@pagenumber - 1 AS INTEGER) * (SELECT p.size FROM page p)
    )
WHERE
    dech.device = @device
    AND dech.kind = 'MEASUREMENT'
ORDER BY
    dech.channel_key ASC
    , st.timestamp DESC
    , st.id DESC
;
