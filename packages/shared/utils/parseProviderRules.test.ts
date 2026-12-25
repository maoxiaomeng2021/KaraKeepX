import { describe, expect, it } from "vitest";

import type { ParseProviderRule } from "../types/parseProviders";
import { zParseProviderRulesSchema } from "../types/parseProviders";
import {
  compileParseProviderRules,
  findMatchingParseProviderRules,
  hostMatchesParseProvider,
} from "./parseProviderRules";

const rule = (
  overrides: Partial<ParseProviderRule> = {},
): ParseProviderRule => ({
  id: "demo",
  provider: "demo",
  enabled: true,
  priority: 0,
  match: {
    hosts: ["example.com"],
    pathPatterns: ["^/video/[^/]+$"],
  },
  ...overrides,
});

describe("parse provider rule matching", () => {
  it("matches exact, wildcard, and catch-all hosts", () => {
    expect(hostMatchesParseProvider("example.com", "example.com")).toBe(true);
    expect(hostMatchesParseProvider("www.example.com", "*.example.com")).toBe(
      true,
    );
    expect(hostMatchesParseProvider("example.com", "*.example.com")).toBe(
      false,
    );
    expect(hostMatchesParseProvider("anything.example", "*")).toBe(true);
  });

  it("requires both host and path to match when path patterns are present", () => {
    const [compiled] = compileParseProviderRules([rule()]);

    expect(
      findMatchingParseProviderRules(
        [compiled],
        "https://example.com/video/abc",
      ),
    ).toHaveLength(1);
    expect(
      findMatchingParseProviderRules(
        [compiled],
        "https://example.com/other/abc",
      ),
    ).toHaveLength(0);
    expect(
      findMatchingParseProviderRules(
        [compiled],
        "https://other.example/video/abc",
      ),
    ).toHaveLength(0);
  });

  it("sorts higher priority first and ignores disabled rules", () => {
    const compiled = compileParseProviderRules([
      rule({ id: "low", provider: "low", priority: 1 }),
      rule({ id: "high", provider: "high", priority: 10 }),
      rule({ id: "off", provider: "off", priority: 99, enabled: false }),
    ]);

    const matches = findMatchingParseProviderRules(
      compiled,
      "https://example.com/video/abc",
    );
    expect(matches.map((match) => match.rule.id)).toEqual(["high", "low"]);
  });

  it("rejects duplicate ids and invalid path regexes", () => {
    const duplicateResult = zParseProviderRulesSchema.safeParse([
      rule(),
      rule(),
    ]);
    expect(duplicateResult.success).toBe(false);

    const invalidRegex = zParseProviderRulesSchema.safeParse([
      rule({ match: { hosts: ["example.com"], pathPatterns: ["["] } }),
    ]);
    expect(invalidRegex.success).toBe(false);
  });
});
