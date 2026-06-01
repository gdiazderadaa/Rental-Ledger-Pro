import pkg from "pg";
const { Client } = pkg;

const client = new Client({
  connectionString: process.env.DATABASE_URL,
  ssl: {
    rejectUnauthorized: false,
  },
});

async function runMigration() {
  try {
    await client.connect();
    console.log("Connected to database");

    const sql = `ALTER TABLE reservations ADD COLUMN booking_gross_amount numeric(10,2);`;
    
    await client.query(sql);
    console.log("✓ Migration applied successfully");
    
  } catch (error) {
    if (error.message.includes("already exists")) {
      console.log("✓ Column already exists, skipping...");
    } else {
      console.error("✗ Migration failed:", error.message);
      process.exit(1);
    }
  } finally {
    await client.end();
  }
}

runMigration();
