import { cookies } from "next/headers";
import { getRequestConfig } from "next-intl/server";
import { DEFAULT_LOCALE, isLocale } from "@/config/markets";

/** Set once a student's country is known. */
export const LOCALE_COOKIE = "locale";

export default getRequestConfig(async ({ locale: requested }) => {
  const candidate = requested ?? (await cookies()).get(LOCALE_COOKIE)?.value;
  const locale = isLocale(candidate) ? candidate : DEFAULT_LOCALE;
  return {
    locale,
    // Dates always name their own time zone. UTC only avoids a server/browser mismatch.
    timeZone: "UTC",
    messages: (await import(`../../messages/${locale}.json`)).default,
  };
});
