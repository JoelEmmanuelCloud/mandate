import { StrictMode, useEffect, useRef, useState, type MouseEvent } from "react";
import { createRoot } from "react-dom/client";
import { Dashboard, type Feed, type Page } from "./Dashboard";
import { fetchDecisions } from "./decisions";
import { Landing } from "./Landing";
import "./style.css";
import "./workspace.css";

const topic = import.meta.env.VITE_HCS_TOPIC_ID?.trim() || "0.0.11745271";
const sections: Page[] = ["treasury", "decisions", "evidence"];

function workspaceSection(pathname: string, hash: string) {
  if (pathname === "/" && hash === "#decisions") return "decisions";
  if (pathname === "/dashboard") return sections.find((section) => `#${section}` === hash) ?? "overview";
  return sections.find((section) => `/dashboard/${section}` === pathname);
}

function useFeed(): Feed {
  const [request, setRequest] = useState(0);
  const [feed, setFeed] = useState<Omit<Feed, "refresh">>({ decisions: [], fetchedAt: null, pending: true, failed: false });
  useEffect(() => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort("timeout"), 12000);
    setFeed((previous) => ({ ...previous, pending: true, failed: false }));
    fetchDecisions(topic, controller.signal)
      .then((decisions) => {
        if (!controller.signal.aborted) setFeed({ decisions, fetchedAt: new Date(), pending: false, failed: false });
      })
      .catch(() => {
        if (controller.signal.reason !== "unmounted") setFeed((previous) => ({ ...previous, pending: false, failed: true }));
      })
      .finally(() => window.clearTimeout(timeout));
    return () => {
      controller.abort("unmounted");
      window.clearTimeout(timeout);
    };
  }, [request]);
  return { ...feed, refresh: () => setRequest((current) => current + 1) };
}

function readLocation() {
  const { pathname, search, hash } = window.location;
  const path = pathname.replace(/\/$/, "") || "/";
  const page = workspaceSection(path, hash);
  const value = new URLSearchParams(search).get("decision");
  const sequence = value && /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : undefined;
  return { page, sequence, moveFocus: false };
}

function App() {
  const feed = useFeed();
  const decisionTrigger = useRef<HTMLAnchorElement | null>(null);
  const [location, setLocation] = useState(() => {
    const entry = readLocation();
    return { ...entry, moveFocus: Boolean(entry.page && entry.page !== "overview" && entry.sequence === undefined) };
  });
  const { page, sequence, moveFocus } = location;
  useEffect(() => {
    const sync = () => setLocation(readLocation());
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);
  useEffect(() => {
    document.title = page ? "Treasury workspace · Mandate" : "Mandate — A treasury agent with rules";
  }, [page]);
  useEffect(() => {
    if (sequence !== undefined) return;
    if (!moveFocus) {
      decisionTrigger.current?.focus({ preventScroll: true });
      decisionTrigger.current = null;
      return;
    }
    window.scrollTo(0, 0);
    document.getElementById("main-content")?.focus({ preventScroll: true });
    setLocation((current) => ({ ...current, moveFocus: false }));
  }, [page, sequence, moveFocus]);

  function dismissDecision() {
    if (window.history.state?.mandateDecision) {
      window.history.back();
      return;
    }
    window.history.replaceState(null, "", window.location.pathname);
    setLocation({ ...readLocation(), moveFocus: true });
  }

  function navigate(event: MouseEvent<HTMLDivElement>) {
    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const link = (event.target as Element).closest("a[href]");
    if (!(link instanceof HTMLAnchorElement) || link.target || link.hasAttribute("download") || link.getAttribute("href")?.startsWith("#")) return;
    const destination = new URL(link.href);
    if (destination.origin !== window.location.origin || (destination.pathname !== "/" && !workspaceSection(destination.pathname, destination.hash))) return;
    event.preventDefault();
    if (destination.href !== window.location.href) {
      const mandateDecision = destination.searchParams.has("decision");
      if (mandateDecision) decisionTrigger.current = link;
      window.history.pushState({ mandateDecision }, "", destination.href);
    }
    setLocation({ ...readLocation(), moveFocus: true });
  }

  return <div onClick={navigate}>
    <a className="skip-link" href="#main-content">Skip to content</a>
    {page ? <Dashboard page={page} sequence={sequence} feed={feed} topic={topic} dismissDecision={dismissDecision} /> : <Landing decisions={feed.decisions} />}
  </div>;
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
