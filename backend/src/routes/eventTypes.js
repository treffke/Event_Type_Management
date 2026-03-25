import { Router } from "express";
import multer from "multer";
import { parse } from "csv-parse/sync";
import OpenAI from "openai";
import pool from "../db.js";

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

function generateKey() {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  let key = "";
  for (let i = 0; i < 9; i++) key += chars[Math.floor(Math.random() * chars.length)];
  return key;
}

async function generateUniqueKey(pool) {
  for (let i = 0; i < 10; i++) {
    const key = generateKey();
    const { rows } = await pool.query("SELECT 1 FROM event_types WHERE key = $1", [key]);
    if (!rows.length) return key;
  }
  return generateKey() + generateKey().slice(0, 2); // fallback 11 chars
}

// ── MERGE REVIEW CACHE ───────────────────────────────────
// Cache keyed by entity filter + data hash. Invalidated on any mutation.
const mergeCacheMap = new Map(); // key: "Company,Site" or "ALL" → { hash, result }

async function getEventTypesHash(entityFilter) {
  let sql = "SELECT md5(string_agg(id::text || name || key || definition || array_to_string(entities,',') || category, '|' ORDER BY id)) AS hash FROM event_types";
  const params = [];
  if (entityFilter && entityFilter.length) {
    sql += " WHERE entities && $1::text[]";
    params.push(entityFilter);
  }
  const { rows } = await pool.query(sql, params);
  return rows[0].hash;
}

function invalidateMergeCache() {
  mergeCacheMap.clear();
}

function getCacheKey(entities) {
  return entities && entities.length ? [...entities].sort().join(",") : "ALL";
}

// ── LIST ──────────────────────────────────────────────────
router.get("/", async (req, res) => {
  try {
    const { search, entity, category } = req.query;
    let sql = "SELECT * FROM event_types WHERE 1=1";
    const params = [];
    let idx = 1;

    if (search) {
      sql += ` AND (name ILIKE $${idx} OR key ILIKE $${idx} OR definition ILIKE $${idx} OR category ILIKE $${idx})`;
      params.push(`%${search}%`);
      idx++;
    }
    if (entity) {
      sql += ` AND $${idx} = ANY(entities)`;
      params.push(entity);
      idx++;
    }
    if (category) {
      sql += ` AND category = $${idx}`;
      params.push(category);
      idx++;
    }
    sql += " ORDER BY name ASC";

    const { rows } = await pool.query(sql, params);
    res.json(rows);
  } catch (err) {
    console.error("GET /", err);
    res.status(500).json({ error: err.message });
  }
});

