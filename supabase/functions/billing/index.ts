// ChefCost "billing": opens Stripe's payment page (Checkout) or the customer portal.
// Called from Settings > Subscription by a signed-in admin. Runs on Supabase Edge Functions (Deno).
//
// Secrets (Supabase > Edge Functions > Secrets), never in this file:
//   STRIPE_SECRET_KEY            sk_test_... / sk_live_...
//   STRIPE_PRICE_BASICO_MES      price_... ($39 monthly)
//   STRIPE_PRICE_BASICO_ANO      price_... ($390 yearly)
//   STRIPE_PRICE_PREMIUM_MES     price_... ($69 monthly)
//   STRIPE_PRICE_PREMIUM_ANO     price_... ($690 yearly)
//   APP_URL (optional)           where to send people back if the request has no allowed origin
//   STRIPE_MANAGED_PAYMENTS      "on" = Stripe sells as merchant of record and handles sales tax
//                                (Managed Payments must also be turned on in the Stripe Dashboard).
//                                Anything else or missing = off.
// SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase.
import Stripe from "npm:stripe@18.5.0"; // API 2025-08-27.basil (Managed Payments needs basil or later)
import { createClient } from "npm:@supabase/supabase-js@2";

const stripe = new Stripe(Deno.env.get("STRIPE_SECRET_KEY") ?? "", {
  httpClient: Stripe.createFetchHttpClient(),
});
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

const PRICES: Record<string, string | undefined> = {
  "starter:month": Deno.env.get("STRIPE_PRICE_BASICO_MES"),
  "starter:year": Deno.env.get("STRIPE_PRICE_BASICO_ANO"),
  "pro:month": Deno.env.get("STRIPE_PRICE_PREMIUM_MES"),
  "pro:year": Deno.env.get("STRIPE_PRICE_PREMIUM_ANO"),
};
const LIVE_STATUSES = ["active", "trialing", "past_due"];
const MANAGED_PAYMENTS = (Deno.env.get("STRIPE_MANAGED_PAYMENTS") ?? "").toLowerCase() === "on";

// Only send people back to ChefCost's own addresses.
const ALLOWED_ORIGIN = /^(https:\/\/([a-z0-9-]+\.)*(chefcostapp\.com|vercel\.app)|http:\/\/localhost(:\d+)?)$/i;

function cors(origin: string | null) {
  return {
    "Access-Control-Allow-Origin": origin && ALLOWED_ORIGIN.test(origin) ? origin : "https://chefcostapp.com",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

Deno.serve(async (req) => {
  const origin = req.headers.get("origin");
  const headers = { ...cors(origin), "Content-Type": "application/json" };
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(origin) });
  if (req.method !== "POST") return reply(405, { error: "method_not_allowed" });

  try {
    // 1) Who is calling: must be a signed-in ChefCost admin.
    const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: auth, error: authErr } = await admin.auth.getUser(jwt);
    if (authErr || !auth?.user) return reply(401, { error: "not_signed_in" });

    const { data: me } = await admin.from("app_users")
      .select("id,role,restaurant_id,email").eq("auth_id", auth.user.id).maybeSingle();
    if (!me || me.role !== "admin") return reply(403, { error: "admins_only" });

    const { data: rest, error: restErr } = await admin.from("restaurants")
      .select("id,name,stripe_customer_id,stripe_subscription_id,subscription_status")
      .eq("id", me.restaurant_id).single();
    if (restErr || !rest) return reply(404, { error: "restaurant_not_found" });

    const body = await req.json().catch(() => ({}));
    const action = body.action === "portal" ? "portal" : "checkout";
    const lang = body.lang === "en" ? "en" : "es";
    const back = origin && ALLOWED_ORIGIN.test(origin) ? origin : (Deno.env.get("APP_URL") ?? "https://chefcostapp.com");

    // 2) Stripe customer for this restaurant (created once, then reused).
    let customerId = rest.stripe_customer_id as string | null;
    if (customerId) {
      // A customer saved in test mode does not exist in live mode (and the reverse): make a new one.
      try {
        const c = await stripe.customers.retrieve(customerId);
        if ((c as { deleted?: boolean }).deleted) customerId = null;
      } catch (e) {
        if ((e as { code?: string }).code === "resource_missing") customerId = null;
        else throw e;
      }
    }
    if (!customerId) {
      const customer = await stripe.customers.create({
        name: rest.name ?? undefined,
        email: me.email ?? auth.user.email ?? undefined,
        metadata: { restaurant_id: String(rest.id) },
      });
      customerId = customer.id;
      await admin.from("restaurants").update({ stripe_customer_id: customerId }).eq("id", rest.id);
    }

    // 3) Already paying, or asked for the portal: plan changes, card, invoices and cancelling happen there.
    const hasLiveSub = !!rest.stripe_subscription_id && LIVE_STATUSES.includes(rest.subscription_status ?? "");
    if (action === "portal" || hasLiveSub) {
      const portal = await stripe.billingPortal.sessions.create({
        customer: customerId,
        return_url: `${back}/?billing=portal`,
        locale: lang,
      });
      return reply(200, { url: portal.url, kind: "portal" });
    }

    // 4) New subscription: Stripe's own payment page.
    const plan = body.plan === "starter" ? "starter" : "pro";
    const interval = body.interval === "year" ? "year" : "month";
    const price = PRICES[`${plan}:${interval}`];
    if (!price) return reply(500, { error: "price_not_configured" });

    // deno-lint-ignore no-explicit-any
    const params: any = {
      mode: "subscription",
      customer: customerId,
      line_items: [{ price, quantity: 1 }],
      client_reference_id: String(rest.id),
      metadata: { restaurant_id: String(rest.id) },
      subscription_data: { metadata: { restaurant_id: String(rest.id) } },
      allow_promotion_codes: true,
      locale: lang,
      success_url: `${back}/?billing=success`,
      cancel_url: `${back}/?billing=cancel`,
    };
    if (MANAGED_PAYMENTS) params.managed_payments = { enabled: true };
    const session = await stripe.checkout.sessions.create(params);
    return reply(200, { url: session.url, kind: "checkout" });
  } catch (e) {
    console.error("billing error", e);
    return reply(500, { error: "billing_failed" });
  }
});
