# Build: English Learning Subscription App

You are a senior full-stack engineer. Build a production-ready web app where Portuguese-speaking students pay for an English learning subscription through a personalised link, and a manager organises them into class groups.

This file is the complete specification. Nothing is missing. Where a decision is still open, use the default given in "Open decisions" and continue.

## 1. Open decisions

| Decision | Default until confirmed |
|---|---|
| Country of the Stripe account | Unknown. Keep Pix and Pix Automático behind separate flags, both off by default. Build and test them in Stripe test mode where the account allows it, otherwise with mocks |
| Multicaixa Express gateway (EMIS GPO through a bank, or an aggregator) | Unknown. Use the mock adapter |
| Currency for markets other than Brazil and Angola | EUR, configurable per country |
| Billing cycle | Monthly |
| Hosting target | Unknown. Leave a clearly marked deploy step |

## 2. Product
- Students subscribe to join an English class group.
- Launch markets: Brazil, Angola, Portugal, Mozambique, Cape Verde, Guinea-Bissau, São Tomé and Príncipe, and Timor-Leste. Keep the list configurable.
- The app handles enrolment, payments and groups. It does not deliver lessons.

## 3. Core flow
1. A student finds the business on Facebook and starts a WhatsApp chat. This happens outside the app.
2. The manager, Nilton, creates a personalised link in the dashboard. He chooses the group and plan, and optionally adds the student's name, phone, country, a custom price with its currency, and an expiry date.
3. He clicks "Copy link" or "Send on WhatsApp", which opens a `wa.me` URL with a prefilled message in Portuguese.
4. The student opens `/join/[token]` on their phone, sees the group, plan and price already chosen, confirms their details and country, and pays.
5. A verified payment webhook activates the subscription and adds the student to the group.
6. The student sees a confirmation page with the group's WhatsApp invite link, if there is one. The manager sees the student as active.

Students never browse or choose groups and plans. Enrolment starts only from a personalised link.

## 4. Roles

**Manager** (login required)
- Dashboard: active students, overdue students, upcoming manual renewals, pending links, and revenue this month per currency
- Students: list, search, filter by group, country and status, view details and payment history, edit, deactivate
- Groups: create, edit, archive, and move one or many students between groups
- Plans: name, billing cycle, active or inactive, and prices per country
- Links: create, copy, send on WhatsApp, revoke, regenerate, and see status (pending, opened, paid, expired, revoked)
- Payments: list, filter, export to CSV

**Student**
- Joins and pays through the link without creating a password
- Accesses a simple page through a one-time email link: subscription status, next due date, payment history, renew, cancel

Create the first manager account with a seed script that reads from environment variables. There is no public manager sign-up.

## 5. Tech stack
Use the latest stable version of each. Check the package registry and official docs instead of relying on memory, confirm the versions work together, and pin them in the lockfile.
- Next.js (App Router) with TypeScript in strict mode
- PostgreSQL with Prisma
- Redis: rate limiting, caching, and background jobs with BullMQ
- Zod: validate all forms, API inputs, webhook payloads and environment variables
- Better Auth with the Prisma adapter
- `next-intl` for translations
- Tailwind CSS and shadcn/ui
- Winston for logging, Sentry for error tracking
- Vitest and Playwright for tests
- Docker and GitHub Actions

## 6. Language and region
- The whole UI is in Portuguese: `pt-BR` for Brazil and `pt-PT` for all other markets. The structure must allow more languages later.
- Suggest the country from the phone prefix, and let the student change it before checkout.
- Format currency, dates and phone numbers by country.
- Store dates in UTC and show them in the student's or manager's own time zone.

## 7. Data model (starting point)
- `User`: manager accounts, role
- `Student`: name, phone (E.164), email, country, locale, timeZone, status
- `Group`: name, description, level (CEFR A1 to C2), schedule, timeZone, teacherName, whatsappInviteUrl (optional), capacity (optional), archivedAt
- `GroupMembership`: studentId, groupId, joinedAt, leftAt
- `Plan`: name, interval, active
- `PlanPrice`: planId, country (nullable for the default price), currency, amount
- `PaymentLink`: type (ENROLMENT, RENEWAL), tokenHash, groupId, planId, studentId and subscriptionId (for renewals), prefilled student details, customAmount, customCurrency, status, expiresAt, usedAt, createdById (nullable for system-created links)
- `Subscription`: studentId, planId, groupId, amount, currency, renewalMode (AUTOMATIC, MANUAL), status (PENDING, ACTIVE, PAST_DUE, CANCELED, EXPIRED), currentPeriodStart, currentPeriodEnd
- `Payment`: subscriptionId, amount, currency, provider, method (CARD, PIX, MULTICAIXA_EXPRESS), status, providerPaymentId, expiresAt, paidAt
- `WebhookEvent`: provider, providerEventId, type, payload, processedAt
- `AuditLog`: actorId, action, entity, entityId, metadata, createdAt

Rules:
- Store money as integers in the smallest currency unit.
- `providerPaymentId` and `providerEventId` are unique per provider.
- Allow only one default price per plan. A plain unique constraint does not enforce this when country is null.
- Add indexes for common filters.

## 8. Prices
- The manager sets each price by hand. Never convert currencies automatically.
- Use BRL for Brazil, AOA for Angola and EUR for other markets by default.
- Save the agreed amount and currency on the subscription, so later price changes do not affect current students.
- A custom price is valid only for its own currency. If the student's country or method needs another currency, block checkout with a clear message and flag the link for the manager.
- Never add amounts in different currencies together.

## 9. Payments

