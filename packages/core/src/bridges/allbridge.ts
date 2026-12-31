import type { DataSource, SourceChain } from "../types";

export interface BridgeQuoteResult {
  feeUsd: number;
  etaMinutes: number;
  source: DataSource;
}

const CHAIN_CODE_MAP: Record<Exclude<SourceChain, "stellar">, string> = {
  ethereum: "ETH",
  base: "BAS",
  arbitrum: "ARB",
  polygon: "POL",
  solana: "SOL",
};

interface AllbridgeChainInfo {
  tokens?: Array<{
    symbol?: string;
    feeShare?: string;
  }>;
  transferTimeInMs?: Record<string, number>;
}

let cachedTokenInfo: Record<string, AllbridgeChainInfo> | null = null;
let cachedAtMs = 0;

/**
 * Fetch live Allbridge Core fee/ETA metadata for `sourceChain -> Stellar` when reachable.
 * Returns `null` on timeout, unsupported chain/token, or network error so the caller can fall back cleanly.
 */
export async function fetchAllbridgeQuote(
  sourceChain: SourceChain,
  assetCode: string,
  amountUsd: number,
  timeoutMs = 3_000,
): Promise<BridgeQuoteResult | null> {
  if (sourceChain === "stellar") return null;
  const chainKey = CHAIN_CODE_MAP[sourceChain];
  if (!chainKey) return null;

  try {
    const now = Date.now();
    if (!cachedTokenInfo || now - cachedAtMs > 300_000) {
      const res = await fetch("https://core.api.allbridgecoreapi.net/token-info", {
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) return null;
      cachedTokenInfo = (await res.json()) as Record<string, AllbridgeChainInfo>;
      cachedAtMs = now;
    }

    const chainInfo = cachedTokenInfo[chainKey];
    const token = chainInfo?.tokens?.find(
      (t) => t.symbol?.toUpperCase() === assetCode.toUpperCase(),
    );
    if (!token) return null;

    const feeShare = Number(token.feeShare ?? 0.001);
    const pctFee = Number.isFinite(feeShare) && feeShare >= 0 ? feeShare : 0.001;
    const feeUsd = 0.25 + amountUsd * pctFee;
    const transferMs = chainInfo?.transferTimeInMs?.SRB;
    const etaMinutes =
      typeof transferMs === "number" && transferMs > 0
        ? Math.max(1, Math.round(transferMs / 60_000))
        : 3;

    return {
      feeUsd,
      etaMinutes,
      source: "live",
    };
  } catch {
    return null;
  }
}
