import logger from "@karakeep/shared/logger";
import type { ParseProviderRule } from "@karakeep/shared/types/parseProviders";
import {
  compileParseProviderRules,
  findMatchingParseProviderRules,
} from "@karakeep/shared/utils/parseProviderRules";

import type { ParseProvider, ResolvedParseProvider } from "./types";

export class ParseProviderRegistry {
  private readonly compiledRules: ReturnType<typeof compileParseProviderRules>;
  private readonly providers = new Map<string, ParseProvider>();
  private readonly warnedUnknownProviders = new Set<string>();

  constructor(args: {
    rules: readonly ParseProviderRule[];
    providers: readonly ParseProvider[];
  }) {
    this.compiledRules = compileParseProviderRules(args.rules);
    for (const provider of args.providers) {
      if (this.providers.has(provider.id)) {
        throw new Error(`Duplicate parse provider "${provider.id}"`);
      }
      this.providers.set(provider.id, provider);
    }
  }

  resolve(url: string): ResolvedParseProvider | null {
    for (const matched of findMatchingParseProviderRules(
      this.compiledRules,
      url,
    )) {
      const provider = this.providers.get(matched.rule.provider);
      if (!provider) {
        if (!this.warnedUnknownProviders.has(matched.rule.provider)) {
          this.warnedUnknownProviders.add(matched.rule.provider);
          logger.warn(
            `[ParseProviders] Rule "${matched.rule.id}" matched ${url} but provider "${matched.rule.provider}" is not registered; falling back to the generic crawler.`,
          );
        }
        continue;
      }
      return { rule: matched.rule, provider };
    }
    return null;
  }

  getRules(): readonly ParseProviderRule[] {
    return this.compiledRules.map((entry) => entry.rule);
  }
}
