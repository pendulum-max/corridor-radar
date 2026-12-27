import {
  aggregateRoutes,
  CompositeOracleAdapter,
  computeSpreadBps,
  fetchSepInfo,
  findBridgesForChain,
  IndicativeOracleAdapter,
  PythOracleAdapter,
  ReflectorOracleAdapter,
  STABLECOIN_ASSETS,
} from "../src";

describe("@corridor-radar/core", () => {
  it("includes 2026 multi-dollar stablecoins and cross-chain bridges", () => {
    const codes = STABLECOIN_ASSETS.map((a) => a.code);
    expect(codes).toEqual(
      expect.arrayContaining(["USDC", "EURC", "PYUSD", "USDT0", "USDe", "MGUSD", "YLDS"]),
    );

    const baseBridges = findBridgesForChain("base", "USDC");
    expect(baseBridges.map((b) => b.provider)).toContain("circle_cctp");
    expect(findBridgesForChain("stellar", "USDC")).toHaveLength(0);
  });

  it("computes oracle spread in basis points", () => {
    expect(computeSpreadBps(1560, 1600)).toBe(250);
    expect(computeSpreadBps(1600, 1600)).toBe(0);
  });

  it("aggregates, scores, and sorts routes with cross-chain bridge hops and wallet handoffs", async () => {
    const oracle = new IndicativeOracleAdapter();

    const bestValue = await aggregateRoutes(
      { from: "USD", to: "NGN", amount: 200, sourceChain: "base", sort: "best_value" },
      { oracle },
    );
    expect(bestValue.length).toBeGreaterThanOrEqual(2);
    expect(bestValue[0]!.netReceived).toBeGreaterThanOrEqual(bestValue[1]!.netReceived);
    expect(bestValue[0]!.bridgeUsed).toBe("circle_cctp");
    expect(bestValue[0]!.hops[0]?.kind).toBe("bridge");
    expect(bestValue[0]!.handoff.varial).toContain("varial.wallet");
    expect(bestValue[0]!.handoff.metamask).toContain("link.metamask.io/stellar");

    const fastest = await aggregateRoutes(
      { from: "USD", to: "NGN", amount: 200, sort: "fastest" },
      { oracle },
    );
    expect(fastest[0]!.etaMinutes).toBeLessThanOrEqual(fastest[1]!.etaMinutes);

    const reliable = await aggregateRoutes(
      { from: "USD", to: "NGN", amount: 200, sort: "most_reliable" },
      { oracle },
    );
    expect(reliable[0]!.score).toBeGreaterThanOrEqual(reliable[1]!.score);
  });

  it("parses live Pyth Hermes quotes and falls back gracefully on failure", async () => {
    const fetchSpy = jest.spyOn(global, "fetch").mockResolvedValue({
      ok: true,
      json: async () => ({
        parsed: [
          {
            id: "0xd2db4dbf1aea74e0f666b0e8f73b9580d407f5e5cf931940b06dc633d7a95906",
            price: { price: "580000000", expo: -8 },
          },
        ],
      }),
    } as Response);

    try {
      const pyth = new PythOracleAdapter();
      const quote = await pyth.getMidMarketRate("USD", "BRL");
      expect(quote.provider).toBe("pyth");
      expect(quote.source).toBe("live");
      expect(quote.rate).toBeCloseTo(5.8, 4);

      // Unsupported pair falls back cleanly to indicative oracle
      const fallback = await pyth.getMidMarketRate("USD", "NGN");
      expect(fallback.provider).toBe("indicative");
      expect(fallback.source).toBe("estimated");
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("chains Reflector -> Pyth -> Indicative via CompositeOracleAdapter and parses SEP /info", async () => {
    const reflector = new ReflectorOracleAdapter(); // unconfigured -> throws
    const indicative = new IndicativeOracleAdapter();
    const composite = new CompositeOracleAdapter([reflector, indicative]);
    const quote = await composite.getMidMarketRate("USD", "NGN");
    expect(quote.provider).toBe("indicative");
    expect(quote.rate).toBeGreaterThan(0);

    const fetchSpy = jest.spyOn(global, "fetch").mockResolvedValue({
      ok: true,
      json: async () => ({
        deposit: { USDC: { enabled: true, fee_fixed: 0.5, fee_percent: 0.2, min_amount: 10 } },
        withdraw: { NGN: { enabled: true, fee_fixed: 1, min_amount: 5000 } },
      }),
    } as Response);
    try {
      const info = await fetchSepInfo("https://anchor.example/sep24/");
      expect(info.reachable).toBe(true);
      expect(info.deposit[0]?.code).toBe("USDC");
      expect(info.withdraw[0]?.code).toBe("NGN");
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
