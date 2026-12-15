"use client";
import { ErrorState } from "@/components/ui";
export default function AdminError({ error, reset }: { error: Error; reset: () => void }) {
  return <div className="stack"><h1>Something went wrong</h1>
    <ErrorState message={error.message || "The admin console could not load this page. No patient data is stored here."} />
    <div><button type="button" className="btn" onClick={reset}>Try again</button></div></div>;
}
