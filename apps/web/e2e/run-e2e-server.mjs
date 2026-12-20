import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(__dirname, "..");
const repoRoot = path.resolve(webDir, "../..");

const STATE_FILE =
  process.env.PLAYOS_E2E_STATE_FILE ||
  path.join(os.tmpdir(), "playos-e2e-state.json");

const E2E_PORT = Number(process.env.PLAYOS_E2E_PORT || "3105");
const E2E_FIXED_OTP = "123456";
const E2E_WEBHOOK_SECRET = "playos-mock-razorpay-webhook-secret";
const E2E_SESSION_SECRET = "playos-e2e-session-secret-minimum-32-chars";
const E2E_QR_SECRET = "playos-e2e-qr-hmac-secret-minimum-32-chars";
const STAFF_PHONE = "+919000000102";
const PLAYER_PHONE = "+919876543210";

function findBinary(name) {
  const candidates = [
    name,
    `/opt/homebrew/bin/${name}`,
    `/usr/local/bin/${name}`,
  ];
  // Include Debian/Ubuntu PostgreSQL bin folders for CI runners
  if (fs.existsSync("/usr/lib/postgresql")) {
    for (const versionDir of fs.readdirSync("/usr/lib/postgresql")) {
      candidates.push(`/usr/lib/postgresql/${versionDir}/bin/${name}`);
    }
  }
  for (const candidate of candidates) {
    try {
      execFileSync("which", [candidate], { stdio: "ignore" });
      return candidate;
    } catch {
      if (path.isAbsolute(candidate) && fs.existsSync(candidate)) {
        return candidate;
      }
    }
  }
  throw new Error(`Could not find required PostgreSQL binary: ${name}`);
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      if (!addr || typeof addr === "string") {
        srv.close(() => reject(new Error("Failed to resolve free port")));
        return;
      }
      const { port } = addr;
      srv.close(() => resolve(port));
    });
  });
}

function prepareCoreSql(rawSql, hasPostgis) {
  if (hasPostgis) {
    return rawSql;
  }
  return rawSql
    .replace(
      /CREATE EXTENSION IF NOT EXISTS postgis;/gi,
      "-- postgis skipped on host without postgis extension",
    )
    .replace(/GEOMETRY\s*\([^)]+\)/gi, "TEXT")
    .replace(
      /CREATE INDEX IF NOT EXISTS venues_location_gist_idx[\s\S]*?;/gi,
      "-- GIST index skipped on host without postgis extension",
    );
}

