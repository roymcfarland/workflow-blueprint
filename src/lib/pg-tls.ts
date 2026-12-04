import type { ConnectionOptions } from "node:tls";

import { SUPABASE_CA_PEM } from "./supabase-ca";

type PgConnection = {
  connectionString: string;
  ssl: ConnectionOptions | false;
};

/** pg uses the last query host, falling back to the decoded authority when empty. */
export function effectivePgHost(url: URL): string {
  return url.searchParams.getAll("host").at(-1) || decodeURIComponent(url.hostname);
}

/** Resolve once per client creation, before pg can override the explicit TLS policy. */
export function preparePgConnection(
  connectionString: string,
  env: Record<string, string | undefined> = process.env,
): PgConnection {
  const url = new URL(connectionString);
  const host = effectivePgHost(url).toLowerCase();

  for (const key of [
    "sslmode",
    "ssl",
    "sslcert",
    "sslkey",
    "sslrootcert",
    "sslaccept",
    "sslidentity",
    "sslpassword",
    "sslnegotiation",
    "uselibpqcompat",
  ]) {
    url.searchParams.delete(key);
  }

  let ssl: ConnectionOptions | false;
  if (
    host === "" ||
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "[::1]" ||
    host.startsWith("/")
  ) {
    ssl = false;
  } else if (env.DATABASE_SSL_REJECT_UNAUTHORIZED === "false") {
    console.warn("Postgres TLS certificate verification is disabled by an explicit opt-out.");
    ssl = { rejectUnauthorized: false };
  } else if (host.endsWith(".supabase.co") || host.endsWith(".supabase.com")) {
    ssl = { ca: SUPABASE_CA_PEM, rejectUnauthorized: true };
  } else {
    ssl = { rejectUnauthorized: true };
  }

  return { connectionString: url.toString(), ssl };
}
