/*
 * Account lock (D-063, owner 2026-12-14): nobody changes or resets a
 * password and nobody deletes a user in the ERP, not even an admin.
 * Passwords are set only from the owner's PC (npm run db:set-accounts).
 * Creating a new user (with its first password) still works.
 */
export const ACCOUNTS_LOCKED = true;

export const ACCOUNTS_LOCKED_MESSAGE = "Passwords and users are locked: they can only be changed by the owner from the office PC.";
