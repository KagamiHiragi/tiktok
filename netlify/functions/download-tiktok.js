// netlify/functions/download-tiktok.js
//
// Backend API for the TikTok downloader.
// Endpoint (deployed): /.netlify/functions/download-tiktok
//
// Why a backend? TikTok cannot be reliably/safely scraped from the browser
// (CORS, anti-bot, watermark handling). The download work is done here,
// server-side, where API keys stay private (Netlify env vars).
//
// Request:  POST { "url": "https://www.tiktok.com/@user/video/123..." }
//
// CONFIG (Netlify > Site settings > Environment variables):
//   TIKTOK_API_KEY   (required)  RapidAPI X-RapidAPI-Key.
//   TIKTOK_API_HOST  (optional)  Provider host header.
//   TIKTOK_API_URL   (optional)  Provider endpoint URL.
//   OPENAI_API_KEY   (optional)  If set, captions come from an LLM.
//   OPENAI_MODEL     (optional)  Defaults to gpt-4o-mini.
//
// For "Tiktok Full Info Without Watermark" RapidAPI provider:
//   TIKTOK_API_HOST = tiktok-full-info-without-watermark.p.rapidapi.com
//   TIKTOK_API_URL  = https://tiktok-full-info-without-watermark.p.rapidapi.com/index

const JSON_HEADERS = {
  "Content-Type": "application/json",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const TIKTOK_URL_RE = /^https?:\/\/(www\.|vm\.|vt\.|m\.)?tiktok\.com\/.+/i;

export async function handler(event) {
  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 204, headers: JSON_HEADERS, body: "" };
  }
  if (event.httpMethod !== "POST") {
    return json(405, { success: false, error: "Method not allowed. Use POST." });
  }

  let url;
  try {
    ({ url } = JSON.parse(event.body || "{}"));
  } catch {
    return json(400, { success: false, error: "Invalid JSON body." });
  }

  if (!url || typeof url !== "string") {
    return json(400, { success: false, error: "Missing 'url' in request body." });
  }
  url = url.trim();

  if (!TIKTOK_URL_RE.test(url)) {
    return json(400, {
      success: false,
      error: "That is not a valid TikTok URL. Please paste a tiktok.com link.",
    });
  }

  const apiKey = process.env.TIKTOK_API_KEY;
  if (!apiKey) {
    return json(503, {
      success: false,
      error:
        "The download backend isn't configured yet. An admin needs to set the " +
        "TIKTOK_API_KEY environment variable in Netlify (see README). Until " +
        "then, downloads can't be processed.",
    });
  }

  let media;
  try {
    media = await fetchFromProvider(url, apiKey);
  } catch (err) {
    console.error("Provider error:", err);
    return json(502, {
      success: false,
      error:
        err.userMessage ||
        "The download provider could not process this video. It may be private, " +
          "region-locked, removed, or temporarily unavailable.",
    });
  }

  if (!media || !media.videoUrl) {
    return json(404, {
      success: false,
      error:
        "No downloadable video was found for that link. Private, deleted, or " +
        "restricted videos can't be downloaded.",
    });
  }

  let generatedCaption = "";
  let generatedHashtags = [];
  try {
    const gen = await generateCaption(media);
    generatedCaption = gen.caption;
    generatedHashtags = gen.hashtags;
  } catch (err) {
    console.error("Caption generation failed, falling back:", err);
    const fb = localCaption(media);
    generatedCaption = fb.caption;
    generatedHashtags = fb.hashtags;
  }

  return json(200, {
    success: true,
    videoUrl: media.videoUrl,
    thumbnail: media.thumbnail || "",
    author: media.author || "",
    description: media.description || "",
    hashtags: media.hashtags || [],
    audioTitle: media.audioTitle || "",
    title: media.title || "",
    generatedCaption,
    generatedHashtags,
  });
}

