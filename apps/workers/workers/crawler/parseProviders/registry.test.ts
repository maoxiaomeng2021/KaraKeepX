import { describe, expect, it } from "vitest";

import type { ParseProviderRule } from "@karakeep/shared/types/parseProviders";

import { ParseProviderRegistry } from "./registry";
import type { ParseProvider } from "./types";

const provider = (id: string): ParseProvider => ({
  id,
  fetchBasic: async () => ({ metadata: {} }),
});

const rule = (
  overrides: Partial<ParseProviderRule> = {},
): ParseProviderRule => ({
  id: "primary",
  provider: "example",
  enabled: true,
  priority: 1,
  match: { hosts: ["example.com"] },
  ...overrides,
});

describe("ParseProviderRegistry", () => {
  it("returns the highest-priority registered provider", () => {
    const registry = new ParseProviderRegistry({
      rules: [
        rule({ id: "fallback", provider: "fallback", priority: 1 }),
        rule({ id: "primary", provider: "primary", priority: 10 }),
      ],
      providers: [provider("fallback"), provider("primary")],
    });

    const resolved = registry.resolve("https://example.com/any/path");
    expect(resolved?.provider.id).toBe("primary");
    expect(resolved?.rule.id).toBe("primary");
  });

  it("skips rules whose provider is not registered", () => {
    const registry = new ParseProviderRegistry({
      rules: [
        rule({ id: "missing", provider: "missing", priority: 20 }),
        rule({ id: "available", provider: "available", priority: 1 }),
      ],
      providers: [provider("available")],
    });

    expect(registry.resolve("https://example.com/any/path")?.provider.id).toBe(
      "available",
    );
  });

  it("ignores disabled rules and malformed URLs", () => {
    const registry = new ParseProviderRegistry({
      rules: [rule({ enabled: false })],
      providers: [provider("example")],
    });

    expect(registry.resolve("https://example.com/any/path")).toBeNull();
    expect(registry.resolve("not a url")).toBeNull();
  });

  it("rejects duplicate provider registration", () => {
    expect(
      () =>
        new ParseProviderRegistry({
          rules: [],
          providers: [provider("example"), provider("example")],
        }),
    ).toThrow('Duplicate parse provider "example"');
  });
});
