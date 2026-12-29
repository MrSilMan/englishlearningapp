import type { Locale } from "@/config/markets";
import type messages from "../../messages/pt-PT.json";

declare module "next-intl" {
  interface AppConfig {
    Locale: Locale;
    Messages: typeof messages;
  }
}
