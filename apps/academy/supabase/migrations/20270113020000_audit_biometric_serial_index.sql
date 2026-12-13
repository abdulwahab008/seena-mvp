-- Audit HR-21. A device serial number is typed in by the school. It was unique across every school,
-- so one school could not register a serial another school had typed (a second-hand device, or a
-- typing mistake elsewhere), and the refusal told it that the serial exists somewhere. Unique per
-- school from here on; the old rule is dropped in the next file.
-- Alone in its file: an index built without blocking writes cannot share a file (docs/migrations.md).
create unique index concurrently if not exists uq_biometric_device_tenant_serial
  on public.biometric_device (tenant_id, device_serial);
