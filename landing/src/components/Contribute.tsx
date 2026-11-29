import { DISCORD, REPO } from '../lib/download'
import { DiscordMark } from '../lib/marks'

const STEPS = [
  { name: 'Find something', note: 'Pick an open issue, or open one to talk through an idea before you build it.' },
  { name: 'Build it', note: 'Fork the repo, branch off main and keep the pull request to one change.' },
  { name: 'Show it', note: 'Every pull request needs a video, screenshots or a diagram of the problem and the fix.' },
  { name: 'Review', note: 'I read every one, ask for changes if they’re needed, and squash-merge it into main.' },
]

export function Contribute() {
  return (
    <section className="section contribute" id="contribute" aria-labelledby="contribute-title">
      <h2 id="contribute-title" className="h2">
        Help build mine.
      </h2>
      <p className="body">
        mine is open source under the MIT licence. I started it for myself, and I’d love help with it, whether that’s a
        bug report, an idea or a pull request.
      </p>

      <div className="contribute-join">
        <a href={DISCORD} className="btn btn-solid btn-discord">
          <DiscordMark />
          Join the Discord
        </a>
        <p>Come and say hi, ask for help, or show what you’ve built with mine.</p>
      </div>

      <ol className="contribute-steps">
        {STEPS.map((s, i) => (
          <li key={s.name}>
            <span className="mono contribute-num">{String(i + 1).padStart(2, '0')}</span>
            <h3 className="h3">{s.name}</h3>
            <p>{s.note}</p>
          </li>
        ))}
      </ol>

      <ul className="dl-others contribute-links" aria-label="Contributing links">
        <li>
          <a href={`${REPO}/blob/main/CONTRIBUTING.md`} className="dl-link">
            Contributing guide
          </a>
        </li>
        <li>
          <a href={`${REPO}/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22`} className="dl-link">
            Good first issues
          </a>
        </li>
        <li>
          <a href={`${REPO}/issues/new/choose`} className="dl-link">
            Report a bug or suggest an idea
          </a>
        </li>
        <li>
          <a href={`${REPO}/blob/main/CODE_OF_CONDUCT.md`} className="dl-link">
            Code of conduct
          </a>
        </li>
      </ul>
    </section>
  )
}
