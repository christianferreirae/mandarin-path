# Mandarin Path push worker

Cloudflare Worker for daily Web Push reminders from the Mandarin Path PWA.

- Worker name: `mandarin-path-push`
- Public endpoint: `https://mandarin-path-push.mandarin-path.workers.dev`
- Subscription storage: the `SUBSCRIPTIONS` KV namespace.
- Schedule: every minute; each subscription is checked against its own local time and time zone.
- VAPID keys are generated automatically on first use and retained privately in KV. The public key is returned by `GET /api/public-key`.
- Allowed browser origin: `https://christianferreirae.github.io`.

For normal use, there is nothing to deploy manually. Enable or manage the reminder from **Mandarin Path → Me → Daily study reminder**.
