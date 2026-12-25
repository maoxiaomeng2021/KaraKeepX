import type { ParseProviderRule } from "../types/parseProviders";

export interface CompiledParseProviderRule {
  rule: ParseProviderRule;
  pathMatchers: RegExp[];
  /** Original rule order, used to keep equal-priority matching stable. */
  order: number;
}

function normalizeHostname(hostname: string): string {
  return hostname.trim().toLowerCase().replace(/\.$/, "");
}

function normalizeHostPattern(pattern: string): string {
  return normalizeHostname(pattern).replace(/^\./, "");
}

/** Exact host match, `*.example.com` subdomain match, or `*` as a catch-all. */
export function hostMatchesParseProvider(
  hostname: string,
  pattern: string,
): boolean {
  const normalizedHost = normalizeHostname(hostname);
  const rawPattern = normalizeHostname(pattern);
  if (rawPattern === "*") {
    return true;
  }

  if (rawPattern.startsWith("*.")) {
    const suffix = normalizeHostPattern(rawPattern.slice(2));
    return normalizedHost.endsWith(`.${suffix}`);
  }

  return normalizedHost === normalizeHostPattern(rawPattern);
}

export function compileParseProviderRules(
  rules: readonly ParseProviderRule[],
): CompiledParseProviderRule[] {
  return rules
    .map((rule, order) => ({
      rule,
      order,
      pathMatchers: (rule.match.pathPatterns ?? []).map(
        (pattern) => new RegExp(pattern),
      ),
    }))
    .sort((a, b) => b.rule.priority - a.rule.priority || a.order - b.order);
}

export function parseProviderRuleMatches(
  compiledRule: CompiledParseProviderRule,
  url: URL,
): boolean {
  if (!compiledRule.rule.enabled) {
    return false;
  }

  if (
    !compiledRule.rule.match.hosts.some((host) =>
      hostMatchesParseProvider(url.hostname, host),
    )
  ) {
    return false;
  }

  if (compiledRule.pathMatchers.length === 0) {
    return true;
  }

  return compiledRule.pathMatchers.some((matcher) =>
    matcher.test(url.pathname),
  );
}

export function findMatchingParseProviderRules(
  rules: readonly CompiledParseProviderRule[],
  url: string | URL,
): CompiledParseProviderRule[] {
  let parsed: URL;
  try {
    parsed = url instanceof URL ? url : new URL(url);
  } catch {
    return [];
  }

  return rules.filter((rule) => parseProviderRuleMatches(rule, parsed));
}
