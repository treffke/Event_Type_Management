import express from "express";
import cors from "cors";
import pool, { runMigrations } from "./db.js";
import seedDatabase from "./seed.js";
import eventTypesRouter from "./routes/eventTypes.js";
import v1Router from "./routes/v1.js";

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.json({ limit: "10mb" }));

app.use("/api/event-types", eventTypesRouter);
app.use("/api/v1", v1Router);

app.get("/api/health", (req, res) => res.json({ status: "ok" }));

async function start() {
  try {
    await runMigrations();
    await seedDatabase(pool);
    app.listen(PORT, "0.0.0.0", () => {
      console.log(`Backend running on port ${PORT}`);
    });
  } catch (err) {
    console.error("Startup failed:", err);
    process.exit(1);
  }
}

start();
