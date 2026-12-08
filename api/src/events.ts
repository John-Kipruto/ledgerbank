import { Kafka } from "kafkajs";
import { pool, tx } from "./common";
export async function startEvents() {
  const kafka = new Kafka({
    clientId: "ledgerbank",
    brokers: (process.env.KAFKA_BROKERS || "localhost:9092").split(","),
  });
  const admin = kafka.admin();
  await admin.connect();
  await admin.createTopics({
    topics: [
      { topic: "ledger-events", numPartitions: 1, replicationFactor: 1 },
    ],
  });
  await admin.disconnect();
  const producer = kafka.producer();
  await producer.connect();
  const consumer = kafka.consumer({ groupId: "ledger-audit" });
  await consumer.connect();
  await consumer.subscribe({ topic: "ledger-events", fromBeginning: true });
  await consumer.run({
    eachMessage: async ({ message }) => {
      if (!message.value) return;
      const e = JSON.parse(message.value.toString());
      await pool.query(
        "INSERT INTO received_events(id,tenant_id,payload) VALUES($1,$2,$3) ON CONFLICT(id) DO NOTHING",
        [e.id, e.tenant_id, JSON.stringify(e.payload)],
      );
    },
  });
  let active = false;
  setInterval(async () => {
    if (active) return;
    active = true;
    try {
      await tx(async (c) => {
        const rows = (
          await c.query(
            "SELECT id,tenant_id,payload FROM outbox WHERE published_at IS NULL ORDER BY created_at LIMIT 25 FOR UPDATE SKIP LOCKED",
          )
        ).rows;
        if (!rows.length) return;
        await producer.send({
          topic: "ledger-events",
          messages: rows.map((r) => ({
            key: r.tenant_id,
            value: JSON.stringify(r),
          })),
        });
        await c.query(
          "UPDATE outbox SET published_at=now() WHERE id=ANY($1::uuid[])",
          [rows.map((r) => r.id)],
        );
      });
    } catch (e) {
      console.error("Outbox retry", String(e));
    } finally {
      active = false;
    }
  }, 1500);
}
