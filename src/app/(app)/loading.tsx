import { BlueprintCard } from "@/components/blueprint/card";

export default function Loading() {
  return (
    <div role="status" aria-label="Loading" className="route-loading space-y-6">
      <div aria-hidden="true" className="space-y-3">
        <div className="h-9 w-48 rounded-lg bg-line-soft" />
        <div className="h-4 w-64 max-w-full rounded-lg bg-line-soft" />
      </div>
      <div aria-hidden="true" className="grid gap-4 sm:grid-cols-2">
        <BlueprintCard className="space-y-4 p-6">
          <div className="h-5 w-32 rounded-lg bg-line-soft" />
          <div className="h-24 rounded-lg bg-line-soft" />
        </BlueprintCard>
        <BlueprintCard className="space-y-4 p-6">
          <div className="h-5 w-32 rounded-lg bg-line-soft" />
          <div className="h-24 rounded-lg bg-line-soft" />
        </BlueprintCard>
      </div>
    </div>
  );
}
