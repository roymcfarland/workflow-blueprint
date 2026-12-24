"use client";

import { useEffect, useRef } from "react";

import { BlueprintButton } from "@/components/blueprint/button";
import { BlueprintCard } from "@/components/blueprint/card";
import { cn } from "@/lib/utils";

export type RouteErrorProps = {
  error: unknown;
  retry: () => void;
};

export function RouteError({
  error,
  retry,
  destination,
  insideShell = false,
}: RouteErrorProps & { destination: "/" | "/dashboard"; insideShell?: boolean }) {
  const Container = insideShell ? "div" : "main";
  const headingRef = useRef<HTMLHeadingElement>(null);
  const digest = error instanceof Error ? (error as Error & { digest?: unknown }).digest : undefined;

  useEffect(() => {
    // The heading is always mounted before this effect runs.
    headingRef.current!.focus();
  }, []);

  return (
    <Container
      className={cn(
        "route-error w-full max-w-2xl",
        !insideShell && "mx-auto px-4 py-10 sm:px-6 sm:py-16",
      )}
    >
      <BlueprintCard className="space-y-6 p-6 sm:p-8">
        <h1
          className="blueprint-display text-3xl text-text-primary sm:text-4xl"
          ref={headingRef}
          tabIndex={-1}
        >
          Something went wrong
        </h1>
        <p className="text-base text-text-muted">
          This page could not be loaded; any work already saved is still on the server.
        </p>
        {typeof digest === "string" && digest ? (
          <p className="break-all text-sm text-text-muted">Reference: {digest}</p>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <BlueprintButton onClick={() => retry()}>Try again</BlueprintButton>
          <BlueprintButton asChild variant="outline">
            <a href={destination}>
              {destination === "/dashboard" ? "Back to dashboard" : "Back to home"}
            </a>
          </BlueprintButton>
        </div>
      </BlueprintCard>
    </Container>
  );
}
