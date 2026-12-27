import type { RankingMode, RouteQuote } from "./types";

/**
 * Compute composite scores (0-100) and sort routes by the selected ranking mode.
 */
export function rankRoutes(routes: RouteQuote[], mode: RankingMode = "best_value"): RouteQuote[] {
  if (routes.length === 0) return [];

  const maxNet = Math.max(...routes.map((r) => r.netReceived), 0.0001);
  const minEta = Math.min(...routes.map((r) => r.etaMinutes), 1);
  const maxEta = Math.max(...routes.map((r) => r.etaMinutes), minEta);

  const scored = routes.map((route) => {
    const netNorm = (route.netReceived / maxNet) * 100;
    const speedNorm =
      maxEta === minEta ? 100 : ((maxEta - route.etaMinutes) / (maxEta - minEta)) * 100;
    const weighted = Number(
      (0.5 * netNorm + 0.3 * route.reliability.score + 0.2 * speedNorm).toFixed(2),
    );
    return { ...route, score: weighted };
  });

  return scored.sort((a, b) => {
    if (mode === "fastest") {
      return a.etaMinutes - b.etaMinutes || b.netReceived - a.netReceived;
    }
    if (mode === "most_reliable") {
      return b.score - a.score || b.netReceived - a.netReceived;
    }
    return b.netReceived - a.netReceived;
  });
}
