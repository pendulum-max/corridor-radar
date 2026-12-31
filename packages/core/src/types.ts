export type DataSource = "live" | "cached" | "estimated";
export type RankingMode = "best_value" | "fastest" | "most_reliable";
export type CorridorRegion = "africa" | "latam" | "asia" | "europe" | "stablecoins";
export type SourceChain = "stellar" | "base" | "arbitrum" | "ethereum" | "polygon" | "solana";
export type BridgeProvider = "allbridge_core" | "axelar" | "layerzero";
export type OracleProvider =
  "reflector" | "pyth" | "open_er_api" | "redstone" | "chainlink" | "indicative";
export type FxVenue =
  "sep38" | "soroswap" | "horizon" | "curve" | "sushi" | "axis" | "zenex" | "indicative";

export interface StellarAssetRef {
  code: string;
  issuer: string;
}

export interface StablecoinAsset {
  code: string;
  name: string;
  peggedTo: string;
  issuer: string | null;
  type: "fiat_backed" | "yield_bearing" | "synthetic";
}

export interface FeeSchedule {
  fixedFee: number;
  percentFee: number; // e.g. 0.005 = 0.5%
  minAmount: number;
  maxAmount: number;
}

export interface AnchorProfile {
  id: string;
  name: string;
  domain: string;
  homeUrl: string;
  regions: CorridorRegion[];
  supportedSep: Array<"SEP-1" | "SEP-6" | "SEP-10" | "SEP-12" | "SEP-24" | "SEP-31" | "SEP-38">;
  depositAssets: string[];
  withdrawAssets: string[];
  depositFee: FeeSchedule;
  withdrawFee: FeeSchedule;
  typicalEtaMinutes: number;
  indicativeSpreadBps: number;
  baselineReliability: number; // 0-100 fallback before live probe history accumulates
  anchorAssetMap?: Record<string, StellarAssetRef>;
}

export interface LiveAnchorAssetInfo {
  code: string;
  enabled: boolean;
  feeFixed: number | null;
  feePercent: number | null;
  minAmount: number | null;
  maxAmount: number | null;
}

export interface LiveAnchorMetadata {
  anchorId: string;
  transferServerUrl: string | null;
  sep24ServerUrl: string | null;
  sep38QuoteServerUrl: string | null;
  webAuthEndpoint: string | null;
  depositAssets: LiveAnchorAssetInfo[];
  withdrawAssets: LiveAnchorAssetInfo[];
  updatedAt: string;
}

export interface Corridor {
  id: string;
  from: string;
  to: string;
  region: CorridorRegion;
  label: string;
}

export interface RouteHop {
  step: number;
  kind: "bridge" | "on_ramp" | "fx_swap" | "off_ramp";
  provider: string;
  fromAsset: string;
  toAsset: string;
  inputAmount: number;
  outputAmount: number;
  feeAmount: number;
  etaMinutes: number;
}

export interface HandoffLinks {
  anchorUrl: string;
  sep24Endpoint: string | null;
  sep7Uri: string;
  stellarExpertUrl: string | null;
}

export interface ReliabilityMetrics {
  score: number; // 0-100
  uptimePct: number;
  medianLatencyMs: number | null;
  sampleCount: number;
}

export interface RouteQuote {
  id: string;
  from: string;
  to: string;
  sourceChain: SourceChain;
  sendAmount: number;
  stablecoinUsed: string;
  netReceived: number;
  effectiveRate: number;
  midMarketRate: number;
  oracleProvider: OracleProvider;
  /** Positive means user receives less than mid-market oracle rate (hidden FX markup + fees). */
  spreadBps: number;
  totalFeesInSource: number;
  etaMinutes: number;
  reliability: ReliabilityMetrics;
  fxVenue: FxVenue;
  bridgeUsed: BridgeProvider | null;
  bridgeQuoteSource?: DataSource | null;
  onRampAnchorId: string | null;
  offRampAnchorId: string;
  offRampAnchorName: string;
  dataSource: DataSource;
  score: number;
  hops: RouteHop[];
  handoff: HandoffLinks;
}

export interface RouteQuery {
  from: string;
  to: string;
  amount: number;
  sourceChain?: SourceChain;
  sort?: RankingMode;
}
