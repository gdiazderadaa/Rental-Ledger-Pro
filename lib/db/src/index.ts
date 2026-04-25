import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema";
import fs from "fs";
import path from "path";

const { Pool } = pg;

if (!process.env.DATABASE_URL) {
  throw new Error(
    "DATABASE_URL must be set. Did you forget to provision a database?",
  );
}

const parsedUrl = new URL(process.env.DATABASE_URL);
parsedUrl.searchParams.delete("sslmode");
parsedUrl.searchParams.delete("uselibpqcompat");
const connectionString = parsedUrl.toString();

const caPath = process.env.DB_CA_CERT_PATH
  ? path.resolve(process.env.DB_CA_CERT_PATH)
  : path.resolve(process.cwd(), "artifacts/api-server/ca.pem");

const rejectUnauthorized = process.env.DB_SSL_REJECT_UNAUTHORIZED
  ? process.env.DB_SSL_REJECT_UNAUTHORIZED === "true"
  : process.env.NODE_ENV === "production";

const sslConfig: pg.PoolConfig["ssl"] = fs.existsSync(caPath)
  ? {
      ca: fs.readFileSync(caPath, "utf8"),
      rejectUnauthorized,
    }
  : {
      rejectUnauthorized,
    };

console.log("PostgreSQL SSL:", {
  caPath,
  hasCaFile: fs.existsSync(caPath),
  rejectUnauthorized,
});

export const pool = new Pool({
  connectionString,
  ssl: sslConfig,
});
export const db = drizzle(pool, { schema });

export * from "./schema";
