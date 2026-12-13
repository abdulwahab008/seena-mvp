/**
 * Who the database lets keep stock and sell at the counter (audit finding HR-15).
 *
 * These mirror the role lists inside the database functions; the database is what decides. A page
 * uses them only to choose which forms to show, so that nobody is offered a button that would be
 * refused. Before this, a principal saw every stock form and each one failed.
 * supabase/tests/database/audit_storekeeper_and_warden.test.sql checks the same rules in the database.
 */

/** create_inv_item, update_inv_item, create_inv_store, post_stock_movement, post_stock_variance, post_goods_receipt. */
export const STOCK_KEEPERS: readonly string[] = ['owner', 'super_admin', 'accountant', 'librarian', 'storekeeper'];
/** transfer_stock: moving stock between stores. */
export const STOCK_MOVERS: readonly string[] = ['owner', 'super_admin', 'accountant', 'storekeeper'];
/** create_sale, return_sale_items, grant_student_entitlement. */
export const COUNTER_SELLERS: readonly string[] = ['owner', 'super_admin', 'accountant', 'admissions_officer', 'storekeeper'];

export const canKeepStock = (role: string | undefined | null) => !!role && STOCK_KEEPERS.includes(role);
export const canMoveStock = (role: string | undefined | null) => !!role && STOCK_MOVERS.includes(role);
export const canSellAtCounter = (role: string | undefined | null) => !!role && COUNTER_SELLERS.includes(role);

export const VIEW_ONLY_STOCK = 'You can see the stores and their stock. Adding items, receiving stock and stock takes are done by the storekeeper or the accountant.';
export const VIEW_ONLY_COUNTER = 'You can see the receipts. Sales and returns are made by the storekeeper, the admissions officer or the accountant.';
