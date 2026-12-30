# NewFluent

A web app that sells English class subscriptions to Portuguese speakers. The manager sends each student a personal link, the student pays on their phone, and the app adds them to the right class group.

- **Students** never create a password. They join and pay through the link, and later open their own page with a one-time email link.
- **The manager** signs in at `/entrar` to manage groups, plans, prices, students, links, renewals and payments.
- **Languages:** Brazilian Portuguese for Brazil, European Portuguese for the other seven markets.

The complete specification is in [SPEC.md](SPEC.md).

> **Multicaixa Express is only simulated.** The real gateway needs its official documentation first. Production refuses to start with the simulation, so students in Angola can only pay by card until the gateway is added.

## Contents

- [Set up your computer](#set-up-your-computer)
- [Try a payment without any account](#try-a-payment-without-any-account)
- [Environment variables](#environment-variables)
- [Test the webhooks](#test-the-webhooks)
- [Tests](#tests)
- [How the code is organised](#how-the-code-is-organised)
- [Deployment](#deployment)
- [Common tasks](#common-tasks)

## Set up your computer

You need [Node.js](https://nodejs.org) 24.11 or later (version 24 only), and [Docker](https://www.docker.com) for PostgreSQL and Redis.

1. Install the packages and create your settings file:

   ```sh
   npm ci
   cp .env.example .env
   ```

2. In `.env`, fill in `SEED_MANAGER_EMAIL`, `SEED_MANAGER_PASSWORD` (at least 12 characters) and `BETTER_AUTH_SECRET`. This command creates a value for the last one:

   ```sh
   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
   ```

3. Start PostgreSQL and Redis, create the tables, and add the manager with some sample data:

   ```sh
   npm run services:up
   npm run db:migrate
   npm run db:seed -- --demo
   ```

4. Run the app and, in a second terminal, the worker:

   ```sh
   npm run dev
   npm run dev:worker
   ```

Open http://localhost:3000/entrar and sign in with the email and password from step 2.

The worker sends emails and runs the timed jobs. Without `SMTP_URL`, emails are saved in the `.emails` folder instead of being sent.

### Run everything in Docker

This runs the production version of the app, the worker, PostgreSQL and Redis. It needs the same `.env`.

```sh
docker compose up --build
docker compose run --rm migrate npm run db:seed   # once, in another terminal
```

The simulated payments below do not work here, because this is a production build.

## Try a payment without any account

1. Add these lines to `.env`. They replace Stripe and Multicaixa Express with simulations.

   ```sh
   STRIPE_SECRET_KEY=sk_test_fake
   STRIPE_WEBHOOK_SECRET=whsec_fake
   STRIPE_API_URL=http://127.0.0.1:12111
   PIX_ENABLED=true
   MULTICAIXA_PROVIDER=mock
   ```

2. Run `npm run dev:fake-stripe`, `npm run dev` and `npm run dev:worker` in three terminals.
3. Sign in, create a link at `/links/novo`, and open it in a private window.
4. Choose a country and pay. Angola offers Multicaixa Express, Brazil offers Pix, and all of them offer cards.

For Multicaixa Express, the last digit of the phone number decides what happens:

| Last digit | Result |
|---|---|
| 1 | Refused |
| 2 | Time runs out |
| 3 | Approved, and the confirmation arrives twice |
| Any other | Approved |

## Environment variables

The app checks these when it starts and names any that are missing or wrong. [.env.example](.env.example) has the same list with more detail.

| Variable | Needed | What it does |
|---|---|---|
| `APP_URL` | Yes | The app's public address. It is used in personal links and emails |
| `DATABASE_URL` | Yes | PostgreSQL connection |
| `REDIS_URL` | Yes | Redis connection |
| `BETTER_AUTH_SECRET` | Yes | Signs the manager's login. At least 32 characters |
| `TRUSTED_PROXY_HOPS` | In production | How many proxies in front of the app add to `X-Forwarded-For`. With `0`, limits per visitor address are off |
| `LOG_LEVEL` | No | `error`, `warn`, `info`, `http` or `debug` |
| `SEED_MANAGER_NAME`, `SEED_MANAGER_EMAIL`, `SEED_MANAGER_PASSWORD` | For the seed | The first manager. Only the seed command reads them |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | To take payments | Without them, students are asked to continue on WhatsApp |
| `CARD_PAYMENTS_ENABLED` | No | Cards on or off. On by default |
| `PIX_ENABLED` | No | Pix for Brazil. Off by default. The Stripe account must allow it |
| `PIX_AUTOMATIC_ENABLED` | No | Pix Automático, which renews by itself. Off by default |
| `PIX_IOF_PAID_BY` | No | Who pays IOF, the Brazilian tax on payments abroad: `student` (default) or `business`. Use `none` if the Stripe account is in Brazil |
| `MULTICAIXA_PROVIDER` | No | `mock` simulates Multicaixa Express. Development only |
| `RENEWAL_GRACE_DAYS` | No | Days after the due date before a student is shown as overdue. 3 by default |
| `OVERDUE_EXPIRY_DAYS` | No | Days after the due date before an overdue student leaves the group. 30 by default |
| `SMTP_URL`, `EMAIL_FROM` | For the student page | Email service and sender. Without them, production does not offer the student page |
| `SENTRY_DSN`, `SENTRY_ENVIRONMENT` | No | Error tracking on the server and in the worker |
| `NEXT_PUBLIC_SENTRY_DSN`, `SENTRY_RELEASE`, `SENTRY_ORG`, `SENTRY_PROJECT`, `SENTRY_AUTH_TOKEN` | No | Used when building: browser errors, version name and source maps |
| `STRIPE_API_URL` | No | Address of the simulated Stripe. Refused with a live key |
| `POSTGRES_*`, `REDIS_PORT`, `APP_PORT` | No | Only for `docker-compose.yml` |

## Test the webhooks

A subscription starts only when a signed message from the payment provider arrives. The page the student returns to never activates anything.

### With your Stripe test account

1. Put your **test** secret key in `STRIPE_SECRET_KEY`, and remove `STRIPE_API_URL`.
2. Install the [Stripe CLI](https://docs.stripe.com/stripe-cli), sign in with `stripe login`, and leave this running:

   ```sh
   stripe listen --latest --forward-to localhost:3000/api/webhooks/stripe
   ```

3. Copy the `whsec_…` value it prints to `STRIPE_WEBHOOK_SECRET`, and restart `npm run dev` and `npm run dev:worker`.
4. Create a link, open it in a private window, and pay with card `4242 4242 4242 4242`, any future date and any CVC.

To check that a repeated message changes nothing, copy an event ID from the CLI's output and run `stripe events resend evt_…`.

### What the app answers

| Status | `result` | Meaning |
|---|---|---|
| 200 | `processed` | Applied |
| 200 | `duplicate` | Received before, so nothing changed |
| 200 | `ignored` | Not an event the app uses |
| 400 | `invalid signature` | Not sent by the provider, or `STRIPE_WEBHOOK_SECRET` is wrong |
| 500 | `failed` | Something went wrong. Stripe sends it again |
| 503 | `not configured` | The provider's settings are missing |

If a message about a checkout never arrives, the worker asks the provider what happened to that payment.

## Tests

| Command | What it runs | Needs |
|---|---|---|
| `npm run lint` | ESLint | |
| `npm run typecheck` | TypeScript | |
| `npm run test:unit` | Rules without a database | |
| `npm run test:integration` | Services, webhooks and jobs | PostgreSQL and Redis |
| `npm run test:e2e` | The whole flow in a browser, on desktop and phone sizes | PostgreSQL, Redis, Google Chrome, and `npm run build` first |

The tests create their own databases (`newfluent_test…` and `newfluent_e2e`) and always use the simulated Stripe, even if `.env` has real keys. Your development data is not touched.

## How the code is organised

| Folder | Contents |
|---|---|
| `src/app` | Pages, forms and webhook addresses. No business rules |
| `src/server/services` | Business rules: links, checkout, payments, renewals, reports |
| `src/server/payments` | `PaymentProvider` and its two implementations, Stripe and the simulated Multicaixa Express |
| `src/server/email` | `EmailProvider`: SMTP, or files during development |
| `src/worker` | The worker process and its timed jobs |
| `src/config` | Environment variables, and the list of markets |
| `messages` | All texts, one file per language |
| `prisma` | Database tables and migrations |
| `tests` | Tests, and the simulated Stripe and email servers |

The worker's timed jobs are safe to repeat, so a restart in the middle does no harm:

| Job | Every | What it does |
|---|---|---|
| `renewal-links` | hour | Prepares a renewal 5 days before the due date |
| `due-subscriptions` | hour | Marks students as overdue, and ends old or cancelled subscriptions |
| `expired-links-and-payments` | hour | Closes links and payments whose time ran out |
| `payment-reconciliation` | 5 minutes | Asks the provider about recent payments that are stuck |
| `slow-payment-reconciliation` | hour | The same for older ones |

## Deployment

### What to run

Each merge to `main` publishes three images to GitHub Container Registry, tagged with the commit and `latest`:

| Image | Runs |
|---|---|
| `ghcr.io/<owner>/<repository>/app` | The web app, on port 3000. `/api/health` checks PostgreSQL and Redis |
| `ghcr.io/<owner>/<repository>/worker` | The background jobs and emails. **Without it, no emails are sent and no renewals are prepared** |
| `ghcr.io/<owner>/<repository>/migrate` | Updates the database tables, then stops |

You also need:

- **PostgreSQL 18**, with backups. Everything that matters is stored there.
- **Redis 8**, with `maxmemory-policy` set to `noeviction`, or emails and jobs can be lost.
- **HTTPS** in front of the app.

### The first time

1. Set the [environment variables](#environment-variables) for the app and the worker. Use the same values for both, and a new `BETTER_AUTH_SECRET`.
2. Create the tables, then the manager:

   ```sh
   docker run --rm -e DATABASE_URL ghcr.io/<owner>/<repository>/migrate:latest
   docker run --rm --env-file production.env ghcr.io/<owner>/<repository>/migrate:latest npm run db:seed
   ```

   `production.env` needs the variables marked "Yes" above and the three `SEED_MANAGER_…` ones. Delete the file afterwards.

3. Start the app and the worker.
4. In Stripe, create a webhook to `https://<your address>/api/webhooks/stripe` with API version `2026-12-16.endive` and these events. Put its signing secret in `STRIPE_WEBHOOK_SECRET`.

   ```
   checkout.session.completed
   checkout.session.async_payment_succeeded
   checkout.session.async_payment_failed
   checkout.session.expired
   invoice.paid
   invoice.payment_failed
   customer.subscription.updated
   customer.subscription.deleted
   charge.refunded
   ```

5. Set `TRUSTED_PROXY_HOPS` to the number of proxies in front of the app. If it is too high, visitors can fake their address. If it is `0`, someone who knows the manager's email can lock them out for 15 minutes at a time.
6. Make one real payment, check that the student appears as active, and refund it in Stripe.

### Automatic deployment

The last job in [ci.yml](.github/workflows/ci.yml) is the marked deploy step. It is off until the hosting is chosen:

1. Write its last step, "Start the new version", for your hosting. It must replace both the app and the worker.
2. In GitHub, create an environment called `production` with the secret `DATABASE_URL`. GitHub's servers must be able to reach that database.
3. Set the repository variable `DEPLOY_ENABLED` to `true`.

From then on, each merge to `main` runs `prisma migrate deploy` against that database and then your step. The old version keeps running while the tables change, so a migration must not remove anything it still uses.

To go back to an earlier version, start the images tagged with its commit. The database is not changed back.

### Error tracking

For Sentry, set these in GitHub so that the images include them: the repository variables `NEXT_PUBLIC_SENTRY_DSN`, `SENTRY_ORG` and `SENTRY_PROJECT`, and the secret `SENTRY_AUTH_TOKEN`. Then set `SENTRY_DSN` and `SENTRY_ENVIRONMENT` where the app and the worker run.

## Common tasks

| Task | How |
|---|---|
| Change the manager's password | Set `SEED_MANAGER_PASSWORD`, then run `npm run db:seed -- --reset-password`. It also signs them out everywhere |
| Refund a payment | In Stripe's dashboard. A full refund appears in the app by itself, but a partial one does not |
| Give a student a copy of their data | "Exportar dados" on the student's page |
| Delete a student's personal data | "Desativar", then "Anonimizar" on the student's page. Delete the customer in Stripe as well |
| Add a country | Add one entry to [markets.ts](src/config/markets.ts). A currency other than EUR also needs its own price in each plan |
| Change the database tables | Edit `prisma/schema.prisma`, then run `npx prisma migrate dev --name <what changed>` |
| Add the real Multicaixa Express | Implement `PaymentProvider` in `src/server/payments`, following the gateway's official documentation, and add it to `registry.ts` |
