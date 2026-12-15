import type { ReactNode } from "react";
import type { DataSource } from "@/lib/types";
import { Icon } from "./icons";

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return <div className="page-header"><div><h1>{title}</h1>{description ? <p>{description}</p> : null}</div>{actions}</div>;
}
export function Card({ title, children, actions }: { title?: string; children: ReactNode; actions?: ReactNode }) {
  return <section className="card">{title ? <div className="card-head"><h2>{title}</h2>{actions}</div> : null}{children}</section>;
}
export function Badge({ tone = "neutral", children }: { tone?: "neutral" | "success" | "warning" | "danger" | "accent"; children: ReactNode }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}
export function statusTone(status: string): "success" | "warning" | "danger" | "neutral" | "accent" {
  if (["verified", "released", "published", "active", "completed", "success"].includes(status)) return "success";
  if (["pending", "staged", "draft", "trial", "in_progress", "legal_hold"].includes(status)) return "warning";
  if (["rejected", "revoked", "expired", "suspended", "failure", "denied"].includes(status)) return "danger";
  return "neutral";
}
export function StatusBadge({ status }: { status: string }) {
  return <Badge tone={statusTone(status)}>{status.replaceAll("_", " ")}</Badge>;
}
export function SyntheticBanner({ source }: { source: DataSource }) {
  if (source !== "synthetic-demo") return null;
  return <div className="banner banner-warning" role="status"><Icon name="warning" size={18} />
    <span><strong>Synthetic demo data.</strong> Backend unreachable or not configured in this dev environment.
    Names, ids and hashes below are invented for local development — not real people, releases, or records.</span></div>;
}
export function EmptyState({ title, description }: { title: string; description?: string }) {
  return <div className="empty"><Icon name="list" size={28} /><p className="empty-title">{title}</p>
    {description ? <p>{description}</p> : null}</div>;
}
export function ErrorState({ message }: { message: string }) {
  return <div className="banner banner-danger" role="alert"><Icon name="warning" size={18} /><span>{message}</span></div>;
}
export function StatCard({ label, value, href, hint }: { label: string; value: number | string; href?: string; hint?: string }) {
  const inner = <><span className="stat-value">{value}</span><span className="stat-label">{label}</span>
    {hint ? <span className="stat-hint">{hint}</span> : null}</>;
  return href ? <a className="card stat" href={href}>{inner}</a> : <div className="card stat">{inner}</div>;
}
export function SkeletonRows({ rows = 5 }: { rows?: number }) {
  return <div aria-busy="true" aria-label="Loading">{Array.from({ length: rows }).map((_, i) =>
    <div key={i} className="skeleton" style={{ width: `${92 - i * 7}%` }} />)}</div>;
}
export function Field({ label, htmlFor, error, children }: { label: string; htmlFor: string; error?: string; children: ReactNode }) {
  return <div className="field"><label htmlFor={htmlFor}>{label}</label>{children}
    {error ? <p className="field-error" role="alert">{error}</p> : null}</div>;
}
export function DefinitionList({ items }: { items: [string, ReactNode][] }) {
  return <dl className="dl">{items.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v ?? "—"}</dd></div>)}</dl>;
}
