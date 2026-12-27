-- Audit step 2.29, second half. The two lists widened in 20270113030000 are checked against the
-- rows that already exist. In a file of its own, so that the lock taken to add them was not held
-- through the check (docs/migrations.md).
--
-- payment_gateway_config_secret_ref_prefix is left unchecked on purpose: a school whose key was
-- saved under another name before this change must not stop the migration. Its gateway stops
-- working until the owner saves a name that starts with PAY_SECRET_.
set lock_timeout = '5s';

alter table public.payment_webhook_event validate constraint payment_webhook_event_status_allowed;
alter table public.payment_alert validate constraint payment_alert_kind_allowed;
