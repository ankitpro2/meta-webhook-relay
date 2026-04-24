
import express from "express";
import axios from "axios";

const app = express();
app.use(express.json());

const VERIFY_TOKEN = process.env.META_VERIFY_TOKEN;
const CHATWOOT_URL = process.env.CHATWOOT_WEBHOOK_URL;
const MAKE_URL = process.env.MAKE_WEBHOOK_URL;

app.get("/meta-webhook", (req, res) => {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];

  if (mode === "subscribe" && token === VERIFY_TOKEN) {
    return res.send(challenge);
  }
  return res.sendStatus(403);
});

app.post("/meta-webhook", async (req, res) => {
  const payload = req.body;
  res.sendStatus(200);

  if (CHATWOOT_URL) {
    axios.post(CHATWOOT_URL, payload).catch(()=>{});
  }

  const statuses = payload?.entry?.[0]?.changes?.[0]?.value?.statuses || [];

  for (const s of statuses) {
    const simplified = {
      message_id: s.id,
      status: s.status,
      timestamp: s.timestamp,
      recipient: s.recipient_id
    };

    if (MAKE_URL) {
      axios.post(MAKE_URL, simplified).catch(()=>{});
    }
  }
});

app.listen(3000, () => console.log("Relay running"));
