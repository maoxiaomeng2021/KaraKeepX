import { format } from "date-fns";

export function normalizeI18nLanguage(language: string | undefined) {
  if (!language) {
    return undefined;
  }

  if (language === "zhtw") {
    return "zh-TW";
  }

  return language.replace("_", "-");
}

export function formatLocalDate(
  date: Date,
  formatStr: string,
  language?: string,
) {
  const locale = normalizeI18nLanguage(language);

  const formatWithIntl = (options: Intl.DateTimeFormatOptions) => {
    try {
      return new Intl.DateTimeFormat(locale, options).format(date);
    } catch (error) {
      if (error instanceof RangeError) {
        return new Intl.DateTimeFormat(undefined, options).format(date);
      }

      throw error;
    }
  };

  if (formatStr === "PP, p") {
    return formatWithIntl({
      dateStyle: "medium",
      timeStyle: "short",
    });
  }

  if (formatStr === "PPP") {
    return formatWithIntl({
      dateStyle: "long",
    });
  }

  return format(date, formatStr);
}

export function formatCompactRelativeTime(
  date: Date,
  language?: string,
  now = Date.now(),
) {
  const diffMs = date.getTime() - now;
  if (!Number.isFinite(diffMs)) {
    return "";
  }

  const diffSeconds = Math.round(diffMs / 1000);
  const absSeconds = Math.abs(diffSeconds);
  let unit: Intl.RelativeTimeFormatUnit = "second";
  let divisor = 1;

  if (absSeconds >= 365 * 24 * 60 * 60) {
    unit = "year";
    divisor = 365 * 24 * 60 * 60;
  } else if (absSeconds >= 30 * 24 * 60 * 60) {
    unit = "month";
    divisor = 30 * 24 * 60 * 60;
  } else if (absSeconds >= 24 * 60 * 60) {
    unit = "day";
    divisor = 24 * 60 * 60;
  } else if (absSeconds >= 60 * 60) {
    unit = "hour";
    divisor = 60 * 60;
  } else if (absSeconds >= 60) {
    unit = "minute";
    divisor = 60;
  }

  const value = unit === "second" ? 0 : Math.trunc(diffSeconds / divisor);
  try {
    return new Intl.RelativeTimeFormat(normalizeI18nLanguage(language), {
      numeric: "auto",
      style: "narrow",
    }).format(value, unit);
  } catch (error) {
    if (!(error instanceof RangeError)) {
      throw error;
    }
    return new Intl.RelativeTimeFormat(undefined, {
      numeric: "auto",
      style: "narrow",
    }).format(value, unit);
  }
}
