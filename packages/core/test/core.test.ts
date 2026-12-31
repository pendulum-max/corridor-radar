import {
  aggregateRoutes,
  CompositeFxVenueAdapter,
  CompositeOracleAdapter,
  computeSpreadBps,
  fetchSepInfo,
  findBridgesForChain,
  IndicativeOracleAdapter,
  OpenErApiOracleAdapter,
  PythOracleAdapter,
  ReflectorOracleAdapter,
  resolveStellarAsset,
  STABLECOIN_ASSETS,
  type FxVenueAdapter,
  type LiveAnchorMetadata,
} from "../src";

describe("@corridor-radar/core", () => {
  it("includes 2026 multi-dollar stablecoins, fiat tokens, and cross-chain bridges", () => {
    const codes = STABLECOIN_ASSETS.map((a) => a.code);
    expect(codes).toEqual(
      expect.arrayContaining(["USDC", "EURC", "yUSDC", "PYUSD", "USDT0", "USDe", "MGUSD", "YLDS"]),
    );

    const baseBridges = findBridgesForChain("base", "USDC");
    expect(baseBridges.map((b) => b.provider)).toContain("allbridge_core");
    expect(findBridgesForChain("stellar", "USDC")).toHaveLength(0);

    expect(resolveStellarAsset("NGN")).toMatchObject({
      type: "credit_alphanum4",
      code: "NGNC",
    });
    expect(resolveStellarAsset("yUSDC")).toMatchObject({
      type: "credit_alphanum12",
      code: "yUSDC",
    });
  });

  it("computes oracle spread in basis points", () => {
    expect(computeSpreadBps(1560, 1600)).toBe(250);
    expect(computeSpreadBps(1600, 1600)).toBe(0);
  });

  it("aggregates, scores, and sorts routes with cross-chain bridge hops and SEP-7 handoffs", async () => {
    const oracle = new IndicativeOracleAdapter();

    const bestValue = await aggregateRoutes(
      { from: "USD", to: "NGN", amount: 200, sourceChain: "base", sort: "best_value" },
      { oracle, bridgeQuoteFetcher: async () => null },
    );
    expect(bestValue.length).toBeGreaterThanOrEqual(2);
    expect(bestValue[0]!.netReceived).toBeGreaterThanOrEqual(bestValue[1]!.netReceived);
    expect(bestValue[0]!.bridgeUsed).toBe("allbridge_core");
    expect(bestValue[0]!.bridgeQuoteSource).toBe("estimated");
    expect(bestValue[0]!.hops[0]?.kind).toBe("bridge");
    expect(bestValue[0]!.handoff.sep7Uri).toMatch(/^web\+stellar:pay\?/);
    expect(bestValue[0]!.handoff.stellarExpertUrl).toContain(
      "stellar.expert/explorer/public/asset/USDC-",
    );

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

  it("uses live SEP-24 /info fees and SEP-38 quotes when metadata is present", async () => {
    const oracle = new IndicativeOracleAdapter();
    const liveMetadataByAnchor = new Map<string, LiveAnchorMetadata>([
      [
        "ngnc-africa",
        {
          anchorId: "ngnc-africa",
          transferServerUrl: null,
          sep24ServerUrl: "https://anchor.ngnc.online/sep24",
          sep38QuoteServerUrl: "https://anchor.ngnc.online/sep38",
          webAuthEndpoint: "https://anchor.ngnc.online/auth",
          depositAssets: [
            {
              code: "USDC",
              enabled: true,
              feeFixed: 0,
              feePercent: 0,
              minAmount: 10,
              maxAmount: 25000,
            },
          ],
          withdrawAssets: [
            {
              code: "NGNC",
              enabled: true,
              feeFixed: 0,
              feePercent: 1.0,
              minAmount: 10000,
              maxAmount: 5000000,
            },
          ],
          updatedAt: new Date().toISOString(),
        },
      ],
      [
        "clickpesa-africa",
        {
          anchorId: "clickpesa-africa",
          transferServerUrl: null,
          sep24ServerUrl: "https://clickpesa.com/sep24",
          sep38QuoteServerUrl: null,
          webAuthEndpoint: null,
          depositAssets: [],
          withdrawAssets: [
            {
              code: "NGN",
              enabled: false,
              feeFixed: null,
              feePercent: null,
              minAmount: null,
              maxAmount: null,
            },
          ],
          updatedAt: new Date().toISOString(),
        },
      ],
    ]);

    const routes = await aggregateRoutes(
      { from: "USD", to: "NGN", amount: 200, sort: "best_value" },
      {
        oracle,
        liveMetadataByAnchor,
        sep38QuoteFetcher: async () => ({
          price: 0.00064,
          totalPrice: 0.00064,
          sellAmount: 200,
          buyAmount: 312_000,
          feeTotal: null,
          source: "live",
        }),
      },
    );

    // clickpesa-africa should be filtered out because enabled === false in live metadata
    expect(routes.find((r) => r.offRampAnchorId === "clickpesa-africa")).toBeUndefined();
    const ngncRoute = routes.find((r) => r.offRampAnchorId === "ngnc-africa");
    expect(ngncRoute).toBeDefined();
    expect(ngncRoute!.fxVenue).toBe("sep38");
    expect(ngncRoute!.dataSource).toBe("live");
    expect(ngncRoute!.handoff.sep24Endpoint).toBe("https://anchor.ngnc.online/sep24");
  });

  it("parses live Pyth Hermes quotes without inverting EUR/USD and falls back gracefully", async () => {
    const fetchSpy = jest.spyOn(global, "fetch").mockResolvedValue({
      ok: true,
      json: async () => ({
        parsed: [
          {
            id: "0xd2db4dbf1aea74e0f666b0e8f73b9580d407f5e5cf931940b06dc633d7a95906",
            price: { price: "580000000", expo: -8 },
          },
          {
            id: "0xa995d00bb36a63cef7fd2c287dc105fc8f3d93779f062f09551b0af3e81ec30b",
            price: { price: "108000000", expo: -8 }, // FX.EUR/USD = 1.08 USD per 1 EUR
          },
        ],
      }),
    } as Response);

    try {
      const pyth = new PythOracleAdapter();
      const brlQuote = await pyth.getMidMarketRate("USD", "BRL");
      expect(brlQuote.provider).toBe("pyth");
      expect(brlQuote.source).toBe("live");
      expect(brlQuote.rate).toBeCloseTo(5.8, 4);

      const eurQuote = await pyth.getMidMarketRate("USD", "EUR");
      expect(eurQuote.rate).toBeCloseTo(1 / 1.08, 4);

      const eurToUsd = await pyth.getMidMarketRate("EURC", "USDC");
      expect(eurToUsd.rate).toBeCloseTo(1.08, 4);

      // Unsupported pair falls back cleanly to indicative oracle
      const fallback = await pyth.getMidMarketRate("USD", "NGN");
      expect(fallback.provider).toBe("indicative");
      expect(fallback.source).toBe("estimated");
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("supports OpenErApiOracleAdapter caching and CompositeFxVenueAdapter best-output selection", async () => {
    const fetchSpy = jest.spyOn(global, "fetch").mockResolvedValue({
      ok: true,
      json: async () => ({
        result: "success",
        rates: { USD: 1, NGN: 1590 },
      }),
    } as Response);

    try {
      const openEr = new OpenErApiOracleAdapter();
      const first = await openEr.getMidMarketRate("USD", "NGN");
      expect(first.provider).toBe("open_er_api");
      expect(first.source).toBe("live");
      expect(first.rate).toBe(1590);

      const second = await openEr.getMidMarketRate("USD", "NGN");
      expect(second.source).toBe("cached");
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    } finally {
      fetchSpy.mockRestore();
    }

    const v1: FxVenueAdapter = {
      venue: "horizon",
      getQuote: async () => ({
        venue: "horizon",
        sourceAsset: "USDC",
        destAsset: "EURC",
        inputAmount: 100,
        outputAmount: 91,
        rate: 0.91,
        source: "live",
      }),
    };
    const v2: FxVenueAdapter = {
      venue: "soroswap",
      getQuote: async () => ({
        venue: "soroswap",
        sourceAsset: "USDC",
        destAsset: "EURC",
        inputAmount: 100,
        outputAmount: 92.5,
        rate: 0.925,
        source: "live",
      }),
    };
    const compositeVenue = new CompositeFxVenueAdapter([v1, v2]);
    const best = await compositeVenue.getQuote("USDC", "EURC", 100);
    expect(best?.venue).toBe("soroswap");
    expect(best?.outputAmount).toBe(92.5);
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
