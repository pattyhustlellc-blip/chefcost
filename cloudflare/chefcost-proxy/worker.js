// ChefCost AI proxy (Cloudflare Worker "chefcost-proxy").
// The browser sends an invoice here; this Worker adds the Anthropic key and asks Claude to read it.
// The key never reaches the browser.
//
// Cloudflare > Workers & Pages > chefcost-proxy > Settings > Variables and Secrets:
//   ANTHROPIC_API_KEY  (Secret)  the Anthropic key. Already set; never put it in this file.
//   REQUIRE_AUTH       (Text)    "on" = only signed-in ChefCost users can use the Worker.
//                                Leave it out until the app that sends the sign-in token is live,
//                                then add it with the value on.
//
// What this Worker checks:
//   1. The request comes from a ChefCost address (chefcostapp.com, *.vercel.app, localhost).
//   2. With REQUIRE_AUTH=on: the caller is signed in to ChefCost and belongs to a restaurant.
//   3. Only the invoice-reading request the app makes is forwarded: fixed model, capped size.

const SUPABASE_URL = "https://zzquivyrvttdjusafvgn.supabase.co";
const SUPABASE_KEY = "sb_publishable_wRUWzTFYMBVskBHmNP3MBw_-3po6dXb"; // public by design (same as in the app)

const MODEL = "claude-sonnet-4-6";      // the model the app uses
const MAX_TOKENS = 4000;                 // the app asks for 4000
const MAX_BODY_BYTES = 15 * 1024 * 1024; // a photo or PDF of an invoice, base64

const ALLOWED_ORIGIN = /^(https:\/\/([a-z0-9-]+\.)*(chefcostapp\.com|vercel\.app)|http:\/\/localhost(:\d+)?)$/i;

function corsHeaders(origin) {
  return {
    "Access-Control-Allow-Origin": origin && ALLOWED_ORIGIN.test(origin) ? origin : "https://chefcostapp.com",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}

function reply(status, body, origin) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(origin), "Content-Type": "application/json" },
  });
}

// Returns the restaurant id of the signed-in ChefCost user, or null.
async function chefcostUser(token) {
  if (!token) return null;
  const headers = { apikey: SUPABASE_KEY, Authorization: `Bearer ${token}` };
  const u = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers });
  if (!u.ok) return null;
  const user = await u.json();
  if (!user?.id) return null;
  // Must also be a member of a restaurant (row security lets a user read only their own team).
  const m = await fetch(`${SUPABASE_URL}/rest/v1/app_users?select=restaurant_id&auth_id=eq.${encodeURIComponent(user.id)}&limit=1`, { headers });
  if (!m.ok) return null;
  const rows = await m.json();
  return Array.isArray(rows) && rows[0]?.restaurant_id ? rows[0].restaurant_id : null;
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin");

    if (request.method === "OPTIONS") return new Response(null, { headers: corsHeaders(origin) });
    if (request.method !== "POST") return reply(405, { error: { message: "method_not_allowed" } }, origin);

    // 1. Only from ChefCost's own addresses (a browser always sends Origin on these requests).
    if (!origin || !ALLOWED_ORIGIN.test(origin)) return reply(403, { error: { message: "origin_not_allowed" } }, origin);

    // 2. Only signed-in ChefCost users (once REQUIRE_AUTH is on).
    if ((env.REQUIRE_AUTH || "").toLowerCase() === "on") {
      const token = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
      const restaurantId = await chefcostUser(token);
      if (!restaurantId) return reply(401, { error: { message: "not_signed_in" } }, origin);
    }

    // 3. Only the invoice request: fixed model, capped tokens, size limit.
    const size = Number(request.headers.get("Content-Length") || 0);
    if (size > MAX_BODY_BYTES) return reply(413, { error: { message: "file_too_large" } }, origin);
    let body;
    try { body = await request.json(); } catch { return reply(400, { error: { message: "bad_request" } }, origin); }
    if (!Array.isArray(body?.messages) || body.messages.length === 0 || body.messages.length > 4) {
      return reply(400, { error: { message: "bad_request" } }, origin);
    }

    const upstream = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": env.ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({ model: MODEL, max_tokens: MAX_TOKENS, messages: body.messages }),
    });
    const text = await upstream.text();
    // Pass Anthropic's status through, so the app sees errors as errors.
    return new Response(text, {
      status: upstream.status,
      headers: { ...corsHeaders(origin), "Content-Type": "application/json" },
    });
  },
};
