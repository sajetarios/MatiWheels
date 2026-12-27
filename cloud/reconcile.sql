-- Read-only recovery checks for the new MatiWheels schema. No identities in output.
PRAGMA foreign_key_check;
SELECT role, COUNT(*) AS accounts FROM accounts GROUP BY role;
SELECT stage, COUNT(*) AS rides, SUM(json_extract(data,'$.fare')) AS quoted_pesos FROM rides GROUP BY stage;
SELECT COUNT(*) AS wallet_entries, SUM(delta) AS centavos FROM wallet;
SELECT COUNT(*) AS incorrect_balances FROM accounts a WHERE role='driver' AND
 json_extract(profile,'$.balance') <> COALESCE((SELECT SUM(delta) FROM wallet WHERE driver=a.id),0);
SELECT COUNT(*) AS incorrect_commissions FROM rides r LEFT JOIN wallet w ON w.event=CASE WHEN coalesce(json_extract(r.data,'$.testRide'),0)=1 THEN 'test-ride-'||r.id ELSE r.id END
 WHERE (r.stage=6 AND coalesce(json_extract(r.data,'$.monetized'),0)=0 AND (w.event IS NULL OR w.driver<>r.d OR w.delta<>-coalesce(json_extract(r.data,'$.feeCents'),round(json_extract(r.data,'$.fare')*json_extract(r.data,'$.rate')))))
 OR (r.stage<>6 AND w.event IS NOT NULL);
SELECT COUNT(*) AS invalid_pairings FROM rides r JOIN accounts p ON r.p=p.id JOIN accounts d ON r.d=d.id WHERE p.role<>'passenger' OR d.role<>'driver';
SELECT COUNT(*) AS orphan_photos FROM media m LEFT JOIN accounts a ON a.id=m.driver WHERE m.tag IS NOT json_extract(a.profile,'$.photoTag');
SELECT COUNT(*) AS missing_photos FROM accounts a LEFT JOIN media m ON m.driver=a.id WHERE json_extract(a.profile,'$.photoTag') IS NOT m.tag;
SELECT COUNT(*) AS photos FROM media;
SELECT COUNT(*) AS relationships FROM links;
SELECT COUNT(*) AS events,MAX(seq) AS latest_sequence FROM audit;
SELECT status, COUNT(*) AS payment_intents, COALESCE(SUM(amount_cents),0) AS amount_cents FROM payment_intents GROUP BY status;
SELECT COUNT(*) AS mismatched_payment_intents FROM payment_intents pi JOIN rides r ON pi.ride=r.id
 WHERE (r.stage=6 AND pi.status<>'settled') OR (r.stage=7 AND pi.status NOT IN ('cancelled','refunded'))
 OR pi.amount_cents<>round(json_extract(r.data,'$.fare')*100);
SELECT COUNT(*) AS orphan_payment_intents FROM payment_intents pi LEFT JOIN rides r ON pi.ride=r.id WHERE r.id IS NULL;
SELECT provider, COUNT(*) AS webhook_events FROM payment_webhook_events GROUP BY provider;
SELECT COUNT(*) AS incorrect_group_credits FROM rides r LEFT JOIN wallet w ON w.event='group-'||r.id
 WHERE r.stage=6 AND coalesce(json_extract(data,'$.monetized'),0)=0
 AND coalesce(json_extract(data,'$.discountCents'),0)>0 AND
 (w.driver IS NOT r.d OR w.delta IS NOT json_extract(data,'$.discountCents'));
