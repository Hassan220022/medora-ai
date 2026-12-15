import { SkeletonRows, Card } from "@/components/ui";
export default function Loading() {
  return <><div className="skeleton" style={{ height: 36, width: "40%" }} />
    <Card><SkeletonRows rows={6} /></Card></>;
}
