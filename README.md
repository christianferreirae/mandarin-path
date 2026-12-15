# Mandarin Path 汉语之路

App web instalable (PWA) para estudiar *Developing Chinese I* (Beihang) por temas: tarjetas con repetición espaciada,
escritura a mano, orden de trazos, audio, quiz, diccionario, logros y barra de progreso.

## 1. Publicarla en GitHub Pages (una sola vez)

1. En GitHub: **New repository** → nombre, por ejemplo `mandarin-path` → **Public** → Create.
2. **Add file → Upload files** → arrastra **todo el contenido** de esta carpeta
   (`index.html`, `style.css`, `app.js`, `sw.js`, `manifest.webmanifest`, `.nojekyll`, carpetas `data/` e `icons/`) → **Commit changes**.
   > Sube las carpetas enteras. Si el navegador no deja arrastrar carpetas, descomprime el ZIP y arrastra los archivos y carpetas desde el Finder.
3. **Settings → Pages** → *Build and deployment*: Source = **Deploy from a branch** → Branch = **main** / **(root)** → Save.
4. En 1–2 minutos aparece la URL: `https://TU-USUARIO.github.io/mandarin-path/`

## 2. Instalarla en el iPhone

Abre la URL en **Safari** → botón Compartir → **Añadir a pantalla de inicio**. Se instala con el icono rojo 汉 y funciona sin conexión.
(La primera vez ábrela con internet; después puedes usarla offline.)

## 3. Añadir o cambiar vocabulario (todo está en `data/vocab.json`)

**Opción A – editar en GitHub (lo más fácil):**
1. Repositorio → `data` → `vocab.json` → icono del lápiz ✏️.
2. Añade una línea dentro de `"words": [ … ]` (copia una existente; **todas menos la última llevan coma al final**).
3. Sube el número de `"version"` (por ejemplo `"2026-12-10"`) → **Commit changes**.
4. En el móvil: pestaña **Add → Check for new vocabulary** (o cierra y abre la app). Tu progreso no se pierde.

**Opción B – pásame las diapositivas nuevas** y te devuelvo el `vocab.json` actualizado; solo tienes que reemplazar ese archivo
(**Add file → Upload files** con el mismo nombre dentro de `data/`).

**Opción C – desde la propia app:** pestaña **Add** → añade palabras (una a una o en bloque). Se guardan solo en ese teléfono;
la app te da el texto listo para pegar en `vocab.json` si quieres hacerlas permanentes.

### Formato de cada palabra

```json
{"h":"多少钱","p":"duōshao qián","en":"how much (money)?","t":"money","l":6}
```

| Campo | Significado |
|---|---|
| `h` | caracteres (obligatorio) |
| `p` | pinyin con tonos (obligatorio) |
| `en` | significado en inglés (obligatorio) |
| `t` | id del tema (obligatorio): `greet intro pinyin num money measure food shop pron people job country lang place campus dir time festival sport things verb gram adj study char strokes misc top100` |
| `l` | número de lección (opcional) |
| `k` | `"p"` si es una frase/oración (opcional) |
| `also` | otros temas donde también aparece, p. ej. `["food"]` (opcional) |
| `alt` | otras lecturas aceptadas, p. ej. `["bú"]` (opcional) |
| `n` | nota gramatical o cultural que se muestra al revelar (opcional) |
| `x` | `1` = extra que no está literalmente en las diapositivas (opcional) |
| `id` | solo si quieres cambiar el pinyin de una palabra **sin perder su progreso**: fija aquí el id original `hanzi|pinyin-sin-espacios` |

Para crear un **tema nuevo**, añade una línea en `"topics"`: `{"id":"travel","name":"Travel","icon":"旅","desc":"Trains, planes, tickets"}`
y usa `"t":"travel"` en sus palabras. Con `"bonus":true` el tema no cuenta en la barra de progreso principal.

> El progreso de cada palabra se guarda con el id `hanzi|pinyin`. Si corriges el pinyin de una palabra, esa palabra empezará de cero salvo que fijes su `id`.

