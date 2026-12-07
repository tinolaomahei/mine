// The viewer's own look: mine's screen grid (desktop/src/shared/widgets.ts:
// 12 columns, 72px rows, 12px gaps) in the screen's theme, whose variables
// come from /s/<id>/theme.css. On a phone the cards stack, each as tall as it
// is in mine.

export const VIEW_CSS = `*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;min-height:100vh;background:var(--paper);color:var(--ink);font:15px/1.45 var(--font-ui);-webkit-font-smoothing:antialiased}
.bar{display:flex;align-items:baseline;gap:.75rem;flex-wrap:wrap;max-width:1400px;margin:0 auto;padding:1.25rem 1.5rem .5rem}
.bar h1{margin:0;font:600 1.35rem/1.2 var(--font-display);letter-spacing:-.01em;color:var(--ink)}
.wordmark{display:inline-flex;align-items:baseline;font:650 1.35rem/1 var(--font-display);color:var(--ink)}
.wordmark::after{content:"";width:.21em;height:.21em;margin-left:.05em;border-radius:50%;background:var(--bloom-deep)}
.when{margin-left:auto;font:500 .72rem/1.4 var(--font-mono);letter-spacing:.04em;color:var(--neutral)}
.grid{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));grid-auto-rows:72px;gap:12px;max-width:1400px;margin:0 auto;padding:.75rem 1.5rem 3rem}
.card{position:relative;min-width:0;min-height:0;overflow:hidden;background:var(--surface);border:1px solid var(--rule);border-radius:var(--radius)}
.card iframe{display:block;width:100%;height:100%;border:0;background:transparent;color-scheme:normal}
.placeholder{display:flex;flex-direction:column;justify-content:center;gap:.35rem;height:100%;padding:1rem 1.25rem;color:var(--muted-ink);background:var(--paper-2)}
.placeholder b{color:var(--ink);font-weight:600}
.placeholder span{font-size:.9rem}
.note{max-width:40rem;margin:2rem auto;padding:0 1.5rem;color:var(--muted-ink)}
@media (max-width:760px){
.bar{padding:1rem 1rem .25rem}
.when{margin-left:0;width:100%}
.grid{grid-template-columns:minmax(0,1fr);padding:.75rem 1rem 2rem}
.grid .card{grid-column:1 / -1 !important;grid-row:auto / span var(--h,3) !important}
}
`
