import { Hero } from './components/Hero'
import { Connect } from './components/Connect'
import { Widgets } from './components/Widgets'
import { Abilities } from './components/Abilities'
import { Intent } from './components/Intent'
import { Workflows } from './components/Workflows'
import { Growth } from './components/Growth'
import { Arrange } from './components/Arrange'
import { Team } from './components/Team'
import { Engine } from './components/Engine'
import { Download } from './components/Download'
import { Contribute } from './components/Contribute'
import { DISCORD, REPO } from './lib/download'
import { DiscordMark, GitHubMark } from './lib/marks'

export default function App() {
  return (
    <>
      <a className="skip" href="#connect">
        Skip to content
      </a>
      <nav className="edge-nav" aria-label="Primary">
        <a href="#top" className="wordmark">
          mine
        </a>
        <div className="edge-links">
          <a href="#widgets">Widgets</a>
          <a href="#learns">How it learns</a>
          <a href="#inside">What’s in it</a>
          <a href="#engine">Under the hood</a>
          <a href="#contribute">Contribute</a>
          <a href={DISCORD} className="edge-icon" aria-label="Join mine on Discord">
            <DiscordMark />
            <span>Discord</span>
          </a>
          <a href={REPO} className="edge-icon" aria-label="mine on GitHub">
            <GitHubMark />
            <span>GitHub</span>
          </a>
          <a href="#download" className="edge-cta">
            Download
          </a>
        </div>
      </nav>

      <main>
        <Hero />
        <Connect />
        <Widgets />
        <Intent />
        <Workflows />
        <Arrange />
        <Growth />
        <Team />
        <Abilities />
        <Engine />
        <Download />
        <Contribute />
      </main>

      <footer className="footer">
        <p className="footer-mark" aria-hidden="true">
          mine
        </p>
        <div className="footer-row">
          <p>A desktop AI harness that learns how you work.</p>
          <p className="footer-links">
            <a href={REPO}>
              <GitHubMark />
              github.com/tinolaomahei/mine
            </a>
            <a href={DISCORD}>
              <DiscordMark />
              Discord
            </a>
            <a href={`${REPO}/blob/main/CONTRIBUTING.md`}>Contribute</a>
          </p>
          <p className="mono">© 2026 mine</p>
        </div>
      </footer>
    </>
  )
}
