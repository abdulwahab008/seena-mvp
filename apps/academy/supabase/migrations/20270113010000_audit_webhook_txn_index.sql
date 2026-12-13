-- Audit API-08. A payment gateway's transaction id is unique for one merchant, not for every school
-- on this system. The old rule ("one event per gateway and transaction id") let school A's event
-- make school B's event with the same id look like a repeat, and be dropped. The new rule is per
-- school. An event that was refused (a "paid" notice with no usable amount) no longer holds the id,
-- so the gateway's corrected notice is taken.
-- Alone in its file: an index built without blocking writes cannot share a file (docs/migrations.md).
create unique index concurrently if not exists payment_webhook_tenant_txn_uq
  on public.payment_webhook_event (tenant_id, gateway, gateway_txn_id)
  where signature_valid and gateway_txn_id is not null and status <> 'rejected';
