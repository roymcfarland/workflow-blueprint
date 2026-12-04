import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, resolve } from "node:path";

/** Never turn an untrusted sslcert URL into authority to remove a directory. */
export function recordMigrationCaDirectory(
  url: URL,
  createdDirectories: ReadonlySet<string>,
  cleanupDirectories: Set<string>,
) {
  const ca = url.searchParams.get("sslcert");
  if (!ca || !isAbsolute(ca)) return;
  const directory = dirname(ca);
  if (
    dirname(directory) === resolve(tmpdir()) &&
    basename(directory).startsWith("workflow-blueprint-migrate-tls-") &&
    createdDirectories.has(directory)
  ) {
    cleanupDirectories.add(directory);
  }
}
