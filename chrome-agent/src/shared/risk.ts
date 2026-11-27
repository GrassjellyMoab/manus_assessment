const RISKY =
  /\b(place (your )?order|buy( now)?|pay( now)?|purchase|checkout now|complete (order|purchase)|confirm (order|payment|purchase)|submit|send|post|publish|delete|remove account|unsubscribe|transfer|donate|sign out|log out|apply now)\b/i;
const SAFE_OVERRIDE = /\b(search|find|filter|sort|add to (cart|bag|basket|wishlist)|view|next|continue|back)\b/i;

export type Risk = "safe" | "needs_confirm";

export function classifyRisk(label: string): Risk {
  if (SAFE_OVERRIDE.test(label) && !RISKY.test(label)) return "safe";
  return RISKY.test(label) ? "needs_confirm" : "safe";
}
