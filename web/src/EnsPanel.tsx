import { useEffect, useState } from "react";
import { ensAppUrl, fetchEnsRecords, rules, statuses, treasuryName } from "./ens";
import { Icon } from "./ui";

const endpoint = import.meta.env.VITE_SEPOLIA_RPC_URL?.trim() || "https://ethereum-sepolia-rpc.publicnode.com";

export function EnsRules() {
  const [records, setRecords] = useState<Map<string, string | null> | null>(null);
  const [failed, setFailed] = useState(false);
  const [request, setRequest] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort("timeout"), 10000);
    fetchEnsRecords(endpoint, controller.signal).then((result) => {
      if (!controller.signal.aborted) setRecords(result);
    }).catch(() => {
      if (controller.signal.reason !== "unmounted") setFailed(true);
    }).finally(() => clearTimeout(timer));
    return () => { controller.abort("unmounted"); clearTimeout(timer); };
  }, [request]);

  const rows = (items: readonly (readonly [string, string, string])[]) => items.map(([key, label, unit]) => {
    const value = records?.get(key);
    return <div key={key}><dt title={key}>{label}</dt><dd>{value === undefined ? "Unavailable" : value === null ? <span className="muted">Not set</span> : `${value}${unit}`}</dd></div>;
  });

  return <div className="ens">
    {!records && !failed ? <p role="status" className="muted">Reading ENS records…</p> : <>
      {failed ? <p role="status" className="muted">{records ? "Refresh failed. Showing the last successful read." : "Couldn’t read the Sepolia records."}</p> : null}
      {records && <><h3>Rules</h3><dl className="kv">{rows(rules)}</dl><h3>Agent status</h3><dl className="kv">{rows(statuses)}</dl></>}
    </>}
    <div className="dialog-actions">
      <button type="button" className="ghost-button" onClick={() => { setFailed(false); setRequest((value) => value + 1); }}><Icon name="refresh" size={15} />Refresh</button>
      <a className="text-link" href={ensAppUrl(treasuryName)} target="_blank" rel="noreferrer">{treasuryName} in ENS app <Icon name="external" size={14} /></a>
    </div>
  </div>;
}
