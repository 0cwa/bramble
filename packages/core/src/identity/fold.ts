/** Text as names and labels compare: lower case, Latin diacritics and "ß" folded, "&" read as
 *  "and", punctuation as spaces. Hangul, kana and Han stay composed. */
export function fold(text: string): string {
	return text
		.toLowerCase()
		.normalize("NFD")
		.replace(/[̀-ͯ]/g, "")
		.normalize("NFC")
		.replace(/ß/g, "ss")
		.replace(/&/g, " and ")
		.replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
		.trim();
}
