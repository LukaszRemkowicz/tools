// UI language, shared by the main process and the shell page. Pairs are copied from the Swift sources.
export let english = false;
export function setEnglish(on) { english = on; }
export const L = (polish, inEnglish) => (english ? inEnglish : polish);
