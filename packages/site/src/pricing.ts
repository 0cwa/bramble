// What time on the hosted mailbox costs. Billing enforces the same limits.

export const MIN_MONTHS = 6;
export const MAX_MONTHS = 36;
export const PRICE_PER_MONTH = 2;

/** "12 months, $24": the total before tax. */
export const totalFor = (months: number): string =>
	`${months} months, $${months * PRICE_PER_MONTH}`;
