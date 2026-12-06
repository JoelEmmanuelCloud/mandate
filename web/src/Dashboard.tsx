import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { AnimatedNumber } from "./AnimatedNumber";
import { Aurora } from "./Aurora";
import { EnsRules } from "./EnsPanel";
import { ensAppUrl } from "./ens";
import { explorerUrl, messageUrl, transactionUrl, type Decision } from "./decisions";
import { change, checkResult, checkStats, countBy, inPeriod, periods, relative, snapshotsOf, type PeriodId, type Snapshot } from "./insights";
import { GlassDialog, HoverMenu, Popover, Toasts, useToasts } from "./overlays";
import { actionLabels, amount, Brand, date, fullDate, Icon, proposalSources, Status, statusLabel, statusLabels, usdc } from "./ui";
import { BarChart } from "./widgets";

export const pages = {
  overview: { path: "/dashboard", title: "Overview" },
  treasury: { path: "/dashboard/treasury", title: "Treasury" },
  decisions: { path: "/dashboard/decisions", title: "Decisions" },
  evidence: { path: "/dashboard/evidence", title: "Rules & evidence" },
} as const;
export type Page = keyof typeof pages;
export type Feed = { decisions: Decision[]; fetchedAt: Date | null; pending: boolean; failed: boolean; refresh: () => void };