| Student's country | Methods | Provider | Renewal |
|---|---|---|---|
| Brazil | Card, Pix (if enabled) | Stripe | Card: automatic. Pix: automatic only if Pix Automático is enabled, otherwise manual |
| Angola | Multicaixa Express, card | Angolan gateway, Stripe | Multicaixa: manual. Card: automatic |
| Other markets | Card | Stripe | Automatic |

Build `StripeProvider` and `MulticaixaExpressProvider` behind one `PaymentProvider` interface. Each declares its supported countries, currencies and methods, and whether it supports automatic renewal and refunds. Each method can be turned on or off through configuration.

**Stripe**
- Use Stripe Checkout: subscription mode for automatic renewals, payment mode for one-time Pix.
- Charge Pix in BRL.
- Treat Pix as asynchronous: show "waiting for payment" until the webhook confirms it, and handle expired QR codes.
- If the Stripe account is outside Brazil, make the IOF tax setting configurable and tell the student who pays it.

**Multicaixa Express**
- Charge in AOA. The student enters their Multicaixa Express phone number or scans a QR code, then approves in the app.
- Do not invent endpoints, fields or signatures. Ask me for the gateway's official documentation before writing the real adapter.
- Until then, build a mock adapter with approved, rejected, timed out and duplicate callback scenarios. The mock must be impossible to enable in production.
- Design for a reconciliation job that checks payments stuck in pending.

## 10. Business rules

**Links**
- Use a cryptographically random token. Links are single-use and expire after 7 days by default.
- Store only a hash. Show the full URL once at creation. Regenerating a link invalidates the old one.
- Read the price and group from the database, never from the URL or client.
- An abandoned or failed payment must not consume the link.
- Two people using the same link at once must not both be enrolled. Flag any extra successful payment for the manager.

**Payments and enrolment**
- Only a verified webhook or gateway callback can activate a subscription. The success redirect must not.
- Webhooks must be idempotent and handle duplicate and out-of-order events.
- If the phone number matches an existing student, link to that record without revealing its details to the visitor.
- If a group is full, block new checkouts. If a payment still arrives after it fills, flag it for the manager.

**Manual renewals**
- Create a renewal link 5 days before the due date and list it on the dashboard with a prefilled WhatsApp message. Generate its token when the manager clicks to send it, because the raw token is not stored.
- Allow a configurable grace period (default 3 days) before marking the subscription PAST_DUE.
- An early renewal extends the current period and never shortens it.

## 11. Architecture
- Put business logic in a service layer, not in components or route handlers.
- Use Server Components by default, Server Actions for dashboard changes and Route Handlers for webhooks and health checks.
- Run BullMQ in a separate worker process, not inside the Next.js server.
- Worker jobs: renewal links, overdue subscriptions, expired links and payments, payment reconciliation, and emails.
- Send email through an `EmailProvider` interface, with a local development adapter.
- Use database transactions wherever payment, subscription and group membership change together.

## 12. Security
- Check authorisation on the server for every manager and student action.
- Verify webhook signatures against the raw request body.
- Rate limit login, join, checkout and email link endpoints.
- Never store card data.
- Set security headers and commit no secrets. Provide `.env.example`.
- Collect only the personal data the flow needs, and let the manager export or anonymise a student's data on request.

## 13. Logging and monitoring
- Winston: structured JSON in production, readable output in development, with a request ID on each log. Use it only in the Node.js runtime.
- Log link creation, checkout start, webhook receipt, payment result and subscription changes.
- Redact tokens, secrets, phone numbers and emails from logs and Sentry.
- Sentry: client, server and worker errors, with source maps and release tracking.
- `/api/health` checks PostgreSQL and Redis.

## 14. Docker and CI/CD
- Multi-stage Dockerfile, non-root user, Next.js standalone output.
- `docker-compose.yml` with app, worker, PostgreSQL and Redis, including health checks and volumes.
- On pull requests: install, lint, type check, unit and integration tests with PostgreSQL and Redis services, then build.
- On merge to main: run end-to-end tests, then build and push the image to GitHub Container Registry. Follow with a marked deploy step that runs `prisma migrate deploy` against the target database.

## 15. UX
- Design the student pages for mobile first, since links open from WhatsApp.
- Keep the path from link to checkout to one short form.
- Include loading, empty and error states, and clear pages for expired, used and revoked links.
- Meet WCAG AA for contrast, labels and keyboard use.

## 16. Tests required
- Unit: link validation, subscription state changes, price selection by country, early renewal dates
- Integration: duplicate webhook, invalid signature, expired link, two people using the same link at once, full group
- Payments: correct methods and currency for Brazil, Angola and Portugal; expired Pix followed by a successful attempt; Multicaixa rejected, timed out and duplicate callback
- End to end: the manager creates a link, the student pays with a test or mock provider, and the student appears as active in the correct group

## 17. Out of scope for v1
WhatsApp Business API, Facebook integration, native mobile apps, multiple organisations, lessons and course content.

## 18. How to work
1. First, reply with the folder structure, Prisma schema, main assumptions and any question that truly blocks you. Wait for my approval.
2. Then build in phases, keeping the app runnable after each one:
   1. Project setup, Docker, environment validation, logging, Sentry, CI
   2. Database, seed data, manager login, translations
   3. Groups, plans, prices, students
   4. Personalised links and join page
   5. Stripe checkout, webhooks, subscriptions
   6. Multicaixa Express mock adapter and Pix
   7. Student page, manual renewals, background jobs
   8. Dashboard, CSV export, end-to-end tests, image publishing
3. After each phase, run lint, type check and tests, then summarise what changed and how to verify it.
4. Write complete code with no placeholders, except the marked deploy step and the real Multicaixa Express adapter.
5. Finish with a README covering setup, environment variables, webhook testing and deployment.
