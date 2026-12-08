// The viewer's own look: mine's screen grid (desktop/src/shared/widgets.ts:
// 12 columns, 72px rows, 12px gaps) in the screen's theme, whose variables
// come from /s/<id>/theme.css. On a phone the cards stack, each as tall as it
// is in mine.

export const VIEW_CSS = `*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;min-height:100vh;background:var(--paper);color:var(--ink);font:15px/1.45 var(--font-ui);-webkit-font-smoothing:antialiased}
.bar{display:flex;align-items:baseline;gap:.75rem;flex-wrap:wrap;max-width:1400px;margin:0 auto;padding:1.25rem 1.5rem .5rem}
.bar h1{margin:0;font:600 1.35rem/1.2 var(--font-display);letter-spacing:-.01em;color:var(--ink)}
.wordmark{display:inline-flex;align-items:baseline;font:650 1.35rem/1 var(--font-display);color:var(--ink);text-decoration:none}
.when a{color:inherit;text-decoration:underline;text-underline-offset:2px}
.when a:hover{color:var(--ink)}
.made{display:flex;align-items:center;justify-content:space-between;gap:1rem 1.5rem;flex-wrap:wrap;max-width:1400px;margin:0 auto 2.5rem;padding:1rem 1.5rem;border-top:1px solid var(--rule)}
.made p{margin:0;max-width:38rem;font:1rem/1.45 var(--font-body);color:var(--muted-ink)}
.made b{font:600 1rem/1 var(--font-display);color:var(--ink)}
.get{display:inline-flex;align-items:center;height:2.25rem;padding:0 1rem;border-radius:999px;background:var(--solid,var(--ink));color:var(--on-solid,var(--paper));font:600 .875rem/1 var(--font-ui);text-decoration:none;white-space:nowrap}
.get:hover{background:var(--solid-hover,var(--solid,var(--ink)))}
.get:focus-visible,.wordmark:focus-visible{outline:2px solid var(--focus,var(--bloom-deep));outline-offset:2px}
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
.made{padding:1rem}
.grid .card{grid-column:1 / -1 !important;grid-row:auto / span var(--h,3) !important}
}
`