const initialTopic = "0.0.11745271";
const registeredAgent = "eip155:296:0x8004a818bfb912233c491871b3d84c89a494bd9e:342";
const beforeRules = (decision: Decision, topic: string) => topic === initialTopic && decision.sequence <= 2 && decision.id === "rules";
/** One link per HCS message, each opening that exact entry in HashScan. A decision can span several messages. */
function MessageLinks({ decision, topic, icon = false }: { decision: Decision; topic: string; icon?: boolean }) {
  return <>{decision.sequences.map((sequence, index) => {
    const url = messageUrl(decision.messages[index] ?? "") ?? explorerUrl(topic);
    const part = decision.sequences.length > 1 ? ` (part ${index + 1} of ${decision.sequences.length})` : "";
    return <a key={sequence} href={url} target="_blank" rel="noreferrer" aria-label={`HCS message ${sequence}${part} in HashScan`}>HCS message #{sequence}{icon && <> <Icon name="external" size={13} /></>}</a>;
  })}</>;
}
const checkLabels = { pass: "Pass", fail: "Fail", owner: "Needs owner" };
const describeMove = (move: Pick<Decision, "action" | "amount">) => move.action === "hold" ? "Hold" : `${actionLabels[move.action]} ${usdc(move.amount)}`;
const price = new Intl.NumberFormat("en", { style: "currency", currency: "USD", minimumFractionDigits: 5, maximumFractionDigits: 5 });
const oneDecimal = new Intl.NumberFormat("en", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const percent = (part: number, total: number) => total ? Math.round(part / total * 100) : 0;
const statusOrder = ["done", "hold", "awaiting_approval", "refused", "failed"] as const;

function Time({ at, precise = false }: { at: string; precise?: boolean }) {
  return <time dateTime={at}>{(precise ? fullDate : date).format(new Date(at))}</time>;
}

function Empty({ title, children }: { title: string; children: ReactNode }) {
  return <div className="empty"><strong>{title}</strong><p>{children}</p></div>;
}

function Delta({ series, unit = "" }: { series: number[]; unit?: string }) {
  const delta = change(series);
  if (!delta || Math.abs(delta.value) < 0.005) return <>No change since last snapshot</>;
  return <>{delta.value > 0 ? "+" : "−"}{amount.format(Math.abs(delta.value))}{unit} since last snapshot</>;
}

function decisionLink(page: Page, sequence: number) {
  return `${pages[page].path}?decision=${sequence}#decision-detail`;
}

/* ───────────────────────── Chrome ───────────────────────── */

function TopBar({ page }: { page: Page }) {
  return <header className="topbar">
    <a href="/" className="brand topbar-brand" aria-label="Mandate home"><Brand /></a>
    <nav className="tabs" aria-label="Dashboard pages">
      {(Object.keys(pages) as Page[]).map((key) => <a key={key} href={pages[key].path} aria-current={key === page ? "page" : undefined}>{pages[key].title}</a>)}
    </nav>
  </header>;
}

function PeriodPicker({ period, setPeriod }: { period: PeriodId; setPeriod: (period: PeriodId) => void }) {
  const current = periods.find((item) => item.id === period)!;
  return <Popover label="Choose period" triggerClass="select-button" trigger={<><Icon name="calendar" size={15} /><span>{current.label}</span></>}>
    {(close) => <div className="menu" role="radiogroup" aria-label="Period">
      {periods.map((item) => <button type="button" role="radio" aria-checked={item.id === period} key={item.id} onClick={() => { setPeriod(item.id); close(); }}>{item.label}{item.id === period && <Icon name="check" size={15} />}</button>)}
    </div>}
  </Popover>;
}

function PageMenu({ feed, topic, onRefresh, onExport }: { feed: Feed; topic: string; onRefresh: () => void; onExport: () => void }) {
  return <Popover label="More actions" trigger={<Icon name="more" size={18} />}>
    {(close) => <div className="menu">
      <p className="menu-meta">{feed.pending ? "Syncing…" : feed.failed ? "Feed unavailable" : feed.fetchedAt ? <>Synced <Time at={feed.fetchedAt.toISOString()} /></> : "Not synced"}</p>
      <button type="button" disabled={feed.pending} onClick={() => { onRefresh(); close(); }}><Icon name="refresh" size={15} />Refresh feed</button>
      <button type="button" disabled={!feed.decisions.length} onClick={() => { onExport(); close(); }}><Icon name="download" size={15} />Export JSON</button>
      <a href={explorerUrl(topic)} target="_blank" rel="noreferrer" onClick={close}><Icon name="external" size={15} />Open topic in HashScan</a>
    </div>}
  </Popover>;
}

function PageHeader({ title, summary, children }: { title: string; summary?: ReactNode; children?: ReactNode }) {
  return <header className="page-head">
    <div><h1>{title}</h1>{summary && <p aria-live="polite">{summary}</p>}</div>
    {children && <div className="page-actions">{children}</div>}
  </header>;
}

function DialogHead({ title, sub, close }: { title: string; sub?: ReactNode; close: () => void }) {
  return <header className="dialog-head"><div><h2>{title}</h2>{sub && <p>{sub}</p>}</div><button type="button" className="icon-button" aria-label="Close" onClick={close}><Icon name="close" size={18} /></button></header>;
}

/* ───────────────────────── Overview ───────────────────────── */

function Kpis({ snapshots, pending }: { snapshots: Snapshot[]; pending: boolean }) {
  const last = snapshots[snapshots.length - 1];
  const cards = [
    { label: "Total treasury", value: last?.total, unit: "USDC", series: snapshots.map((item) => item.total), primary: true },
    { label: "Cash reserves", value: last?.cash, unit: "USDC", series: snapshots.map((item) => item.cash) },
    { label: "In pools", value: last?.pooled, unit: "USDC", series: snapshots.map((item) => item.pooled) },
    { label: "Bills covered", value: last?.days ?? undefined, unit: "days", series: snapshots.flatMap((item) => item.days === null ? [] : [item.days]) },
  ];
  return <section className="kpis" aria-label="Treasury indicators">
    {cards.map((card) => <article className={`card kpi${card.primary ? " kpi--primary" : ""}`} key={card.label}>
      <span className="kpi-label">{card.label}</span>
      <span className="kpi-value">{card.value === undefined ? "—" : <AnimatedNumber value={card.value} />}<small>{card.value === undefined ? "" : card.unit}</small></span>
      <span className="kpi-note">{card.value === undefined ? (pending ? "Loading…" : "No snapshot") : <Delta series={card.series} unit={card.unit === "days" ? " days" : ""} />}</span>
    </article>)}
  </section>;
}

function DecisionRows({ decisions, topic, page, copy, limit }: { decisions: Decision[]; topic: string; page: Page; copy: (text: string, label: string) => void; limit?: number }) {
  return <ul className="rows">{decisions.slice(0, limit).map((decision) => <li className="row" key={decision.sequence}>
    <a className="row-main" href={decisionLink(page, decision.sequence)} aria-label={`Open decision ${decision.sequence}: ${describeMove(decision)}, ${statusLabel(decision)}`}>
      <span className="row-title"><strong>{describeMove(decision)}</strong><small>#{decision.sequence} · {beforeRules(decision, topic) ? "Before rules were set" : proposalSources[decision.proposal.by]}</small></span>
      <span className="row-date"><Time at={decision.at} /></span>
      <Status decision={decision} />
    </a>
    <HoverMenu label={`Actions for decision ${decision.sequence}`}>
      <a href={decisionLink(page, decision.sequence)}>Inspect decision</a>
      <button type="button" onClick={() => copy(String(decision.sequence), `Decision #${decision.sequence}`)}>Copy sequence</button>
      <MessageLinks decision={decision} topic={topic} />
      {decision.txs.map((id, index) => { const url = transactionUrl(id); return url ? <a key={id} href={url} target="_blank" rel="noreferrer">Transaction {index + 1}</a> : null; })}
    </HoverMenu>
  </li>)}</ul>;
}

function Overview({ scoped, snapshots, feed, topic, copy }: { scoped: Decision[]; snapshots: Snapshot[]; feed: Feed; topic: string; copy: (text: string, label: string) => void }) {
  const latest = feed.decisions[0];
  return <>
    <Kpis snapshots={snapshots} pending={feed.pending} />
    <div className="split">
      <section className="card latest" aria-labelledby="latest-title">
        <header className="card-head"><h2 id="latest-title">Latest decision</h2>{latest && <span className="muted mono">#{latest.sequence} · {relative(latest.at)}</span>}</header>
        {latest ? <div className="latest-body">
          <Status decision={latest} />
          <strong className="latest-move">{latest.status === "refused" ? "Refused" : describeMove(latest)}</strong>
          <p className="clamp-3">{latest.reason}</p>
          <a className="button-solid" href={decisionLink("overview", latest.sequence)}>Inspect decision</a>
        </div> : <Empty title="No decision yet">The latest decision appears here once one is recorded.</Empty>}
      </section>
      <section className="card" aria-labelledby="recent-title">
        <header className="card-head"><h2 id="recent-title">Recent decisions</h2><a className="text-link" href={pages.decisions.path}>View all</a></header>
        {scoped.length ? <DecisionRows decisions={scoped} topic={topic} page="overview" copy={copy} limit={5} /> : <Empty title="No decisions in this period">Choose a longer period.</Empty>}
      </section>
    </div>
  </>;
}

/* ───────────────────────── Treasury ───────────────────────── */

const metrics = {
  cash: { label: "Cash", unit: "USDC", pick: (snapshot: Snapshot) => snapshot.cash },
  pooled: { label: "Pools", unit: "USDC", pick: (snapshot: Snapshot) => snapshot.pooled },
  total: { label: "Total", unit: "USDC", pick: (snapshot: Snapshot) => snapshot.total },
  days: { label: "Coverage", unit: "days", pick: (snapshot: Snapshot) => snapshot.days ?? 0 },
} as const;
type Metric = keyof typeof metrics;

function Treasury({ snapshots }: { snapshots: Snapshot[] }) {
  const [metric, setMetric] = useState<Metric>("cash");
  const [details, setDetails] = useState(false);
  const last = snapshots[snapshots.length - 1];
  const bars = snapshots.map((snapshot) => ({
    key: snapshot.sequence,
    value: metrics[metric].pick(snapshot),
    label: `#${snapshot.sequence}`,
    at: snapshot.at,
    href: decisionLink("treasury", snapshot.sequence),
    detail: <><strong>Decision #{snapshot.sequence}</strong><small><Time at={snapshot.at} /></small>
      <dl><div><dt>Cash</dt><dd>{usdc(snapshot.cash)}</dd></div><div><dt>Pools</dt><dd>{usdc(snapshot.pooled)}</dd></div><div><dt>Coverage</dt><dd>{snapshot.days === null ? "—" : `${amount.format(snapshot.days)} days`}</dd></div></dl></>,
  }));
  return <section className="card chart-card" aria-labelledby="chart-title">
    <header className="card-head">
      <h2 id="chart-title">Balance by snapshot</h2>
      <div className="card-tools">
        <div className="segmented" role="group" aria-label="Chart metric">{(Object.keys(metrics) as Metric[]).map((key) => <button type="button" key={key} aria-pressed={metric === key} onClick={() => setMetric(key)}>{metrics[key].label}</button>)}</div>
        <button type="button" className="ghost-button" disabled={!last} onClick={() => setDetails(true)}>Breakdown</button>
      </div>
    </header>
    {bars.length ? <BarChart key={snapshots.length} bars={bars} unit={metrics[metric].unit} format={metric === "days" ? oneDecimal : amount} /> : <Empty title="No snapshots in this period">Choose a longer period.</Empty>}
    {last && <GlassDialog open={details} onClose={() => setDetails(false)} label="Treasury breakdown" className="sheet">
      <DialogHead title="Treasury breakdown" sub={<>Recorded <Time at={last.at} precise /></>} close={() => setDetails(false)} />
      <div className="sheet-body">
        <p className="big-number"><AnimatedNumber value={last.total} /><small>USDC</small></p>
        <div className="split-track" aria-hidden="true"><span style={{ width: `${percent(last.cash, last.total)}%` }} /></div>
        <dl className="kv">
          <div><dt>Cash reserves</dt><dd>{usdc(last.cash)} · {percent(last.cash, last.total)}%</dd></div>
          <div><dt>In pools</dt><dd>{usdc(last.pooled)} · {percent(last.pooled, last.total)}%</dd></div>
          <div><dt>Bills covered</dt><dd>{last.days === null ? "Unavailable" : `${amount.format(last.days)} days`}</dd></div>
          <div><dt>HBAR price</dt><dd>{price.format(last.hbarUsd)}</dd></div>
          <div><dt>Daily volatility</dt><dd>{amount.format(last.volatility)}%</dd></div>
          <div><dt>Source decision</dt><dd><a className="text-link" href={decisionLink("treasury", last.sequence)}>#{last.sequence}</a></dd></div>
        </dl>
      </div>
    </GlassDialog>}
  </section>;
}

/* ───────────────────────── Decisions ───────────────────────── */

function Decisions({ decisions, total, topic, copy }: { decisions: Decision[]; total: number; topic: string; copy: (text: string, label: string) => void }) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<Decision["status"] | "all">("all");
  const [summary, setSummary] = useState(false);
  const search = query.trim().toLowerCase();
  const matching = decisions.filter((decision) => (status === "all" || decision.status === status) && (!search ||
    [String(decision.sequence), `#${decision.sequence}`, actionLabels[decision.action], statusLabel(decision), proposalSources[decision.proposal.by], decision.reason, ...decision.txs].some((value) => value.toLowerCase().includes(search))));
  const stats = checkStats(decisions);
  const counts = countBy(decisions, (decision) => decision.status, statusOrder);
  const sources = countBy(decisions, (decision) => decision.proposal.by, ["ai", "rules", "approval"] as const);
  return <section className="card" aria-labelledby="log-title">
    <header className="card-head">
      <h2 id="log-title">Decision log <span className="muted">{matching.length} of {total}</span></h2>
      <div className="card-tools">
        <label className="search"><Icon name="search" size={15} /><span className="number-reader">Search decisions</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search" type="search" /></label>
        <Popover label="Filter by outcome" triggerClass="select-button" trigger={<><Icon name="filter" size={15} /><span>{status === "all" ? "All outcomes" : statusLabels[status]}</span></>}>
          {(close) => <div className="menu" role="radiogroup" aria-label="Outcome">
            {(["all", ...statusOrder] as const).map((key) => <button type="button" role="radio" aria-checked={status === key} key={key} onClick={() => { setStatus(key); close(); }}>
              {key === "all" ? "All outcomes" : statusLabels[key]}<span className="menu-count">{key === "all" ? decisions.length : counts.find((item) => item.key === key)?.count}</span>
            </button>)}
          </div>}
        </Popover>
        <button type="button" className="ghost-button" disabled={!decisions.length} onClick={() => setSummary(true)}>Summary</button>
      </div>
    </header>
    {matching.length ? <DecisionRows decisions={matching} topic={topic} page="decisions" copy={copy} />
      : <Empty title={decisions.length ? "No matching decisions" : "No decisions to display"}>{decisions.length ? <button type="button" className="text-link" onClick={() => { setQuery(""); setStatus("all"); }}>Clear filters</button> : "Records appear here after they load."}</Empty>}
    <GlassDialog open={summary} onClose={() => setSummary(false)} label="Decision summary" className="sheet">
      <DialogHead title="Summary" sub={`${decisions.length} decisions in this period`} close={() => setSummary(false)} />
      <div className="sheet-body">
        <h3>Outcomes</h3>
        <dl className="kv">{counts.map((item) => <div key={item.key}><dt>{statusLabels[item.key]}</dt><dd>{item.count}</dd></div>)}</dl>
        <h3>Risk checks <span className="muted">· {stats.clean} of {stats.checked} cleared every rule</span></h3>
        <ul className="meters">{stats.rules.map((rule) => <li key={rule.rule}>
          <span className="mono">{rule.rule}</span><span className="meter"><span style={{ "--w": `${rule.passed / rule.total * 100}%` } as CSSProperties} /></span><span className="muted">{rule.passed}/{rule.total}</span>
        </li>)}</ul>
        <h3>Proposed by</h3>
        <dl className="kv">{sources.map((item) => <div key={item.key}><dt>{proposalSources[item.key]}</dt><dd>{item.count}</dd></div>)}</dl>
      </div>
    </GlassDialog>
  </section>;
}

/* ───────────────────────── Evidence ───────────────────────── */

function Evidence({ decisions, topic, copy }: { decisions: Decision[]; topic: string; copy: (text: string, label: string) => void }) {
  const [open, setOpen] = useState<"records" | null>(null);
  const identity = decisions.find((decision) => decision.agent)?.agent;
  const name = decisions.find((decision) => decision.ens)?.ens;
  const txs = decisions.reduce((total, decision) => total + decision.txs.length, 0);
  return <section className="card" aria-labelledby="evidence-title">
    <header className="card-head"><h2 id="evidence-title">Public records</h2></header>
    <dl className="kv kv--wide">
      <div><dt>Consensus topic</dt><dd><a className="text-link mono" href={explorerUrl(topic)} target="_blank" rel="noreferrer">{topic} <Icon name="external" size={13} /></a><button type="button" className="icon-button mini" aria-label="Copy topic ID" title="Copy topic ID" onClick={() => copy(topic, "Topic ID")}><Icon name="copy" size={14} /></button></dd></div>
      <div><dt>Agent identity</dt><dd>{identity?.toLowerCase() === registeredAgent ? <span className="stacked"><a className="text-link" href="https://hashscan.io/testnet/contract/0.0.7919997" target="_blank" rel="noreferrer">ERC-8004 agent #342 <Icon name="external" size={13} /></a><small>Owned by account <a className="text-link" href="https://hashscan.io/testnet/account/0.0.11729957" target="_blank" rel="noreferrer">0.0.11729957</a></small></span> : <span className="mono">{identity ?? "Unavailable"}</span>}</dd></div>
      <div><dt>Treasury name</dt><dd>{name ? <a className="text-link mono" href={ensAppUrl(name)} target="_blank" rel="noreferrer">{name} <Icon name="external" size={13} /></a> : <span className="muted">Unavailable</span>}</dd></div>
      <div><dt>Records</dt><dd>{decisions.length} decisions · {txs} transactions <button type="button" className="text-link" disabled={!decisions.length} onClick={() => setOpen("records")}>View</button></dd></div>
    </dl>
    <GlassDialog open={open === "records"} onClose={() => setOpen(null)} label="Records and transactions" className="sheet">
      <DialogHead title="Records and transactions" sub={`${decisions.length} decisions`} close={() => setOpen(null)} />
      <ul className="record-list">{decisions.map((decision) => <li key={decision.sequence}>
        <MessageLinks decision={decision} topic={topic} />
        {decision.txs.map((id, index) => { const url = transactionUrl(id); return url ? <a key={`${id}-${index}`} href={url} target="_blank" rel="noreferrer">Tx {index + 1}</a> : <span key={`${id}-${index}`} className="mono">{id}</span>; })}
      </li>)}</ul>
    </GlassDialog>
  </section>;
}

function RulesCard() {
  return <section className="card" aria-labelledby="rules-title">
    <header className="card-head"><h2 id="rules-title">ENS rules and status</h2><span className="muted">Read live from treasury.mandate.eth · Sepolia</span></header>
    <div className="sheet-body"><EnsRules /></div>
  </section>;
}

/* ───────────────────────── Dialogs ───────────────────────── */

function ExportDialog({ open, onClose, all, scoped, topic, period }: { open: boolean; onClose: () => void; all: Decision[]; scoped: Decision[]; topic: string; period: PeriodId }) {
  const [scope, setScope] = useState<"scoped" | "all">("scoped");
  const records = scope === "all" || period === "all" ? all : scoped;
  function download() {
    const url = URL.createObjectURL(new Blob([JSON.stringify({ topic, period: records === all ? "all" : period, decisions: records }, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `mandate-decisions-${topic}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    onClose();
  }
  return <GlassDialog open={open} onClose={onClose} label="Export decisions" className="sheet sheet--small">
    <DialogHead title="Export decisions" sub={`${records.length} records as JSON`} close={onClose} />
    <div className="sheet-body">
      {period !== "all" && <div className="menu" role="radiogroup" aria-label="Records to export">
        <button type="button" role="radio" aria-checked={scope === "scoped"} onClick={() => setScope("scoped")}>{periods.find((item) => item.id === period)!.label}<span className="menu-count">{scoped.length}</span></button>
        <button type="button" role="radio" aria-checked={scope === "all"} onClick={() => setScope("all")}>All loaded records<span className="menu-count">{all.length}</span></button>
      </div>}
      <div className="dialog-actions"><button type="button" className="ghost-button" onClick={onClose}>Cancel</button><button type="button" className="button-solid" disabled={!records.length} onClick={download}>Download</button></div>
    </div>
  </GlassDialog>;
}

function DecisionDetail({ decision, topic }: { decision: Decision; topic: string }) {
  const proposal = decision.proposal;
  const results = decision.checks.map((check) => checkResult(decision, check));
  const passed = results.filter((result) => result === "pass").length;
  const owner = results.filter((result) => result === "owner").length;
  return <div className="sheet-body">
    {beforeRules(decision, topic) && <p className="note">Before rules were set</p>}
    {decision.status === "awaiting_approval" && decision.ens && decision.id && /^[a-f0-9]{10}$/i.test(decision.id) && <p className="note">
      To approve, set <code>mandate.approve</code> to <code>{decision.id}</code> on <a href={ensAppUrl(decision.ens)} target="_blank" rel="noreferrer">{decision.ens}</a>. The agent checks the rules again before executing.
    </p>}
    <ol className="steps">
      <li><h3>{proposalSources[proposal.by]}</h3><strong>{describeMove(proposal)}</strong>{proposal.reasoning && <p>{proposal.reasoning}</p>}</li>
      <li><h3>Risk checks · {decision.checks.length ? `${passed}/${decision.checks.length} passed${owner ? ` · ${owner} needs owner` : ""}` : "none recorded"}</h3>
        {decision.checks.length > 0 && <ul className="checks">{decision.checks.map((check, index) => <li key={`${check.rule}-${index}`} className={results[index] === "pass" ? undefined : results[index] === "owner" ? "owner" : "failed"}>
          <span>{checkLabels[results[index]!]}</span><div><strong className="mono">{check.rule.replace(/^mandate\./, "")}</strong><p>{check.note}</p></div>
        </li>)}</ul>}</li>
      <li><h3>Final decision</h3><strong>{decision.status === "refused" ? "Refused" : describeMove(decision)}</strong>{decision.pool && <small>Pool {decision.pool}</small>}<p>{decision.reason}</p>{decision.error && <p className="error-text">{decision.error}</p>}</li>
    </ol>
    {decision.state && <dl className="kv"><div><dt>Cash before</dt><dd>{usdc(decision.state.cash)}</dd></div><div><dt>In pools</dt><dd>{usdc(decision.state.pooled)}</dd></div><div><dt>Bills covered</dt><dd>{decision.state.days === null ? "Unavailable" : `${amount.format(decision.state.days)} days`}</dd></div></dl>}
    <div className="dialog-links"><MessageLinks decision={decision} topic={topic} icon />
      {decision.txs.map((id, index) => { const url = transactionUrl(id); return url ? <a key={`${id}-${index}`} href={url} target="_blank" rel="noreferrer">Transaction {index + 1} <Icon name="external" size={13} /></a> : <span className="mono" key={`${id}-${index}`}>{id}</span>; })}
    </div>
  </div>;
}

function DecisionDialog({ feed, sequence, topic, dismiss }: { feed: Feed; sequence: number; topic: string; dismiss: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const decision = feed.decisions.find((item) => item.sequence === sequence);
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return <dialog className="dialog overlay sheet" id="decision-detail" aria-label={`Decision #${sequence}`} ref={ref}
    onCancel={(event) => { event.preventDefault(); dismiss(); }} onClick={(event) => { if (event.target === event.currentTarget) dismiss(); }}>
    <DialogHead title={`Decision #${sequence}`} sub={decision ? <><Time at={decision.at} precise /> · {statusLabel(decision)}</> : undefined} close={dismiss} />
    {decision ? <DecisionDetail decision={decision} topic={topic} /> : <Empty title={feed.pending ? "Loading decision…" : "Decision is outside the loaded records"}>
      {feed.pending ? "Checking the public feed." : <a href={explorerUrl(topic)} target="_blank" rel="noreferrer">Open the topic in HashScan</a>}
    </Empty>}
  </dialog>;
}

/* ───────────────────────── Page ───────────────────────── */

export function Dashboard({ page, sequence, feed, topic, dismissDecision }: { page: Page; sequence?: number; feed: Feed; topic: string; dismissDecision: () => void }) {
  const [period, setPeriod] = useState<PeriodId>("all");
  const [exporting, setExporting] = useState(false);
  const { toasts, push, dismiss } = useToasts();
  const scoped = useMemo(() => inPeriod(feed.decisions, period), [feed.decisions, period]);
  const snapshots = useMemo(() => snapshotsOf(scoped), [scoped]);
  const refreshing = useRef(false);

  useEffect(() => {
    if (!refreshing.current || feed.pending) return;
    refreshing.current = false;
    push(feed.failed
      ? { tone: "error", title: "Refresh failed", body: "Showing the last successful fetch." }
      : { tone: "success", title: "Feed refreshed", body: `${feed.decisions.length} decisions loaded.` });
  }, [feed.pending, feed.failed]); // eslint-disable-line react-hooks/exhaustive-deps

  const refresh = () => { refreshing.current = true; feed.refresh(); };
  const copy = (text: string, label: string) => {
    navigator.clipboard?.writeText(text).then(
      () => push({ tone: "success", title: "Copied", body: `${label} copied.` }),
      () => push({ tone: "error", title: "Copy failed", body: "Clipboard access was blocked." }),
    );
  };

  const latest = feed.decisions[0];
  let summary: ReactNode = latest
    ? { done: "The agent executed its latest move.", failed: "The latest execution failed.", refused: "The agent refused its latest proposal.", awaiting_approval: "The latest proposal is waiting for owner approval.", hold: "The agent held on its latest decision." }[latest.status]
    : "No decisions recorded yet.";
  if (feed.pending && !feed.fetchedAt) summary = "Loading decisions from Hedera…";
  if (feed.failed) summary = feed.fetchedAt ? "Feed unavailable. Showing the last successful fetch." : "The decision feed is unavailable.";
  const titles: Record<Page, string> = { overview: "Treasury workspace", treasury: "Treasury", decisions: "Decisions", evidence: "Rules and evidence" };
  const subtitles: Record<Page, ReactNode> = { overview: summary, treasury: "Cash and pool balances recorded before each decision.", decisions: "Every proposal, the checks it faced, and the outcome.", evidence: "The rules the agent follows, and where each decision is recorded." };

  return <div className="dash">
    <div className="backdrop" aria-hidden="true"><Aurora className="backdrop-aurora" sky="blue" /><div className="backdrop-veil" /></div>
    <TopBar page={page} />
    <main id="main-content" tabIndex={-1} className="dash-main">
      <PageHeader title={titles[page]} summary={subtitles[page]}>
        {page !== "evidence" && <PeriodPicker period={period} setPeriod={setPeriod} />}
        <PageMenu feed={feed} topic={topic} onRefresh={refresh} onExport={() => setExporting(true)} />
      </PageHeader>
      {page === "overview" && <Overview scoped={scoped} snapshots={snapshots} feed={feed} topic={topic} copy={copy} />}
      {page === "treasury" && <Treasury snapshots={snapshots} />}
      {page === "decisions" && <Decisions decisions={scoped} total={feed.decisions.length} topic={topic} copy={copy} />}
      {page === "evidence" && <>{topic === initialTopic && <RulesCard />}<Evidence decisions={feed.decisions} topic={topic} copy={copy} /></>}
    </main>
    <ExportDialog open={exporting} onClose={() => setExporting(false)} all={feed.decisions} scoped={scoped} topic={topic} period={period} />
    <Toasts toasts={toasts} dismiss={dismiss} />
    {sequence !== undefined && <DecisionDialog key={sequence} sequence={sequence} feed={feed} topic={topic} dismiss={dismissDecision} />}
  </div>;
}
