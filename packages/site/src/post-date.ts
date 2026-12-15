/** "4 December 2026", as the blog, the help center and the privacy policy show dates. */
export function formatPostDate(date: Date) {
	return date.toLocaleDateString("en-GB", {
		day: "numeric",
		month: "long",
		year: "numeric",
		timeZone: "UTC",
	});
}
