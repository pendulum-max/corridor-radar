import { fetchAllbridgeQuote } from "./bridges/allbridge";
import { findBridgesForChain } from "./bridges/registry";
import { buildHandoffLinks } from "./handoff";
import { IndicativeOracleAdapter } from "./oracles/indicative";
import { computeSpreadBps, type OracleAdapter } from "./oracles/types";
import { SEED_ANCHORS } from "./registry";
import { rankRoutes } from "./scorer";
import { fetchSep38Price, formatSep38Asset } from "./sepClient";
import type {
  AnchorProfile,
  DataSource,
  LiveAnchorMetadata,
  ReliabilityMetrics,
  RouteHop,
  RouteQuery,
  RouteQuote,
} from "./types";
import { resolveStellarAsset } from "./venues/horizon";
import type { FxVenueAdapter } from "./venues/types";

export interface AggregatorOptions {
  anchors?: readonly AnchorProfile[];
  oracle?: OracleAdapter;
  fxVenue?: FxVenueAdapter;
  reliabilityByAnchor?: Map<string, ReliabilityMetrics>;
  liveMetadataByAnchor?: Map<string, LiveAnchorMetadata>;
  sep38QuoteFetcher?: typeof fetchSep38Price;
  bridgeQuoteFetcher?: typeof fetchAllbridgeQuote;
}

/**
 * Compute ranked end-to-end remittance / FX routes across Stellar anchors,
 * multi-dollar stablecoins, DEX venues, SEP-38 quote servers, and optional cross-chain bridge hops.
 */
