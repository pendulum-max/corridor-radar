import type { HandoffLinks } from "./types";
import { resolveStellarAsset } from "./venues/horizon";

/**
 * Build standards-compliant Stellar handoff links:
 * - Clean anchor URL
 * - Live SEP-24 interactive endpoint (when discovered)
 * - SEP-7 `web+stellar:pay` URI for compatible wallets (Freighter, Lobstr, Beans, etc.)
 * - Stellar.Expert asset verification link
 */
export function buildHandoffLinks(input: {
  anchorHomeUrl: string;
  sep24Endpoint?: string | null;
  amount: number;
  stablecoin: string;
}): HandoffLinks {
  const resolved = resolveStellarAsset(input.stablecoin);
  const sep7Params = new URLSearchParams({
    amount: input.amount.toFixed(7).replace(/\.?0+$/, ""),
    memo: "corridor-radar",
  });
  if (resolved && resolved.type !== "native" && resolved.issuer) {
    sep7Params.set("asset_code", resolved.code);
    sep7Params.set("asset_issuer", resolved.issuer);
  }

  const stellarExpertUrl =
    resolved && resolved.type !== "native" && resolved.issuer
      ? `https://stellar.expert/explorer/public/asset/${resolved.code}-${resolved.issuer}`
      : null;

  return {
    anchorUrl: input.anchorHomeUrl,
    sep24Endpoint: input.sep24Endpoint ?? null,
    sep7Uri: `web+stellar:pay?${sep7Params.toString()}`,
    stellarExpertUrl,
  };
}
