import { findBridgesForChain } from "./bridges/registry";
import { buildHandoffLinks } from "./handoff";
import { IndicativeOracleAdapter } from "./oracles/indicative";
import { computeSpreadBps, type OracleAdapter } from "./oracles/types";
import { SEED_ANCHORS } from "./registry";
import { rankRoutes } from "./scorer";
import type {
  AnchorProfile,
  DataSource,
  ReliabilityMetrics,
  RouteHop,
  RouteQuery,
  RouteQuote,
} from "./types";
import type { FxVenueAdapter } from "./venues/types";

export interface AggregatorOptions {
  anchors?: readonly AnchorProfile[];
  oracle?: OracleAdapter;
  fxVenue?: FxVenueAdapter;
  reliabilityByAnchor?: Map<string, ReliabilityMetrics>;
}

/**
 * Compute ranked end-to-end remittance / FX routes across Stellar anchors,
 * multi-dollar stablecoins, DEX venues, and optional cross-chain bridge hops.
 */
export async function aggregateRoutes(
  query: RouteQuery,
  options: AggregatorOptions = {},
): Promise<RouteQuote[]> {
  const anchors = options.anchors ?? SEED_ANCHORS;
  const oracle = options.oracle ?? new IndicativeOracleAdapter();
  const sourceChain = query.sourceChain ?? "stellar";
  const from = query.from.toUpperCase();
  const to = query.to.toUpperCase();

  const oracleQuote = await oracle.getMidMarketRate(from, to);
  const matchingOffRamps = anchors.filter((a) =>
    a.withdrawAssets.map((x) => x.toUpperCase()).includes(to),
  );

  const candidates: RouteQuote[] = [];

  for (const anchor of matchingOffRamps) {
    if (
      query.amount < anchor.withdrawFee.minAmount ||
      query.amount > anchor.withdrawFee.maxAmount
    ) {
      continue;
    }

    const stablecoin = anchor.depositAssets[0] ?? "USDC";
    const hops: RouteHop[] = [];
    let currentAmount = query.amount;
    let totalEta = anchor.typicalEtaMinutes;
    let totalFeesInSource = 0;
    let bridgeUsed: RouteQuote["bridgeUsed"] = null;
    let dataSource: DataSource = oracleQuote.source;

    // 1. Optional cross-chain entry hop (Circle CCTP / Axelar / LayerZero)
    if (sourceChain !== "stellar") {
      const bridge = findBridgesForChain(sourceChain, stablecoin)[0];
      if (!bridge) continue;
      const bridgeFee = bridge.fixedFeeUsd + currentAmount * bridge.percentFee;
      const afterBridge = Math.max(0, currentAmount - bridgeFee);
      hops.push({
        step: hops.length + 1,
        kind: "bridge",
        provider: bridge.label,
        fromAsset: `${stablecoin} (${sourceChain})`,
        toAsset: `${stablecoin} (stellar)`,
        inputAmount: Number(currentAmount.toFixed(2)),
        outputAmount: Number(afterBridge.toFixed(2)),
        feeAmount: Number(bridgeFee.toFixed(2)),
        etaMinutes: bridge.etaMinutes,
      });
      currentAmount = afterBridge;
      totalFeesInSource += bridgeFee;
      totalEta += bridge.etaMinutes;
      bridgeUsed = bridge.provider;
    }

    // 2. On-ramp leg
    const onRampFee = anchor.depositFee.fixedFee + currentAmount * anchor.depositFee.percentFee;
    const afterOnRamp = Math.max(0, currentAmount - onRampFee);
    hops.push({
      step: hops.length + 1,
      kind: "on_ramp",
      provider: anchor.name,
      fromAsset: from,
      toAsset: stablecoin,
      inputAmount: Number(currentAmount.toFixed(2)),
      outputAmount: Number(afterOnRamp.toFixed(2)),
      feeAmount: Number(onRampFee.toFixed(2)),
      etaMinutes: Math.max(1, Math.round(anchor.typicalEtaMinutes / 3)),
    });
    currentAmount = afterOnRamp;
    totalFeesInSource += onRampFee;

    // 3. FX conversion via pluggable FxVenueAdapter (Horizon live, or oracle fallback with anchor spread)
    let fxVenue: RouteQuote["fxVenue"] = "indicative";
    let converted = 0;
    const liveFx = options.fxVenue
      ? await options.fxVenue.getQuote(stablecoin, to, currentAmount)
      : null;

    if (liveFx) {
      fxVenue = liveFx.venue;
      converted = liveFx.outputAmount;
      dataSource = liveFx.source;
    } else {
      const spreadFactor = 1 - anchor.indicativeSpreadBps / 10_000;
      converted = currentAmount * oracleQuote.rate * spreadFactor;
    }
    const fxFeeInSource =
      oracleQuote.rate > 0 ? Math.max(0, currentAmount - converted / oracleQuote.rate) : 0;
    hops.push({
      step: hops.length + 1,
      kind: "fx_swap",
      provider: fxVenue === "horizon" ? "Stellar Horizon DEX" : "Indicative Mid-Market",
      fromAsset: stablecoin,
      toAsset: to,
      inputAmount: Number(currentAmount.toFixed(2)),
      outputAmount: Number(converted.toFixed(2)),
      feeAmount: Number(fxFeeInSource.toFixed(4)),
      etaMinutes: 1,
    });
    totalFeesInSource += fxFeeInSource;

    // 4. Off-ramp fee in destination currency
    const withdrawFeeInSource =
      anchor.withdrawFee.fixedFee +
      (oracleQuote.rate > 0 ? (converted / oracleQuote.rate) * anchor.withdrawFee.percentFee : 0);
    const withdrawFeeInDest = withdrawFeeInSource * oracleQuote.rate;
    const netReceived = Math.max(0, converted - withdrawFeeInDest);
    hops.push({
      step: hops.length + 1,
      kind: "off_ramp",
      provider: anchor.name,
      fromAsset: to,
      toAsset: to,
      inputAmount: Number(converted.toFixed(2)),
      outputAmount: Number(netReceived.toFixed(2)),
      feeAmount: Number(withdrawFeeInDest.toFixed(2)),
      etaMinutes: Math.max(1, anchor.typicalEtaMinutes - Math.round(anchor.typicalEtaMinutes / 3)),
    });
    totalFeesInSource += withdrawFeeInSource;

    const effectiveRate = query.amount > 0 ? netReceived / query.amount : 0;
    const spreadBps = computeSpreadBps(effectiveRate, oracleQuote.rate);

    const reliability = options.reliabilityByAnchor?.get(anchor.id) ?? {
      score: anchor.baselineReliability,
      uptimePct: anchor.baselineReliability,
      medianLatencyMs: null,
      sampleCount: 0,
    };

    candidates.push({
      id: `${anchor.id}:${sourceChain}:${from}-${to}`,
      from,
      to,
      sourceChain,
      sendAmount: query.amount,
      stablecoinUsed: stablecoin,
      netReceived: Number(netReceived.toFixed(2)),
      effectiveRate: Number(effectiveRate.toFixed(6)),
      midMarketRate: Number(oracleQuote.rate.toFixed(6)),
      oracleProvider: oracleQuote.provider,
      spreadBps,
      totalFeesInSource: Number(totalFeesInSource.toFixed(2)),
      etaMinutes: totalEta,
      reliability,
      fxVenue,
      bridgeUsed,
      onRampAnchorId: anchor.id,
      offRampAnchorId: anchor.id,
      offRampAnchorName: anchor.name,
      dataSource,
      score: 0,
      hops,
      handoff: buildHandoffLinks({
        anchorHomeUrl: anchor.homeUrl,
        from,
        to,
        amount: query.amount,
        stablecoin,
      }),
    });
  }

  return rankRoutes(candidates, query.sort ?? "best_value");
}
