import Link from "next/link";

import { BlueprintButton } from "@/components/blueprint/button";
import { BlueprintCard } from "@/components/blueprint/card";
import { PageTitle } from "@/components/blueprint/page-title";

export default function AppNotFound() {
  return (
    <div className="w-full max-w-2xl">
      <BlueprintCard className="space-y-6 p-6 sm:p-8">
        <PageTitle
          title="Page not found"
          description="This board or page may have been deleted, or the link may be incorrect."
        />
        <BlueprintButton asChild variant="outline">
          <Link href="/dashboard">Back to dashboard</Link>
        </BlueprintButton>
      </BlueprintCard>
    </div>
  );
}