// ===========================================================================
// PLUG IN PROVIDER
// Returns { videoUrl, thumbnail, author, description, hashtags, audioTitle, title }
// Provider-agnostic: tries common field names, then deep-scans the JSON.
// Usually you only need to set TIKTOK_API_HOST / TIKTOK_API_URL.
// ===========================================================================
async function fetchFromProvider(tiktokUrl, apiKey) {
  const host =
    process.env.TIKTOK_API_HOST ||
    "tiktok-full-info-without-watermark.p.rapidapi.com";
  const endpoint = process.env.TIKTOK_API_URL || `https://${host}/index`;
  const reqUrl = `${endpoint}?url=${encodeURIComponent(tiktokUrl)}`;

  const res = await fetch(reqUrl, {
    method: "GET",
    headers: {
      "X-RapidAPI-Key": apiKey,
      "X-RapidAPI-Host": host,
    },
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    const err = new Error(`Provider HTTP ${res.status}: ${text.slice(0, 300)}`);
    if (res.status === 401 || res.status === 403) {
      err.userMessage =
        "The download provider rejected the API key. Double-check TIKTOK_API_KEY " +
        "in your Netlify environment variables.";
    }
    if (res.status === 429) {
      err.userMessage =
        "The download provider is rate-limiting requests right now. Please wait a " +
        "moment and try again.";
    }
    throw err;
  }

  const payload = await res.json();
  const d = payload.data || payload.result || payload.video || payload;

  const videoUrl =
    pick(d, ["hdplay", "hd_url", "hdUrl", "hd"]) ||
    pick(d, ["play", "nowm", "noWatermark", "no_watermark", "video", "url"]) ||
    pick(d, ["wmplay", "watermark"]) ||
    deepFindVideoUrl(payload) ||
    "";

  const description =
    pick(d, ["title", "desc", "description", "caption"]) ||
    deepFindByKeys(payload, ["title", "desc", "description", "caption"]) ||
    "";

  const structuredTags = Array.isArray(d.hashtags)
    ? d.hashtags
        .map((t) => (typeof t === "string" ? t : t?.name || t?.title))
        .filter(Boolean)
    : [];
  const hashtags = structuredTags.length
    ? structuredTags
    : extractHashtags(description);

  return {
    videoUrl,
    thumbnail:
      pick(d, ["cover", "origin_cover", "thumbnail", "dynamic_cover"]) ||
      deepFindByKeys(payload, ["cover", "origin_cover", "thumbnail"]) ||
      "",
    author:
      pick(d?.author || {}, ["unique_id", "uniqueId", "nickname", "name"]) ||
      pick(d, ["author", "author_name", "unique_id", "nickname"]) ||
      deepFindByKeys(payload, ["unique_id", "uniqueId", "nickname"]) ||
      "",
    description,
    hashtags,
    audioTitle:
      pick(d?.music_info || d?.music || {}, ["title", "name"]) ||
      pick(d, ["music_title"]) ||
      "",
    title: description,
  };
}

function deepFindVideoUrl(node) {
  const candidates = [];
  (function walk(value, keyHint) {
    if (value == null) return;
    if (typeof value === "string") {
      const v = value.trim();
      if (
        /^https?:\/\//i.test(v) &&
        /(\.mp4|video|play|\/v\/|tiktokcdn|byteimg)/i.test(v + (keyHint || ""))
      ) {
        candidates.push({ url: v, keyHint: (keyHint || "").toLowerCase() });
      }
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((item) => walk(item, keyHint));
      return;
    }
    if (typeof value === "object") {
      for (const [k, val] of Object.entries(value)) walk(val, k);
    }
  })(node, "");

  if (!candidates.length) return "";

  const score = (c) => {
    const s = (c.keyHint + " " + c.url).toLowerCase();
    if (/(hdplay|\bhd\b|hd_url)/.test(s)) return 3;
    if (/(nowm|nowatermark|no_watermark|\bplay\b)/.test(s)) return 2;
    if (/(wmplay|watermark)/.test(s)) return 0;
    return 1;
  };
  candidates.sort((a, b) => score(b) - score(a));
  return candidates[0].url;
}

function deepFindByKeys(node, keys) {
  const want = keys.map((k) => k.toLowerCase());
  let found = "";
  (function walk(value) {
    if (found || value == null) return;
    if (Array.isArray(value)) {
      value.forEach(walk);
      return;
    }
    if (typeof value === "object") {
      for (const [k, val] of Object.entries(value)) {
        if (
          !found &&
          want.includes(k.toLowerCase()) &&
          typeof val === "string" &&
          val.trim()
        ) {
          found = val.trim();
          return;
        }
        walk(val);
      }
    }
  })(node);
  return found;
}

// ===========================================================================
// Caption generation
// ===========================================================================
async function generateCaption(media) {
  const openaiKey = process.env.OPENAI_API_KEY;
  if (!openaiKey) return localCaption(media);

  const model = process.env.OPENAI_MODEL || "gpt-4o-mini";
  const prompt = buildLlmPrompt(media);

  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${openaiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0.8,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content:
            "You are a social media copywriter. You write natural, engaging, " +
            "non-spammy short captions for reposting short-form videos. " +
            'Always reply with strict JSON: {"caption": string, "hashtags": string[]}. ' +
            "Provide 10-20 relevant hashtags without the # symbol.",
        },
        { role: "user", content: prompt },
      ],
    }),
  });

  if (!res.ok) return localCaption(media);

  const data = await res.json();
  const raw = data?.choices?.[0]?.message?.content || "{}";
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return localCaption(media);
  }

  const caption =
    (parsed.caption || "").toString().trim() || localCaption(media).caption;
  let hashtags = Array.isArray(parsed.hashtags) ? parsed.hashtags : [];
  hashtags = normalizeHashtags(hashtags);
  if (hashtags.length < 5) hashtags = localCaption(media).hashtags;

  return { caption, hashtags };
}

