import { FakeStripe } from "./fake-stripe";

/** Runs the fake Stripe by itself, for the browser tests and for trying payments without an account. */
const port = Number(process.env.FAKE_STRIPE_PORT ?? 12111);
const webhookUrl = new URL("/api/webhooks/stripe", process.env.APP_URL ?? "http://localhost:3000");

const stripe = new FakeStripe(async (events) => {
  // Like Stripe, the messages arrive after the student is back on the page, and in any order.
  for (const { type, body, signature } of events) {
    setTimeout(() => {
      fetch(webhookUrl, { method: "POST", body, headers: { "Stripe-Signature": signature } }).then(
        (answer) => console.log(`${type} -> ${answer.status}`),
        (error: unknown) => console.error(`${type} -> not delivered`, error),
      );
    }, 1000);
  }
});
await stripe.listen(port);
console.log(`Fake Stripe on http://127.0.0.1:${port}, sending webhooks to ${webhookUrl.href}`);
