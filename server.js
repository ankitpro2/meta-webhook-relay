import express from "express";
import axios from "axios";

const app = express();
app.use(express.json({ limit: "2mb" }));

const PORT = process.env.PORT || 3000;
const META_VERIFY_TOKEN = process.env.META_VERIFY_TOKEN;
const CHATWOOT_WEBHOOK_URL = process.env.CHATWOOT_WEBHOOK_URL || "";
const MAKE_WEBHOOK_URL = process.env.MAKE_WEBHOOK_URL || "";
const FORWARD_TIMEOUT_MS = Number(process.env.FORWARD_TIMEOUT_MS || 8000);

if (!META_VERIFY_TOKEN) {
  console.error("Missing META_VERIFY_TOKEN");
  process.exit(1);
}

function extractStatuses(payload) {
  const statuses = [];
  const entries = payload?.entry || [];

  for (const entry of entries) {
    const changes = entry?.changes || [];

    for (const change of changes) {
      const value = change?.value || {};
      const statusItems = value?.statuses || [];

      for (const status of statusItems) {
        const timestampIso = status?.timestamp
          ? new Date(Number(status.timestamp) * 1000).toISOString()
          : "";

        const errors = Array.isArray(status?.errors) ? status.errors : [];
        const firstError = errors[0] || {};

        statuses.push({
          message_id: status?.id || "",
          status: status?.status || "",
          timestamp: status?.timestamp || "",
          timestamp_iso: timestampIso,
          recipient: status?.recipient_id || "",
          error_code: firstError?.code || "",
          error_title: firstError?.title || "",
          error_message: firstError?.message || "",
          error_details: JSON.stringify(errors),
          raw_status: status
        });
      }
    }
  }

  return statuses;
}

app.get("/", (_req, res) => {
  res.status(200).send("meta-webhook-relay alive");
});

app.get("/meta-webhook", (req, res) => {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];

  if (mode === "subscribe" && token === META_VERIFY_TOKEN) {
    console.log("Meta webhook verified successfully");
    return res.status(200).send(challenge);
  }

  console.warn("Meta webhook verification failed");
  return res.status(403).send("Forbidden");
});

app.post("/meta-webhook", async (req, res) => {
  const payload = req.body;

  // Always acknowledge Meta quickly.
  res.status(200).json({ ok: true });

  console.log("Received Meta webhook payload");

  const jobs = [];

  // Forward full raw Meta payload to Chatwoot.
  if (CHATWOOT_WEBHOOK_URL) {
    jobs.push(
      axios
        .post(CHATWOOT_WEBHOOK_URL, payload, {
          timeout: FORWARD_TIMEOUT_MS,
          headers: {
            "Content-Type": "application/json"
          }
        })
        .then(() => {
          console.log("Forwarded raw payload to Chatwoot");
        })
        .catch((error) => {
          console.error(
            "Chatwoot forward failed:",
            error.response?.status || error.message
          );
        })
    );
  } else {
    console.log("CHATWOOT_WEBHOOK_URL not set; skipping Chatwoot forward");
  }

  // Extract WhatsApp message status events and forward simplified payloads to Activepieces/Make.
  const statuses = extractStatuses(payload);

  if (!statuses.length) {
    console.log("No message statuses found in payload");
  }

  if (MAKE_WEBHOOK_URL && statuses.length) {
    for (const status of statuses) {
      if (status.status === "failed") {
        console.log(
          "FAILED STATUS RAW:",
          JSON.stringify(status.raw_status, null, 2)
        );
      }

      const simplifiedPayload = {
        message_id: status.message_id,
        status: status.status,
        timestamp: status.timestamp,
        timestamp_iso: status.timestamp_iso,
        recipient: status.recipient,
        error_code: status.error_code,
        error_title: status.error_title,
        error_message: status.error_message,
        error_details: status.error_details
      };

      jobs.push(
        axios
          .post(MAKE_WEBHOOK_URL, simplifiedPayload, {
            timeout: FORWARD_TIMEOUT_MS,
            headers: {
              "Content-Type": "application/json"
            }
          })
          .then(() => {
            console.log(
              "Forwarded status to automation webhook:",
              simplifiedPayload.message_id,
              simplifiedPayload.status
            );
          })
          .catch((error) => {
            console.error(
              "Automation webhook forward failed:",
              error.response?.status || error.message
            );
          })
      );
    }
  } else if (!MAKE_WEBHOOK_URL) {
    console.log("MAKE_WEBHOOK_URL not set; skipping automation webhook forward");
  }

  await Promise.allSettled(jobs);
});

app.listen(PORT, () => {
  console.log(`Relay running on port ${PORT}`);
});
