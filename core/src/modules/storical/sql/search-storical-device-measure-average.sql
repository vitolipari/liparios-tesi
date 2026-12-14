/*
    @device         number  id del dispositivo
    @from           number  inizio del range, timestamp in millisecondi (0: tutto lo storico)
    @to             number  fine del range, timestamp in millisecondi
    @points         number  fasce di tempo in cui si divide il range: una media per fascia e per canale
*/
WITH bounds AS (
    /* con @from a 0 ('inf') il range parte dalla misura più vecchia del dispositivo */
    SELECT
        MAX(@from, IFNULL(MIN(st.timestamp), @from)) AS start
    FROM device_channels dech
    INNER JOIN storical_device_data st
        ON st.channel = dech.id
    WHERE
        dech.device = @device
        AND dech.kind = 'MEASUREMENT'
)
SELECT
    MAX(st.id) AS id
    , MAX(st.timestamp) AS timestamp
    , dech.channel_key
    , dech.kind
    , dech.unit
    , dech.value_type
    , CAST(AVG(CAST(st.value AS REAL)) AS TEXT) AS value
    /* minimo e massimo veri della fascia: la media appiattisce i picchi */
    , CAST(MIN(CAST(st.value AS REAL)) AS TEXT) AS minimum
    , CAST(MAX(CAST(st.value AS REAL)) AS TEXT) AS maximum
FROM device_channels dech
CROSS JOIN bounds b
INNER JOIN storical_device_data st
    ON st.channel = dech.id
WHERE
    dech.device = @device
    AND dech.kind = 'MEASUREMENT'
    AND dech.value_type = 'NUMBER'
    AND st.timestamp >= b.start
    AND st.timestamp <= @to
GROUP BY
    dech.id
    /* fascia della misura, da 0 a @points - 1 */
    , CAST((st.timestamp - b.start) * @points / (@to - b.start + 1) AS INTEGER)
ORDER BY
    dech.channel_key ASC
    , timestamp ASC
;
