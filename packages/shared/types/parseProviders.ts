import { z } from "zod";

export const WECHAT_CHANNELS_PROVIDER_ID = "wechat-channels";
export const WECHAT_OFFICIAL_ACCOUNT_PROVIDER_ID = "wechat-official-account";
export const BILIBILI_PROVIDER_ID = "bilibili";
export const XIAOHONGSHU_PROVIDER_ID = "xiaohongshu";

export const CUSTOM_PARSE_PROVIDER_IDS = [
  WECHAT_CHANNELS_PROVIDER_ID,
  WECHAT_OFFICIAL_ACCOUNT_PROVIDER_ID,
  BILIBILI_PROVIDER_ID,
  XIAOHONGSHU_PROVIDER_ID,
] as const;

export type CustomParseProviderId = (typeof CUSTOM_PARSE_PROVIDER_IDS)[number];

export function isCustomParseProviderId(
  value: string,
): value is CustomParseProviderId {
  return (CUSTOM_PARSE_PROVIDER_IDS as readonly string[]).includes(value);
}

const HOST_PATTERN =
  /^(\*|\.?[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*)$/i;

function compileRegex(value: string): RegExp | null {
  try {
    return new RegExp(value);
  } catch {
    return null;
  }
}

/**
 * A rule is intentionally separate from its provider implementation. Operators
 * can inspect or override the matching policy without knowing the provider's
 * internal API calls.
 */
export const zParseProviderRuleSchema = z
  .object({
    id: z
      .string()
      .trim()
      .min(1)
      .regex(/^[a-z0-9][a-z0-9._-]*$/i, {
        message:
          "Rule ids may only contain letters, digits, dots, underscores, and hyphens",
      }),
    provider: z.string().trim().min(1),
    enabled: z.boolean().default(true),
    priority: z.number().int().default(0),
    match: z
      .object({
        hosts: z
          .array(
            z.string().trim().min(1).regex(HOST_PATTERN, {
              message:
                "Host patterns must be hostnames, exact names, or wildcard names such as *.example.com",
            }),
          )
          .min(1),
        pathPatterns: z.array(z.string().min(1)).optional(),
      })
      .strict(),
    options: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

export const zParseProviderRulesSchema = z
  .array(zParseProviderRuleSchema)
  .superRefine((rules, ctx) => {
    const ids = new Set<string>();
    rules.forEach((rule, index) => {
      if (ids.has(rule.id)) {
        ctx.addIssue({
          code: "custom",
          path: [index, "id"],
          message: `Duplicate parse provider rule id "${rule.id}"`,
        });
      }
      ids.add(rule.id);

      rule.match.pathPatterns?.forEach((pattern, patternIndex) => {
        if (!compileRegex(pattern)) {
          ctx.addIssue({
            code: "custom",
            path: [index, "match", "pathPatterns", patternIndex],
            message: `Invalid regular expression "${pattern}"`,
          });
        }
      });
    });
  });

export type ParseProviderRule = z.infer<typeof zParseProviderRuleSchema>;
export type ParseProviderRules = z.infer<typeof zParseProviderRulesSchema>;
