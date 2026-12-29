import { withSentryConfig } from "@sentry/nextjs/config";
import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin();

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  // Personal links carry a secret token in the path, so never leak it as a referrer.
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
];

const nextConfig: NextConfig = {
  output: "standalone",
  // The browser tests run a second development server, which cannot share a folder with "npm run dev".
  distDir: process.env.NEXT_DIST_DIR || ".next",
  poweredByHeader: false,
  reactStrictMode: true,
  // Do not generate an AGENTS.md file in the project.
  agentRules: false,
  experimental: { agentUpgrade: false },
  // Development only: keep personal data and the tokens of personal links out of the terminal.
  logging: { serverFunctions: false, incomingRequests: { ignore: [/^\/(join|renovar|conta\/acesso)\//] } },
  serverExternalPackages: ["winston", "pg", "ioredis", "bullmq"],
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

const canUploadSourceMaps = Boolean(
  process.env.SENTRY_AUTH_TOKEN && process.env.SENTRY_ORG && process.env.SENTRY_PROJECT,
);

export default withSentryConfig(withNextIntl(nextConfig), {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN,
  release: { name: process.env.SENTRY_RELEASE || undefined, create: canUploadSourceMaps },
  sourcemaps: { disable: !canUploadSourceMaps, deleteSourcemapsAfterUpload: true },
  silent: !process.env.CI,
  telemetry: false,
});
