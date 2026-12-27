import type { HandoffLinks } from "./types";

/**
 * Build deep-link handoff URLs for the anchor, Varial (formerly Freighter),
 * and MetaMask Stellar support.
 */
export function buildHandoffLinks(input: {
  anchorHomeUrl: string;
  from: string;
  to: string;
  amount: number;
  stablecoin: string;
}): HandoffLinks {
  const anchorUrl = new URL(input.anchorHomeUrl);
  anchorUrl.searchParams.set("from", input.from);
  anchorUrl.searchParams.set("to", input.to);
  anchorUrl.searchParams.set("amount", String(input.amount));
  anchorUrl.searchParams.set("asset", input.stablecoin);

  const params = new URLSearchParams({
    network: "stellar",
    from: input.from,
    to: input.to,
    amount: String(input.amount),
    asset: input.stablecoin,
  });

  return {
    anchorUrl: anchorUrl.toString(),
    varial: `https://varial.wallet/send?${params.toString()}`,
    metamask: `https://link.metamask.io/stellar/transfer?${params.toString()}`,
  };
}
