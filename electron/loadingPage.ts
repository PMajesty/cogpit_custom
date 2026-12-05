/**
 * The page the window shows the moment the app opens, while the local server
 * starts. It matches the window's own background so the hand-off to the app is
 * seamless, and doubles as a drag handle since the title bar is hidden.
 */
export function loadingPageUrl(markSvg: string | null): string {
  const mark = markSvg
    ? `<img class="mark" alt="" src="data:image/svg+xml;base64,${Buffer.from(markSvg).toString("base64")}">`
    : ""
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Cogpit</title>
<style>
  html, body { height: 100%; margin: 0; }
  html[data-window-top-edge]::after {
    content: ""; position: fixed; inset: 0 0 auto; border-top: 1px solid #393939; pointer-events: none;
  }
  body {
    display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 14px;
    background: #171717; color: #b4b8be;
    font: 13px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
    -webkit-app-region: drag; user-select: none;
  }
  .loader { position: relative; display: grid; place-items: center; width: 72px; height: 72px; }
  .mark { width: 56px; height: 56px; mix-blend-mode: lighten; }
  .orbit { position: absolute; inset: 0; width: 100%; height: 100%; animation: orbit 1.8s linear infinite; }
  p { margin: 0; }
  @keyframes orbit { to { transform: rotate(1turn); } }
  @media (prefers-reduced-motion: reduce) { .orbit { animation: none; } }
</style>
</head>
<body>
  <div class="loader" aria-hidden="true">
    ${mark}
    <svg class="orbit" viewBox="0 0 72 72" fill="none">
      <defs><linearGradient id="trail"><stop stop-color="#343c44"/><stop offset="1" stop-color="#b6dafe"/></linearGradient></defs>
      <circle cx="36" cy="36" r="31" stroke="#33373b"/>
      <path d="M9.15 20.5a31 31 0 0 1 48.77-6.42" stroke="url(#trail)" stroke-width="2" stroke-linecap="round"/>
      <circle cx="57.92" cy="14.08" r="2" fill="#c6e2ff"/>
    </svg>
  </div>
  <p role="status">Starting Cogpit…</p>
</body>
</html>`
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`
}
