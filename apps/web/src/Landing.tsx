import { Camera, Flag, Link2 } from 'lucide-react'
import { runnerPhoto } from './race'

const steps = [
  { title: 'Set up', text: 'Mount the smartphone near the finish line.', Icon: Camera },
  { title: 'Connect', text: 'Connect the camera and race controller.', Icon: Link2 },
  { title: 'Race', text: 'Receive finishing positions and lap information.', Icon: Flag },
]

const sampleResults = [
  { number: '108', time: '12.34' },
  { number: '024', time: '12.51' },
  { number: '137', time: '12.77' },
]

export function Landing({ onConnect }: { onConnect: () => void }) {
  return <>
    <header className="site-header shell">
      <a className="wordmark" href="#top" aria-label="TrackVelio home">TRACKVELIO.</a>
      <nav aria-label="On this page">
        <a href="#how">How it works</a>
        <a href="#sample">Sample results</a>
      </nav>
    </header>
    <main className="shell" id="top">
      <section className="hero" aria-labelledby="hero-title">
        <div className="hero-copy">
          <p className="eyebrow hero-eyebrow">Intelligence in Motion.</p>
          <h1 className="brand-heading" id="hero-title"><span>BEYOND</span><span>THE FINISH LINE.</span></h1>
          <p className="hero-description">Intelligent race officiating, powered by your smartphone.</p>
          <button className="button primary" onClick={onConnect}><Camera size={18} aria-hidden="true" /> Connect Camera</button>
        </div>
        <div className="hero-photo"><img src="/media/track.webp" alt="Parallel lanes curving around an empty athletics track" width="1200" height="1500" fetchPriority="high" /></div>
      </section>

      <section id="how" className="landing-section" aria-labelledby="how-title">
        <h2 className="section-title" id="how-title">How it works</h2>
        <ol className="steps">
          {steps.map(({ title, text, Icon }, index) => <li key={title}>
            <div className="step-meta"><span className="eyebrow">0{index + 1}</span><Icon size={22} strokeWidth={1.5} aria-hidden="true" /></div>
            <h3>{title}</h3><p>{text}</p>
          </li>)}
        </ol>
      </section>

      <section id="sample" className="landing-section" aria-labelledby="sample-title">
        <div className="section-head"><h2 className="section-title" id="sample-title">Race dashboard</h2><span className="eyebrow">Illustrative results</span></div>
        <div className="sample-board">
          <div className="sample-time"><p className="eyebrow">100 m · Single finish</p><div className="sample-clock numeric">00:12.77</div><span>Elapsed time</span></div>
          <div className="sample-results">
            <p className="eyebrow">Finish order</p>
            <ol>{sampleResults.map(({ number, time }, index) => <li key={number}>
              <span className="sample-place numeric">{String(index + 1).padStart(2, '0')}</span>
              <img src={runnerPhoto(index + 1)} alt="Illustrative runner snapshot" width="56" height="52" loading="lazy" />
              <span><strong>#{number}</strong><small>Chest number</small></span>
              <strong className="numeric sample-finish">{time} s</strong>
            </li>)}</ol>
          </div>
        </div>
      </section>

      <section className="landing-section final-cta" aria-labelledby="cta-title">
        <h2 className="section-title" id="cta-title">Ready for the next race?</h2>
        <button className="button primary" onClick={onConnect}><Camera size={18} aria-hidden="true" /> Connect Camera</button>
      </section>
    </main>
    <footer className="site-footer shell"><div><a className="wordmark" href="#top">TRACKVELIO.</a><p>Intelligence in Motion.</p></div><p>© {new Date().getFullYear()} TrackVelio</p></footer>
  </>
}
