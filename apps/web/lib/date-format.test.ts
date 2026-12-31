import { describe, expect, it } from "vitest";

import {
  formatCompactRelativeTime,
  formatLocalDate,
  normalizeI18nLanguage,
} from "./date-format";

describe("normalizeI18nLanguage", () => {
  it("normalizes app language identifiers for Intl", () => {
    expect(normalizeI18nLanguage("pt_BR")).toBe("pt-BR");
    expect(normalizeI18nLanguage("zhtw")).toBe("zh-TW");
  });
});

describe("formatLocalDate", () => {
  const date = new Date("2025-01-05T15:42:00Z");

  it("formats supported locales with localized date and time", () => {
    expect(formatLocalDate(date, "PP, p", "en")).toBe("Jan 5, 2025, 3:42 PM");
    expect(formatLocalDate(date, "PPP", "fr")).toBe("5 janvier 2025");
  });

  it("lets Intl fall back for structurally valid but unsupported locales", () => {
    expect(() => formatLocalDate(date, "PPP", "zz-ZZ")).not.toThrow();
    expect(formatLocalDate(date, "PPP", "zz-ZZ")).toBe("January 5, 2025");
  });

  it("falls back to the runtime locale for malformed locale tags", () => {
    expect(() => formatLocalDate(date, "PPP", "not_a_locale")).not.toThrow();
    expect(formatLocalDate(date, "PPP", "not_a_locale")).toBe(
      "January 5, 2025",
    );
  });
});

describe("formatCompactRelativeTime", () => {
  const now = new Date("2025-01-05T15:42:00Z").getTime();

  it("uses compact semantic labels", () => {
    const ago = (seconds: number) => new Date(now - seconds * 1000);
    expect(formatCompactRelativeTime(ago(20), "en", now)).toBe("now");
    expect(formatCompactRelativeTime(ago(60), "en", now)).toBe("1m ago");
    expect(formatCompactRelativeTime(ago(7 * 24 * 60 * 60), "en", now)).toBe(
      "7d ago",
    );
    expect(formatCompactRelativeTime(ago(2 * 60 * 60), "zh", now)).toBe(
      "2小时前",
    );
  });

  it("falls back for malformed locale tags and invalid dates", () => {
    expect(() =>
      formatCompactRelativeTime(new Date(now - 60_000), "not_a_locale", now),
    ).not.toThrow();
    expect(formatCompactRelativeTime(new Date("invalid"), "en", now)).toBe("");
  });
});
