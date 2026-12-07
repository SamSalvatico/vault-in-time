import { openDatabase } from "@financial-life/data/node/db";
import { runServer } from "../../apps/api/src/index.ts";

// Some server tests hold a second SQLite connection to inspect the fixture.
const origin = process.argv[2];
await runServer({ loadDatabase: openDatabase, ...(origin ? { developmentOrigins: [origin] } : {}) });
