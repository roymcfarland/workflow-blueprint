import fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { effectivePgHost, preparePgConnection } from "./pg-tls";
import { SUPABASE_CA_PEM } from "./supabase-ca";

let caPath: string | undefined;

function supabaseCaFile() {
  // A private, unique directory avoids sharing a writable CA path with other users.
  caPath ??= join(
    fs.mkdtempSync(join(tmpdir(), "workflow-blueprint-migrate-tls-")),
    "supabase-root-2021.pem",
  );
  if (!fs.existsSync(caPath) || fs.readFileSync(caPath, "utf8") !== SUPABASE_CA_PEM) {
    fs.writeFileSync(caPath, SUPABASE_CA_PEM, { mode: 0o644 });
  }
  return caPath;
}

/** Translate the runtime's effective-host TLS policy for Prisma's schema engine. */
export function prepareMigrationUrl(
  connectionString: string,
  env: Record<string, string | undefined> = process.env,
): string {
  const { connectionString: sanitizedUrl, ssl } = preparePgConnection(connectionString, env);
  const url = new URL(sanitizedUrl);

  // The engine keeps empty query hosts; pin it to the host pg and the policy use.
  if (url.searchParams.has("host")) {
    url.searchParams.set("host", effectivePgHost(url));
  }

  if (ssl) {
    url.searchParams.set("sslmode", "require");
    url.searchParams.set(
      "sslaccept",
      ssl.rejectUnauthorized === false ? "accept_invalid_certs" : "strict",
    );
    if (ssl.ca) {
      // The engine reads sslcert as a root CA, relative to its working directory (the Prisma config directory).
      url.searchParams.set("sslcert", supabaseCaFile());
    }
  }

  return url.toString();
}
