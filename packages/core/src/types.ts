export type DataSource = "live" | "cached" | "estimated";
export type RankingMode = "best_value" | "fastest" | "most_reliable";
export type CorridorRegion = "africa" | "latam" | "asia" | "europe" | "stablecoins";
export type SourceChain = "stellar" | "base" | "arbitrum" | "ethereum" | "polygon" | "solana";
export type BridgeProvider = "circle_cctp" | "axelar" | "layerzero";
export type OracleProvider = "reflector" | "pyth" | "redstone" | "chainlink" | "indicative";
export type FxVenue = "horizon" | "curve" | "sushi" | "axis" | "zenex" | "indicative";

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
  varial: string;
  metamask: string;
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
