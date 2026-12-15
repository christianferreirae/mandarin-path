import { isPushServiceEndpoint, sendPushNotification } from "@mmmike/web-push/send";

const ALLOWED_ORIGINS = new Set([
  "https://christianferreirae.github.io",
  "http://localhost:8788",
  "http://127.0.0.1:8788"
]);
const APP_URL = "https://christianferreirae.github.io/mandarin-path/";
const DAY_INDEX = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function corsHeaders(request) {
  const headers = {
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
  const origin = request.headers.get("Origin");
  if (origin && ALLOWED_ORIGINS.has(origin)) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}
function json(request, data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...corsHeaders(request) }
  });
}
function requireAuth(request, env) {
  if (!env.PUSH_API_TOKEN || request.headers.get("Authorization") !== "Bearer " + env.PUSH_API_TOKEN) {
    return json(request, { error: "Unauthorized. Check the push access token in the app settings." }, 401);
  }
  return null;
}
async function recordKey(endpoint) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint));
  const bytes = new Uint8Array(digest);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return "sub:" + btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function validSubscription(subscription) {
  return subscription && typeof subscription.endpoint === "string" &&
    isPushServiceEndpoint(subscription.endpoint) &&
    subscription.keys && typeof subscription.keys.p256dh === "string" &&
    typeof subscription.keys.auth === "string";
}
function validTime(value) {
  return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}
function validateTimeZone(value) {
  try { new Intl.DateTimeFormat("en", { timeZone: value }).format(); return true; }
  catch (e) { return false; }
}
async function send(subscription, env, payload) {
  return sendPushNotification(subscription, payload, {
    publicKey: env.VAPID_PUBLIC_KEY,
    privateKey: env.VAPID_PRIVATE_KEY,
    subject: env.VAPID_SUBJECT
  }, { ttl: 3600, urgency: "normal", topic: "mp-daily" });
}

async function handleRequest(request, env) {
  const url = new URL(request.url);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(request) });
  if (request.method === "GET" && url.pathname === "/api/health") {
    return json(request, { ok: true, service: "Mandarin Path push" });
  }
  if (request.method === "GET" && url.pathname === "/api/public-key") {
    if (!env.VAPID_PUBLIC_KEY) return json(request, { error: "VAPID public key is not configured." }, 503);
    return json(request, { publicKey: env.VAPID_PUBLIC_KEY });
  }
  const authError = requireAuth(request, env);
  if (authError) return authError;

  if (request.method === "POST" && url.pathname === "/api/subscribe") {
    const body = await request.json().catch(() => null);
    const sub = body && body.subscription;
    if (!validSubscription(sub)) return json(request, { error: "Invalid push subscription." }, 400);
    if (!validTime(body.time)) return json(request, { error: "Reminder time must use HH:MM." }, 400);
    if (!validateTimeZone(body.timeZone)) return json(request, { error: "Invalid time zone." }, 400);
    const days = Array.isArray(body.days) ? [...new Set(body.days.map(Number).filter(n => Number.isInteger(n) && n >= 0 && n <= 6))] : [0,1,2,3,4,5,6];
    const key = await recordKey(sub.endpoint);
    await env.SUBSCRIPTIONS.put(key, JSON.stringify({
      subscription: sub, enabled: body.enabled !== false, time: body.time,
      timeZone: body.timeZone, days, lastSentDate: null
    }));
    return json(request, { ok: true });
  }
  if (request.method === "DELETE" && url.pathname === "/api/subscribe") {
    const body = await request.json().catch(() => null);
    if (!body || typeof body.endpoint !== "string" || !isPushServiceEndpoint(body.endpoint)) {
      return json(request, { error: "Invalid subscription endpoint." }, 400);
    }
    await env.SUBSCRIPTIONS.delete(await recordKey(body.endpoint));
    return json(request, { ok: true });
  }
  if (request.method === "POST" && url.pathname === "/api/test") {
    const body = await request.json().catch(() => null), sub = body && body.subscription;
    if (!validSubscription(sub)) return json(request, { error: "Invalid push subscription." }, 400);
    const delivered = await send(sub, env, {
      title: "Mandarin Path",
      body: "Push notifications are working. Your daily session is one step closer!",
      url: APP_URL, tag: "mp-test"
    });
    if (!delivered) return json(request, { error: "This push subscription has expired. Disable and enable the reminder again." }, 410);
    return json(request, { ok: true });
  }
  return json(request, { error: "Not found." }, 404);
}

async function sendDueReminders(env) {
  let cursor;
  do {
    const page = await env.SUBSCRIPTIONS.list({ prefix: "sub:", cursor, limit: 100 });
    for (const item of page.keys) {
      const raw = await env.SUBSCRIPTIONS.get(item.name);
      if (!raw) continue;
      let record;
      try { record = JSON.parse(raw); } catch (e) { await env.SUBSCRIPTIONS.delete(item.name); continue; }
      if (!record.enabled || !validSubscription(record.subscription) || !validTime(record.time) ||
          !validateTimeZone(record.timeZone)) continue;
      const parts = new Intl.DateTimeFormat("en", {
        timeZone: record.timeZone, year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23"
      }).formatToParts(new Date());
      const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
      const localDate = \`\${values.year}-\${values.month}-\${values.day}\`;
      const localTime = \`\${values.hour}:\${values.minute}\`;
      const weekday = DAY_INDEX[values.weekday];
      const days = Array.isArray(record.days) ? record.days : [0,1,2,3,4,5,6];
      if (localTime !== record.time || !days.includes(weekday) || record.lastSentDate === localDate) continue;
      try {
        const delivered = await send(record.subscription, env, {
          title: "Mandarin Path · Daily study",
          body: "It’s 9:00 a.m. Time for your Chinese session. 加油！",
          url: APP_URL, tag: "mp-daily-study"
        });
        if (delivered) {
          record.lastSentDate = localDate;
          await env.SUBSCRIPTIONS.put(item.name, JSON.stringify(record));
        } else {
          await env.SUBSCRIPTIONS.delete(item.name);
        }
      } catch (error) {
        console.error("Could not send daily reminder:", error && error.message ? error.message : "unknown push error");
      }
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
}

export default {
  async fetch(request, env) {
    try { return await handleRequest(request, env); }
    catch (error) {
      console.error("Push API request failed:", error && error.message ? error.message : "unknown error");
      return json(request, { error: "The push service encountered an internal error." }, 500);
    }
  },
  async scheduled(controller, env) {
    await sendDueReminders(env);
  }
};