export async function aggregateRoutes(
  query: RouteQuery,
  options: AggregatorOptions = {},
): Promise<RouteQuote[]> {
  const anchors = options.anchors ?? SEED_ANCHORS;
  const oracle = options.oracle ?? new IndicativeOracleAdapter();
  const sep38Fetcher = options.sep38QuoteFetcher ?? fetchSep38Price;
  const bridgeFetcher = options.bridgeQuoteFetcher ?? fetchAllbridgeQuote;
  const sourceChain = query.sourceChain ?? "stellar";
  const from = query.from.toUpperCase();
  const to = query.to.toUpperCase();

  const oracleQuote = await oracle.getMidMarketRate(from, to);
  const matchingOffRamps = anchors.filter((a) =>
    a.withdrawAssets.map((x) => x.toUpperCase()).includes(to),
  );

  const candidates: RouteQuote[] = [];

  for (const anchor of matchingOffRamps) {
    const liveMeta = options.liveMetadataByAnchor?.get(anchor.id);
    const anchorDestRef = anchor.anchorAssetMap?.[to];
    const liveWithdrawInfo = liveMeta?.withdrawAssets.find((w) => {
      const wCode = w.code.toUpperCase();
      return wCode === to || (anchorDestRef && wCode === anchorDestRef.code.toUpperCase());
    });

    if (liveWithdrawInfo && !liveWithdrawInfo.enabled) {
      continue;
    }

    const stablecoin = anchor.depositAssets[0] ?? "USDC";
    const liveDepositInfo = liveMeta?.depositAssets.find(
      (d) => d.code.toUpperCase() === stablecoin.toUpperCase(),
    );

    const depositFee = {
      fixedFee: liveDepositInfo?.feeFixed ?? anchor.depositFee.fixedFee,
      percentFee:
        liveDepositInfo?.feePercent !== null && liveDepositInfo?.feePercent !== undefined
          ? liveDepositInfo.feePercent / 100
          : anchor.depositFee.percentFee,
      minAmount: liveDepositInfo?.minAmount ?? anchor.depositFee.minAmount,
      maxAmount: liveDepositInfo?.maxAmount ?? anchor.depositFee.maxAmount,
    };

    const withdrawFee = {
      fixedFee: liveWithdrawInfo?.feeFixed ?? anchor.withdrawFee.fixedFee,
      percentFee:
        liveWithdrawInfo?.feePercent !== null && liveWithdrawInfo?.feePercent !== undefined
          ? liveWithdrawInfo.feePercent / 100
          : anchor.withdrawFee.percentFee,
      minAmount: liveWithdrawInfo?.minAmount ?? anchor.withdrawFee.minAmount,
      maxAmount: liveWithdrawInfo?.maxAmount ?? anchor.withdrawFee.maxAmount,
    };

    // Deposit limits apply to source amount; live withdraw limits apply to destination currency amount.
    if (query.amount < depositFee.minAmount || query.amount > depositFee.maxAmount) {
      continue;
    }
    const estimatedDestAmount = query.amount * oracleQuote.rate;
    const destLimitSubject =
      liveWithdrawInfo?.minAmount !== null && liveWithdrawInfo?.minAmount !== undefined
        ? estimatedDestAmount
        : query.amount;
    if (destLimitSubject < withdrawFee.minAmount || destLimitSubject > withdrawFee.maxAmount) {
      continue;
    }

    const hops: RouteHop[] = [];
    let currentAmount = query.amount;
    let totalEta = anchor.typicalEtaMinutes;
    let totalFeesInSource = 0;
    let bridgeUsed: RouteQuote["bridgeUsed"] = null;
    let bridgeQuoteSource: DataSource | null = null;
    let dataSource: DataSource = oracleQuote.source;

    // 1. Optional cross-chain entry hop (Allbridge Core / Axelar / LayerZero)
    if (sourceChain !== "stellar") {
      const bridge = findBridgesForChain(sourceChain, stablecoin)[0];
      if (!bridge) continue;

      const liveBridge =
        bridge.provider === "allbridge_core"
          ? await bridgeFetcher(sourceChain, stablecoin, currentAmount)
          : null;
      const bridgeFee = liveBridge
        ? liveBridge.feeUsd
        : bridge.fixedFeeUsd + currentAmount * bridge.percentFee;
      const bridgeEta = liveBridge ? liveBridge.etaMinutes : bridge.etaMinutes;
      bridgeQuoteSource = liveBridge ? liveBridge.source : "estimated";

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
        etaMinutes: bridgeEta,
      });
      currentAmount = afterBridge;
      totalFeesInSource += bridgeFee;
      totalEta += bridgeEta;
      bridgeUsed = bridge.provider;
    }

    // 2. On-ramp leg
    const onRampFee = depositFee.fixedFee + currentAmount * depositFee.percentFee;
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

    // 3. FX conversion via SEP-38 -> pluggable FxVenueAdapter (Soroswap / Horizon) -> indicative fallback
    let fxVenue: RouteQuote["fxVenue"] = "indicative";
    let converted = 0;

    const stableResolved = resolveStellarAsset(stablecoin);
    const sep38Quote = liveMeta?.sep38QuoteServerUrl
      ? await sep38Fetcher(liveMeta.sep38QuoteServerUrl, {
          sellAsset: formatSep38Asset(stablecoin, stableResolved?.issuer),
          buyAsset: formatSep38Asset(to),
          sellAmount: currentAmount.toFixed(7),
          context: "sep24",
        })
      : null;

    if (sep38Quote) {
      fxVenue = "sep38";
      converted = sep38Quote.buyAmount;
      dataSource = "live";
    } else {
      const liveFx = options.fxVenue
        ? await options.fxVenue.getQuote(stablecoin, to, currentAmount, {
            destAssetOverride: anchorDestRef,
          })
        : null;

      if (liveFx) {
        fxVenue = liveFx.venue;
        converted = liveFx.outputAmount;
        dataSource = liveFx.source;
      } else {
        const spreadFactor = 1 - anchor.indicativeSpreadBps / 10_000;
        converted = currentAmount * oracleQuote.rate * spreadFactor;
        dataSource = "estimated";
      }
    }

    if (bridgeQuoteSource === "estimated") {
      dataSource = "estimated";
    }

    const fxFeeInSource =
      oracleQuote.rate > 0 ? Math.max(0, currentAmount - converted / oracleQuote.rate) : 0;
    const fxProviderLabel =
      fxVenue === "sep38"
        ? `${anchor.name} (SEP-38)`
        : fxVenue === "soroswap"
          ? "Soroswap Aggregator"
          : fxVenue === "horizon"
            ? "Stellar Horizon DEX"
            : "Indicative Mid-Market";

    hops.push({
      step: hops.length + 1,
      kind: "fx_swap",
      provider: fxProviderLabel,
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
      withdrawFee.fixedFee +
      (oracleQuote.rate > 0 ? (converted / oracleQuote.rate) * withdrawFee.percentFee : 0);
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
      bridgeQuoteSource,
      onRampAnchorId: anchor.id,
      offRampAnchorId: anchor.id,
      offRampAnchorName: anchor.name,
      dataSource,
      score: 0,
      hops,
      handoff: buildHandoffLinks({
        anchorHomeUrl: anchor.homeUrl,
        sep24Endpoint: liveMeta?.sep24ServerUrl ?? liveMeta?.transferServerUrl ?? null,
        amount: query.amount,
        stablecoin,
      }),
    });
  }

  return rankRoutes(candidates, query.sort ?? "best_value");
}
