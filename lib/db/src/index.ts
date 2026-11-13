import { drizzle } from "drizzle-orm/node-postgres";
export { and, asc, desc, eq, gte, isNull, lte, or, sql } from "drizzle-orm";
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

// El contenido del cert puede pasarse directamente como variable de entorno (recomendado en Vercel)
// Vercel puede escapar los saltos de línea como \n literales, hay que restaurarlos
const rawEnvCert = process.env.DB_CA_CERT;
const envCert = rawEnvCert ? rawEnvCert.replace(/\\n/g, "\n") : null;
const caCert = envCert ?? (fs.existsSync(caPath) ? fs.readFileSync(caPath, "utf8") : null);

const hasCaFile = caCert !== null;

const rejectUnauthorized = process.env.DB_SSL_REJECT_UNAUTHORIZED
  ? process.env.DB_SSL_REJECT_UNAUTHORIZED === "true"
  : hasCaFile;

const sslConfig: pg.PoolConfig["ssl"] = hasCaFile
  ? {
      ca: caCert!,
      rejectUnauthorized,
    }
  : {
      rejectUnauthorized,
    };

console.log("PostgreSQL SSL:", {
  caPath,
  hasCaFile,
  usingEnvCert: !!process.env.DB_CA_CERT,
  rejectUnauthorized,
});

export const pool = new Pool({
  connectionString,
  ssl: sslConfig,
});
export const db = drizzle(pool, { schema });

export * from "./schema";
