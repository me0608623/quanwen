// Defense in depth for generated text, not a substitute for evidence checks.
export function cautiousClaim(text: string, correlation: boolean): boolean {
  const t = text.normalize("NFKC").replace(/[\u200B-\u200D\uFEFF]/g, "").toLowerCase();
  const compact = t.replace(/\s/g, "")
    .replace(/导致/g,"導致").replace(/显著/g,"顯著").replace(/全体/g,"全體")
    .replace(/(?:不(?:能|足以)?|無法|並非)(?:代表|推論至|推廣至)(?:所有|全體|全部)/g, "");
  if (/(?:代表|推論至|推廣至)(?:所有|全體|全部)|適用於(?:所有|全體)/.test(compact)) return false;
  const attribution = compact.replace(/(?:無法|不能|無從)證明[\p{L}\p{N}]{1,10}?(?:導致|造成)/gu, "");
  if (/導致|造成|提升了|使得|引起|促成|必然|一定會|保證|永遠/.test(attribution)) return false;
  if (/\b(?:causes?|caused|leads?\s+to|results?\s+in|guarantees?|always|certain)\b/.test(t)) return false;
  return !correlation || !/顯著|significan|p(?:值|-?value|[<>≤≥=])/.test(compact);
}
