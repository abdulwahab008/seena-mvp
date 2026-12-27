import { LEADERSHIP } from '@/lib/navigation';

/**
 * The roles that run communication: they have the Outbox in their menu, and they are the only
 * ones the database lets read or write the outbox (app.fn_front_desk_staff(), audit fix COMM-02).
 * Keep the three in step.
 */
export const OUTBOX_ROLES: readonly string[] = [...LEADERSHIP, 'admissions_officer', 'receptionist'];

export const canOpenOutbox = (role: unknown): boolean => typeof role === 'string' && OUTBOX_ROLES.includes(role);
