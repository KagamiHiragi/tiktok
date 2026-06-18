# TokGrab — TikTok Downloader & Caption Generator

A clean, mobile-friendly web app that downloads a TikTok video in the best
quality available and auto-generates a ready-to-post caption with hashtags.

- **Frontend:** React + Vite
- **Backend:** Netlify Functions (keeps API keys private — nothing sensitive ships to the browser)
- **Captions:** AI-powered if you provide an OpenAI key, otherwise generated locally with no extra service

> ⚠️ **Use responsibly.** Only download videos you own or have permission to
> use. This tool does not bypass paywalls, private accounts, or restricted
> content, and must not be used to infringe copyright or violate TikTok's Terms
> of Service.

---

## How it works

1. User pastes a TikTok URL and clicks **Download Video**.
2. The frontend POSTs the URL to the Netlify Function `/.netlify/functions/download-tiktok`.
3. The function validates the link, calls your configured TikTok download
   provider **server-side**, and returns a direct MP4 URL plus metadata.
4. The function also generates a repost caption + hashtags (AI or local).
5. The frontend shows a video preview, a download button, and the caption with
   copy-to-clipboard buttons.

Because TikTok can't be reliably or safely scraped from the browser, the actual
download is done by a backend-safe provider. **You must plug in a provider** for
downloads to work (see below) — without one, the app shows a clear setup error.

---

## Project structure

```
tiktok-downloader/
├── package.json
├── index.html
├── vite.config.js
├── netlify.toml
├── .env.example
├── .gitignore
├── README.md
├── src/
│   ├── main.jsx
│   ├── App.jsx
│   └── App.css
└── netlify/
    └── functions/
        └── download-tiktok.js
```

---

## 1. Local setup

Requires Node.js 18+.

```bash
npm install
```

### Run the frontend only (no backend)

```bash
npm run dev
```

The UI loads, but download requests will fail because the function isn't running.

### Run frontend + functions together (recommended)

Install the Netlify CLI and use `netlify dev`, which serves the Vite app **and**
the functions on one origin so `/.netlify/functions/...` works:

```bash
npm install -g netlify-cli
cp .env.example .env   # then fill in your keys
netlify dev
```

---

## 2. Configure the TikTok provider (required)

Downloads need a backend-safe TikTok download API. The default code in
`netlify/functions/download-tiktok.js` is wired for a common **RapidAPI**-style
provider, but you can use any provider that returns a direct (preferably
no-watermark) MP4 URL.

Set these environment variables (in `.env` locally, and in Netlify for production):

| Variable          | Required | Description                                                       |
| ----------------- | -------- | ----------------------------------------------------------------- |
| `TIKTOK_API_KEY`  | ✅ Yes   | Your provider's API key.                                          |
| `TIKTOK_API_HOST` | optional | Provider host header (RapidAPI style).                            |
| `TIKTOK_API_URL`  | optional | Provider endpoint URL (override without editing code).            |
| `OPENAI_API_KEY`  | optional | If set, captions are written by an LLM. If empty, local fallback. |
| `OPENAI_MODEL`    | optional | Defaults to `gpt-4o-mini`.                                        |

### Where to plug in your provider

Open `netlify/functions/download-tiktok.js` and find the block marked:

```
// PLUG IN PROVIDER
async function fetchFromProvider(tiktokUrl, apiKey) { ... }
```

That function must return this shape (the rest of the app depends on it):

```js
{
  videoUrl:    "https://.../best-quality.mp4", // REQUIRED
  thumbnail:   "https://.../cover.jpg",
  author:      "creator_username",
  description: "original caption text",
  hashtags:    ["tag1", "tag2"],
  audioTitle:  "sound name",
  title:       "video title",
}
```

The default implementation already normalizes a typical RapidAPI
`analysis` response and picks the **best quality** available (HD →
no-watermark → watermarked). To use a different provider (e.g. TikWM,
tikmate, or your own), edit the request/headers and the field mapping inside
`fetchFromProvider`. Comments mark exactly what to change.

> If `TIKTOK_API_KEY` is missing, the function returns a helpful error telling
> the user the backend needs to be set up — it never crashes.

---

## 3. Deploy to Netlify

### Option A — via the Netlify website (no CLI)

1. Push this folder to a GitHub/GitLab/Bitbucket repo.
2. In Netlify, click **Add new site → Import an existing project** and pick the repo.
3. Netlify reads `netlify.toml`, so build settings are auto-filled:
   - **Build command:** `npm run build`
   - **Publish directory:** `dist`
   - **Functions directory:** `netlify/functions`
4. Go to **Site settings → Environment variables** and add:
   - `TIKTOK_API_KEY` (required)
   - `TIKTOK_API_HOST`, `TIKTOK_API_URL` (if your provider needs them)
   - `OPENAI_API_KEY`, `OPENAI_MODEL` (optional, for AI captions)
5. Click **Deploy site**. Done — the function lives at
   `https://YOUR-SITE.netlify.app/.netlify/functions/download-tiktok`.

After changing environment variables, trigger a redeploy so they take effect.

### Option B — via the Netlify CLI

```bash
npm install -g netlify-cli
netlify login
netlify init           # link or create a site
# add your env vars:
netlify env:set TIKTOK_API_KEY "your-key-here"
# optional:
netlify env:set OPENAI_API_KEY "your-openai-key"
netlify deploy --build --prod
```

---

## Caption generation

- **With `OPENAI_API_KEY`:** an LLM writes a natural, non-spammy repost caption
  plus 10–20 hashtags, informed by the original title, description, creator, audio
  title, and existing hashtags.
- **Without a key:** a built-in local generator cleans the original description,
  adds a light credit line, and merges the original hashtags with sensible
  defaults — fully offline, no extra cost.

Both paths return a caption you can copy and reuse for reposting, with
copy-to-clipboard buttons in the UI (caption, hashtags, and both together).

---

## API reference

**POST** `/.netlify/functions/download-tiktok`

Request body:

```json
{ "url": "https://www.tiktok.com/@user/video/123..." }
```

Success response:

```json
{
  "success": true,
  "videoUrl": "direct mp4 url",
  "thumbnail": "thumbnail url",
  "author": "creator username",
  "description": "original caption",
  "hashtags": ["tag1", "tag2"],
  "audioTitle": "sound name",
  "title": "video title",
  "generatedCaption": "caption text",
  "generatedHashtags": ["tag1", "tag2"]
}
```

Error response:

```json
{ "success": false, "error": "Human-readable explanation" }
```

Common error cases handled: invalid/missing URL, non-TikTok URL, missing
provider key (`503`), provider failure / private / region-locked video (`502`/`404`),
and rate limiting (`429`).

---

## License & disclaimer

Provided as-is for legitimate use. You are responsible for complying with
TikTok's Terms of Service and applicable copyright law. Not affiliated with
TikTok or ByteDance.
