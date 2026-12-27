export interface Sep1ProbeResult {
  domain: string;
  reachable: boolean;
  latencyMs: number;
  hasTransferServer: boolean;
  hasSep24Server: boolean;
  hasSep38QuoteServer: boolean;
  error: string | null;
}

/**
 * Probe an anchor's SEP-1 `/.well-known/stellar.toml` to verify live uptime
 * and discover supported SEP transfer/quote server endpoints.
 */
export async function probeAnchorSep1(domain: string, timeoutMs = 4_000): Promise<Sep1ProbeResult> {
  const startedAt = Date.now();
  try {
    const res = await fetch(`https://${domain}/.well-known/stellar.toml`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    const latencyMs = Date.now() - startedAt;
    if (!res.ok) {
      return {
        domain,
        reachable: false,
        latencyMs,
        hasTransferServer: false,
        hasSep24Server: false,
        hasSep38QuoteServer: false,
        error: `HTTP ${res.status}`,
      };
    }
    const text = await res.text();
    return {
      domain,
      reachable: true,
      latencyMs,
      hasTransferServer: /^TRANSFER_SERVER\s*=/m.test(text),
      hasSep24Server: /^TRANSFER_SERVER_SEP0024\s*=/m.test(text),
      hasSep38QuoteServer: /^ANCHOR_QUOTE_SERVER\s*=/m.test(text),
      error: null,
    };
  } catch (err) {
    return {
      domain,
      reachable: false,
      latencyMs: Date.now() - startedAt,
      hasTransferServer: false,
      hasSep24Server: false,
      hasSep38QuoteServer: false,
      error: err instanceof Error ? err.message : "SEP-1 probe failed",
    };
  }
}
