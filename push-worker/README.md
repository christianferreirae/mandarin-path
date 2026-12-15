# Mandarin Path push worker

This Cloudflare Worker sends daily Web Push reminders for the static GitHub Pages app.

See the root README, section "Daily push reminders", for the complete setup:

1. Run npm install.
2. Create a KV namespace and replace the placeholder ID in wrangler.toml.
3. Generate VAPID keys with npm run generate-keys.
4. Set VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT, and PUSH_API_TOKEN with wrangler secrets.
5. Deploy with npm run deploy.

The Worker checks subscriptions once per minute and sends only when each subscriber's local time matches their saved reminder time. The app defaults to every day at 09:00.
