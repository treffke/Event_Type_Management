import { Router } from "express";
import pool from "../db.js";

const router = Router();

const ENTITIES = ["Company", "Site", "Product", "Part", "Material", "Market", "Transport", "Person"];

const BASE_SCHEMA_FIELDS = [
  { name: "event_type", type: "string", required: true, description: "The event type name" },
  { name: "event_category", type: "string", required: true, description: "The event category classification" },
  { name: "event_title", type: "string", required: true, description: "Title of the event instance" },
  { name: "event_description", type: "string", required: true, description: "Detailed description of the event" },
  { name: "event_date", type: "date", required: true, description: "When the event occurred" },
  { name: "reported_date", type: "date", required: false, description: "When it was first reported" },
  { name: "last_updated_date", type: "date", required: false, description: "Last update to this event" },
  { name: "expiration_date", type: "string", required: false, description: "Expiration date or 'Ongoing'" },
  { name: "geolocation", type: "geojson", required: false, description: "Point or Polygon geometry (GeoJSON)" },
  { name: "sources", type: "array", required: false, description: "Array of source URLs" },
];

function formatEvent(ev) {
  return {
    event_type: ev.name,
    event_key: ev.key,
    event_category: ev.category,
    event_definition: ev.definition,
    entity_types: ev.entities,
    sources: ev.sources,
    event_schema: {
      base_fields: BASE_SCHEMA_FIELDS,
      custom_fields: ev.schema_fields || [],
    },
    alert_template: ev.alert_template || {},
  };
}

function resolveEntity(param) {
  const lower = param.toLowerCase();
  return ENTITIES.find((e) => e.toLowerCase() === lower) || null;
}

// ── DISCOVERY ─────────────────────────────────────────────
router.get("/entities", async (_req, res) => {
  try {
    const counts = await Promise.all(
      ENTITIES.map(async (e) => {
        const r = await pool.query("SELECT COUNT(*)::int AS count FROM event_types WHERE $1 = ANY(entities)", [e]);
        return { name: e, count: r.rows[0].count, href: `/api/v1/${e.toLowerCase()}/event-types` };
      })
    );
    res.json({ entities: counts });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── EVENT TYPES BY ENTITY ─────────────────────────────────
router.get("/:entity/event-types", async (req, res) => {
  try {
    const entity = resolveEntity(req.params.entity);
    if (!entity) return res.status(404).json({ error: `Unknown entity type: ${req.params.entity}. Valid: ${ENTITIES.join(", ")}` });

    const { rows } = await pool.query(
      "SELECT * FROM event_types WHERE $1 = ANY(entities) ORDER BY name",
      [entity]
    );

    res.json({
      entity,
      count: rows.length,
      event_types: rows.map(formatEvent),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── SINGLE EVENT TYPE BY KEY ──────────────────────────────
router.get("/:entity/event-types/:key", async (req, res) => {
  try {
    const entity = resolveEntity(req.params.entity);
    if (!entity) return res.status(404).json({ error: `Unknown entity type: ${req.params.entity}` });

    const { rows } = await pool.query(
      "SELECT * FROM event_types WHERE key = $1 AND $2 = ANY(entities)",
      [req.params.key, entity]
    );

    if (!rows.length) return res.status(404).json({ error: `Event type '${req.params.key}' not found for entity '${entity}'` });

    res.json(formatEvent(rows[0]));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
