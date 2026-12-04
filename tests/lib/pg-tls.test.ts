import { X509Certificate } from "node:crypto";
import { Client, Pool } from "pg";
import { afterEach, describe, expect, test, vi } from "vitest";

import { effectivePgHost, preparePgConnection } from "@/lib/pg-tls";
import { SUPABASE_CA_PEM } from "@/lib/supabase-ca";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("Postgres TLS policy", () => {
  test.each([
    "postgresql://localhost/db",
    "postgresql://127.0.0.1/db",
    "postgresql://[::1]/db",
    "postgresql:///db",
    "postgresql:///db?host=/tmp",
    "postgresql://remote.example/db?host=::1",
  ])("keeps local and socket connections unencrypted: %s", (url) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const connection = preparePgConnection(url, {
      DATABASE_SSL_REJECT_UNAUTHORIZED: "false",
    });

    expect(connection.ssl).toBe(false);
    expect(new Client(connection).ssl).toBe(false);
    expect(warn).not.toHaveBeenCalled();
  });

  test.each([
    "db.example.supabase.co",
    "aws-0-us-east-1.pooler.supabase.com",
    "DB.EXAMPLE.SUPABASE.CO",
    "AWS-0-US-EAST-1.POOLER.SUPABASE.COM",
  ])("verifies Supabase host %s with the bundled CA", (host) => {
    const connection = preparePgConnection(`postgresql://${host}/db`, {});

    expect(connection.ssl).toEqual({ ca: SUPABASE_CA_PEM, rejectUnauthorized: true });
    expect(new Client(connection).ssl).toEqual(connection.ssl);
  });

  test("pins the public Supabase CA identity, expiry, and fingerprint", () => {
    const certificate = new X509Certificate(SUPABASE_CA_PEM);

    expect(certificate.ca).toBe(true);
    expect(certificate.subject).toContain("CN=Supabase Root 2021 CA");
    expect(certificate.validTo).toBe("Apr 26 10:56:53 2031 GMT");
    expect(certificate.fingerprint256).toBe(
      "80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA",
    );
  });

  test.each([
    "db.example.com",
    "192.0.2.1",
    "evilsupabase.co",
    "evilsupabase.com",
    "supabase.co.evil.com",
    "db.supabase.com.evil.com",
    "supabase.co",
    "supabase.com",
    "localhost.evil.com",
  ])("verifies remote host %s with Node's roots", (host) => {
    const connection = preparePgConnection(`postgresql://${host}/db`, {});

    expect(connection.ssl).toEqual({ rejectUnauthorized: true });
    expect(new Client(connection).ssl).toEqual(connection.ssl);
  });

  test.each(["", "true", "FALSE", "0"])(
    "does not opt out for DATABASE_SSL_REJECT_UNAUTHORIZED=%s",
    (value) => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

      expect(
        preparePgConnection("postgresql://db.example.com/db", {
          DATABASE_SSL_REJECT_UNAUTHORIZED: value,
        }).ssl,
      ).toEqual({ rejectUnauthorized: true });
      expect(warn).not.toHaveBeenCalled();
    },
  );

  test("reads the opt-out from the runtime environment", () => {
    vi.stubEnv("DATABASE_SSL_REJECT_UNAUTHORIZED", "false");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    expect(preparePgConnection("postgresql://db.example.com/db").ssl).toEqual({
      rejectUnauthorized: false,
    });
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      "Postgres TLS certificate verification is disabled by an explicit opt-out.",
    );
  });

  test("warns once per client configuration, not per pooled connection", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const url = "postgresql://db.example.supabase.co/db";
    const env = { DATABASE_SSL_REJECT_UNAUTHORIZED: "false" };
    const connection = preparePgConnection(url, env);
    const pool = new Pool(connection);

    expect(connection.ssl).toEqual({ rejectUnauthorized: false });
    new Client(pool.options);
    new Client(pool.options);
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      "Postgres TLS certificate verification is disabled by an explicit opt-out.",
    );
    await pool.end();

    preparePgConnection(url, env);
    expect(warn).toHaveBeenCalledTimes(2);
  });
});

