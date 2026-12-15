import Link from "next/link";
import { Icon, type IconName } from "@/components/icons";
import { ThemeToggle } from "@/components/theme-toggle";
import { requireAdmin } from "@/lib/auth/session";

const NAV: [string, string, IconName][] = [
  ["/", "Dashboard", "dashboard"],
  ["/verification", "Verification queue", "shield"],
  ["/models", "Model releases", "cube"],
  ["/references", "Reference packs", "book"],
  ["/organizations", "Organizations", "buildings"],
  ["/audit", "Audit log", "list"],
  ["/deletion-requests", "Deletion requests", "trash"],
  ["/settings", "Settings", "gear"],
];
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const session = await requireAdmin();
  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand"><span className="brand-mark"><Icon name="shield" size={20} /></span>Medora Admin</div>
        <nav className="nav" aria-label="Admin">
          {NAV.map(([href, label, icon]) => (
            <Link key={href} href={href}><Icon name={icon} size={20} />{label}</Link>
          ))}
        </nav>
        <div className="sidebar-foot">
          <div className="small">
            <div style={{ fontWeight: 600 }}>{session.name ?? session.email ?? session.subjectId}</div>
            <div className="muted tiny">{session.devBypass ? "Synthetic dev bypass — local only" : "Admin · MFA verified"}</div>
          </div>
          <div className="actions" style={{ marginTop: 0 }}>
            <ThemeToggle />
            <form action="/api/auth/logout" method="post">
              <button type="submit" className="btn btn-sm"><Icon name="signout" size={18} />Sign out</button>
            </form>
          </div>
        </div>
      </aside>
      <main className="main">{children}</main>
    </div>
  );
}
