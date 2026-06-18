import { useState, useRef } from "react";

// Backend endpoint (Netlify Function). Same-origin in production and under `netlify dev`.
const API_ENDPOINT = "/.netlify/functions/download-tiktok";

// Lightweight client-side sanity check. The backend re-validates authoritatively.
const TIKTOK_URL_RE =
  /^https?:\/\/(www\.|vm\.|vt\.|m\.)?tiktok\.com\/.+/i;

export default function App() {
  const [url, setUrl] = useState("");
  const [status, setStatus] = useState("idle"); // idle | loading | success | error
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);

  // Tracks which copy button was last pressed, for "Copied!" feedback.
  const [copied, setCopied] = useState("");
  const copyTimer = useRef(null);

  const isLoading = status === "loading";

  async function handleSubmit(e) {
    e.preventDefault();
    const trimmed = url.trim();

    setError("");
    setResult(null);

    if (!trimmed) {
      setStatus("error");
      setError("Please paste a TikTok video URL.");
      return;
    }
    if (!TIKTOK_URL_RE.test(trimmed)) {
      setStatus("error");
      setError("That doesn't look like a TikTok link. Example: https://www.tiktok.com/@user/video/123…");
      return;
    }

    setStatus("loading");
    try {
      const res = await fetch(API_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: trimmed }),
      });

      // The function always returns JSON (even on error) so we can show a useful message.
      const data = await res.json().catch(() => ({}));

      if (!res.ok || !data.success) {
        setStatus("error");
        setError(
          data.error ||
            "Something went wrong while processing this video. Please try again."
        );
        return;
      }

      setResult(data);
      setStatus("success");
    } catch (err) {
      setStatus("error");
      setError(
        "Could not reach the server. Check your connection and try again."
      );
    }
  }

  function handleReset() {
    setUrl("");
    setResult(null);
    setError("");
    setStatus("idle");
  }

  async function copyText(text, key) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Fallback for older / insecure contexts.
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    }
    setCopied(key);
    clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopied(""), 1800);
  }

  const hashtagsString =
    result?.generatedHashtags?.length
      ? result.generatedHashtags.map((h) => (h.startsWith("#") ? h : `#${h}`)).join(" ")
      : "";

  const fullCaption =
    result && (result.generatedCaption || hashtagsString)
      ? `${result.generatedCaption || ""}${
          hashtagsString ? `\n\n${hashtagsString}` : ""
        }`.trim()
      : "";

  return (
    <div className="page">
      <Header />

      <main className="container">
        <section className="card downloader" aria-labelledby="dl-title">
          <h2 id="dl-title" className="card-title">Paste a TikTok link</h2>
          <p className="card-sub">
            We'll fetch the best-quality MP4 and write you a ready-to-post caption.
          </p>

          <form className="input-row" onSubmit={handleSubmit}>
            <input
              type="url"
              inputMode="url"
              className="url-input"
              placeholder="https://www.tiktok.com/@username/video/…"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              disabled={isLoading}
              aria-label="TikTok video URL"
              autoComplete="off"
              spellCheck="false"
            />
            <button type="submit" className="btn primary" disabled={isLoading}>
              {isLoading ? (
                <>
                  <span className="spinner" aria-hidden="true" />
                  Processing…
                </>
              ) : (
                "Download Video"
              )}
            </button>
          </form>

          {status === "error" && (
            <div className="alert error" role="alert">
              {error}
            </div>
          )}

          {isLoading && (
            <div className="loading-block" aria-live="polite">
              <div className="skeleton skeleton-video" />
              <div className="skeleton skeleton-line" />
              <div className="skeleton skeleton-line short" />
            </div>
          )}
        </section>

        {status === "success" && result && (
          <>
            {/* ---- Video preview + download ---- */}
            <section className="card result" aria-labelledby="preview-title">
              <h2 id="preview-title" className="card-title">Preview &amp; download</h2>

              <div className="preview">
                {result.videoUrl ? (
                  <video
                    className="video"
                    src={result.videoUrl}
                    poster={result.thumbnail || undefined}
                    controls
                    playsInline
                    preload="metadata"
                  />
                ) : (
                  <div className="no-video">No preview available for this video.</div>
                )}
              </div>

              <div className="meta">
                {result.author && (
                  <span className="meta-item">@{result.author.replace(/^@/, "")}</span>
                )}
                {result.audioTitle && (
                  <span className="meta-item">♪ {result.audioTitle}</span>
                )}
              </div>

              <div className="actions">
                {result.videoUrl && (
                  <a
                    className="btn primary"
                    href={result.videoUrl}
                    download={`tiktok-${result.author || "video"}.mp4`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    ⬇ Download MP4
                  </a>
                )}
                <button className="btn ghost" onClick={handleReset}>
                  Download another
                </button>
              </div>
            </section>

            {/* ---- Caption + hashtags ---- */}
            {(result.generatedCaption || hashtagsString) && (
              <section className="card caption" aria-labelledby="caption-title">
                <h2 id="caption-title" className="card-title">Caption &amp; hashtags</h2>

                {result.generatedCaption && (
                  <div className="caption-block">
                    <div className="block-head">
                      <span className="label">Caption</span>
                      <button
                        className="btn small"
                        onClick={() => copyText(result.generatedCaption, "caption")}
                      >
                        {copied === "caption" ? "Copied!" : "Copy"}
                      </button>
                    </div>
                    <p className="caption-text">{result.generatedCaption}</p>
                  </div>
                )}

                {hashtagsString && (
                  <div className="caption-block">
                    <div className="block-head">
                      <span className="label">Hashtags ({result.generatedHashtags.length})</span>
                      <button
                        className="btn small"
                        onClick={() => copyText(hashtagsString, "hashtags")}
                      >
                        {copied === "hashtags" ? "Copied!" : "Copy"}
                      </button>
                    </div>
                    <div className="tags">
                      {result.generatedHashtags.map((h, i) => (
                        <span className="tag" key={i}>
                          {h.startsWith("#") ? h : `#${h}`}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {fullCaption && (
                  <button
                    className="btn primary full"
                    onClick={() => copyText(fullCaption, "all")}
                  >
                    {copied === "all" ? "Copied caption + hashtags!" : "Copy caption + hashtags"}
                  </button>
                )}
              </section>
            )}
          </>
        )}
      </main>

      <Footer />
    </div>
  );
}

function Header() {
  return (
    <header className="header">
      <div className="container header-inner">
        <div className="brand">
          <span className="logo" aria-hidden="true">▶</span>
          <span className="brand-name">TokGrab</span>
        </div>
        <span className="tagline">Download + caption, in one paste</span>
      </div>
    </header>
  );
}

function Footer() {
  return (
    <footer className="footer">
      <div className="container">
        <p className="disclaimer">
          <strong>Use responsibly.</strong> Only download videos you own or have
          permission to use. This tool does not bypass paywalls, private accounts,
          or restricted content, and must not be used to infringe copyright or
          violate TikTok's Terms of Service.
        </p>
        <p className="copyright">
          © {new Date().getFullYear()} TokGrab. Not affiliated with TikTok or ByteDance.
        </p>
      </div>
    </footer>
  );
}
