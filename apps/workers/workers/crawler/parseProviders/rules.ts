import type { ParseProviderRule } from "@karakeep/shared/types/parseProviders";

/**
 * Built-in rules. Provider-specific branches append their rule here, while
 * `PARSE_PROVIDER_RULES` can override the whole list at deployment time.
 */
export const DEFAULT_PARSE_PROVIDER_RULES: readonly ParseProviderRule[] = [];
