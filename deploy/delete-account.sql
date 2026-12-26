-- Deletes one Owner's account and everything in it, for a request made by
-- email (site/delete-account). Run by deploy/delete-account.sh, with the API
-- stopped: it keeps every record in memory and would write them back.
--
-- The address is in the setting legacrypt.email. One transaction: it all
-- goes, or nothing does.
DO $$
DECLARE
  mail    text := lower(trim(current_setting('legacrypt.email')));
  uid     text;
  owner   text;
  phones  text[];
  mails   text[];
BEGIN
  SELECT value->>'id', value->>'name' INTO uid, owner
    FROM records WHERE store = 'auth.users' AND value->>'email' = mail;
  IF uid IS NULL THEN
    RAISE EXCEPTION 'No account has the address %. Nothing was deleted.', mail;
  END IF;

  -- Deleting the account would lose the link to the plan, and the payment
  -- company would go on charging.
  IF EXISTS (SELECT 1 FROM records WHERE store = 'billing.account' AND key = uid
             AND ((value ? 'providerSubscriptionId' AND NOT value ? 'subscriptionEndedAt')
                  OR jsonb_array_length(coalesce(value->'replaced', '[]')) > 0)) THEN
    RAISE EXCEPTION 'This account has a running plan. Stop it first. Nothing was deleted.';
  END IF;

  SELECT coalesce(array_agg(value->>'id'), '{}') INTO phones
    FROM records WHERE store = 'auth.devices' AND value->>'userId' = uid;
  SELECT coalesce(array_agg(lower(p->>'email')), '{}') || mail INTO mails
    FROM records, jsonb_array_elements(coalesce(value->'witnesses', '[]') || coalesce(value->'beneficiaries', '[]')) p
    WHERE store = 'vault' AND key = uid;

  -- The record of emails sent. Emptied rather than deleted: the rows are
  -- numbered (lib/persistence/rows.ts), and a gap would make the server
  -- write new entries over old ones. The subjects name the Owner, so an
  -- entry about someone the Owner has since removed is found by that.
  UPDATE records SET value = value || '{"to": "(deleted)", "subject": "(deleted)"}'
    WHERE store = 'outbox.entry'
      AND (lower(value->>'to') = ANY (mails)
           OR (owner <> '' AND position(owner IN value->>'subject') > 0));

  -- The contact log: every attempt made for this account, and what was
  -- reported about each. The server closes the gaps when it starts.
  DELETE FROM records r
    WHERE r.store = 'contact.entry'
      AND (r.value->>'ownerId' = uid
           OR r.value->>'attemptId' IN (SELECT a.value->>'entryId' FROM records a
                                        WHERE a.store = 'contact.entry' AND a.value->>'ownerId' = uid));

  DELETE FROM records
    WHERE (store IN ('vault', 'billing.account') AND key = uid)
       OR (store = 'auth.users' AND value->>'id' = uid)
       OR (store = 'auth.usersByEmail' AND value #>> '{}' = uid)
       OR (store IN ('auth.identities', 'auth.devices', 'auth.sessions', 'auth.refreshTokens',
                     'auth.linkTickets', 'auth.recoveries') AND value->>'userId' = uid)
       OR (store = 'auth.pushTokens' AND (key::jsonb #>> '{}') = ANY (phones))
       OR (store = 'auth.recoveryFailures' AND (key::jsonb #>> '{}') = uid)
       OR (store = 'auth.loginFailures' AND (key::jsonb #>> '{}') = mail)
       OR (store = 'auth.emailCodes' AND split_part(key::jsonb #>> '{}', ':', 2) = mail)
       OR (store = 'auth.codeCounts' AND split_part(key::jsonb #>> '{}', ':', 2) = mail)
       OR (store = 'auth.signupTickets' AND lower(value->>'email') = mail);
END $$;