async function waitForHttpReady(url, timeoutMs = 60_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) {
        return;
      }
    } catch {
      // Server still booting
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Timed out waiting for E2E web server at ${url}`);
}

async function main() {
  let pgTempDir = null;
  let pgCtlPath = null;
  let pgOwnedByUs = false;
  let databaseUrl = process.env.E2E_DATABASE_URL?.trim() || "";

  const cleanupFns = [];
  let shuttingDown = false;

  async function shutdown(code = 0) {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    for (const fn of cleanupFns.reverse()) {
      try {
        await fn();
      } catch {
        // Ignore teardown errors
      }
    }
    process.exit(code);
  }

  process.on("SIGINT", () => void shutdown(0));
  process.on("SIGTERM", () => void shutdown(0));

  if (!databaseUrl) {
    const initdbPath = findBinary("initdb");
    pgCtlPath = findBinary("pg_ctl");
    const pgPort = await getFreePort();
    pgTempDir = fs.mkdtempSync(path.join(os.tmpdir(), "playos-e2e-pg-"));
    const dataDir = path.join(pgTempDir, "data");
    const logFile = path.join(pgTempDir, "postgres.log");

    execFileSync(
      initdbPath,
      ["-D", dataDir, "-U", "postgres", "-A", "trust", "--encoding=UTF8", "--locale=C"],
      { stdio: "pipe" },
    );

    execFileSync(
      pgCtlPath,
      [
        "-D",
        dataDir,
        "-l",
        logFile,
        "-o",
        `-p ${pgPort} -h 127.0.0.1 -k ${pgTempDir}`,
        "start",
      ],
      { stdio: "pipe" },
    );
    pgOwnedByUs = true;

    cleanupFns.push(async () => {
      if (pgOwnedByUs && pgCtlPath && fs.existsSync(dataDir)) {
        try {
          execFileSync(pgCtlPath, ["-D", dataDir, "stop", "-m", "immediate"], {
            stdio: "ignore",
          });
        } catch {
          // Ignore stop errors
        }
      }
      if (pgTempDir && fs.existsSync(pgTempDir)) {
        fs.rmSync(pgTempDir, { recursive: true, force: true });
      }
    });

    const adminSql = postgres(`postgres://postgres@127.0.0.1:${pgPort}/postgres`);
    try {
      await adminSql.unsafe("CREATE DATABASE playos_e2e");
    } finally {
      await adminSql.end();
    }

    databaseUrl = `postgres://postgres@127.0.0.1:${pgPort}/playos_e2e`;
  }

  // Apply SQL migrations
  const dbSql = postgres(databaseUrl, { max: 1 });
  try {
    const extRows = await dbSql`
      SELECT 1 FROM pg_available_extensions WHERE name = 'postgis'
    `;
    const hasPostgis = extRows.length > 0;

    const dbPkgDir = path.join(repoRoot, "packages/db");
    const coreSql = fs.readFileSync(
      path.join(dbPkgDir, "migrations/0001_core_tables.sql"),
      "utf8",
    );
    const ledgerSql = fs.readFileSync(
      path.join(dbPkgDir, "migrations/0002_ledger_and_ops.sql"),
      "utf8",
    );

    await dbSql.unsafe(prepareCoreSql(coreSql, hasPostgis));
    await dbSql.unsafe(ledgerSql);
  } finally {
    await dbSql.end();
  }

  const runtimeEnv = {
    ...process.env,
    APP_ENV: "development",
    NODE_ENV: "development",
    DATABASE_URL: databaseUrl,
    REDIS_URL: "redis://127.0.0.1:6379",
    PLAYOS_USE_IN_MEMORY_REDIS: "1",
    PAYMENT_PROVIDER: "mock",
    NOTIFICATION_PROVIDER: "mock",
    RAZORPAY_KEY_ID: "rzp_test_playose2e123456",
    RAZORPAY_KEY_SECRET: "e2e_test_razorpay_secret",
    RAZORPAY_WEBHOOK_SECRET: E2E_WEBHOOK_SECRET,
    SESSION_SECRET: E2E_SESSION_SECRET,
    QR_HMAC_SECRET: E2E_QR_SECRET,
    DEV_FIXED_OTP: E2E_FIXED_OTP,
    NEXT_PUBLIC_APP_URL: `http://127.0.0.1:${E2E_PORT}`,
  };

  // Seed canonical reference data + Hyderabad dev sample venues (closing `sql` explicitly)
  const tsxBin = path.join(repoRoot, "packages/db/node_modules/.bin/tsx");
  execFileSync(
    tsxBin,
    [
      "-e",
      [
        "import { createDbClient } from './src/client';",
        "import { seedDev } from './src/seed-dev';",
        "(async () => {",
        "  const { db, sql } = createDbClient();",
        "  try {",
        "    const summary = await seedDev(db);",
        "    console.log('Dev seed complete:', summary);",
        "  } finally {",
        "    await sql.end({ timeout: 2 });",
        "  }",
        "})().catch((err) => { console.error(err); process.exit(1); });",
      ].join(" "),
    ],
    {
      cwd: path.join(repoRoot, "packages/db"),
      env: runtimeEnv,
      stdio: "inherit",
    },
  );

  // Ensure canonical E2E venue `smash-arena-gachibowli` & `venue_staff` operator exist cleanly
  const seedConn = postgres(databaseUrl, { max: 1 });
  try {
    const [staffUser] = await seedConn`
      INSERT INTO users (phone, full_name, role)
      VALUES (${STAFF_PHONE}, 'Desk Staff Gachibowli', 'venue_staff')
      ON CONFLICT (phone) DO UPDATE SET role = 'venue_staff'
      RETURNING id
    `;

    const [playerUser] = await seedConn`
      INSERT INTO users (phone, full_name, role)
      VALUES (${PLAYER_PHONE}, 'E2E Test Player', 'player')
      ON CONFLICT (phone) DO UPDATE SET full_name = EXCLUDED.full_name
      RETURNING id
    `;

    const [gachibowliLoc] = await seedConn`
      SELECT id FROM serviceable_localities WHERE slug = 'gachibowli' LIMIT 1
    `;
    const [badmintonSport] = await seedConn`
      SELECT id FROM sports_catalog WHERE slug = 'badminton' LIMIT 1
    `;

    if (!staffUser || !playerUser || !gachibowliLoc || !badmintonSport) {
      throw new Error("Missing seeded reference rows for E2E venue setup.");
    }

    const [venueRow] = await seedConn`
      INSERT INTO venues (
        owner_id,
        slug,
        name,
        locality_id,
        address,
        location,
        upi_id,
        cancellation_cutoff_minutes,
        is_active
      )
      VALUES (
        ${staffUser.id},
        'smash-arena-gachibowli',
        'Smash Arena Gachibowli',
        ${gachibowliLoc.id},
        'Plot 14, Financial District Road, Gachibowli, Hyderabad',
        'SRID=4326;POINT(78.3489 17.4401)',
        'smash-arena-gachibowli@okaxis',
        120,
        true
      )
      ON CONFLICT (slug) DO UPDATE SET
        owner_id = EXCLUDED.owner_id,
        name = EXCLUDED.name,
        is_active = true
      RETURNING id
    `;

    await seedConn`
      INSERT INTO ledger_accounts (venue_id, account_type, currency)
      SELECT ${venueRow.id}, 'venue_payable', 'INR'
      WHERE NOT EXISTS (
        SELECT 1 FROM ledger_accounts
        WHERE venue_id = ${venueRow.id} AND account_type = 'venue_payable'
      )
    `;

    for (const courtName of ["Court 1", "Court 2"]) {
      let [court] = await seedConn`
        SELECT id FROM courts WHERE venue_id = ${venueRow.id} AND name = ${courtName} LIMIT 1
      `;
      if (!court) {
        [court] = await seedConn`
          INSERT INTO courts (venue_id, sport_id, name, surface_type, is_active)
          VALUES (${venueRow.id}, ${badmintonSport.id}, ${courtName}, 'BWF Synthetic Mat', true)
          RETURNING id
        `;
      }
      const existingRules = await seedConn`
        SELECT id FROM pricing_rules WHERE court_id = ${court.id} LIMIT 1
      `;
      if (existingRules.length === 0) {
        for (let dayOfWeek = 0; dayOfWeek < 7; dayOfWeek += 1) {
          await seedConn`
            INSERT INTO pricing_rules (court_id, day_of_week, start_time, end_time, price_paise)
            VALUES (${court.id}, ${dayOfWeek}, '06:00', '23:00', 50000)
          `;
        }
      }
    }
  } finally {
    await seedConn.end();
  }

  const nextBin = path.join(webDir, "node_modules/.bin/next");
  if (!fs.existsSync(path.join(webDir, ".next/BUILD_ID")) || process.env.PLAYOS_E2E_FORCE_BUILD === "1") {
    execFileSync(nextBin, ["build"], {
      cwd: webDir,
      env: { ...runtimeEnv, NODE_ENV: "production" },
      stdio: "inherit",
    });
  }

  const nextProc = spawn(
    nextBin,
    ["start", "-p", String(E2E_PORT), "-H", "127.0.0.1"],
    {
      cwd: webDir,
      env: {
        ...runtimeEnv,
        // `next start` expects NODE_ENV=production while APP_ENV=development enforces non-prod isolation
        NODE_ENV: "production",
        APP_ENV: "development",
      },
      stdio: "inherit",
    },
  );

  cleanupFns.push(async () => {
    if (!nextProc.killed) {
      nextProc.kill("SIGTERM");
    }
    if (fs.existsSync(STATE_FILE)) {
      fs.rmSync(STATE_FILE, { force: true });
    }
  });

  nextProc.on("exit", (code) => {
    if (!shuttingDown) {
      console.error(`Next.js E2E server exited prematurely with code ${code}`);
      void shutdown(code ?? 1);
    }
  });

  const baseUrl = `http://127.0.0.1:${E2E_PORT}`;
  await waitForHttpReady(`${baseUrl}/api/public/config`, 60_000);

  fs.writeFileSync(
    STATE_FILE,
    JSON.stringify(
      {
        databaseUrl,
        baseUrl,
        staffPhone: STAFF_PHONE,
        playerPhone: PLAYER_PHONE,
        otpCode: E2E_FIXED_OTP,
        venueSlug: "smash-arena-gachibowli",
        webhookSecret: E2E_WEBHOOK_SECRET,
      },
      null,
      2,
    ),
    "utf8",
  );

  console.log(`PlayOS E2E server ready at ${baseUrl}`);
}

main().catch((err) => {
  console.error("Failed to start PlayOS E2E server:", err);
  process.exit(1);
});