## 4. Exam practice (pestaña Learn → «Exam practice 题型»)

Reproduce los tipos de pregunta del examen parcial: **Match** (palabra ↔ pinyin), **Fill in** (elegir la palabra que completa la frase),
**Order** (ordenar las palabras de una frase) y **Write** (redacción con lista de comprobación). «Mock» mezcla las tres primeras.
Las frases se segmentan automáticamente a partir del pinyin (que debe tener las palabras separadas por espacios), así que las frases nuevas que añadas a `vocab.json` también entran solas.

## 5. Cómo funciona el progreso

* **Learned** = palabras que has acertado al menos una vez (barra blanca). **Mastered** = repasadas con éxito varias veces (barra dorada).
* Repetición espaciada: 1, 2, 4, 8, 16, 32 y 64 días. Si fallas, la palabra vuelve a empezar y reaparece en la misma sesión.
* El tema **Top 100 characters** es un extra: sus palabras solo cuentan en la barra si también están en el temario.

## 6. Notas técnicas

* El **orden de trazos** usa la librería Hanzi Writer y sus datos desde jsDelivr (necesita internet la primera vez; luego se guarda en caché).
  En **Add → Download strokes for offline** puedes descargarlo todo de golpe.
* El **audio** usa la voz china del propio teléfono. En iPhone: Ajustes → Accesibilidad → Contenido hablado → Voces → Chino, si no suena.
* Los datos de progreso viven en el navegador del dispositivo. Haz una **copia de seguridad** (pestaña Me → Backup) antes de cambiar de móvil.
* Para forzar una versión nueva de la app tras cambiar `app.js`/`style.css`, cambia `VER` en `sw.js` (por ejemplo `mp-1.1.1`).


## 7. Daily push reminders (even when the app is closed)

The **Me → Daily study reminder** setting uses Web Push. GitHub Pages hosts the app, while a small Cloudflare Worker stores the device subscription and sends the reminder every minute when the selected local time is reached.

### One-time setup

You need a free Cloudflare account and Node.js 22+ on your computer.

1. If you do not already have a local copy, clone the repository first with **git clone https://github.com/christianferreirae/mandarin-path.git** and **cd mandarin-path**. Then open a terminal in the repository and run: **cd push-worker**, **npm install**, then **npx wrangler login**.
2. Create the free KV storage namespace by running **npx wrangler kv namespace create SUBSCRIPTIONS**. Copy the returned namespace ID into the id field in push-worker/wrangler.toml.
3. Generate your Web Push keys with **npm run generate-keys**. Keep the private key secret. Add the generated values as Worker secrets by running **npx wrangler secret put VAPID_PUBLIC_KEY**, **npx wrangler secret put VAPID_PRIVATE_KEY**, and **npx wrangler secret put VAPID_SUBJECT**. For VAPID_SUBJECT, use a contact URI such as mailto:your-email@example.com.
4. Generate a private API token with **node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"**. Copy the output, run **npx wrangler secret put PUSH_API_TOKEN**, and paste the same value. Do not publish this token or the VAPID private key.
5. Deploy the Worker with **npm run deploy**. Copy the workers.dev URL printed by Wrangler.
6. Open Mandarin Path → **Me → Daily study reminder**. Paste the Worker URL and API token, choose **09:00**, and tap **Enable daily reminder**. Allow notifications when the browser asks.

The reminder is scheduled for every day in the device's current time zone. If you travel to another time zone, open the app and save the reminder settings again so the Worker receives the new time zone.

### Device notes

- **iPhone/iPad:** iOS/iPadOS 16.4 or later; add the website to the Home Screen and open the installed app before enabling notifications. iOS does not deliver web push to an ordinary Safari tab.
- **Android/desktop:** use a browser that supports Web Push and allow notifications.
- Notifications require an internet connection on the device when the push arrives. The app itself does not need to be open.
- To change the allowed website origin (for example, if you later use a custom domain), update ALLOWED_ORIGINS in push-worker/src/index.js and redeploy.
- The API token is stored locally in this browser's app storage. It is not included in the Mandarin Path progress backup.

