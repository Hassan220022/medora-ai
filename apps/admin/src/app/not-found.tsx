import Link from "next/link";
import { EmptyState } from "@/components/ui";
export default function NotFound() {
  return <div className="login-wrap"><div className="card login-card">
    <EmptyState title="Page not found" description="This admin page does not exist." />
    <Link className="btn" href="/">Back to dashboard</Link></div></div>;
}
