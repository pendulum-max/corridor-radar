import type { BridgeProvider, SourceChain } from "../types";

export interface BridgeLegOption {
  provider: BridgeProvider;
  label: string;
  sourceChains: SourceChain[];
  supportedAssets: string[];
  fixedFeeUsd: number;
  percentFee: number;
  etaMinutes: number;
}

export const CROSS_CHAIN_BRIDGES: readonly BridgeLegOption[] = [
  {
    provider: "allbridge_core",
    label: "Allbridge Core",
    sourceChains: ["base", "arbitrum", "ethereum", "polygon", "solana"],
    supportedAssets: ["USDC", "EURC"],
    fixedFeeUsd: 0.3,
    percentFee: 0.001,
    etaMinutes: 3,
  },
  {
    provider: "axelar",
    label: "Axelar GMP",
    sourceChains: ["base", "arbitrum", "ethereum", "polygon"],
    supportedAssets: ["USDC", "USDT0", "PYUSD"],
    fixedFeeUsd: 0.45,
    percentFee: 0.0005,
    etaMinutes: 5,
  },
  {
    provider: "layerzero",
    label: "LayerZero OFT",
    sourceChains: ["base", "arbitrum", "ethereum", "polygon"],
    supportedAssets: ["USDT0", "USDe", "PYUSD", "USDC"],
    fixedFeeUsd: 0.35,
    percentFee: 0.0004,
    etaMinutes: 4,
  },
];

export function findBridgesForChain(
  sourceChain: SourceChain,
  assetCode: string,
): BridgeLegOption[] {
  if (sourceChain === "stellar") return [];
  return CROSS_CHAIN_BRIDGES.filter(
    (b) =>
      b.sourceChains.includes(sourceChain) && b.supportedAssets.includes(assetCode.toUpperCase()),
  );
}
