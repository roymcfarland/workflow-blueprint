import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";

import { BlueprintButton } from "@/components/blueprint/button";
import { BlueprintCard } from "@/components/blueprint/card";
import { PageTitle } from "@/components/blueprint/page-title";

export const metadata: Metadata = {
  title: "Page not found",
  robots: { index: false },
};

export default async function NotFound() {
  // Nonce-based CSP requires request-time rendering, including unmatched URLs.
  await connection();

  return (
    <main className="mx-auto w-full max-w-2xl px-4 py-10 sm:px-6 sm:py-16">
      <BlueprintCard className="space-y-6 p-6 sm:p-8">
        <PageTitle
          title="Page not found"
          description="This board or page may have been deleted, or the link may be incorrect."
        />
        <BlueprintButton asChild variant="outline">
          <Link href="/">Back to home</Link>
        </BlueprintButton>
      </BlueprintCard>
    </main>
  );
}
