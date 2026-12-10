import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";

// Applies the real migrations/ directory to the isolated test D1 database.
await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
