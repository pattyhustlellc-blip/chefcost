// ChefCost "stripe-webhook": Stripe calls this when a payment or subscription changes,
// and it writes the result on the restaurant (plan, status, paid-until date).
// It is the ONLY thing that changes a restaurant's plan. It never deletes anything.
//
// In Supabase, turn OFF "Verify JWT" for this function: Stripe does not sign in.
// Each call is checked with Stripe's signature instead (STRIPE_WEBHOOK_SECRET).
//
// Secrets (Supabase > Edge Functions > Secrets), never in this file:
//   STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET (whsec_...),
//   STRIPE_PRICE_BASICO_MES, STRIPE_PRICE_BASICO_ANO, STRIPE_PRICE_PREMIUM_MES, STRIPE_PRICE_PREMIUM_ANO
import Stripe from "npm:stripe@18.5.0"; // API 2025-08-27.basil, same as "billing"
import { createClient } from "npm:@supabase/supabase-js@2";

const stripe = new Stripe(Deno.env.get("STRIPE_SECRET_KEY") ?? "", {
  httpClient: Stripe.createFetchHttpClient(),
});
const cryptoProvider = Stripe.createSubtleCryptoProvider();
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

// Stripe price -> ChefCost plan id (database ids stay "starter" = Básico, "pro" = Premium).
const PLAN_BY_PRICE: Record<string, string> = {};
for (const [env, plan] of [
  ["STRIPE_PRICE_BASICO_MES", "starter"], ["STRIPE_PRICE_BASICO_ANO", "starter"],
  ["STRIPE_PRICE_PREMIUM_MES", "pro"], ["STRIPE_PRICE_PREMIUM_ANO", "pro"],
]) {
  const id = Deno.env.get(env);
  if (id) PLAN_BY_PRICE[id] = plan;
}
const LIVE_STATUSES = ["active", "trialing", "past_due"];

async function syncSubscription(subId: string) {
  // Always read the latest state from Stripe, so events arriving out of order do no harm.
  const sub = await stripe.subscriptions.retrieve(subId);
  const customerId = typeof sub.customer === "string" ? sub.customer : sub.customer.id;
  const item = sub.items.data[0];
  const priceId = item?.price?.id ?? "";
  const plan = PLAN_BY_PRICE[priceId];
  // Newer Stripe API versions keep the period on the item; older ones on the subscription.
  // deno-lint-ignore no-explicit-any
  const periodEnd = (item as any)?.current_period_end ?? (sub as any).current_period_end ?? null;

  // Find the restaurant: by the id we stored when opening Checkout, else by the Stripe customer.
  let restaurantId = sub.metadata?.restaurant_id ?? null;
  if (!restaurantId) {
    const { data } = await admin.from("restaurants").select("id").eq("stripe_customer_id", customerId).maybeSingle();
    restaurantId = data?.id ? String(data.id) : null;
  }
  if (!restaurantId) {
    console.warn("no restaurant for subscription", subId);
    return;
  }

  const update: Record<string, unknown> = {
    stripe_customer_id: customerId,
    stripe_subscription_id: sub.id,
    subscription_status: sub.status,
    billing_interval: item?.price?.recurring?.interval ?? null,
    current_period_end: periodEnd ? new Date(periodEnd * 1000).toISOString() : null,
  };
  // The plan only moves while the subscription is alive. When it ends, the plan stays as it was
  // and the app sees the "canceled" status and switches to read-only. No data is touched.
  if (plan && LIVE_STATUSES.includes(sub.status)) update.plan = plan;

  const { error } = await admin.from("restaurants").update(update).eq("id", restaurantId);
  if (error) throw error;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("method not allowed", { status: 405 });
  const signature = req.headers.get("stripe-signature");
  const payload = await req.text();

  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(
      payload, signature ?? "", Deno.env.get("STRIPE_WEBHOOK_SECRET") ?? "", undefined, cryptoProvider);
  } catch (_e) {
    return new Response("bad signature", { status: 400 });
  }

  try {
    switch (event.type) {
      case "checkout.session.completed": {
        const s = event.data.object as Stripe.Checkout.Session;
        if (s.mode === "subscription" && s.subscription) {
          await syncSubscription(typeof s.subscription === "string" ? s.subscription : s.subscription.id);
        }
        break;
      }
      case "customer.subscription.created":
      case "customer.subscription.updated":
      case "customer.subscription.deleted":
        await syncSubscription((event.data.object as Stripe.Subscription).id);
        break;
      default:
        break; // other events are ignored
    }
    return new Response(JSON.stringify({ received: true }), { headers: { "Content-Type": "application/json" } });
  } catch (e) {
    console.error("webhook error", event.type, e);
    return new Response("webhook failed", { status: 500 }); // Stripe retries later
  }
});
