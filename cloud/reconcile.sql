-- Read-only recovery checks for the new MatiWheels schema. No identities in output.
PRAGMA foreign_key_check;
SELECT role, COUNT(*) AS accounts FROM accounts GROUP BY role;
SELECT stage, COUNT(*) AS rides, SUM(json_extract(data,'$.fare')) AS quoted_pesos FROM rides GROUP BY stage;
SELECT COUNT(*) AS wallet_entries, SUM(delta) AS centavos FROM wallet;
SELECT COUNT(*) AS incorrect_balances FROM accounts a WHERE role='driver' AND
 json_extract(profile,'$.balance') <> COALESCE((SELECT SUM(delta) FROM wallet WHERE driver=a.id),0);
SELECT COUNT(*) AS incorrect_commissions FROM rides r LEFT JOIN wallet w ON r.id=w.event
 WHERE (r.stage=6 AND (w.event IS NULL OR w.driver<>r.d OR w.delta<>-json_extract(data,'$.fare')*json_extract(data,'$.rate')))
 OR (r.stage<>6 AND w.event IS NOT NULL);
SELECT COUNT(*) AS invalid_pairings FROM rides r JOIN accounts p ON r.p=p.id JOIN accounts d ON r.d=d.id WHERE p.role<>'passenger' OR d.role<>'driver';
SELECT COUNT(*) AS orphan_photos FROM media m LEFT JOIN accounts a ON a.id=m.driver WHERE m.tag IS NOT json_extract(a.profile,'$.photoTag');
SELECT COUNT(*) AS missing_photos FROM accounts a LEFT JOIN media m ON m.driver=a.id WHERE json_extract(a.profile,'$.photoTag') IS NOT m.tag;
SELECT COUNT(*) AS photos FROM media;
SELECT COUNT(*) AS relationships FROM links;
SELECT COUNT(*) AS events,MAX(seq) AS latest_sequence FROM audit;
