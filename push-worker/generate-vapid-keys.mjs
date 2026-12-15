import { generateVapidKeys } from "@mmmike/web-push/vapid";

const keys = await generateVapidKeys();
console.log("VAPID_PUBLIC_KEY=" + keys.publicKey);
console.log("VAPID_PRIVATE_KEY=" + keys.privateKey);
console.log("Keep the private key secret. Do not commit these values.");
