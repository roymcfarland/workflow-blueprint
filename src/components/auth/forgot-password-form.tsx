"use client";

import { appFetch, isRequestFailure } from "@/lib/client-fetch";

import Link from "next/link";
import { Mail } from "lucide-react";
import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";

import { BlueprintButton } from "@/components/blueprint/button";
import { BlueprintInput } from "@/components/blueprint/input";
import { Field } from "@/components/blueprint/field";
import type { ForgotPasswordInput } from "@/lib/validators";

export function ForgotPasswordForm() {
  const [message, setMessage] = useState<string | null>(null);
  const [previewLink, setPreviewLink] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const {
    formState: { errors },
    register,
    handleSubmit,
  } = useForm<ForgotPasswordInput>({
    defaultValues: {
      email: "",
    },
  });

  const onSubmit = handleSubmit((values) => {
    setPreviewLink(null);
    setMessage(null);

    startTransition(async () => {
      let response: Response;
      try {
        response = await appFetch("/api/auth/forgot-password", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify(values),
        }, { signedOutOn401: false });
      } catch (error) {
        if (!isRequestFailure(error)) throw error;
        setMessage(error.message);
        return;
      }
      const body = (await response.json()) as { message?: string; previewLink?: string };

      setMessage(body.message ?? "If that account exists, a reset link has been prepared.");
      setPreviewLink(body.previewLink ?? null);
    });
  });

  return (
    <form className="space-y-5" onSubmit={onSubmit}>
      <Field error={errors.email?.message} htmlFor="email" label="Email">
        <div className="relative">
          <Mail className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-text-muted" />
          <BlueprintInput
            aria-invalid={errors.email ? "true" : "false"}
            className="pl-12"
            id="email"
            placeholder="you@company.com"
            {...register("email", {
              required: "Email is required.",
            })}
          />
        </div>
      </Field>

      {message ? (
        <div className="blueprint-panel-muted space-y-2 rounded-lg px-4 py-3 text-sm text-text-primary">
          <p>{message}</p>
          {previewLink ? (
            <Link
              className="font-semibold underline decoration-2 underline-offset-4 focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-offset-2"
              href={previewLink}
            >
              Open preview reset link
            </Link>
          ) : null}
        </div>
      ) : null}

      <BlueprintButton className="w-full" disabled={isPending} type="submit" variant="hero">
        {isPending ? "Preparing…" : "Send reset link"}
      </BlueprintButton>

      <div className="text-center text-sm text-text-muted">
        <Link
          className="font-semibold text-brand underline decoration-2 underline-offset-4 focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-offset-2"
          href="/"
        >
          Back to sign in
        </Link>
      </div>
    </form>
  );
}