describe("pg URL parsing", () => {
  test.each([
    ["localhost", "host=first.example.com&host=db.example.supabase.co", "db.example.supabase.co", true],
    ["db.example.supabase.co", "host=first.example.com&host=localhost", "localhost", false],
    ["localhost", "host=db.example.supabase.co&host=", "localhost", false],
    ["db.example.supabase.co", "host=localhost&host=", "db.example.supabase.co", true],
    ["localhost", "host=localhost&host=DB.EXAMPLE.SUPABASE.CO", "DB.EXAMPLE.SUPABASE.CO", true],
    ["localhost", "host=db.example.supabase.co&host=db.example.com", "db.example.com", false],
  ] as const)(
    "aligns TLS with pg's effective host for %s?%s",
    (urlHost, query, expectedHost, supabase) => {
      const connection = preparePgConnection(`postgresql://${urlHost}/db?${query}`, {});
      const client = new Client(connection);

      expect(client.host).toBe(expectedHost);
      expect(connection.ssl).toEqual(
        expectedHost === "localhost"
          ? false
          : supabase
            ? { ca: SUPABASE_CA_PEM, rejectUnauthorized: true }
            : { rejectUnauthorized: true },
      );
      expect(client.ssl).toEqual(connection.ssl);
    },
  );

  test("decodes the URL hostname before choosing the TLS policy", () => {
    const connection = preparePgConnection("postgresql://%6cocalhost/db", {});

    expect(new Client(connection).host).toBe("localhost");
    expect(connection.ssl).toBe(false);
  });

  test.each([
    "sslmode=require",
    "sslmode=disable",
    "sslmode=no-verify",
    "ssl=false",
    "ssl=0",
    "ssl=no-verify",
    "ssl=true",
    "sslcert=/missing/client.pem",
    "sslkey=/missing/client.key",
    "sslrootcert=/missing/root.pem",
    "sslaccept=accept_invalid_certs",
    "sslidentity=/missing/client.p12",
    "sslpassword=secret",
    "sslnegotiation=direct",
    "uselibpqcompat=true",
    "sslmode=require&uselibpqcompat=true",
    "sslmode=verify-full&sslmode=no-verify&ssl=0&ssl=1",
    "sslmode=require&sslcert=/missing/client.pem&sslkey=/missing/client.key&sslrootcert=/missing/root.pem&sslaccept=accept_invalid_certs&sslnegotiation=direct&uselibpqcompat=true",
  ])("prevents URL directives from overriding verification: %s", (query) => {
    const connection = preparePgConnection(`postgresql://db.example.supabase.co/db?${query}`, {});

    expect(new URL(connection.connectionString).search).toBe("");
    expect(new Client(connection).ssl).toEqual({
      ca: SUPABASE_CA_PEM,
      rejectUnauthorized: true,
    });
  });

  test("preserves unrelated connection settings", () => {
    const connection = preparePgConnection(
      "postgresql://test-user:test-password@db.example.com:5433/test-db?application_name=tls-test&connect_timeout=5&sslmode=require",
      {},
    );
    const client = new Client(connection);
    const url = new URL(connection.connectionString);

    expect(url.username).toBe("test-user");
    expect(url.password).toBe("test-password");
    expect(url.port).toBe("5433");
    expect(url.pathname).toBe("/test-db");
    expect(url.searchParams.get("application_name")).toBe("tls-test");
    expect(url.searchParams.get("connect_timeout")).toBe("5");
    expect(client.ssl).toEqual({ rejectUnauthorized: true });
  });

  test("keeps the explicit opt-out when URL TLS directives are present", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const connection = preparePgConnection(
      "postgresql://db.example.supabase.co/db?sslmode=verify-full&sslnegotiation=direct",
      { DATABASE_SSL_REJECT_UNAUTHORIZED: "false" },
    );

    expect(new Client(connection).ssl).toEqual({ rejectUnauthorized: false });
  });

  test("does not let PGSSLMODE weaken the explicit remote policy", () => {
    vi.stubEnv("PGSSLMODE", "no-verify");

    expect(new Client(preparePgConnection("postgresql://db.example.com/db", {})).ssl).toEqual({
      rejectUnauthorized: true,
    });
  });
});


describe("effectivePgHost", () => {
  test.each([
    ["postgresql://authority.example/db?host=first.example&host=Last.Example", "Last.Example"],
    ["postgresql://Authority.Example/db?host=first.example&host=", "Authority.Example"],
    ["postgresql://Authority.Example/db", "Authority.Example"],
    ["postgresql://%64b.example.supabase.co/db", "db.example.supabase.co"],
    ["postgresql://localhost/db?host=%64b.Example.supabase.co", "db.Example.supabase.co"],
    ["postgresql://localhost/db?host=/Var/Run/PG", "/Var/Run/PG"],
    ["postgresql:///db", ""],
  ])("keeps pg's host and original case for %s", (input, expectedHost) => {
    const url = new URL(input);
    const originalUrl = url.toString();
    expect(effectivePgHost(url)).toBe(expectedHost);
    expect(new Client({ connectionString: input }).host).toBe(expectedHost || "localhost");
    expect(url.toString()).toBe(originalUrl);
  });
});