// ── CATEGORIES (must be before /:id) ─────────────────────
router.get("/meta/categories", async (req, res) => {
  try {
    const { entity } = req.query;
    let sql, params;
    if (entity) {
      sql = "SELECT DISTINCT category FROM event_types WHERE $1 = ANY(entities) ORDER BY category";
      params = [entity];
    } else {
      sql = "SELECT DISTINCT category FROM event_types ORDER BY category";
      params = [];
    }
    const { rows } = await pool.query(sql, params);
    res.json(rows.map(r => r.category));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── STATS (must be before /:id) ──────────────────────────
router.get("/meta/stats", async (_req, res) => {
  try {
    const entities = ["Company", "Site", "Product", "Part", "Material", "Market", "Transport", "Person"];
    const total = await pool.query("SELECT COUNT(*) FROM event_types");
    const statRows = await Promise.all(
      entities.map(async (e) => {
        const r = await pool.query("SELECT COUNT(*) FROM event_types WHERE $1 = ANY(entities)", [e]);
        return { entity: e, count: parseInt(r.rows[0].count) };
      })
    );
    res.json({ total: parseInt(total.rows[0].count), byEntity: statRows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── MERGE REVIEW (must be before /:id) ────────────────────
router.get("/meta/merge-review", mergeReviewHandler);

// ── GET ONE ───────────────────────────────────────────────
router.get("/:id", async (req, res) => {
  try {
    const { rows } = await pool.query("SELECT * FROM event_types WHERE id = $1", [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: "Not found" });
    res.json(rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── CREATE ────────────────────────────────────────────────
router.post("/", async (req, res) => {
  try {
    const { name, key, definition, sources, entities, category, schema_fields, alert_template } = req.body;
    if (!name) return res.status(400).json({ error: "name is required" });
    const finalKey = key || await generateUniqueKey(pool);

    const { rows } = await pool.query(
      `INSERT INTO event_types (name, key, definition, sources, entities, category, schema_fields, alert_template)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
      [name, finalKey, definition || "", sources || "", entities || [], category || "", JSON.stringify(schema_fields || []), JSON.stringify(alert_template || {})]
    );
    invalidateMergeCache();
    res.status(201).json(rows[0]);
  } catch (err) {
    if (err.code === "23505") return res.status(409).json({ error: "Key already exists" });
    res.status(500).json({ error: err.message });
  }
});

// ── UPDATE ────────────────────────────────────────────────
router.put("/:id", async (req, res) => {
  try {
    const { name, key, definition, sources, entities, category, schema_fields, alert_template } = req.body;
    const { rows } = await pool.query(
      `UPDATE event_types
       SET name=$1, key=$2, definition=$3, sources=$4, entities=$5, category=$6, schema_fields=$7, alert_template=$8, updated_at=NOW()
       WHERE id=$9 RETURNING *`,
      [name, key, definition || "", sources || "", entities || [], category || "", JSON.stringify(schema_fields || []), JSON.stringify(alert_template || {}), req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: "Not found" });
    invalidateMergeCache();
    res.json(rows[0]);
  } catch (err) {
    if (err.code === "23505") return res.status(409).json({ error: "Key already exists" });
    res.status(500).json({ error: err.message });
  }
});

// ── DELETE ─────────────────────────────────────────────────
router.delete("/:id", async (req, res) => {
  try {
    const { rowCount } = await pool.query("DELETE FROM event_types WHERE id = $1", [req.params.id]);
    if (!rowCount) return res.status(404).json({ error: "Not found" });
    invalidateMergeCache();
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── RESET TO SEED ─────────────────────────────────────────
router.post("/meta/reset", async (_req, res) => {
  try {
    const seedModule = await import("../seed.js");
    await pool.query("DELETE FROM event_types");
    await seedModule.default(pool);
    invalidateMergeCache();
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── CSV UPLOAD & ANALYSIS (SSE) ───────────────────────────
router.post("/upload-csv", upload.single("file"), async (req, res) => {
  // SSE headers
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders();

  const send = (data) => res.write(`data: ${JSON.stringify(data)}\n\n`);

  try {
    if (!req.file) { send({ type: "error", error: "No file uploaded" }); return res.end(); }

    const content = req.file.buffer.toString("utf-8");
    let records;
    try {
      records = parse(content, { columns: true, skip_empty_lines: true, trim: true, relax_column_count: true });
    } catch (e) {
      send({ type: "error", error: `CSV parse error: ${e.message}` }); return res.end();
    }

    if (!records.length) { send({ type: "error", error: "CSV is empty" }); return res.end(); }

    // Normalize column names
    const normalized = records.map((row) => {
      const r = {};
      for (const [k, v] of Object.entries(row)) {
        r[k.toLowerCase().trim().replace(/\s+/g, "_")] = v;
      }
      return r;
    });

    // Map to our schema
    const parsed = normalized.map((r) => ({
      name: r.event_type || r.name || r.event_name || "",
      definition: r.event_definition || r.definition || r.def || "",
      entities: (r.entity_types || r.entities || r.entity || "")
        .split(/[,;|+]/)
        .map((e) => e.trim())
        .filter(Boolean),
      category: r.category || r.event_category || r.cat || "",
      sources: r.sources || r.source || r.src || "",
    }));

    const valid = parsed.filter((r) => r.name);
    if (!valid.length) { send({ type: "error", error: "No valid rows found. Ensure a column named 'Event Type' or 'Name' exists." }); return res.end(); }

    send({ type: "parsed", total: valid.length, message: `Parsed ${valid.length} event types from CSV` });

    // Fetch ALL existing events for comparison
    const { rows: existing } = await pool.query("SELECT id, name, key, definition, sources, entities, category FROM event_types ORDER BY name");

    // Pre-compute lowercase name words and categories for fast matching
    const existingIndex = existing.map((e) => ({
      ...e,
      nameLower: e.name.toLowerCase(),
      nameWords: new Set(e.name.toLowerCase().replace(/[^a-z0-9 ]/g, "").split(/\s+/).filter(w => w.length > 2)),
      catLower: e.category.toLowerCase(),
    }));

    // For each uploaded row, find relevant existing candidates (name overlap, category match, or keyword match)
    function findCandidates(uploadedRows) {
      const candidateIds = new Set();
      for (const row of uploadedRows) {
        const nameLower = row.name.toLowerCase();
        const nameWords = new Set(nameLower.replace(/[^a-z0-9 ]/g, "").split(/\s+/).filter(w => w.length > 2));
        const defWords = new Set(row.definition.toLowerCase().replace(/[^a-z0-9 ]/g, "").split(/\s+/).filter(w => w.length > 3));
        const catLower = (row.category || "").toLowerCase();

        for (const ex of existingIndex) {
          // Exact or substring name match
          if (ex.nameLower === nameLower || ex.nameLower.includes(nameLower) || nameLower.includes(ex.nameLower)) {
            candidateIds.add(ex.id); continue;
          }
          // Significant word overlap in names (2+ shared words)
          let nameOverlap = 0;
          for (const w of nameWords) { if (ex.nameWords.has(w)) nameOverlap++; }
          if (nameOverlap >= 2) { candidateIds.add(ex.id); continue; }
          // Same category
          if (catLower && ex.catLower === catLower) { candidateIds.add(ex.id); continue; }
          // Key definition words overlap (3+ shared significant words)
          let defOverlap = 0;
          for (const w of defWords) { if (ex.nameWords.has(w)) defOverlap++; }
          if (defOverlap >= 2) { candidateIds.add(ex.id); continue; }
        }
      }
      return existing.filter((e) => candidateIds.has(e.id));
    }

    // Batch uploaded rows into groups of ~5
    const batchSize = 5;
    const batches = [];
    for (let i = 0; i < valid.length; i += batchSize) {
      batches.push(valid.slice(i, i + batchSize).map((r, j) => ({ ...r, globalIndex: i + j })));
    }

    send({ type: "progress", batch: 0, totalBatches: batches.length, percent: 0, message: `Starting analysis of ${valid.length} uploaded rows against ${existing.length} existing event types...` });

    const allAnalysis = [];

    for (let b = 0; b < batches.length; b++) {
      const batch = batches[b];
      const percent = Math.round((b / batches.length) * 100);

      // Pre-filter existing catalog to relevant candidates for this batch
      const candidates = findCandidates(batch);

      send({ type: "progress", batch: b + 1, totalBatches: batches.length, percent, message: `Comparing rows ${batch[0].globalIndex + 1}-${batch[batch.length - 1].globalIndex + 1} of ${valid.length} (${candidates.length} candidates)...` });

      const existingBlock = candidates
        .map((e) => `${e.id}|${e.name}|${e.category}|${e.entities.join("+")}|${e.definition}`)
        .join("\n");

      const uploadBlock = batch
        .map((r) => `NEW${r.globalIndex}|${r.name}|${r.category}|${r.entities.join("+")}|${r.definition}`)
        .join("\n");

      const completion = await openai.chat.completions.create({
        model: "gpt-4o",
        max_tokens: 4000,
        temperature: 0,
        messages: [
          {
            role: "system",
            content: `You are an expert at normalizing event type taxonomies for a supply chain risk intelligence platform. Your job is to detect duplicates and near-duplicates between new event types and an existing catalog.

CRITICAL: You must be VERY thorough in detecting matches. If a new event type has the same name, a very similar name, or describes the same concept as an existing event type, it MUST be flagged as "high" similarity. Err on the side of flagging matches — it is much worse to miss a duplicate than to flag a false positive.

Common patterns that indicate the SAME event type:
- Identical or near-identical names (even with slight wording differences)
- Same concept described with different words
- One event type is a subset/superset of another
- Same category + similar definition = likely same event`,
          },
          {
            role: "user",
            content: `Compare each NEW event type against the EXISTING candidates below. For EVERY new event, find the closest match.

EXISTING CANDIDATES (${candidates.length} potentially matching event types, format: id|Event Type|Event Category|Entity Types|Event Definition):
${existingBlock}

NEW UPLOADS TO COMPARE (format: tempId|Event Type|Event Category|Entity Types|Event Definition):
${uploadBlock}

For each NEW event type, evaluate:
1. **Event Type name** — Is there an existing event with the same or similar name? Even partial name overlap counts.
2. **Event Definition** — Does the definition describe the same concept, overlapping scope, or a subset/superset?
3. **Event Category** — Are they in the same or related categories?

Return ONLY a JSON array, no markdown, no backticks:
[{"newIndex":0,"matchedExistingId":123,"similarity":"high|medium|none","reason":"explanation","suggestedAction":"skip|merge|add","suggestedEntities":["Company","Person"]}]

Rules:
- "high" = same name, same concept, or one clearly subsumes the other → "skip" or "merge"
- "medium" = significant overlap in name or definition but some distinction → "merge" or "add"
- "none" = truly unique concept with no close match in the catalog → "add"
- If the new event has the EXACT SAME NAME as an existing event, similarity MUST be "high"
- matchedExistingId = the id of the best matching existing event, or null only if "none"
- suggestedEntities = recommended entity types for the merged/added event
- Include an entry for EVERY new event type in this batch
- When in doubt, flag as "medium" rather than "none"`,
          },
        ],
      });

      const text = completion.choices[0]?.message?.content || "[]";
      const clean = text.replace(/```json|```/g, "").trim();

      let batchAnalysis;
      try {
        batchAnalysis = JSON.parse(clean);
      } catch {
        const match = clean.match(/\[[\s\S]*\]/);
        batchAnalysis = match ? JSON.parse(match[0]) : [];
      }

      if (Array.isArray(batchAnalysis)) allAnalysis.push(...batchAnalysis);
    }

    // Enrich with full data
    const results = valid.map((row, i) => {
      const a = allAnalysis.find((x) => x.newIndex === i) || {
        similarity: "none",
        suggestedAction: "add",
        reason: "",
        matchedExistingId: null,
        suggestedEntities: row.entities,
      };
      const matchedEvent = a.matchedExistingId
        ? existing.find((e) => e.id === a.matchedExistingId || e.id === String(a.matchedExistingId))
        : null;
      return {
        ...row,
        index: i,
        similarity: a.similarity || "none",
        reason: a.reason || "",
        suggestedAction: a.suggestedAction || "add",
        suggestedEntities: a.suggestedEntities || row.entities,
        matchedExistingId: a.matchedExistingId,
        matchedEvent: matchedEvent || null,
      };
    });

    send({ type: "progress", batch: batches.length, totalBatches: batches.length, percent: 100, message: "Analysis complete" });
    send({ type: "result", total: valid.length, results });
    res.end();
  } catch (err) {
    console.error("CSV upload error:", err);
    send({ type: "error", error: err.message });
    res.end();
  }
});

// ── IMPORT CONFIRMED ROWS ─────────────────────────────────
router.post("/import", async (req, res) => {
  try {
    const { actions } = req.body;
    // actions: [{ action: "add"|"merge"|"skip", data: {...}, mergeTargetId?: number }]
    if (!actions || !Array.isArray(actions)) return res.status(400).json({ error: "actions array required" });

    const results = { added: 0, merged: 0, skipped: 0, errors: [] };

    for (const item of actions) {
      try {
        if (item.action === "skip") {
          results.skipped++;
          continue;
        }

        const finalKey = await generateUniqueKey(pool);

        if (item.action === "add") {
          await pool.query(
            `INSERT INTO event_types (name, key, definition, sources, entities, category)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [item.data.name, finalKey, item.data.definition || "", item.data.sources || "", item.data.entities || [], item.data.category || ""]
          );
          results.added++;
        } else if (item.action === "merge" && item.mergeTargetId) {
          const { rows } = await pool.query("SELECT * FROM event_types WHERE id = $1", [item.mergeTargetId]);
          if (rows.length) {
            const existing = rows[0];

            // Use merge preview if provided (user edited), otherwise auto-merge
            if (item.mergePreview) {
              await pool.query(
                `UPDATE event_types SET name=$1, key=$2, definition=$3, entities=$4, sources=$5, updated_at=NOW() WHERE id=$6`,
                [item.mergePreview.name || existing.name, item.mergePreview.key || existing.key, item.mergePreview.definition || existing.definition, item.mergePreview.entities || existing.entities, [existing.sources, item.data.sources].filter(Boolean).join(", "), item.mergeTargetId]
              );
            } else {
              const mergedEntities = [...new Set([...existing.entities, ...(item.data.entities || [])])];
              const mergedDef = item.data.definition && item.data.definition !== existing.definition
                ? existing.definition + " " + item.data.definition
                : existing.definition;
              const mergedSources = [existing.sources, item.data.sources].filter(Boolean).join(", ");

              await pool.query(
                `UPDATE event_types SET definition=$1, entities=$2, sources=$3, updated_at=NOW() WHERE id=$4`,
                [mergedDef, mergedEntities, mergedSources, item.mergeTargetId]
              );
            }
            results.merged++;
          }
        }
      } catch (err) {
        results.errors.push({ name: item.data?.name, error: err.message });
      }
    }

    invalidateMergeCache();
    res.json(results);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── MERGE REVIEW (AI + SSE) ───────────────────────────────
async function mergeReviewHandler(req, res) {
  const entityFilter = req.query.entities ? req.query.entities.split(",").filter(Boolean) : [];
  const cacheKey = getCacheKey(entityFilter);

  // SSE headers
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders();

  const send = (data) => res.write(`data: ${JSON.stringify(data)}\n\n`);

  try {
    // Check cache
    const currentHash = await getEventTypesHash(entityFilter);
    const cached = mergeCacheMap.get(cacheKey);
    if (cached && cached.hash === currentHash && cached.result) {
      console.log(`Merge review: returning cached result for ${cacheKey}`);
      send({ type: "result", cached: true, proposals: cached.result });
      return res.end();
    }

    // Fetch filtered events
    let sql = "SELECT id, name, key, definition, sources, entities, category FROM event_types";
    const params = [];
    if (entityFilter.length) {
      sql += " WHERE entities && $1::text[]";
      params.push(entityFilter);
    }
    sql += " ORDER BY name";
    const { rows: events } = await pool.query(sql, params);

    if (!events.length) {
      send({ type: "result", cached: false, proposals: [] });
      return res.end();
    }

    // Build compact representation — full names and definitions for accurate matching
    const compact = events
      .map((ev) => `${ev.id}|${ev.name}|${ev.category}|${ev.entities.join("+")}|${ev.definition}`)
      .join("\n");

    // For large sets (>80), split into 2 passes: first half + second half, each with full context
    const needsSplit = events.length > 80;
    const passes = needsSplit
      ? [
          { label: "first half", events: events.slice(0, Math.ceil(events.length / 2)) },
          { label: "second half", events: events.slice(Math.ceil(events.length / 2)) },
        ]
      : [{ label: "all", events }];

    // Always include the FULL catalog as context so cross-category duplicates are found
    const totalPasses = passes.length;

    send({ type: "progress", batch: 0, totalBatches: totalPasses, percent: 0, message: `Starting analysis of ${events.length} event types...` });

    const allProposals = [];

    for (let i = 0; i < passes.length; i++) {
      const pass = passes[i];
      const percent = Math.round((i / totalPasses) * 100);

      send({ type: "progress", batch: i + 1, totalBatches: totalPasses, percent, message: `Analyzing ${pass.label} (${pass.events.length} types, full catalog context)...` });

      // IDs to focus on for this pass
      const focusIds = new Set(pass.events.map(e => e.id));
      const focusBlock = pass.events
        .map((ev) => `${ev.id}|${ev.name}|${ev.category}|${ev.entities.join("+")}|${ev.definition}`)
        .join("\n");

      const completion = await openai.chat.completions.create({
        model: "gpt-4o",
        max_tokens: 4000,
        temperature: 0,
        messages: [
          {
            role: "system",
            content: `You are an expert at normalizing event type taxonomies for a supply chain risk intelligence platform.

Your job: find event types that are duplicates, near-duplicates, or where one clearly subsumes another. Be THOROUGH — check across ALL categories, not just within the same category.

CRITICAL patterns to catch:
- Same name or very similar names (even across different categories)
- Same concept described differently
- One event type is a specific case of a broader one
- Overlapping definitions that cover the same risk domain`,
          },
          {
            role: "user",
            content: `Below is the FULL catalog of ${events.length} event types. Focus your analysis on the FOCUS SET below, but compare them against ALL events in the full catalog (including events outside the focus set).

FULL CATALOG (id|Event Type|Event Category|Entity Types|Event Definition):
${compact}

FOCUS SET — analyze these ${pass.events.length} event types for merge candidates:
${focusBlock}

For each pair/group in the FOCUS SET that should merge (with any event in the full catalog), provide a proposal.

Return ONLY a JSON array, no markdown, no backticks:
[{"ids":[id1,id2],"reason":"why merge","suggestedName":"MergedName","suggestedDef":"comprehensive merged definition","suggestedEntities":["Company","Person"],"confidence":"high|medium|low"}]

Rules:
- "high" = essentially the same concept, same name, or one fully subsumes the other
- "medium" = significant semantic overlap but some nuance differs
- "low" = related concepts that could potentially be combined
- IDs can reference ANY event in the full catalog, not just the focus set
- Look across categories — duplicates often hide in different categories
- Return 0-20 proposals. Empty array [] if nothing to merge.`,
          },
        ],
      });

      const text = completion.choices[0]?.message?.content || "[]";
      const clean = text.replace(/```json|```/g, "").trim();

      let proposals;
      try {
        proposals = JSON.parse(clean);
      } catch {
        const match = clean.match(/\[[\s\S]*\]/);
        proposals = match ? JSON.parse(match[0]) : [];
      }

      if (Array.isArray(proposals)) allProposals.push(...proposals);
    }

    // Deduplicate proposals (same pair of IDs from different passes)
    const seen = new Set();
    const dedupedProposals = allProposals.filter(p => {
      const key = [...(p.ids || [])].sort().join(",");
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    // Enrich with full event data
    const enriched = dedupedProposals
      .filter((p) => p.ids && p.ids.length >= 2)
      .map((p, idx) => {
        const matchedEvents = p.ids
          .map((id) => events.find((e) => e.id === id || e.id === Number(id)))
          .filter(Boolean);
        const mergedEntities = p.suggestedEntities
          ? p.suggestedEntities
          : [...new Set(matchedEvents.flatMap((e) => e.entities))].sort();
        return {
          ...p,
          idx,
          events: matchedEvents,
          mergedEntities,
          editedName: p.suggestedName || "",
          editedDef: p.suggestedDef || "",
          editedKey: matchedEvents[0]?.key || "",
          editedEntities: mergedEntities,
        };
      })
      .filter((p) => p.events.length >= 2);

    // Cache result
    mergeCacheMap.set(cacheKey, { hash: currentHash, result: enriched });
    console.log(`Merge review: cached ${enriched.length} proposals for ${cacheKey}`);

    send({ type: "progress", batch: totalPasses, totalBatches: totalPasses, percent: 100, message: "Analysis complete" });
    send({ type: "result", cached: false, proposals: enriched });
    res.end();
  } catch (err) {
    console.error("Merge review error:", err);
    send({ type: "error", error: err.message });
    res.end();
  }
}

// ── EXECUTE MERGES ────────────────────────────────────────
router.post("/meta/execute-merges", async (req, res) => {
  try {
    const { merges } = req.body;
    if (!merges || !Array.isArray(merges)) return res.status(400).json({ error: "merges array required" });

    const details = [];
    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      for (const m of merges) {
        try {
          // Check if suggested key conflicts with another event (not the one we're keeping)
          let useKey = m.key;
          if (useKey) {
            const keyCheck = await client.query(
              "SELECT id FROM event_types WHERE key = $1 AND id != $2",
              [useKey, m.keepId]
            );
            if (keyCheck.rows.length) {
              // Key conflicts — keep the original key
              const orig = await client.query("SELECT key FROM event_types WHERE id = $1", [m.keepId]);
              useKey = orig.rows[0]?.key || useKey;
            }
          }

          await client.query(
            `UPDATE event_types SET name=$1, key=$2, definition=$3, entities=$4, sources=$5, updated_at=NOW() WHERE id=$6`,
            [m.name, useKey, m.definition, m.entities, m.sources || "", m.keepId]
          );

          let removedCount = 0;
          if (m.removeIds?.length) {
            const del = await client.query("DELETE FROM event_types WHERE id = ANY($1)", [m.removeIds]);
            removedCount = del.rowCount;
          }

          details.push({ status: "success", keepId: m.keepId, name: m.name, removed: removedCount });
        } catch (err) {
          details.push({ status: "error", keepId: m.keepId, name: m.name, error: err.message });
          throw err; // Rollback entire transaction
        }
      }

      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      client.release();
      console.error("Merge transaction failed:", err);
      return res.status(500).json({
        error: `Merge failed: ${err.message}`,
        details,
      });
    }

    client.release();
    invalidateMergeCache();

    const merged = details.filter(d => d.status === "success").length;
    const removed = details.reduce((sum, d) => sum + (d.removed || 0), 0);
    res.json({ merged, removed, details });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
