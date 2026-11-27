const normalize = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export interface EvidenceCheck {
  readonly verified: readonly string[];
  readonly missing: readonly string[];
}

export function checkEvidence(evidence: readonly string[], corpus: string): EvidenceCheck {
  const haystack = ` ${normalize(corpus)} `;
  const verified: string[] = [];
  const missing: string[] = [];
  for (const item of evidence) {
    const needle = normalize(item);
    (needle.length > 0 && haystack.includes(` ${needle} `) ? verified : missing).push(item);
  }
  return { verified, missing };
}
