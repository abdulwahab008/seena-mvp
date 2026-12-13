/**
 * The product's name, once. Screens, operator alerts and the default sender name of a message all
 * read it from here, so the name cannot drift between them again.
 *
 * Some internal identifiers still carry the product's earlier name ("seena"): the hidden sign-in
 * addresses (`…users.seena.local`), browser storage keys, a cookie name and the export format id.
 * Nobody sees them and existing accounts and saved data depend on them, so they stay as they are.
 */
export const BRAND_NAME = 'Classora';

/** The sender name a message carries until the school saves its own (Communication, SMS provider). */
export const DEFAULT_SENDER_MASK = 'CLASSORA';
