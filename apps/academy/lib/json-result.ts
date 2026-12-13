import type { Json } from '@/lib/database.types';

/**
 * The fields of a database function's jsonb answer (`jsonb_build_object(...)`), or none when the
 * answer is not an object. Read each field with `text()` or `count()` rather than casting the whole
 * answer to the shape it is expected to have (audit DB-16).
 */
export function jsonFields(value: Json | null | undefined): { [key: string]: Json | undefined } {
  return value !== null && value !== undefined && typeof value === 'object' && !Array.isArray(value)
    ? value
    : {};
}

/** A field that should be text (an id, a code, a name); undefined when it is missing or not text. */
export function text(value: Json | undefined): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/** A field that should be a number; undefined when it is missing or not a number. */
export function count(value: Json | undefined): number | undefined {
  return typeof value === 'number' ? value : undefined;
}
