// Defense in depth for generated text, not a substitute for evidence checks.
export function cautiousClaim(text: string, correlation: boolean): boolean {
  const t = text.normalize("NFKC").replace(/[\u200B-\u200D\uFEFF]/g, "").toLowerCase();
  const compact = t.replace(/\s/g, "");
  const attribution = compact.replace(/(?:無法|不能|無從)證明[\p{L}\p{N}]{1,10}?(?:導致|造成)/gu, "");
  if (/導致|造成|提升了|使得|引起|促成|必然|一定會|保證|永遠/.test(attribution)) return false;
  if (/\b(?:causes?|caused|leads?\s+to|results?\s+in|guarantees?|always|certain)\b/.test(t)) return false;
  return !correlation || !/顯著|significan|p(?:值|-?value|[<>≤≥=])/.test(compact);
}
