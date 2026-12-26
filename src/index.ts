import express from "express";
import { eventsRouter } from "./routes/events";
import { endpointsRouter } from "./routes/endpoints";
import { healthRouter } from "./routes/health";
import { devRouter } from "./routes/dev";
import { deliveriesRouter } from "./routes/deliveries";
import { deadLettersRouter } from "./routes/deadLetters";
import { observabilityRouter } from "./routes/observability";
import { mockRouter } from "./routes/mock";

const app = express();
const PORT = process.env.PORT ?? 3000;

app.use(express.json());

// Routes
app.get("/", (_req, res) => {
  res.redirect("/dashboard");
});
app.use("/events", eventsRouter);
app.use("/endpoints", endpointsRouter);
app.use("/deliveries", deliveriesRouter);
app.use("/dead-letters", deadLettersRouter);
app.use("/mock", mockRouter);
app.use("/health", healthRouter);
app.use("/dev", devRouter);
app.use("/", observabilityRouter);

// 404 fallback
app.use((_req, res) => {
  res.status(404).json({ error: "Not found" });
});

app.listen(PORT, () => {
  console.log(`webhook-platform listening on http://localhost:${PORT}`);
});
