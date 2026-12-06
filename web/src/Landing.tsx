import { Aurora } from "./Aurora";
import type { Decision } from "./decisions";
import { Brand, fullDate, Icon, statusLabel, usdc } from "./ui";

export function Landing({ decisions }: { decisions: Decision[] }) {
  const latest = decisions[0];
  const snapshot = latest?.state;
  return <div className="site">
    <header className="site-header">
      <a className="brand" href="/" aria-label="Mandate home"><Brand /></a>
      <nav aria-label="Main navigation"><a href="/dashboard/decisions">Decision log <Icon name="external" size={15} /></a></nav>
    </header>
    <main id="main-content" tabIndex={-1}>
      <section className="hero" aria-labelledby="hero-title">
        <Aurora className="aurora" sky="night" />
        <div className="hero-copy">
          <h1 id="hero-title">A treasury agent<br /><span>with rules.</span></h1>
          <p>Track treasury reserves, inspect the agent’s decisions, and verify the record on-chain.</p>
          <a className="hero-action" href="/dashboard">Open workspace <Icon name="arrow" size={18} /></a>
        </div>
        <p className="hero-network"><span aria-hidden="true" /> Hedera testnet</p>
      </section>
      <dl className="site-readout" aria-label="Treasury at a glance">
        <div><dt>Latest decision</dt><dd>{latest ? statusLabel(latest) : "Unavailable"}</dd></div>
        <div><dt>Cash reserves</dt><dd>{snapshot ? usdc(snapshot.cash) : "Unavailable"}</dd></div>
        <div><dt>Last recorded</dt><dd>{latest ? <time dateTime={latest.at}>{fullDate.format(new Date(latest.at))}</time> : "Unavailable"}</dd></div>
      </dl>
    </main>
  </div>;
}