function buildLlmPrompt(media) {
  return [
    "Write a fresh, natural caption to repost this short video, plus 10-20 hashtags.",
    "Do not copy the original caption verbatim; make it feel original and human.",
    "",
    `Creator: ${media.author || "unknown"}`,
    `Original caption/title: ${media.description || "(none)"}`,
    `Audio/sound: ${media.audioTitle || "(none)"}`,
    `Existing hashtags: ${(media.hashtags || []).join(", ") || "(none)"}`,
  ].join("\n");
}

// ---------------------------------------------------------------------------
// LOCAL caption generator (no API key required).
// ---------------------------------------------------------------------------
function localCaption(media) {
  const author = (media.author || "").replace(/^@/, "");

  let base = (media.description || "")
    .replace(/#[\p{L}\p{N}_]+/gu, "")
    .replace(/\s+/g, " ")
    .trim();

  if (base.length > 150) {
    base = base.slice(0, 147).replace(/\s+\S*$/, "") + "…";
  }

  let caption;
  if (base) {
    caption = base;
  } else if (media.audioTitle) {
    caption = `Vibing to "${media.audioTitle}" 🎵`;
  } else {
    caption = "Had to share this one 🔥";
  }

  if (author) {
    caption += `\n\n🎥 via @${author}`;
  }

  const original = normalizeHashtags(media.hashtags || []);
  const defaults = normalizeHashtags([
    "fyp", "foryou", "foryoupage", "viral", "trending", "tiktok",
    "tiktokviral", "reels", "explore", "viralvideo", "trend", "contentcreator",
  ]);

  const seen = new Set();
  const merged = [];
  for (const tag of [...original, ...defaults]) {
    const key = tag.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(tag);
    }
    if (merged.length >= 18) break;
  }

  const hashtags = merged.length >= 10 ? merged : defaults.slice(0, 12);
  return { caption, hashtags };
}

// ===========================================================================
// Helpers
// ===========================================================================
function pick(obj, keys) {
  if (!obj) return "";
  for (const k of keys) {
    const v = obj[k];
    if (v != null && v !== "") return v;
  }
  return "";
}

function extractHashtags(text) {
  if (!text) return [];
  const matches = text.match(/#[\p{L}\p{N}_]+/gu) || [];
  return normalizeHashtags(matches);
}

function normalizeHashtags(arr) {
  return [
    ...new Set(
      (arr || [])
        .map((t) => String(t).trim().replace(/^#/, ""))
        .filter((t) => t.length > 0 && t.length <= 40)
        .map((t) => t.replace(/[^\p{L}\p{N}_]/gu, ""))
        .filter(Boolean)
    ),
  ];
}

function json(statusCode, payload) {
  return {
    statusCode,
    headers: JSON_HEADERS,
    body: JSON.stringify(payload),
  };
}
