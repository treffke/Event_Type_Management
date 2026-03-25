import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { api } from "./api.js";

const ENTITIES = ["Company", "Site", "Product", "Part", "Material", "Market", "Transport", "Person"];

const ENTITY_COLORS = {
  Company: "#1e3a5f", Site: "#14532d", Product: "#4a1d7a", Part: "#713f12",
  Material: "#164e63", Market: "#4c1d95", Transport: "#78350f", Person: "#7f1d1d",
};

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

function buildSamplePayload(eventTypeName, customFields, eventCategory) {
  const sample = {
    event_type: eventTypeName || "Event Type",
    event_category: eventCategory || "Event Category",
    event_title: `${eventTypeName || "Event Type"} — Sample Event`,
    event_description: `A detailed description of a ${eventTypeName || "event"} occurrence.`,
    event_date: "2026-03-25",
    reported_date: "2026-03-25",
    last_updated_date: "2026-03-26",
    expiration_date: "Ongoing",
    geolocation: { type: "Point", coordinates: [-77.0369, 38.9072] },
    sources: ["https://example.com/source1", "https://example.com/source2"],
  };
  for (const f of (customFields || [])) {
    if (!f.name) continue;
    const defaults = { string: "sample_value", number: 0, boolean: false, date: "2026-03-25", array: [], object: {}, geojson: { type: "Point", coordinates: [0, 0] } };
    if (f.type === "enum") {
      const vals = (f.enum_values || "").split(",").map(v => v.trim()).filter(Boolean);
      sample[f.name] = vals[0] || "value";
    } else {
      sample[f.name] = defaults[f.type] !== undefined ? defaults[f.type] : "value";
    }
  }
  return sample;
}

export default function App() {
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState("catalog");
  const [search, setSearch] = useState("");
  const [filterEntity, setFilterEntity] = useState("");
  const [filterCat, setFilterCat] = useState("");
  const [categories, setCategories] = useState([]);
  const [stats, setStats] = useState([]);
  const [totalCount, setTotalCount] = useState(0);
  const [editingEvent, setEditingEvent] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [showManualMerge, setShowManualMerge] = useState(false);
  const [showBulkEdit, setShowBulkEdit] = useState(false);
  const [saveStatus, setSaveStatus] = useState("");
  const [mergeProposals, setMergeProposals] = useState(null);
  const [mergeLoading, setMergeLoading] = useState(false);
  const [mergeError, setMergeError] = useState("");
  const [showMergeSetup, setShowMergeSetup] = useState(false);
  const [mergeEntities, setMergeEntities] = useState([...ENTITIES]);
  const [mergeProgress, setMergeProgress] = useState(null); // { percent, message, batch, totalBatches }
  const [showCsvUpload, setShowCsvUpload] = useState(false);
  const [csvResults, setCsvResults] = useState(null);
  const [csvLoading, setCsvLoading] = useState(false);
  const [csvError, setCsvError] = useState("");
  const reportRef = useRef(null);

  // ── FETCH DATA ──────────────────────────────────────────
  const fetchEvents = useCallback(async () => {
    try {
      const data = await api.list({ search, entity: filterEntity, category: filterCat });
      setEvents(data);
    } catch (e) {
      console.error("Fetch events error:", e);
    }
  }, [search, filterEntity, filterCat]);

  const fetchMeta = useCallback(async () => {
    try {
      const st = await api.stats();
      setStats(st.byEntity);
      setTotalCount(st.total);
    } catch (e) {
      console.error("Fetch meta error:", e);
    }
  }, []);

  const fetchCategories = useCallback(async (entity) => {
    try {
      const cats = await api.categories(entity || "");
      setCategories(cats);
      // Reset category filter if current selection is no longer valid
      setFilterCat((prev) => (prev && !cats.includes(prev) ? "" : prev));
    } catch (e) {
      console.error("Fetch categories error:", e);
    }
  }, []);

  useEffect(() => {
    (async () => {
      await fetchMeta();
      await fetchCategories("");
      await fetchEvents();
      setLoading(false);
    })();
  }, []);

  useEffect(() => {
    if (!loading) fetchEvents();
  }, [search, filterEntity, filterCat]);

  useEffect(() => {
    if (!loading) fetchCategories(filterEntity);
  }, [filterEntity]);

  const flash = (msg) => {
    setSaveStatus(msg);
    setTimeout(() => setSaveStatus(""), 2000);
  };

  // ── CRUD ────────────────────────────────────────────────
  const handleSave = useCallback(async (formData) => {
    try {
      if (editingEvent) {
        await api.update(editingEvent.id, formData);
      } else {
        await api.create(formData);
      }
      flash("Saved");
      setShowForm(false);
      setEditingEvent(null);
      fetchEvents();
      fetchMeta();
      fetchCategories(filterEntity);
    } catch (e) {
      flash("Error: " + e.message);
    }
  }, [editingEvent, fetchEvents, fetchMeta, fetchCategories, filterEntity]);

  const handleDelete = useCallback(async (id) => {
    if (!confirm("Delete this event type?")) return;
    try {
      await api.delete(id);
      flash("Deleted");
      fetchEvents();
      fetchMeta();
      fetchCategories(filterEntity);
    } catch (e) {
      flash("Error: " + e.message);
    }
  }, [fetchEvents, fetchMeta, fetchCategories, filterEntity]);

  const handleReset = useCallback(async () => {
    if (!confirm("Reset all event types to defaults? This cannot be undone.")) return;
    try {
      await api.reset();
      flash("Reset complete");
      fetchEvents();
      fetchMeta();
      fetchCategories(filterEntity);
    } catch (e) {
      flash("Error: " + e.message);
    }
  }, [fetchEvents, fetchMeta, fetchCategories, filterEntity]);

  // ── MERGE ───────────────────────────────────────────────
  const [mergeCached, setMergeCached] = useState(false);
  const [mergeFilteredEntities, setMergeFilteredEntities] = useState([]);

  const runMergeAgent = useCallback(async (entities) => {
    setShowMergeSetup(false);
    setMergeLoading(true);
    setMergeError("");
    setMergeProposals(null);
    setMergeCached(false);
    setMergeProgress(null);
    setMergeFilteredEntities(entities || []);
    try {
      const data = await api.mergeReview(entities, (progress) => {
        setMergeProgress(progress);
      });
      const proposals = data.proposals || data;
      setMergeCached(!!data.cached);
      setMergeProposals(proposals.map(p => ({ ...p, accepted: false })));
    } catch (e) {
      setMergeError(e.message);
    } finally {
      setMergeLoading(false);
      setMergeProgress(null);
    }
  }, []);

  const [mergeResult, setMergeResult] = useState(null); // { merged, removed, details }

  const executeMerges = useCallback(async () => {
    const accepted = mergeProposals.filter(p => p.accepted);
    if (!accepted.length) return;
    try {
      const merges = accepted.map(p => {
        const excluded = new Set(p.excludedIds || []);
        const included = p.events.filter(e => !excluded.has(e.id));
        return {
          keepId: included[0]?.id,
          removeIds: included.slice(1).map(e => e.id),
          name: p.editedName,
          key: p.editedKey,
          definition: p.editedDef,
          entities: p.editedEntities,
          sources: included.map(e => e.sources).filter(Boolean).join(", "),
        };
      });
      const result = await api.executeMerges(merges);
      setMergeProposals(null);
      setMergeResult(result);
      fetchEvents();
      fetchMeta();
      fetchCategories(filterEntity);
    } catch (e) {
      setMergeError(e.message);
    }
  }, [mergeProposals, fetchEvents, fetchMeta, fetchCategories, filterEntity]);

  // ── CSV UPLOAD ──────────────────────────────────────────
  const [csvProgress, setCsvProgress] = useState(null);

  const handleCsvUpload = useCallback(async (file) => {
    setCsvLoading(true);
    setCsvError("");
    setCsvResults(null);
    setCsvProgress(null);
    try {
      const data = await api.uploadCsv(file, (progress) => {
        setCsvProgress(progress);
      });
      setCsvResults(data.results.map(r => ({ ...r, action: r.suggestedAction || "add" })));
    } catch (e) {
      setCsvError(e.message);
    } finally {
      setCsvLoading(false);
      setCsvProgress(null);
    }
  }, []);

  const handleCsvImport = useCallback(async () => {
    if (!csvResults) return;
    try {
      setCsvLoading(true);
      const actions = csvResults.map(r => ({
        action: r.action,
        data: {
          name: r.name,
          definition: r.definition,
          entities: r.entities,
          category: r.category,
          sources: r.sources,
        },
        mergeTargetId: r.action === "merge" ? r.matchedExistingId : undefined,
        mergePreview: r.action === "merge" && r.mergePreview ? r.mergePreview : undefined,
      }));
      const result = await api.importRows(actions);
      flash(`Added: ${result.added}, Merged: ${result.merged}, Skipped: ${result.skipped}`);
      setCsvResults(null);
      setShowCsvUpload(false);
      fetchEvents();
      fetchMeta();
    } catch (e) {
      setCsvError(e.message);
    } finally {
      setCsvLoading(false);
    }
  }, [csvResults, fetchEvents, fetchMeta]);

  // ── EXPORT ───────────────────────────────────────────────
  const [showExport, setShowExport] = useState(false);
  const [showApiRef, setShowApiRef] = useState(false);

  const handleExport = useCallback((format, exportEntities) => {
    // Fetch filtered events based on selected entities
    const filtered = events.filter(ev =>
      exportEntities.length === 0 || ev.entities.some(e => exportEntities.includes(e))
    );

    if (format === "csv") {
      const headers = ["Event Type", "Event Key", "Event Definition", "Event Category", "Entity Types", "Sources"];
      const rows = filtered.map(ev => [
        `"${(ev.name || "").replace(/"/g, '""')}"`,
        ev.key,
        `"${(ev.definition || "").replace(/"/g, '""')}"`,
        `"${(ev.category || "").replace(/"/g, '""')}"`,
        `"${(ev.entities || []).join(", ")}"`,
        `"${(ev.sources || "").replace(/"/g, '""')}"`,
      ]);
      const csv = [headers.join(","), ...rows.map(r => r.join(","))].join("\n");
      const blob = new Blob([csv], { type: "text/csv" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `event_types_${exportEntities.length ? exportEntities.join("_") : "all"}_${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } else {
      const data = filtered.map(ev => ({
        event_type: ev.name,
        event_key: ev.key,
        event_definition: ev.definition,
        event_category: ev.category,
        entity_types: ev.entities,
        sources: ev.sources,
        event_schema: {
          base_fields: BASE_SCHEMA_FIELDS,
          custom_fields: ev.schema_fields || [],
          sample_payload: buildSamplePayload(ev.name, ev.schema_fields || [], ev.category),
        },
        alert_template: ev.alert_template,
      }));
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `event_types_${exportEntities.length ? exportEntities.join("_") : "all"}_${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    }
    setShowExport(false);
  }, [events]);

  if (loading) return <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100vh", background: "#0a0f1a", color: "#94a3b8", fontFamily: "'DM Sans', sans-serif" }}>Loading event types...</div>;

  return (
    <div style={{ minHeight: "100vh", background: "#0a0f1a", color: "#e2e8f0", fontFamily: "'DM Sans', sans-serif" }}>
      <style>{`
        * { box-sizing: border-box; margin: 0; padding: 0; }
        ::-webkit-scrollbar { width: 6px; height: 6px; }
        ::-webkit-scrollbar-track { background: #151b2e; }
        ::-webkit-scrollbar-thumb { background: #334155; border-radius: 3px; }
        input, textarea, select { font-family: 'DM Sans', sans-serif; }
        .hdr-btn { padding: 8px 16px; border-radius: 6px; border: 1px solid #1e293b; background: transparent; color: #94a3b8; cursor: pointer; font-size: 13px; font-weight: 500; transition: all .15s; }
        .hdr-btn:hover { background: #1e293b; color: #e2e8f0; }
        .hdr-btn.active { background: #1d4ed8; border-color: #2563eb; color: #fff; }
        .pill { display: inline-block; padding: 2px 8px; border-radius: 4px; font-size: 11px; font-weight: 600; margin: 1px 2px; }
        .row:hover { background: #111827 !important; }
        .check { color: #22c55e; font-weight: 700; }
        @keyframes spin { to { transform: rotate(360deg); } }
        @media print {
          .no-print { display: none !important; }
          body { background: #fff !important; color: #000 !important; }
          .report-table th { background: #1e3a5f !important; color: #fff !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        }
      `}</style>

      {/* ── HEADER ────────────────────────────────────────── */}
      <header className="no-print" style={{ padding: "16px 24px", borderBottom: "1px solid #1e293b", display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap", background: "#0d1324" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginRight: "auto" }}>
          <div style={{ width: 32, height: 32, borderRadius: 8, background: "linear-gradient(135deg, #2563eb, #7c3aed)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 16, fontWeight: 700 }}>E</div>
          <div>
            <div style={{ fontSize: 15, fontWeight: 700, color: "#f1f5f9", letterSpacing: "-0.01em" }}>Event Type Manager</div>
            <div style={{ fontSize: 11, color: "#64748b" }}>SCC Proactive Intelligence &bull; {totalCount} types</div>
          </div>
        </div>
        <button className={`hdr-btn ${view === "catalog" ? "active" : ""}`} onClick={() => setView("catalog")}>Catalog</button>
        <button className={`hdr-btn ${view === "matrix" ? "active" : ""}`} onClick={() => setView("matrix")}>Matrix</button>
        <button className={`hdr-btn ${view === "report" ? "active" : ""}`} onClick={() => { setView("report"); fetchEvents(); fetchMeta(); }}>Report</button>
        <div style={{ width: 1, height: 24, background: "#1e293b" }} />
        <button className="hdr-btn" onClick={() => { setEditingEvent(null); setShowForm(true); }} style={{ background: "#166534", borderColor: "#16a34a", color: "#fff" }}>+ Add Event</button>
        <button className="hdr-btn" onClick={() => { setShowCsvUpload(true); setCsvResults(null); setCsvError(""); }} style={{ background: "#1e3a5f", borderColor: "#2563eb", color: "#fff" }}>Upload CSV</button>
        <button className="hdr-btn" onClick={() => setShowExport(true)} style={{ background: "#14532d", borderColor: "#16a34a", color: "#fff" }}>Export</button>
        <button className="hdr-btn" onClick={() => setShowApiRef(true)} style={{ background: "#4c1d95", borderColor: "#7c3aed", color: "#fff" }}>API</button>
        <button className="hdr-btn" onClick={() => setShowMergeSetup(true)} disabled={mergeLoading} style={{ background: "#7c2d12", borderColor: "#c2410c", color: "#fff", opacity: mergeLoading ? 0.6 : 1 }}>{mergeLoading ? "Analyzing..." : "Merge Review"}</button>
        {saveStatus && <span style={{ fontSize: 12, color: "#22c55e", fontWeight: 500 }}>{saveStatus}</span>}
      </header>

      {/* ── STATS BAR ─────────────────────────────────────── */}
      <div className="no-print" style={{ padding: "12px 24px", borderBottom: "1px solid #1e293b", display: "flex", gap: 12, overflowX: "auto", background: "#0c1120" }}>
        {stats.map(s => (
          <div key={s.entity} onClick={() => { setFilterEntity(filterEntity === s.entity ? "" : s.entity); setView("catalog"); }} style={{ padding: "6px 14px", borderRadius: 6, background: filterEntity === s.entity ? "#1e3a5f" : "#111827", border: `1px solid ${filterEntity === s.entity ? "#2563eb" : "#1e293b"}`, cursor: "pointer", whiteSpace: "nowrap", transition: "all .15s" }}>
            <div style={{ fontSize: 18, fontWeight: 700, color: filterEntity === s.entity ? "#60a5fa" : "#e2e8f0" }}>{s.count}</div>
            <div style={{ fontSize: 11, color: "#64748b" }}>{s.entity}</div>
          </div>
        ))}
      </div>

      {/* ── CATALOG VIEW ──────────────────────────────────── */}
      {view === "catalog" && (
        <div style={{ padding: 24 }}>
          <div className="no-print" style={{ display: "flex", gap: 12, marginBottom: 16, flexWrap: "wrap" }}>
            <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search event types..." style={{ flex: 1, minWidth: 200, padding: "8px 12px", borderRadius: 6, border: "1px solid #1e293b", background: "#111827", color: "#e2e8f0", fontSize: 13 }} />
            <select value={filterEntity} onChange={e => setFilterEntity(e.target.value)} style={{ padding: "8px 12px", borderRadius: 6, border: "1px solid #1e293b", background: "#111827", color: "#e2e8f0", fontSize: 13 }}>
              <option value="">All Entities</option>
              {ENTITIES.map(e => <option key={e} value={e}>{e}</option>)}
            </select>
            <select value={filterCat} onChange={e => setFilterCat(e.target.value)} style={{ padding: "8px 12px", borderRadius: 6, border: "1px solid #1e293b", background: "#111827", color: "#e2e8f0", fontSize: 13, maxWidth: 220 }}>
              <option value="">All Event Categories</option>
              {categories.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
            <span style={{ alignSelf: "center", fontSize: 12, color: "#64748b" }}>{events.length} results</span>
          </div>

          {/* ── SELECTION ACTION BAR ──────────────────────── */}
          {selectedIds.size >= 1 && (
            <div style={{ marginBottom: 12, padding: "10px 16px", borderRadius: 8, background: "#1a0f07", border: "1px solid #c2410c", display: "flex", alignItems: "center", gap: 12 }}>
              <span style={{ fontSize: 13, color: "#fb923c", fontWeight: 600 }}>{selectedIds.size} event type{selectedIds.size !== 1 ? "s" : ""} selected</span>
              <button onClick={() => setShowBulkEdit(true)} style={{ padding: "6px 16px", borderRadius: 6, border: "none", background: "#2563eb", color: "#fff", cursor: "pointer", fontSize: 13, fontWeight: 600 }}>Bulk Edit</button>
              {selectedIds.size >= 2 && (
                <button onClick={() => setShowManualMerge(true)} style={{ padding: "6px 16px", borderRadius: 6, border: "none", background: "#c2410c", color: "#fff", cursor: "pointer", fontSize: 13, fontWeight: 600 }}>Merge Selected</button>
              )}
              <button onClick={() => setSelectedIds(new Set())} style={{ padding: "6px 12px", borderRadius: 6, border: "1px solid #334155", background: "transparent", color: "#94a3b8", cursor: "pointer", fontSize: 12 }}>Clear</button>
            </div>
          )}

          <div style={{ overflow: "auto", borderRadius: 8, border: "1px solid #1e293b", maxHeight: "calc(100vh - 280px)" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead>
                <tr style={{ background: "#111827", position: "sticky", top: 0, zIndex: 3 }}>
                  <th style={{ padding: "10px 8px", textAlign: "center", color: "#94a3b8", fontWeight: 600, borderBottom: "1px solid #1e293b", width: 36 }}>
                    <div onClick={() => {
                      const allIds = new Set(events.map(e => e.id));
                      setSelectedIds(prev => prev.size === events.length ? new Set() : allIds);
                    }} style={{ width: 18, height: 18, borderRadius: 4, border: "2px solid #334155", background: selectedIds.size === events.length && events.length > 0 ? "#2563eb" : "transparent", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", margin: "0 auto" }}>
                      {selectedIds.size === events.length && events.length > 0 && <span style={{ color: "#fff", fontSize: 11, fontWeight: 700 }}>{"\u2713"}</span>}
                    </div>
                  </th>
                  {["Event Category", "Event Type", "Definition", "Event Key", "Entities", "Actions"].map(h => (
                    <th key={h} style={{ padding: "10px 12px", textAlign: h === "Actions" ? "center" : "left", color: "#94a3b8", fontWeight: 600, borderBottom: "1px solid #1e293b", whiteSpace: "nowrap" }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {events.map((ev, i) => (
                  <tr key={ev.id} className="row" style={{ background: selectedIds.has(ev.id) ? "#1a0f07" : (i % 2 ? "#0d1324" : "transparent"), borderBottom: "1px solid #111827" }}>
                    <td style={{ padding: "8px 8px", textAlign: "center" }}>
                      <div onClick={() => setSelectedIds(prev => {
                        const next = new Set(prev);
                        next.has(ev.id) ? next.delete(ev.id) : next.add(ev.id);
                        return next;
                      })} style={{ width: 18, height: 18, borderRadius: 4, border: `2px solid ${selectedIds.has(ev.id) ? "#c2410c" : "#334155"}`, background: selectedIds.has(ev.id) ? "#c2410c" : "transparent", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", margin: "0 auto" }}>
                        {selectedIds.has(ev.id) && <span style={{ color: "#fff", fontSize: 11, fontWeight: 700 }}>{"\u2713"}</span>}
                      </div>
                    </td>
                    <td style={{ padding: "8px 12px", fontSize: 11, color: "#64748b", whiteSpace: "nowrap" }}>{ev.category}</td>
                    <td style={{ padding: "8px 12px", fontWeight: 600, color: "#f1f5f9", minWidth: 200 }}>{ev.name}</td>
                    <td style={{ padding: "8px 12px", color: "#94a3b8", maxWidth: 400, lineHeight: 1.4 }}>{ev.definition}</td>
                    <td style={{ padding: "8px 12px", fontFamily: "'JetBrains Mono', monospace", fontSize: 11, color: "#64748b", minWidth: 160 }}>{ev.key}</td>
                    <td style={{ padding: "8px 12px", minWidth: 160 }}>
                      {ev.entities.map(e => <span key={e} className="pill" style={{ background: ENTITY_COLORS[e] || "#1e293b", color: "#e2e8f0" }}>{e}</span>)}
                    </td>
                    <td style={{ padding: "8px 12px", textAlign: "center", whiteSpace: "nowrap" }}>
                      <button onClick={() => { setEditingEvent(ev); setShowForm(true); }} style={{ padding: "4px 10px", borderRadius: 4, border: "1px solid #1e293b", background: "transparent", color: "#60a5fa", cursor: "pointer", fontSize: 12, marginRight: 4 }}>Edit</button>
                      <button onClick={() => handleDelete(ev.id)} style={{ padding: "4px 10px", borderRadius: 4, border: "1px solid #7f1d1d", background: "transparent", color: "#ef4444", cursor: "pointer", fontSize: 12 }}>Del</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── MATRIX VIEW ───────────────────────────────────── */}
      {view === "matrix" && (
        <div style={{ padding: 24 }}>
          <div className="no-print" style={{ display: "flex", gap: 12, marginBottom: 16, flexWrap: "wrap" }}>
            <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search..." style={{ flex: 1, minWidth: 200, padding: "8px 12px", borderRadius: 6, border: "1px solid #1e293b", background: "#111827", color: "#e2e8f0", fontSize: 13 }} />
            <select value={filterCat} onChange={e => setFilterCat(e.target.value)} style={{ padding: "8px 12px", borderRadius: 6, border: "1px solid #1e293b", background: "#111827", color: "#e2e8f0", fontSize: 13 }}>
              <option value="">All Event Categories</option>
              {categories.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div style={{ overflowX: "auto", borderRadius: 8, border: "1px solid #1e293b" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
              <thead>
                <tr style={{ background: "#111827", position: "sticky", top: 0, zIndex: 1 }}>
                  <th style={{ padding: "10px 12px", textAlign: "left", color: "#94a3b8", fontWeight: 600, borderBottom: "2px solid #1e293b", minWidth: 220, position: "sticky", left: 0, background: "#111827", zIndex: 2 }}>Event Type</th>
                  {ENTITIES.map(e => <th key={e} style={{ padding: "10px 8px", textAlign: "center", color: "#94a3b8", fontWeight: 600, borderBottom: "2px solid #1e293b", minWidth: 80 }}>{e}</th>)}
                </tr>
              </thead>
              <tbody>
                {events.map((ev, i) => (
                  <tr key={ev.id} className="row" style={{ background: i % 2 ? "#0d1324" : "transparent", borderBottom: "1px solid #111827" }}>
                    <td style={{ padding: "6px 12px", fontWeight: 600, color: "#e2e8f0", fontSize: 12, position: "sticky", left: 0, background: i % 2 ? "#0d1324" : "#0a0f1a", zIndex: 1 }}>{ev.name}</td>
                    {ENTITIES.map(e => {
                      const active = ev.entities.includes(e);
                      return (
                        <td key={e} onClick={async () => {
                          const newEntities = active ? ev.entities.filter(x => x !== e) : [...ev.entities, e];
                          try {
                            await api.update(ev.id, { ...ev, entities: newEntities });
                            setEvents(prev => prev.map(x => x.id === ev.id ? { ...x, entities: newEntities } : x));
                            fetchMeta();
                          } catch {}
                        }} style={{ padding: "6px 8px", textAlign: "center", background: active ? "#0c2a1a" : "transparent", cursor: "pointer", userSelect: "none", transition: "background .15s" }}
                        onMouseEnter={e => e.currentTarget.style.background = active ? "#14532d" : "#111827"}
                        onMouseLeave={e => e.currentTarget.style.background = active ? "#0c2a1a" : "transparent"}
                        >{active ? <span className="check">&#10003;</span> : ""}</td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── REPORT VIEW ───────────────────────────────────── */}
      {view === "report" && (
        <div style={{ padding: 24 }}>
          <div className="no-print" style={{ marginBottom: 16, display: "flex", gap: 12 }}>
            <button onClick={() => window.print()} style={{ padding: "10px 20px", borderRadius: 6, border: "none", background: "#2563eb", color: "#fff", cursor: "pointer", fontWeight: 600, fontSize: 14 }}>Print / Export PDF</button>
            <span style={{ alignSelf: "center", fontSize: 12, color: "#64748b" }}>Use your browser's print dialog to save as PDF.</span>
          </div>
          <div ref={reportRef} style={{ background: "#fff", color: "#1e293b", padding: 40, borderRadius: 8 }}>
            <h1 style={{ fontSize: 28, fontWeight: 700, color: "#1e3a5f", marginBottom: 4 }}>EVENT TYPES</h1>
            <h2 style={{ fontSize: 16, fontWeight: 500, color: "#2563eb", marginBottom: 4 }}>Normalized Event Type Catalog &amp; Entity Matrix</h2>
            <p style={{ fontSize: 13, color: "#64748b", marginBottom: 8 }}>Supply Chain Command &mdash; Proactive Intelligence &amp; Alert Framework</p>
            <p style={{ fontSize: 11, color: "#94a3b8", marginBottom: 16 }}>Generated: {new Date().toISOString().slice(0, 10)}</p>
            <hr style={{ border: "none", borderTop: "2px solid #2563eb", marginBottom: 24 }} />

            <h3 style={{ fontSize: 18, fontWeight: 700, color: "#1e3a5f", marginBottom: 12 }}>Summary</h3>
            <p style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>Total unique normalized event types: {totalCount}</p>
            {stats.map(s => <p key={s.entity} style={{ fontSize: 12, marginLeft: 12, marginBottom: 2 }}>{s.entity}: {s.count} event types</p>)}

            <h3 style={{ fontSize: 18, fontWeight: 700, color: "#1e3a5f", marginTop: 32, marginBottom: 12 }}>Event Type x Entity Matrix</h3>
            <table className="report-table" style={{ width: "100%", borderCollapse: "collapse", fontSize: 10, marginBottom: 32 }}>
              <thead>
                <tr>
                  <th style={{ padding: "6px 8px", textAlign: "left", background: "#1e3a5f", color: "#fff", border: "1px solid #cbd5e1" }}>Event Type</th>
                  {ENTITIES.map(e => <th key={e} style={{ padding: "6px 4px", textAlign: "center", background: "#1e3a5f", color: "#fff", border: "1px solid #cbd5e1", fontSize: 9 }}>{e}</th>)}
                </tr>
              </thead>
              <tbody>
                {events.map((ev, i) => (
                  <tr key={ev.id}>
                    <td style={{ padding: "4px 8px", fontWeight: 600, fontSize: 10, border: "1px solid #e2e8f0", background: i % 2 ? "#f8fafc" : "#fff" }}>{ev.name}</td>
                    {ENTITIES.map(e => <td key={e} style={{ padding: "4px", textAlign: "center", border: "1px solid #e2e8f0", background: ev.entities.includes(e) ? "#dcfce7" : (i % 2 ? "#f8fafc" : "#fff"), fontWeight: 700, color: "#16a34a" }}>{ev.entities.includes(e) ? "\u2713" : ""}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>

            {ENTITIES.map(entity => {
              const eEvents = events.filter(ev => ev.entities.includes(entity));
              return (
                <div key={entity} style={{ marginBottom: 32, pageBreakInside: "avoid" }}>
                  <h3 style={{ fontSize: 16, fontWeight: 700, color: "#2563eb", marginBottom: 8 }}>{entity} Entity Events ({eEvents.length})</h3>
                  <table className="report-table" style={{ width: "100%", borderCollapse: "collapse", fontSize: 10 }}>
                    <thead>
                      <tr>
                        {["Event Type", "Event Category", "Event Key", "Definition", "Sources"].map(h => (
                          <th key={h} style={{ padding: "6px 8px", textAlign: "left", background: "#1e3a5f", color: "#fff", border: "1px solid #cbd5e1" }}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {eEvents.map((ev, i) => (
                        <tr key={ev.id}>
                          <td style={{ padding: "4px 8px", fontWeight: 600, border: "1px solid #e2e8f0", background: i % 2 ? "#f8fafc" : "#fff", minWidth: 140 }}>{ev.name}</td>
                          <td style={{ padding: "4px 8px", border: "1px solid #e2e8f0", background: i % 2 ? "#f8fafc" : "#fff", fontSize: 9, color: "#64748b" }}>{ev.category}</td>
                          <td style={{ padding: "4px 8px", fontFamily: "monospace", fontSize: 9, border: "1px solid #e2e8f0", background: i % 2 ? "#f8fafc" : "#fff", color: "#64748b" }}>{ev.key}</td>
                          <td style={{ padding: "4px 8px", border: "1px solid #e2e8f0", background: i % 2 ? "#f8fafc" : "#fff" }}>{ev.definition}</td>
                          <td style={{ padding: "4px 8px", border: "1px solid #e2e8f0", background: i % 2 ? "#f8fafc" : "#fff", fontSize: 9, color: "#64748b" }}>{ev.sources}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ── MERGE LOADING OVERLAY ─────────────────────────── */}
      {mergeLoading && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.8)", zIndex: 150, display: "flex", alignItems: "center", justifyContent: "center" }}>
          <div style={{ background: "#111827", borderRadius: 12, border: "1px solid #1e293b", padding: 40, textAlign: "center", maxWidth: 480 }}>
            <div style={{ width: 48, height: 48, borderRadius: 24, border: "3px solid #1e293b", borderTopColor: "#c2410c", margin: "0 auto 20px", animation: "spin 1s linear infinite" }} />
            <div style={{ fontSize: 16, fontWeight: 600, color: "#f1f5f9", marginBottom: 8 }}>AI Merge Agent Running</div>
            <div style={{ fontSize: 13, color: "#94a3b8", marginBottom: 16 }}>{mergeProgress?.message || "Starting analysis..."}</div>
            {mergeProgress && mergeProgress.totalBatches > 0 && (
              <div>
                <div style={{ background: "#1e293b", borderRadius: 6, height: 8, overflow: "hidden", marginBottom: 8 }}>
                  <div style={{ background: "linear-gradient(90deg, #c2410c, #ea580c)", height: "100%", borderRadius: 6, width: `${mergeProgress.percent}%`, transition: "width 0.4s ease" }} />
                </div>
                <div style={{ fontSize: 11, color: "#64748b" }}>Batch {mergeProgress.batch} of {mergeProgress.totalBatches} &bull; {mergeProgress.percent}% complete</div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── MERGE SETUP MODAL ─────────────────────────────── */}
      {showMergeSetup && <MergeSetupModal entities={mergeEntities} setEntities={setMergeEntities} stats={stats} onRun={runMergeAgent} onClose={() => setShowMergeSetup(false)} />}

      {/* ── MERGE ERROR TOAST ─────────────────────────────── */}
      {mergeError && (
        <div style={{ position: "fixed", top: 80, right: 24, zIndex: 200, background: "#7f1d1d", border: "1px solid #ef4444", borderRadius: 8, padding: "12px 20px", maxWidth: 400, display: "flex", gap: 12, alignItems: "center" }}>
          <span style={{ fontSize: 13, color: "#fca5a5" }}>{mergeError}</span>
          <button onClick={() => setMergeError("")} style={{ background: "none", border: "none", color: "#ef4444", cursor: "pointer", fontWeight: 700, fontSize: 16 }}>&times;</button>
        </div>
      )}

      {/* ── MERGE REVIEW MODAL ────────────────────────────── */}
      {mergeProposals && <MergeReviewModal proposals={mergeProposals} setProposals={setMergeProposals} onExecute={executeMerges} onClose={() => setMergeProposals(null)} cached={mergeCached} filteredEntities={mergeFilteredEntities} />}

      {/* ── CSV UPLOAD MODAL ──────────────────────────────── */}
      {showCsvUpload && <CsvUploadModal loading={csvLoading} error={csvError} results={csvResults} setResults={setCsvResults} onUpload={handleCsvUpload} onImport={handleCsvImport} onClose={() => { setShowCsvUpload(false); setCsvResults(null); }} progress={csvProgress} />}

      {/* ── MERGE RESULT CONFIRMATION ─────────────────────── */}
      {mergeResult && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.85)", zIndex: 160, display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}>
          <div style={{ background: "#111827", borderRadius: 12, border: "1px solid #1e293b", padding: 32, width: "100%", maxWidth: 520, textAlign: "center" }}>
            <div style={{ width: 56, height: 56, borderRadius: 28, background: mergeResult.merged > 0 ? "#052e16" : "#450a0a", display: "flex", alignItems: "center", justifyContent: "center", margin: "0 auto 16px", fontSize: 28 }}>
              {mergeResult.merged > 0 ? "\u2713" : "\u2717"}
            </div>
            <div style={{ fontSize: 20, fontWeight: 700, color: "#f1f5f9", marginBottom: 8 }}>
              {mergeResult.merged > 0 ? "Merge Complete" : "Merge Failed"}
            </div>
            <div style={{ fontSize: 14, color: "#94a3b8", marginBottom: 20 }}>
              {mergeResult.merged} event type{mergeResult.merged !== 1 ? "s" : ""} merged &bull; {mergeResult.removed} duplicate{mergeResult.removed !== 1 ? "s" : ""} removed
            </div>
            {mergeResult.details?.length > 0 && (
              <div style={{ textAlign: "left", marginBottom: 20, maxHeight: 200, overflowY: "auto" }}>
                {mergeResult.details.map((d, i) => (
                  <div key={i} style={{ padding: "8px 12px", borderRadius: 6, background: d.status === "success" ? "#052e16" : "#450a0a", border: `1px solid ${d.status === "success" ? "#16a34a" : "#ef4444"}`, marginBottom: 6 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: d.status === "success" ? "#22c55e" : "#ef4444" }}>
                      {d.status === "success" ? "\u2713" : "\u2717"} {d.name}
                    </div>
                    {d.status === "success" && <div style={{ fontSize: 11, color: "#94a3b8" }}>{d.removed} duplicate{d.removed !== 1 ? "s" : ""} removed</div>}
                    {d.error && <div style={{ fontSize: 11, color: "#fca5a5" }}>{d.error}</div>}
                  </div>
                ))}
              </div>
            )}
            <button onClick={() => setMergeResult(null)} style={{ padding: "10px 32px", borderRadius: 6, border: "none", background: "#2563eb", color: "#fff", cursor: "pointer", fontSize: 14, fontWeight: 600 }}>Done</button>
          </div>
        </div>
      )}

      {/* ── MANUAL MERGE MODAL ──────────────────────────────── */}
      {showManualMerge && (
        <ManualMergeModal
          events={events.filter(e => selectedIds.has(e.id))}
          onExecute={async (merge) => {
            try {
              const result = await api.executeMerges([merge]);
              setShowManualMerge(false);
              setSelectedIds(new Set());
              setMergeResult(result);
              fetchEvents();
              fetchMeta();
              fetchCategories(filterEntity);
            } catch (e) {
              setMergeError(e.message);
            }
          }}
          onClose={() => setShowManualMerge(false)}
        />
      )}

      {/* ── BULK EDIT MODAL ──────────────────────────────── */}
      {showBulkEdit && (
        <BulkEditModal
          events={events.filter(e => selectedIds.has(e.id))}
          categories={categories}
          onApply={async (updates) => {
            try {
              const ids = [...selectedIds];
              for (const id of ids) {
                const ev = events.find(e => e.id === id);
                if (!ev) continue;
                const merged = { ...ev };
                if (updates.category !== undefined) merged.category = updates.category;
                if (updates.addEntities?.length) merged.entities = [...new Set([...merged.entities, ...updates.addEntities])];
                if (updates.removeEntities?.length) merged.entities = merged.entities.filter(e => !updates.removeEntities.includes(e));
                if (updates.sources !== undefined) merged.sources = updates.sources;
                if (updates.schema_fields !== undefined) merged.schema_fields = updates.schema_fields;
                if (updates.alert_template !== undefined) merged.alert_template = updates.alert_template;
                await api.update(id, merged);
              }
              flash(`Updated ${ids.length} event types`);
              setShowBulkEdit(false);
              setSelectedIds(new Set());
              fetchEvents();
              fetchMeta();
              fetchCategories(filterEntity);
            } catch (e) {
              flash("Error: " + e.message);
            }
          }}
          onClose={() => setShowBulkEdit(false)}
        />
      )}

      {/* ── EXPORT MODAL ──────────────────────────────────── */}
      {showExport && <ExportModal stats={stats} events={events} onExport={handleExport} onClose={() => setShowExport(false)} />}

      {/* ── API REFERENCE MODAL ───────────────────────────── */}
      {showApiRef && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.85)", zIndex: 130, display: "flex", alignItems: "flex-start", justifyContent: "center", padding: "40px 24px", overflowY: "auto" }} onClick={e => { if (e.target === e.currentTarget) setShowApiRef(false); }}>
          <div style={{ background: "#111827", borderRadius: 12, border: "1px solid #1e293b", padding: 0, width: "100%", maxWidth: 720, maxHeight: "90vh", display: "flex", flexDirection: "column" }}>
            <div style={{ padding: "20px 28px", borderBottom: "1px solid #1e293b", display: "flex", alignItems: "center", gap: 16 }}>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 17, fontWeight: 700, color: "#f1f5f9" }}>API v1 Reference</div>
                <div style={{ fontSize: 12, color: "#94a3b8" }}>Public REST endpoints for consuming event types</div>
              </div>
              <button onClick={() => setShowApiRef(false)} style={{ background: "none", border: "1px solid #334155", borderRadius: 6, color: "#94a3b8", cursor: "pointer", padding: "6px 14px", fontSize: 13 }}>Close</button>
            </div>
            <div style={{ padding: "20px 28px", overflowY: "auto", flex: 1 }}>
              {[
                { method: "GET", path: "/api/v1/entities", desc: "Discovery — list all entity types with event counts and endpoint URLs" },
                { method: "GET", path: "/api/v1/{entity}/event-types", desc: "All event types for an entity (includes schema & alert templates)" },
                { method: "GET", path: "/api/v1/{entity}/event-types/{key}", desc: "Single event type by key for an entity" },
              ].map((ep, i) => (
                <div key={i} style={{ marginBottom: 16, padding: 16, background: "#0a0f1a", borderRadius: 8, border: "1px solid #1e293b" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
                    <span style={{ padding: "2px 8px", borderRadius: 4, fontSize: 11, fontWeight: 700, background: "#052e16", color: "#22c55e" }}>{ep.method}</span>
                    <code style={{ fontSize: 13, color: "#e2e8f0", fontFamily: "'JetBrains Mono', monospace" }}>{ep.path}</code>
                  </div>
                  <div style={{ fontSize: 12, color: "#94a3b8", marginBottom: 8 }}>{ep.desc}</div>
                </div>
              ))}

              <div style={{ fontSize: 13, fontWeight: 600, color: "#94a3b8", marginBottom: 10 }}>Entity Endpoints</div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 20 }}>
                {ENTITIES.map(e => {
                  const s = stats.find(st => st.entity === e);
                  return (
                    <div key={e} style={{ padding: "10px 14px", background: "#0a0f1a", borderRadius: 8, border: "1px solid #1e293b" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                        <span style={{ fontSize: 13, fontWeight: 600, color: "#e2e8f0" }}>{e}</span>
                        <span style={{ fontSize: 11, color: "#64748b" }}>{s?.count || 0} types</span>
                      </div>
                      <code style={{ fontSize: 11, color: "#60a5fa", fontFamily: "'JetBrains Mono', monospace", cursor: "pointer", wordBreak: "break-all" }}
                        onClick={() => { navigator.clipboard.writeText(`http://localhost:3001/api/v1/${e.toLowerCase()}/event-types`); }}
                        title="Click to copy"
                      >/api/v1/{e.toLowerCase()}/event-types</code>
                    </div>
                  );
                })}
              </div>

              <div style={{ fontSize: 13, fontWeight: 600, color: "#94a3b8", marginBottom: 10 }}>Try It</div>
              <div style={{ padding: 14, background: "#0a0f1a", borderRadius: 8, border: "1px solid #1e293b" }}>
                <code style={{ fontSize: 12, color: "#94a3b8", fontFamily: "'JetBrains Mono', monospace", lineHeight: 1.8, whiteSpace: "pre-wrap" }}>{
`curl http://localhost:3001/api/v1/entities

curl http://localhost:3001/api/v1/company/event-types

curl http://localhost:3001/api/v1/company/event-types/{event_key}`
                }</code>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── FORM MODAL ────────────────────────────────────── */}
      {showForm && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.7)", zIndex: 100, display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }} onClick={(e) => { if (e.target === e.currentTarget) { setShowForm(false); setEditingEvent(null); } }}>
          <EventForm event={editingEvent} categories={categories} onSave={handleSave} onCancel={() => { setShowForm(false); setEditingEvent(null); }} />
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────
// EVENT FORM
// ─────────────────────────────────────────────────────────
function EventForm({ event, categories, onSave, onCancel }) {
  const [tab, setTab] = useState("edit");
  const [form, setForm] = useState(event ? {
    name: event.name, key: event.key, definition: event.definition,
    sources: event.sources, entities: event.entities, category: event.category,
    schema_fields: event.schema_fields || [],
    alert_template: event.alert_template || { title: "", body: "", priority: "medium", tags: [] },
  } : {
    name: "", key: "", definition: "", sources: "", entities: [], category: categories[0] || "",
    schema_fields: [],
    alert_template: { title: "", body: "", priority: "medium", tags: [] },
  });
  const [newCat, setNewCat] = useState("");
  const [tagInput, setTagInput] = useState((form.alert_template?.tags || []).join(", "));

  const toggleEntity = (e) => setForm(f => ({ ...f, entities: f.entities.includes(e) ? f.entities.filter(x => x !== e) : [...f.entities, e] }));

  const autoKey = () => {
    const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
    let key = "";
    for (let i = 0; i < 9; i++) key += chars[Math.floor(Math.random() * chars.length)];
    setForm(f => ({ ...f, key }));
  };

  const FIELD_TYPES = ["string", "number", "boolean", "array", "object", "date", "enum"];
  const PRIORITIES = ["critical", "high", "medium", "low", "info"];

  const addSchemaField = () => setForm(f => ({
    ...f,
    schema_fields: [...f.schema_fields, { name: "", type: "string", required: false, description: "", enum_values: "" }],
  }));

  const updateSchemaField = (idx, updates) => setForm(f => ({
    ...f,
    schema_fields: f.schema_fields.map((field, i) => i === idx ? { ...field, ...updates } : field),
  }));

  const removeSchemaField = (idx) => setForm(f => ({
    ...f,
    schema_fields: f.schema_fields.filter((_, i) => i !== idx),
  }));

  const updateAlert = (updates) => setForm(f => ({
    ...f,
    alert_template: { ...f.alert_template, ...updates },
  }));

  const s = {
    input: { width: "100%", padding: "8px 12px", borderRadius: 6, border: "1px solid #334155", background: "#0f172a", color: "#e2e8f0", fontSize: 13 },
    label: { display: "block", fontSize: 12, fontWeight: 600, color: "#94a3b8", marginBottom: 4 },
  };

  const tabStyle = (t) => ({
    padding: "8px 20px", borderRadius: "6px 6px 0 0", border: "1px solid #1e293b", borderBottom: tab === t ? "1px solid #111827" : "1px solid #1e293b",
    background: tab === t ? "#111827" : "transparent", color: tab === t ? "#f1f5f9" : "#64748b",
    cursor: "pointer", fontSize: 13, fontWeight: 600, marginBottom: -1, position: "relative", zIndex: tab === t ? 1 : 0,
  });

  // Preview alert template
  const previewAlert = () => {
    const t = form.alert_template || {};
    const sample = { entity_name: "Acme Corp", event_type: form.name || "Event Type", severity: "High", date: new Date().toISOString().slice(0, 10) };
    const render = (str) => (str || "").replace(/\{\{(\w+)\}\}/g, (_, k) => sample[k] || `{{${k}}}`);
    return { title: render(t.title), body: render(t.body) };
  };

  return (
    <div style={{ background: "#111827", borderRadius: 12, border: "1px solid #1e293b", padding: 0, width: "100%", maxWidth: 720, maxHeight: "90vh", display: "flex", flexDirection: "column" }}>
      <div style={{ padding: "20px 28px 0", borderBottom: "1px solid #1e293b" }}>
        <h3 style={{ fontSize: 18, fontWeight: 700, marginBottom: 16 }}>{event ? "Edit Event Type" : "New Event Type"}</h3>
        <div style={{ display: "flex", gap: 0 }}>
          {[["edit", "Edit"], ["schema", "Schema"], ["alert", "Alert"]].map(([t, label]) => (
            <button key={t} onClick={() => setTab(t)} style={tabStyle(t)}>{label}</button>
          ))}
        </div>
      </div>

      <div style={{ padding: "20px 28px", overflowY: "auto", flex: 1 }}>
        {/* ── EDIT TAB ──────────────────────────── */}
        {tab === "edit" && (
          <div>
            <div style={{ marginBottom: 14 }}>
              <label style={s.label}>Event Name *</label>
              <input style={s.input} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="e.g., Sanctions Violations" />
            </div>
            <div style={{ marginBottom: 14, display: "flex", gap: 8 }}>
              <div style={{ flex: 1 }}>
                <label style={s.label}>Event Key</label>
                <input style={s.input} value={form.key} onChange={e => setForm({ ...form, key: e.target.value })} placeholder="Auto-generated" />
              </div>
              <button onClick={autoKey} style={{ alignSelf: "flex-end", padding: "8px 12px", borderRadius: 6, border: "1px solid #334155", background: "#1e293b", color: "#94a3b8", cursor: "pointer", fontSize: 12, whiteSpace: "nowrap" }}>Auto-gen</button>
            </div>
            <div style={{ marginBottom: 14 }}>
              <label style={s.label}>Definition *</label>
              <textarea style={{ ...s.input, minHeight: 80, resize: "vertical" }} value={form.definition} onChange={e => setForm({ ...form, definition: e.target.value })} placeholder="Measures..." />
            </div>
            <div style={{ marginBottom: 14 }}>
              <label style={s.label}>Sources</label>
              <input style={s.input} value={form.sources} onChange={e => setForm({ ...form, sources: e.target.value })} placeholder="URLs or source names, comma-separated" />
            </div>
            <div style={{ marginBottom: 14 }}>
              <label style={s.label}>Event Category</label>
              <div style={{ display: "flex", gap: 8 }}>
                <select style={{ ...s.input, flex: 1 }} value={form.category} onChange={e => setForm({ ...form, category: e.target.value })}>
                  {categories.map(c => <option key={c} value={c}>{c}</option>)}
                  {newCat && <option value={newCat}>{newCat} (new)</option>}
                </select>
                <input style={{ ...s.input, width: 140 }} value={newCat} onChange={e => { setNewCat(e.target.value); setForm({ ...form, category: e.target.value }); }} placeholder="New category" />
              </div>
            </div>
            <div>
              <label style={s.label}>Entity Types *</label>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 4 }}>
                {ENTITIES.map(e => (
                  <button key={e} onClick={() => toggleEntity(e)} style={{ padding: "6px 14px", borderRadius: 6, border: `1px solid ${form.entities.includes(e) ? "#2563eb" : "#334155"}`, background: form.entities.includes(e) ? "#1e3a5f" : "transparent", color: form.entities.includes(e) ? "#60a5fa" : "#64748b", cursor: "pointer", fontSize: 12, fontWeight: 600 }}>{e}</button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* ── SCHEMA TAB ────────────────────────── */}
        {tab === "schema" && (
          <div>
            {/* Base Fields */}
            <div style={{ marginBottom: 20 }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: "#94a3b8", marginBottom: 10 }}>Base Fields <span style={{ fontWeight: 400, color: "#475569" }}>(included in all event types)</span></div>
              <div style={{ borderRadius: 8, border: "1px solid #1e293b", overflow: "hidden" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                  <thead>
                    <tr style={{ background: "#0a0f1a" }}>
                      <th style={{ padding: "6px 12px", textAlign: "left", color: "#64748b", fontWeight: 600 }}>Field</th>
                      <th style={{ padding: "6px 12px", textAlign: "left", color: "#64748b", fontWeight: 600 }}>Type</th>
                      <th style={{ padding: "6px 12px", textAlign: "center", color: "#64748b", fontWeight: 600 }}>Required</th>
                      <th style={{ padding: "6px 12px", textAlign: "left", color: "#64748b", fontWeight: 600 }}>Description</th>
                    </tr>
                  </thead>
                  <tbody>
                    {BASE_SCHEMA_FIELDS.map((f, i) => (
                      <tr key={f.name} style={{ borderTop: "1px solid #1e293b", background: i % 2 ? "#0d1324" : "transparent" }}>
                        <td style={{ padding: "5px 12px", fontFamily: "'JetBrains Mono', monospace", fontSize: 11, color: "#e2e8f0" }}>{f.name}</td>
                        <td style={{ padding: "5px 12px", color: "#64748b" }}>{f.type}</td>
                        <td style={{ padding: "5px 12px", textAlign: "center" }}>{f.required ? <span style={{ color: "#22c55e", fontWeight: 700 }}>{"\u2713"}</span> : <span style={{ color: "#334155" }}>&mdash;</span>}</td>
                        <td style={{ padding: "5px 12px", color: "#475569", fontSize: 11 }}>{f.description}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Custom Fields */}
            <div style={{ marginBottom: 20 }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: "#94a3b8", marginBottom: 10 }}>Custom Fields <span style={{ fontWeight: 400, color: "#475569" }}>(specific to this event type)</span></div>
              {form.schema_fields.map((field, idx) => (
                <div key={idx} style={{ padding: 14, background: "#0a0f1a", borderRadius: 8, border: "1px solid #1e293b", marginBottom: 10 }}>
                  <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
                    <div style={{ flex: 1 }}>
                      <label style={{ ...s.label, fontSize: 10 }}>Field Name</label>
                      <input style={s.input} value={field.name} onChange={e => updateSchemaField(idx, { name: e.target.value })} placeholder="field_name" />
                    </div>
                    <div style={{ width: 130 }}>
                      <label style={{ ...s.label, fontSize: 10 }}>Type</label>
                      <select style={s.input} value={field.type} onChange={e => updateSchemaField(idx, { type: e.target.value })}>
                        {FIELD_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                      </select>
                    </div>
                    <div style={{ width: 80, display: "flex", flexDirection: "column", alignItems: "center" }}>
                      <label style={{ ...s.label, fontSize: 10 }}>Required</label>
                      <div onClick={() => updateSchemaField(idx, { required: !field.required })} style={{ width: 20, height: 20, borderRadius: 4, border: `2px solid ${field.required ? "#2563eb" : "#334155"}`, background: field.required ? "#2563eb" : "transparent", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", marginTop: 6 }}>
                        {field.required && <span style={{ color: "#fff", fontSize: 12, fontWeight: 700 }}>{"\u2713"}</span>}
                      </div>
                    </div>
                    <button onClick={() => removeSchemaField(idx)} style={{ alignSelf: "flex-start", marginTop: 20, padding: "6px 10px", borderRadius: 4, border: "1px solid #7f1d1d", background: "transparent", color: "#ef4444", cursor: "pointer", fontSize: 11 }}>Del</button>
                  </div>
                  <div style={{ marginBottom: field.type === "enum" ? 8 : 0 }}>
                    <label style={{ ...s.label, fontSize: 10 }}>Description</label>
                    <input style={s.input} value={field.description} onChange={e => updateSchemaField(idx, { description: e.target.value })} placeholder="What this field represents" />
                  </div>
                  {field.type === "enum" && (
                    <div style={{ marginTop: 8 }}>
                      <label style={{ ...s.label, fontSize: 10 }}>Enum Values (comma-separated)</label>
                      <input style={s.input} value={field.enum_values || ""} onChange={e => updateSchemaField(idx, { enum_values: e.target.value })} placeholder="low, medium, high, critical" />
                    </div>
                  )}
                </div>
              ))}
              <button onClick={addSchemaField} style={{ padding: "8px 16px", borderRadius: 6, border: "1px dashed #334155", background: "transparent", color: "#64748b", cursor: "pointer", fontSize: 12, fontWeight: 600, width: "100%" }}>+ Add Custom Field</button>
            </div>

            {/* JSON Preview */}
            <div>
              <div style={{ fontSize: 13, fontWeight: 600, color: "#94a3b8", marginBottom: 10 }}>Sample Event Payload Preview</div>
              <pre style={{ padding: 16, background: "#0a0f1a", borderRadius: 8, border: "1px solid #1e293b", color: "#94a3b8", fontSize: 11, fontFamily: "'JetBrains Mono', monospace", overflowX: "auto", lineHeight: 1.5, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
                {JSON.stringify(buildSamplePayload(form.name, form.schema_fields, form.category), null, 2)}
              </pre>
            </div>
          </div>
        )}

        {/* ── ALERT TAB ─────────────────────────── */}
        {tab === "alert" && (
          <div>
            <p style={{ fontSize: 12, color: "#64748b", marginBottom: 16 }}>Define the alert template for this event type. Use {'{{placeholders}}'} for dynamic values.</p>
            <div style={{ marginBottom: 14 }}>
              <label style={s.label}>Title Pattern</label>
              <input style={s.input} value={form.alert_template?.title || ""} onChange={e => updateAlert({ title: e.target.value })} placeholder="{{entity_name}} — {{event_type}} detected" />
              <div style={{ fontSize: 10, color: "#475569", marginTop: 3 }}>Available: {'{{entity_name}}, {{event_type}}, {{severity}}, {{date}}'}</div>
            </div>
            <div style={{ marginBottom: 14 }}>
              <label style={s.label}>Body Template</label>
              <textarea style={{ ...s.input, minHeight: 100, resize: "vertical" }} value={form.alert_template?.body || ""} onChange={e => updateAlert({ body: e.target.value })} placeholder="A {{severity}} {{event_type}} event has been detected for {{entity_name}} on {{date}}..." />
            </div>
            <div style={{ marginBottom: 14 }}>
              <label style={s.label}>Priority</label>
              <select style={s.input} value={form.alert_template?.priority || "medium"} onChange={e => updateAlert({ priority: e.target.value })}>
                {PRIORITIES.map(p => <option key={p} value={p}>{p.charAt(0).toUpperCase() + p.slice(1)}</option>)}
              </select>
            </div>
            <div style={{ marginBottom: 14 }}>
              <label style={s.label}>Tags</label>
              <input style={s.input} value={tagInput} onChange={e => { setTagInput(e.target.value); updateAlert({ tags: e.target.value.split(",").map(t => t.trim()).filter(Boolean) }); }} placeholder="compliance, sanctions, high-risk" />
              {(form.alert_template?.tags || []).length > 0 && (
                <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginTop: 6 }}>
                  {form.alert_template.tags.map((t, i) => <span key={i} style={{ padding: "2px 8px", borderRadius: 4, fontSize: 11, background: "#1e293b", color: "#94a3b8", border: "1px solid #334155" }}>{t}</span>)}
                </div>
              )}
            </div>
            {(form.alert_template?.title || form.alert_template?.body) && (
              <div style={{ padding: 14, background: "#0a0f1a", borderRadius: 8, border: "1px solid #1e293b" }}>
                <div style={{ fontSize: 11, fontWeight: 600, color: "#64748b", marginBottom: 8 }}>Preview</div>
                <div style={{ fontSize: 13, fontWeight: 600, color: "#f1f5f9", marginBottom: 4 }}>{previewAlert().title || "(no title)"}</div>
                <div style={{ fontSize: 12, color: "#94a3b8", whiteSpace: "pre-wrap" }}>{previewAlert().body || "(no body)"}</div>
              </div>
            )}
          </div>
        )}
      </div>

      <div style={{ padding: "16px 28px", borderTop: "1px solid #1e293b", display: "flex", gap: 10, justifyContent: "flex-end" }}>
        <button onClick={onCancel} style={{ padding: "10px 20px", borderRadius: 6, border: "1px solid #334155", background: "transparent", color: "#94a3b8", cursor: "pointer", fontSize: 13 }}>Cancel</button>
        <button onClick={() => { if (form.name && form.definition && form.entities.length) onSave(form); }} disabled={!form.name || !form.definition || !form.entities.length} style={{ padding: "10px 20px", borderRadius: 6, border: "none", background: !form.name || !form.definition || !form.entities.length ? "#334155" : "#2563eb", color: "#fff", cursor: !form.name || !form.definition || !form.entities.length ? "not-allowed" : "pointer", fontSize: 13, fontWeight: 600 }}>
          {event ? "Save Changes" : "Create Event Type"}
        </button>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────
// CSV UPLOAD MODAL
// ─────────────────────────────────────────────────────────
function CsvUploadModal({ loading, error, results, setResults, onUpload, onImport, onClose, progress }) {
  const fileRef = useRef(null);

  const simColor = { high: "#ef4444", medium: "#eab308", none: "#22c55e" };
  const simBg = { high: "#450a0a", medium: "#422006", none: "#052e16" };

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.85)", zIndex: 120, display: "flex", alignItems: "flex-start", justifyContent: "center", padding: "40px 24px", overflowY: "auto" }}>
      <div style={{ background: "#0d1324", borderRadius: 12, border: "1px solid #1e293b", width: "100%", maxWidth: 960, padding: 0 }}>
        <div style={{ padding: "20px 28px", borderBottom: "1px solid #1e293b", display: "flex", alignItems: "center", gap: 16 }}>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 17, fontWeight: 700, color: "#f1f5f9" }}>CSV Upload &amp; Analysis</div>
            <div style={{ fontSize: 12, color: "#94a3b8" }}>Upload event types from CSV. AI will compare against existing catalog before import.</div>
          </div>
          <button onClick={onClose} style={{ background: "none", border: "1px solid #334155", borderRadius: 6, color: "#94a3b8", cursor: "pointer", padding: "6px 14px", fontSize: 13 }}>Close</button>
        </div>

        <div style={{ padding: "20px 28px 28px" }}>
          {!results && (
            <div>
              <p style={{ fontSize: 13, color: "#94a3b8", marginBottom: 12 }}>
                CSV should have columns: <strong>Event Type</strong> (or Name), <strong>Event Definition</strong> (or Definition), <strong>Entity Types</strong> (or Entities, comma-separated), and optionally <strong>Event Category</strong> and <strong>Sources</strong>.
              </p>
              {loading && progress ? (
                <div style={{ padding: 40, textAlign: "center", background: "#111827", borderRadius: 8, border: "1px solid #1e293b" }}>
                  <div style={{ width: 48, height: 48, borderRadius: 24, border: "3px solid #1e293b", borderTopColor: "#2563eb", margin: "0 auto 20px", animation: "spin 1s linear infinite" }} />
                  <div style={{ fontSize: 15, fontWeight: 600, color: "#f1f5f9", marginBottom: 8 }}>AI Analysis Running</div>
                  <div style={{ fontSize: 13, color: "#94a3b8", marginBottom: 16 }}>{progress.message}</div>
                  {progress.totalBatches > 0 && (
                    <div>
                      <div style={{ background: "#1e293b", borderRadius: 6, height: 8, overflow: "hidden", marginBottom: 8, maxWidth: 320, margin: "0 auto 8px" }}>
                        <div style={{ background: "linear-gradient(90deg, #2563eb, #3b82f6)", height: "100%", borderRadius: 6, width: `${progress.percent}%`, transition: "width 0.4s ease" }} />
                      </div>
                      <div style={{ fontSize: 11, color: "#64748b" }}>Batch {progress.batch} of {progress.totalBatches} &bull; {progress.percent}% complete</div>
                    </div>
                  )}
                </div>
              ) : (
                <div style={{ border: "2px dashed #334155", borderRadius: 8, padding: 40, textAlign: "center", cursor: loading ? "default" : "pointer", background: "#111827" }}
                  onClick={() => !loading && fileRef.current?.click()}
                  onDragOver={e => e.preventDefault()}
                  onDrop={e => { e.preventDefault(); if (!loading) { const f = e.dataTransfer.files[0]; if (f) onUpload(f); } }}
                >
                  <input ref={fileRef} type="file" accept=".csv" hidden onChange={e => { if (e.target.files[0]) onUpload(e.target.files[0]); }} />
                  {loading ? (
                    <div>
                      <div style={{ width: 40, height: 40, borderRadius: 20, border: "3px solid #1e293b", borderTopColor: "#2563eb", margin: "0 auto 12px", animation: "spin 1s linear infinite" }} />
                      <div style={{ fontSize: 14, color: "#94a3b8" }}>Parsing CSV...</div>
                    </div>
                  ) : (
                    <div>
                      <div style={{ fontSize: 32, marginBottom: 8 }}>&#128196;</div>
                      <div style={{ fontSize: 14, color: "#e2e8f0", fontWeight: 600 }}>Drop CSV here or click to browse</div>
                      <div style={{ fontSize: 12, color: "#64748b", marginTop: 4 }}>Max 5MB</div>
                    </div>
                  )}
                </div>
              )}
              {error && <div style={{ marginTop: 12, padding: "10px 16px", background: "#450a0a", border: "1px solid #ef4444", borderRadius: 6, color: "#fca5a5", fontSize: 13 }}>{error}</div>}
            </div>
          )}

          {results && (
            <div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
                <div style={{ fontSize: 14, fontWeight: 600, color: "#f1f5f9" }}>
                  {results.length} event types found &bull; {results.filter(r => r.action === "add").length} to add &bull; {results.filter(r => r.action === "merge").length} to merge &bull; {results.filter(r => r.action === "skip").length} to skip
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <button onClick={() => { setResults(null); }} style={{ padding: "8px 16px", borderRadius: 6, border: "1px solid #334155", background: "transparent", color: "#94a3b8", cursor: "pointer", fontSize: 13 }}>Re-upload</button>
                  <button onClick={onImport} disabled={loading} style={{ padding: "8px 18px", borderRadius: 6, border: "none", background: "#2563eb", color: "#fff", cursor: "pointer", fontSize: 13, fontWeight: 600, opacity: loading ? 0.6 : 1 }}>{loading ? "Importing..." : "Execute Import"}</button>
                </div>
              </div>

              <div style={{ maxHeight: "calc(100vh - 300px)", overflowY: "auto", display: "flex", flexDirection: "column", gap: 8 }}>
                {results.map((r, i) => (
                  <CsvResultCard key={i} row={r} simColor={simColor} simBg={simBg}
                    onAction={(action) => setResults(prev => prev.map((x, j) => j === i ? {
                      ...x,
                      action,
                      mergePreview: action === "merge" && x.matchedEvent && !x.mergePreview ? {
                        name: x.matchedEvent.name,
                        key: x.matchedEvent.key,
                        definition: x.matchedEvent.definition,
                        entities: [...new Set([...x.matchedEvent.entities, ...(x.entities || [])])].sort(),
                      } : x.mergePreview,
                    } : x))}
                    onUpdatePreview={(preview) => setResults(prev => prev.map((x, j) => j === i ? { ...x, mergePreview: preview } : x))}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────
// MERGE REVIEW MODAL
// ─────────────────────────────────────────────────────────
function MergeReviewModal({ proposals, setProposals, onExecute, onClose, cached, filteredEntities }) {
  const confColor = { high: "#22c55e", medium: "#eab308", low: "#94a3b8" };
  const confBg = { high: "#052e16", medium: "#422006", low: "#1e293b" };

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.85)", zIndex: 120, display: "flex", alignItems: "flex-start", justifyContent: "center", padding: "40px 24px", overflowY: "auto" }}>
      <div style={{ background: "#0d1324", borderRadius: 12, border: "1px solid #1e293b", width: "100%", maxWidth: 960, padding: 0 }}>
        <div style={{ padding: "20px 28px", borderBottom: "1px solid #1e293b", display: "flex", alignItems: "center", gap: 16 }}>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 17, fontWeight: 700, color: "#f1f5f9" }}>
              AI Merge Proposals
              {cached && <span style={{ marginLeft: 10, padding: "2px 8px", borderRadius: 4, fontSize: 10, fontWeight: 600, background: "#1e3a5f", color: "#60a5fa" }}>CACHED</span>}
            </div>
            <div style={{ fontSize: 12, color: "#94a3b8", marginBottom: filteredEntities?.length ? 6 : 0 }}>
              {proposals.length} potential merges &bull; {proposals.filter(p => p.accepted).length} selected{cached && " \u2022 No changes since last review"}
            </div>
            {filteredEntities?.length > 0 && (
              <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                <span style={{ fontSize: 10, color: "#64748b", alignSelf: "center" }}>Scope:</span>
                {filteredEntities.map(e => <span key={e} style={{ padding: "1px 7px", borderRadius: 3, fontSize: 10, fontWeight: 600, background: ENTITY_COLORS[e] || "#1e293b", color: "#e2e8f0" }}>{e}</span>)}
              </div>
            )}
          </div>
          <button onClick={onClose} style={{ background: "none", border: "1px solid #334155", borderRadius: 6, color: "#94a3b8", cursor: "pointer", padding: "6px 14px", fontSize: 13 }}>Cancel</button>
          <button onClick={onExecute} disabled={!proposals.some(p => p.accepted)} style={{ background: proposals.some(p => p.accepted) ? "#c2410c" : "#334155", border: "none", borderRadius: 6, color: "#fff", cursor: proposals.some(p => p.accepted) ? "pointer" : "not-allowed", padding: "6px 18px", fontSize: 13, fontWeight: 600 }}>
            Execute {proposals.filter(p => p.accepted).length} Merges
          </button>
        </div>

        <div style={{ padding: "16px 28px 28px", display: "flex", flexDirection: "column", gap: 16, maxHeight: "calc(100vh - 200px)", overflowY: "auto" }}>
          {proposals.length === 0 && (
            <div style={{ padding: 40, textAlign: "center", color: "#64748b" }}>
              <div style={{ fontSize: 15, fontWeight: 600, color: "#22c55e" }}>No duplicates found</div>
              <div style={{ fontSize: 13, marginTop: 4 }}>Your event type catalog looks clean.</div>
            </div>
          )}
          {proposals.map((proposal, pi) => (
            <MergeCard key={pi} proposal={proposal} confColor={confColor} confBg={confBg}
              onToggle={() => setProposals(prev => prev.map((p, i) => i === pi ? { ...p, accepted: !p.accepted } : p))}
              onUpdate={(u) => setProposals(prev => prev.map((p, i) => i === pi ? { ...p, ...u } : p))}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────
// CSV RESULT CARD
// ─────────────────────────────────────────────────────────
// ─────────────────────────────────────────────────────────
// MANUAL MERGE MODAL
// ─────────────────────────────────────────────────────────
// ─────────────────────────────────────────────────────────
// BULK EDIT MODAL
// ─────────────────────────────────────────────────────────
// ─────────────────────────────────────────────────────────
// EXPORT MODAL
// ─────────────────────────────────────────────────────────
function ExportModal({ stats, events, onExport, onClose }) {
  const [selectedEntities, setSelectedEntities] = useState([...ENTITIES]);
  const [format, setFormat] = useState("csv");

  const allSelected = selectedEntities.length === ENTITIES.length;
  const count = events.filter(ev => selectedEntities.length === 0 || ev.entities.some(e => selectedEntities.includes(e))).length;

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.85)", zIndex: 130, display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }} onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div style={{ background: "#111827", borderRadius: 12, border: "1px solid #1e293b", padding: 28, width: "100%", maxWidth: 520 }}>
        <h3 style={{ fontSize: 18, fontWeight: 700, marginBottom: 4, color: "#f1f5f9" }}>Export Event Types</h3>
        <p style={{ fontSize: 13, color: "#94a3b8", marginBottom: 20 }}>Select entity types and format to export.</p>

        <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
          <button onClick={() => setSelectedEntities([...ENTITIES])} style={{ padding: "4px 12px", borderRadius: 5, border: "1px solid #334155", background: allSelected ? "#1e3a5f" : "transparent", color: allSelected ? "#60a5fa" : "#64748b", cursor: "pointer", fontSize: 12, fontWeight: 600 }}>Select All</button>
          <button onClick={() => setSelectedEntities([])} style={{ padding: "4px 12px", borderRadius: 5, border: "1px solid #334155", background: selectedEntities.length === 0 ? "#1e3a5f" : "transparent", color: selectedEntities.length === 0 ? "#60a5fa" : "#64748b", cursor: "pointer", fontSize: 12, fontWeight: 600 }}>Deselect All</button>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 20 }}>
          {ENTITIES.map(e => {
            const stat = stats.find(s => s.entity === e);
            const selected = selectedEntities.includes(e);
            return (
              <button key={e} onClick={() => setSelectedEntities(prev => prev.includes(e) ? prev.filter(x => x !== e) : [...prev, e])} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 14px", borderRadius: 8, border: `1px solid ${selected ? "#16a34a" : "#1e293b"}`, background: selected ? "#052e16" : "#0d1324", cursor: "pointer" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <div style={{ width: 18, height: 18, borderRadius: 4, border: `2px solid ${selected ? "#16a34a" : "#334155"}`, background: selected ? "#16a34a" : "transparent", display: "flex", alignItems: "center", justifyContent: "center" }}>
                    {selected && <span style={{ color: "#fff", fontSize: 12, fontWeight: 700 }}>{"\u2713"}</span>}
                  </div>
                  <span style={{ fontSize: 13, fontWeight: 600, color: selected ? "#e2e8f0" : "#64748b" }}>{e}</span>
                </div>
                <span style={{ fontSize: 11, color: "#64748b" }}>{stat?.count || 0}</span>
              </button>
            );
          })}
        </div>

        <div style={{ marginBottom: 20 }}>
          <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#94a3b8", marginBottom: 8 }}>Export Format</label>
          <div style={{ display: "flex", gap: 8 }}>
            {[["csv", "CSV"], ["json", "JSON"]].map(([f, label]) => (
              <button key={f} onClick={() => setFormat(f)} style={{ flex: 1, padding: "10px", borderRadius: 8, border: `1px solid ${format === f ? "#2563eb" : "#1e293b"}`, background: format === f ? "#1e3a5f" : "#0d1324", color: format === f ? "#e2e8f0" : "#64748b", cursor: "pointer", fontSize: 13, fontWeight: 600, textAlign: "center" }}>
                {label}
                <div style={{ fontSize: 10, fontWeight: 400, marginTop: 2, color: "#475569" }}>{f === "csv" ? "Spreadsheet-friendly" : "Includes schema & alerts"}</div>
              </button>
            ))}
          </div>
        </div>

        <div style={{ padding: "12px 16px", background: "#0a0f1a", borderRadius: 8, border: "1px solid #1e293b", marginBottom: 20, textAlign: "center" }}>
          <span style={{ fontSize: 14, fontWeight: 600, color: "#e2e8f0" }}>{count}</span>
          <span style={{ fontSize: 13, color: "#94a3b8" }}> event types will be exported as </span>
          <span style={{ fontSize: 14, fontWeight: 600, color: "#e2e8f0" }}>.{format}</span>
        </div>

        <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
          <button onClick={onClose} style={{ padding: "10px 20px", borderRadius: 6, border: "1px solid #334155", background: "transparent", color: "#94a3b8", cursor: "pointer", fontSize: 13 }}>Cancel</button>
          <button onClick={() => onExport(format, selectedEntities)} disabled={count === 0} style={{ padding: "10px 20px", borderRadius: 6, border: "none", background: count === 0 ? "#334155" : "#16a34a", color: "#fff", cursor: count === 0 ? "not-allowed" : "pointer", fontSize: 13, fontWeight: 600 }}>
            Export {count} Event Types
          </button>
        </div>
      </div>
    </div>
  );
}

function BulkEditModal({ events: selectedEvents, categories, onApply, onClose }) {
  const [tab, setTab] = useState("edit");
  const [category, setCategory] = useState("");
  const [setCategory_, setSetCategory] = useState(false);
  const [addEntities, setAddEntities] = useState([]);
  const [removeEntities, setRemoveEntities] = useState([]);
  const [sources, setSources] = useState("");
  const [setSources_, setSetSources] = useState(false);
  // Schema
  const [setSchema_, setSetSchema] = useState(false);
  const [schemaFields, setSchemaFields] = useState([]);
  // Alert
  const [setAlert_, setSetAlert] = useState(false);
  const [alertTemplate, setAlertTemplate] = useState({ title: "", body: "", priority: "medium", tags: [] });
  const [alertTagInput, setAlertTagInput] = useState("");

  const FIELD_TYPES = ["string", "number", "boolean", "array", "object", "date", "enum"];
  const PRIORITIES = ["critical", "high", "medium", "low", "info"];

  const s = { input: { width: "100%", padding: "8px 12px", borderRadius: 6, border: "1px solid #334155", background: "#0f172a", color: "#e2e8f0", fontSize: 13 } };

  const hasChanges = setCategory_ || addEntities.length > 0 || removeEntities.length > 0 || setSources_ || setSchema_ || setAlert_;

  const tabStyle = (t) => ({
    padding: "7px 16px", borderRadius: "6px 6px 0 0", border: "1px solid #1e293b", borderBottom: tab === t ? "1px solid #111827" : "1px solid #1e293b",
    background: tab === t ? "#111827" : "transparent", color: tab === t ? "#f1f5f9" : "#64748b",
    cursor: "pointer", fontSize: 12, fontWeight: 600, marginBottom: -1, position: "relative", zIndex: tab === t ? 1 : 0,
  });

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.85)", zIndex: 130, display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }} onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div style={{ background: "#111827", borderRadius: 12, border: "1px solid #1e293b", padding: 0, width: "100%", maxWidth: 660, maxHeight: "90vh", display: "flex", flexDirection: "column" }}>
        <div style={{ padding: "20px 28px 0", borderBottom: "1px solid #1e293b" }}>
          <div style={{ fontSize: 17, fontWeight: 700, color: "#f1f5f9" }}>Bulk Edit</div>
          <div style={{ fontSize: 12, color: "#94a3b8", marginBottom: 14 }}>Apply changes to {selectedEvents.length} selected event type{selectedEvents.length !== 1 ? "s" : ""}. Only enabled sections will be updated.</div>
          <div style={{ display: "flex", gap: 0 }}>
            {[["edit", "Edit"], ["schema", "Schema"], ["alert", "Alert"]].map(([t, label]) => (
              <button key={t} onClick={() => setTab(t)} style={tabStyle(t)}>{label}</button>
            ))}
          </div>
        </div>

        <div style={{ padding: "20px 28px", overflowY: "auto", flex: 1 }}>
          {/* ── EDIT TAB ──────────────────────── */}
          {tab === "edit" && (
            <div>
              {/* Set Category */}
              <div style={{ marginBottom: 16, padding: 14, background: "#0a0f1a", borderRadius: 8, border: `1px solid ${setCategory_ ? "#2563eb" : "#1e293b"}` }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: setCategory_ ? 10 : 0 }}>
                  <div onClick={() => setSetCategory(!setCategory_)} style={{ width: 18, height: 18, borderRadius: 4, border: `2px solid ${setCategory_ ? "#2563eb" : "#334155"}`, background: setCategory_ ? "#2563eb" : "transparent", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}>
                    {setCategory_ && <span style={{ color: "#fff", fontSize: 11, fontWeight: 700 }}>{"\u2713"}</span>}
                  </div>
                  <span style={{ fontSize: 13, fontWeight: 600, color: setCategory_ ? "#e2e8f0" : "#64748b" }}>Set Event Category</span>
                </div>
                {setCategory_ && (
                  <select style={s.input} value={category} onChange={e => setCategory(e.target.value)}>
                    <option value="">Select category...</option>
                    {categories.map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                )}
              </div>

              {/* Add Entities */}
              <div style={{ marginBottom: 16, padding: 14, background: "#0a0f1a", borderRadius: 8, border: `1px solid ${addEntities.length ? "#16a34a" : "#1e293b"}` }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: addEntities.length ? "#e2e8f0" : "#64748b", marginBottom: 8 }}>Add Entity Types</div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {ENTITIES.map(e => (
                    <button key={e} onClick={() => setAddEntities(prev => prev.includes(e) ? prev.filter(x => x !== e) : [...prev, e])}
                      style={{ padding: "5px 12px", borderRadius: 6, border: `1px solid ${addEntities.includes(e) ? "#16a34a" : "#334155"}`, background: addEntities.includes(e) ? "#052e16" : "transparent", color: addEntities.includes(e) ? "#22c55e" : "#64748b", cursor: "pointer", fontSize: 12, fontWeight: 600 }}>
                      + {e}
                    </button>
                  ))}
                </div>
              </div>

              {/* Remove Entities */}
              <div style={{ marginBottom: 16, padding: 14, background: "#0a0f1a", borderRadius: 8, border: `1px solid ${removeEntities.length ? "#ef4444" : "#1e293b"}` }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: removeEntities.length ? "#e2e8f0" : "#64748b", marginBottom: 8 }}>Remove Entity Types</div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {ENTITIES.map(e => (
                    <button key={e} onClick={() => setRemoveEntities(prev => prev.includes(e) ? prev.filter(x => x !== e) : [...prev, e])}
                      style={{ padding: "5px 12px", borderRadius: 6, border: `1px solid ${removeEntities.includes(e) ? "#ef4444" : "#334155"}`, background: removeEntities.includes(e) ? "#450a0a" : "transparent", color: removeEntities.includes(e) ? "#ef4444" : "#64748b", cursor: "pointer", fontSize: 12, fontWeight: 600 }}>
                      - {e}
                    </button>
                  ))}
                </div>
              </div>

              {/* Set Sources */}
              <div style={{ padding: 14, background: "#0a0f1a", borderRadius: 8, border: `1px solid ${setSources_ ? "#2563eb" : "#1e293b"}` }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: setSources_ ? 10 : 0 }}>
                  <div onClick={() => setSetSources(!setSources_)} style={{ width: 18, height: 18, borderRadius: 4, border: `2px solid ${setSources_ ? "#2563eb" : "#334155"}`, background: setSources_ ? "#2563eb" : "transparent", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}>
                    {setSources_ && <span style={{ color: "#fff", fontSize: 11, fontWeight: 700 }}>{"\u2713"}</span>}
                  </div>
                  <span style={{ fontSize: 13, fontWeight: 600, color: setSources_ ? "#e2e8f0" : "#64748b" }}>Set Sources</span>
                </div>
                {setSources_ && (
                  <input style={s.input} value={sources} onChange={e => setSources(e.target.value)} placeholder="URLs or source names, comma-separated" />
                )}
              </div>
            </div>
          )}

          {/* ── SCHEMA TAB ────────────────────── */}
          {tab === "schema" && (
            <div>
              {/* Base fields reference */}
              <div style={{ marginBottom: 16 }}>
                <div style={{ fontSize: 12, fontWeight: 600, color: "#64748b", marginBottom: 8 }}>Base Fields (included in all event types)</div>
                <div style={{ borderRadius: 6, border: "1px solid #1e293b", overflow: "hidden" }}>
                  {BASE_SCHEMA_FIELDS.map((f, i) => (
                    <div key={f.name} style={{ display: "flex", gap: 12, padding: "4px 12px", background: i % 2 ? "#0d1324" : "#0a0f1a", fontSize: 11 }}>
                      <span style={{ fontFamily: "'JetBrains Mono', monospace", color: "#94a3b8", width: 150 }}>{f.name}</span>
                      <span style={{ color: "#475569", width: 60 }}>{f.type}</span>
                      <span style={{ color: f.required ? "#22c55e" : "#334155", width: 20 }}>{f.required ? "\u2713" : ""}</span>
                      <span style={{ color: "#475569", flex: 1 }}>{f.description}</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Enable custom fields */}
              <div style={{ padding: 14, background: "#0a0f1a", borderRadius: 8, border: `1px solid ${setSchema_ ? "#2563eb" : "#1e293b"}` }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: setSchema_ ? 12 : 0 }}>
                  <div onClick={() => setSetSchema(!setSchema_)} style={{ width: 18, height: 18, borderRadius: 4, border: `2px solid ${setSchema_ ? "#2563eb" : "#334155"}`, background: setSchema_ ? "#2563eb" : "transparent", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}>
                    {setSchema_ && <span style={{ color: "#fff", fontSize: 11, fontWeight: 700 }}>{"\u2713"}</span>}
                  </div>
                  <span style={{ fontSize: 13, fontWeight: 600, color: setSchema_ ? "#e2e8f0" : "#64748b" }}>Set Custom Fields</span>
                  <span style={{ fontSize: 11, color: "#475569" }}>(replaces custom schema on all selected)</span>
                </div>
                {setSchema_ && (
                  <div>
                    {schemaFields.map((field, idx) => (
                      <div key={idx} style={{ padding: 12, background: "#111827", borderRadius: 6, border: "1px solid #1e293b", marginBottom: 8 }}>
                        <div style={{ display: "flex", gap: 8, marginBottom: 6 }}>
                          <div style={{ flex: 1 }}>
                            <input style={s.input} value={field.name} onChange={e => { const f = [...schemaFields]; f[idx] = { ...f[idx], name: e.target.value }; setSchemaFields(f); }} placeholder="field_name" />
                          </div>
                          <select style={{ ...s.input, width: 120 }} value={field.type} onChange={e => { const f = [...schemaFields]; f[idx] = { ...f[idx], type: e.target.value }; setSchemaFields(f); }}>
                            {["string", "number", "boolean", "array", "object", "date", "enum", "geojson"].map(t => <option key={t} value={t}>{t}</option>)}
                          </select>
                          <div onClick={() => { const f = [...schemaFields]; f[idx] = { ...f[idx], required: !f[idx].required }; setSchemaFields(f); }} style={{ width: 18, height: 18, borderRadius: 4, border: `2px solid ${field.required ? "#2563eb" : "#334155"}`, background: field.required ? "#2563eb" : "transparent", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", alignSelf: "center" }}>
                            {field.required && <span style={{ color: "#fff", fontSize: 11, fontWeight: 700 }}>{"\u2713"}</span>}
                          </div>
                          <button onClick={() => setSchemaFields(f => f.filter((_, i) => i !== idx))} style={{ padding: "4px 8px", borderRadius: 4, border: "1px solid #7f1d1d", background: "transparent", color: "#ef4444", cursor: "pointer", fontSize: 11 }}>Del</button>
                        </div>
                        <input style={s.input} value={field.description || ""} onChange={e => { const f = [...schemaFields]; f[idx] = { ...f[idx], description: e.target.value }; setSchemaFields(f); }} placeholder="Description" />
                        {field.type === "enum" && (
                          <input style={{ ...s.input, marginTop: 6 }} value={field.enum_values || ""} onChange={e => { const f = [...schemaFields]; f[idx] = { ...f[idx], enum_values: e.target.value }; setSchemaFields(f); }} placeholder="Enum values (comma-separated)" />
                        )}
                      </div>
                    ))}
                    <button onClick={() => setSchemaFields(f => [...f, { name: "", type: "string", required: false, description: "" }])} style={{ padding: "8px 16px", borderRadius: 6, border: "1px dashed #334155", background: "transparent", color: "#64748b", cursor: "pointer", fontSize: 12, fontWeight: 600, width: "100%" }}>+ Add Custom Field</button>
                  </div>
                )}
              </div>

              {/* JSON Preview */}
              {setSchema_ && schemaFields.length > 0 && (
                <div style={{ marginTop: 16 }}>
                  <div style={{ fontSize: 12, fontWeight: 600, color: "#64748b", marginBottom: 8 }}>Sample Payload Preview</div>
                  <pre style={{ padding: 14, background: "#0a0f1a", borderRadius: 8, border: "1px solid #1e293b", color: "#94a3b8", fontSize: 11, fontFamily: "'JetBrains Mono', monospace", overflowX: "auto", lineHeight: 1.5, whiteSpace: "pre-wrap" }}>
                    {JSON.stringify(buildSamplePayload("Event Type", schemaFields), null, 2)}
                  </pre>
                </div>
              )}
            </div>
          )}

          {/* ── ALERT TAB ─────────────────────── */}
          {tab === "alert" && (
            <div>
              <div style={{ padding: 14, background: "#0a0f1a", borderRadius: 8, border: `1px solid ${setAlert_ ? "#2563eb" : "#1e293b"}` }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: setAlert_ ? 12 : 0 }}>
                  <div onClick={() => setSetAlert(!setAlert_)} style={{ width: 18, height: 18, borderRadius: 4, border: `2px solid ${setAlert_ ? "#2563eb" : "#334155"}`, background: setAlert_ ? "#2563eb" : "transparent", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}>
                    {setAlert_ && <span style={{ color: "#fff", fontSize: 11, fontWeight: 700 }}>{"\u2713"}</span>}
                  </div>
                  <span style={{ fontSize: 13, fontWeight: 600, color: setAlert_ ? "#e2e8f0" : "#64748b" }}>Set Alert Template</span>
                  <span style={{ fontSize: 11, color: "#475569" }}>(replaces existing alert on all selected)</span>
                </div>
                {setAlert_ && (
                  <div>
                    <div style={{ marginBottom: 12 }}>
                      <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "#64748b", marginBottom: 3 }}>Title Pattern</label>
                      <input style={s.input} value={alertTemplate.title} onChange={e => setAlertTemplate(p => ({ ...p, title: e.target.value }))} placeholder="{{entity_name}} — {{event_type}} detected" />
                    </div>
                    <div style={{ marginBottom: 12 }}>
                      <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "#64748b", marginBottom: 3 }}>Body Template</label>
                      <textarea style={{ ...s.input, minHeight: 80, resize: "vertical" }} value={alertTemplate.body} onChange={e => setAlertTemplate(p => ({ ...p, body: e.target.value }))} placeholder="A {{severity}} event has been detected..." />
                    </div>
                    <div style={{ marginBottom: 12 }}>
                      <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "#64748b", marginBottom: 3 }}>Priority</label>
                      <select style={s.input} value={alertTemplate.priority} onChange={e => setAlertTemplate(p => ({ ...p, priority: e.target.value }))}>
                        {PRIORITIES.map(p => <option key={p} value={p}>{p.charAt(0).toUpperCase() + p.slice(1)}</option>)}
                      </select>
                    </div>
                    <div>
                      <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "#64748b", marginBottom: 3 }}>Tags</label>
                      <input style={s.input} value={alertTagInput} onChange={e => { setAlertTagInput(e.target.value); setAlertTemplate(p => ({ ...p, tags: e.target.value.split(",").map(t => t.trim()).filter(Boolean) })); }} placeholder="compliance, sanctions, high-risk" />
                      {alertTemplate.tags?.length > 0 && (
                        <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginTop: 6 }}>
                          {alertTemplate.tags.map((t, i) => <span key={i} style={{ padding: "2px 8px", borderRadius: 4, fontSize: 11, background: "#1e293b", color: "#94a3b8", border: "1px solid #334155" }}>{t}</span>)}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        <div style={{ padding: "16px 28px", borderTop: "1px solid #1e293b", display: "flex", gap: 10, justifyContent: "flex-end" }}>
          <button onClick={onClose} style={{ padding: "10px 20px", borderRadius: 6, border: "1px solid #334155", background: "transparent", color: "#94a3b8", cursor: "pointer", fontSize: 13 }}>Cancel</button>
          <button onClick={() => onApply({
            category: setCategory_ ? category : undefined,
            addEntities,
            removeEntities,
            sources: setSources_ ? sources : undefined,
            schema_fields: setSchema_ ? schemaFields : undefined,
            alert_template: setAlert_ ? alertTemplate : undefined,
          })} disabled={!hasChanges} style={{ padding: "10px 20px", borderRadius: 6, border: "none", background: hasChanges ? "#2563eb" : "#334155", color: "#fff", cursor: hasChanges ? "pointer" : "not-allowed", fontSize: 13, fontWeight: 600 }}>
            Apply to {selectedEvents.length} Event Type{selectedEvents.length !== 1 ? "s" : ""}
          </button>
        </div>
      </div>
    </div>
  );
}

function ManualMergeModal({ events: selectedEvents, onExecute, onClose }) {
  const [keepId, setKeepId] = useState(selectedEvents[0]?.id);
  const [name, setName] = useState(selectedEvents[0]?.name || "");
  const [definition, setDefinition] = useState(selectedEvents[0]?.definition || "");
  const [entities, setEntities] = useState(() => [...new Set(selectedEvents.flatMap(e => e.entities))].sort());
  const [key, setKey] = useState(selectedEvents[0]?.key || "");

  const s = { input: { width: "100%", padding: "8px 12px", borderRadius: 6, border: "1px solid #334155", background: "#0f172a", color: "#e2e8f0", fontSize: 13 } };

  const handleSubmit = () => {
    const removeIds = selectedEvents.filter(e => e.id !== keepId).map(e => e.id);
    onExecute({
      keepId,
      removeIds,
      name,
      key,
      definition,
      entities,
      sources: selectedEvents.map(e => e.sources).filter(Boolean).join(", "),
    });
  };

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.85)", zIndex: 130, display: "flex", alignItems: "flex-start", justifyContent: "center", padding: "40px 24px", overflowY: "auto" }}>
      <div style={{ background: "#111827", borderRadius: 12, border: "1px solid #1e293b", padding: 0, width: "100%", maxWidth: 720 }}>
        <div style={{ padding: "20px 28px", borderBottom: "1px solid #1e293b" }}>
          <div style={{ fontSize: 17, fontWeight: 700, color: "#f1f5f9" }}>Manual Merge</div>
          <div style={{ fontSize: 12, color: "#94a3b8" }}>Merge {selectedEvents.length} event types into one. The others will be deleted.</div>
        </div>

        <div style={{ padding: "20px 28px" }}>
          {/* Select which event to keep as base */}
          <div style={{ marginBottom: 16 }}>
            <label style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#94a3b8", marginBottom: 8 }}>Keep which event as the base record?</label>
            {selectedEvents.map(ev => (
              <div key={ev.id} onClick={() => { setKeepId(ev.id); setKey(ev.key); }} style={{ padding: "10px 14px", borderRadius: 8, border: `1px solid ${keepId === ev.id ? "#2563eb" : "#1e293b"}`, background: keepId === ev.id ? "#1e3a5f" : "#0d1324", marginBottom: 6, cursor: "pointer", display: "flex", gap: 10, alignItems: "flex-start" }}>
                <div style={{ width: 18, height: 18, borderRadius: 9, border: `2px solid ${keepId === ev.id ? "#2563eb" : "#334155"}`, background: keepId === ev.id ? "#2563eb" : "transparent", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, marginTop: 2 }}>
                  {keepId === ev.id && <div style={{ width: 8, height: 8, borderRadius: 4, background: "#fff" }} />}
                </div>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 600, color: keepId === ev.id ? "#e2e8f0" : "#94a3b8" }}>{ev.name}</div>
                  <div style={{ fontSize: 11, color: "#64748b", marginTop: 2 }}>{ev.definition?.substring(0, 100)}{ev.definition?.length > 100 ? "..." : ""}</div>
                  <div style={{ display: "flex", gap: 3, marginTop: 4 }}>
                    {ev.entities.map(e => <span key={e} className="pill" style={{ background: ENTITY_COLORS[e] || "#1e293b", color: "#e2e8f0" }}>{e}</span>)}
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Merged result fields */}
          <div style={{ padding: 16, background: "#0a0f1a", borderRadius: 8, border: "1px solid #1e293b" }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: "#eab308", marginBottom: 12 }}>Merged Result</div>
            <div style={{ marginBottom: 12 }}>
              <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "#64748b", marginBottom: 3 }}>Event Name</label>
              <input style={s.input} value={name} onChange={e => setName(e.target.value)} />
            </div>
            <div style={{ marginBottom: 12 }}>
              <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "#64748b", marginBottom: 3 }}>Definition</label>
              <textarea style={{ ...s.input, minHeight: 80, resize: "vertical" }} value={definition} onChange={e => setDefinition(e.target.value)} />
            </div>
            <div style={{ marginBottom: 12 }}>
              <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "#64748b", marginBottom: 6 }}>Entity Mappings</label>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {ENTITIES.map(e => (
                  <button key={e} onClick={() => setEntities(prev => prev.includes(e) ? prev.filter(x => x !== e) : [...prev, e].sort())} style={{ padding: "5px 14px", borderRadius: 6, border: `1px solid ${entities.includes(e) ? "#c2410c" : "#334155"}`, background: entities.includes(e) ? "#451a03" : "transparent", color: entities.includes(e) ? "#fb923c" : "#64748b", cursor: "pointer", fontSize: 12, fontWeight: 600 }}>{e}</button>
                ))}
              </div>
            </div>
          </div>
        </div>

        <div style={{ padding: "16px 28px", borderTop: "1px solid #1e293b", display: "flex", gap: 10, justifyContent: "flex-end" }}>
          <button onClick={onClose} style={{ padding: "10px 20px", borderRadius: 6, border: "1px solid #334155", background: "transparent", color: "#94a3b8", cursor: "pointer", fontSize: 13 }}>Cancel</button>
          <button onClick={handleSubmit} disabled={!name || !entities.length} style={{ padding: "10px 20px", borderRadius: 6, border: "none", background: !name || !entities.length ? "#334155" : "#c2410c", color: "#fff", cursor: !name || !entities.length ? "not-allowed" : "pointer", fontSize: 13, fontWeight: 600 }}>
            Merge {selectedEvents.length} into 1
          </button>
        </div>
      </div>
    </div>
  );
}

function CsvResultCard({ row: r, simColor, simBg, onAction, onUpdatePreview }) {
  const [expanded, setExpanded] = useState(false);
  const isMerge = r.action === "merge";
  const hasMatch = !!r.matchedEvent;
  const p = r.mergePreview;

  const s = { input: { width: "100%", padding: "6px 10px", borderRadius: 5, border: "1px solid #334155", background: "#0a0f1a", color: "#e2e8f0", fontSize: 12 } };

  const toggleEntity = (ent) => {
    if (!p) return;
    const cur = p.entities || [];
    onUpdatePreview({ ...p, entities: cur.includes(ent) ? cur.filter(e => e !== ent) : [...cur, ent].sort() });
  };

  return (
    <div style={{ borderRadius: 8, border: `1px solid ${r.action === "skip" ? "#334155" : isMerge ? "#92400e" : "#1e293b"}`, background: r.action === "skip" ? "#0a0f1a" : isMerge ? "#1a0f07" : "#111827", opacity: r.action === "skip" ? 0.6 : 1, transition: "all .2s" }}>
      <div style={{ padding: "14px 18px", display: "flex", alignItems: "flex-start", gap: 12 }}>
        <div style={{ flex: 1 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
            <span style={{ padding: "2px 8px", borderRadius: 4, fontSize: 10, fontWeight: 700, background: simBg[r.similarity] || simBg.none, color: simColor[r.similarity] || simColor.none, textTransform: "uppercase" }}>{r.similarity}</span>
            <span style={{ fontSize: 14, fontWeight: 600, color: "#f1f5f9" }}>{r.name}</span>
          </div>
          <div style={{ fontSize: 12, color: "#94a3b8", marginBottom: 4 }}>{r.definition}</div>
          {r.entities?.length > 0 && (
            <div style={{ display: "flex", gap: 3, marginBottom: 4 }}>
              {r.entities.map(e => <span key={e} className="pill" style={{ background: ENTITY_COLORS[e] || "#1e293b", color: "#e2e8f0" }}>{e}</span>)}
            </div>
          )}
          {hasMatch && !expanded && (
            <div style={{ padding: "8px 12px", background: "#0a0f1a", borderRadius: 6, border: "1px solid #1e293b", marginTop: 6 }}>
              <div style={{ fontSize: 11, color: "#64748b", marginBottom: 2 }}>Similar existing event:</div>
              <div style={{ fontSize: 12, fontWeight: 600, color: "#eab308" }}>{r.matchedEvent.name}</div>
              <div style={{ fontSize: 11, color: "#94a3b8" }}>{r.matchedEvent.definition?.substring(0, 120)}...</div>
              <div style={{ fontSize: 11, color: "#64748b", marginTop: 2 }}>{r.reason}</div>
            </div>
          )}
        </div>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 6 }}>
          <div style={{ display: "flex", gap: 4 }}>
            {["add", "merge", "skip"].map(a => (
              <button key={a} onClick={() => onAction(a)}
                disabled={a === "merge" && !hasMatch}
                style={{ padding: "4px 10px", borderRadius: 4, fontSize: 11, fontWeight: 600, cursor: a === "merge" && !hasMatch ? "not-allowed" : "pointer", border: `1px solid ${r.action === a ? (a === "add" ? "#22c55e" : a === "merge" ? "#eab308" : "#ef4444") : "#334155"}`, background: r.action === a ? (a === "add" ? "#052e16" : a === "merge" ? "#422006" : "#450a0a") : "transparent", color: r.action === a ? (a === "add" ? "#22c55e" : a === "merge" ? "#eab308" : "#ef4444") : a === "merge" && !hasMatch ? "#1e293b" : "#64748b", textTransform: "capitalize" }}>
                {a}
              </button>
            ))}
          </div>
          {isMerge && hasMatch && (
            <button onClick={() => setExpanded(!expanded)} style={{ background: "none", border: "none", color: "#eab308", cursor: "pointer", fontSize: 11, fontWeight: 600, padding: 0 }}>
              {expanded ? "Hide preview \u25B2" : "Show merge preview \u25BC"}
            </button>
          )}
        </div>
      </div>

      {expanded && isMerge && p && (
        <div style={{ padding: "0 18px 18px", borderTop: "1px solid #1e293b", paddingTop: 16 }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: "#eab308", marginBottom: 12 }}>Merge Preview — this is what the merged event will look like:</div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 12 }}>
            <div>
              <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "#64748b", marginBottom: 3 }}>Merged Name</label>
              <input style={s.input} value={p.name} onChange={e => onUpdatePreview({ ...p, name: e.target.value })} />
            </div>
            <div>
              <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "#64748b", marginBottom: 3 }}>Event Key</label>
              <input style={s.input} value={p.key} onChange={e => onUpdatePreview({ ...p, key: e.target.value })} />
            </div>
          </div>
          <div style={{ marginBottom: 12 }}>
            <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "#64748b", marginBottom: 3 }}>Merged Definition</label>
            <textarea style={{ ...s.input, minHeight: 60, resize: "vertical" }} value={p.definition} onChange={e => onUpdatePreview({ ...p, definition: e.target.value })} />
          </div>
          <div style={{ marginBottom: 14 }}>
            <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "#64748b", marginBottom: 6 }}>Entity Mappings</label>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {ENTITIES.map(e => (
                <button key={e} onClick={() => toggleEntity(e)} style={{ padding: "4px 12px", borderRadius: 5, border: `1px solid ${(p.entities || []).includes(e) ? "#eab308" : "#334155"}`, background: (p.entities || []).includes(e) ? "#422006" : "transparent", color: (p.entities || []).includes(e) ? "#eab308" : "#64748b", cursor: "pointer", fontSize: 11, fontWeight: 600 }}>{e}</button>
              ))}
            </div>
          </div>

          <div style={{ padding: 12, background: "#0a0f1a", borderRadius: 6, border: "1px solid #1e293b" }}>
            <div style={{ fontSize: 11, fontWeight: 600, color: "#64748b", marginBottom: 8 }}>Comparison</div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
              <div>
                <div style={{ fontSize: 10, color: "#64748b", marginBottom: 4, textTransform: "uppercase", fontWeight: 600 }}>Uploaded (New)</div>
                <div style={{ fontSize: 12, fontWeight: 600, color: "#e2e8f0" }}>{r.name}</div>
                <div style={{ fontSize: 11, color: "#94a3b8", marginTop: 2 }}>{r.definition}</div>
                <div style={{ display: "flex", gap: 3, marginTop: 4 }}>
                  {(r.entities || []).map(e => <span key={e} style={{ fontSize: 9, padding: "1px 5px", borderRadius: 2, background: "#1e293b", color: "#94a3b8" }}>{e}</span>)}
                </div>
              </div>
              <div>
                <div style={{ fontSize: 10, color: "#64748b", marginBottom: 4, textTransform: "uppercase", fontWeight: 600 }}>Existing Match</div>
                <div style={{ fontSize: 12, fontWeight: 600, color: "#eab308" }}>{r.matchedEvent.name}</div>
                <div style={{ fontSize: 11, color: "#94a3b8", marginTop: 2 }}>{r.matchedEvent.definition}</div>
                <div style={{ display: "flex", gap: 3, marginTop: 4 }}>
                  {(r.matchedEvent.entities || []).map(e => <span key={e} style={{ fontSize: 9, padding: "1px 5px", borderRadius: 2, background: "#1e293b", color: "#94a3b8" }}>{e}</span>)}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────
// MERGE SETUP MODAL
// ─────────────────────────────────────────────────────────
function MergeSetupModal({ entities, setEntities, stats, onRun, onClose }) {
  const allSelected = entities.length === ENTITIES.length;
  const noneSelected = entities.length === 0;

  const toggle = (e) => setEntities(prev => prev.includes(e) ? prev.filter(x => x !== e) : [...prev, e]);
  const estimatedCount = stats.filter(s => entities.includes(s.entity)).reduce((sum, s) => sum + s.count, 0);

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.85)", zIndex: 130, display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div style={{ background: "#111827", borderRadius: 12, border: "1px solid #1e293b", padding: 28, width: "100%", maxWidth: 520 }}>
        <h3 style={{ fontSize: 18, fontWeight: 700, marginBottom: 4, color: "#f1f5f9" }}>Merge Review Setup</h3>
        <p style={{ fontSize: 13, color: "#94a3b8", marginBottom: 20 }}>Select which entity types to analyze for potential merge candidates.</p>

        <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
          <button onClick={() => setEntities([...ENTITIES])} style={{ padding: "4px 12px", borderRadius: 5, border: "1px solid #334155", background: allSelected ? "#1e3a5f" : "transparent", color: allSelected ? "#60a5fa" : "#64748b", cursor: "pointer", fontSize: 12, fontWeight: 600 }}>Select All</button>
          <button onClick={() => setEntities([])} style={{ padding: "4px 12px", borderRadius: 5, border: "1px solid #334155", background: noneSelected ? "#1e3a5f" : "transparent", color: noneSelected ? "#60a5fa" : "#64748b", cursor: "pointer", fontSize: 12, fontWeight: 600 }}>Deselect All</button>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 20 }}>
          {ENTITIES.map(e => {
            const stat = stats.find(s => s.entity === e);
            const selected = entities.includes(e);
            return (
              <button key={e} onClick={() => toggle(e)} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 14px", borderRadius: 8, border: `1px solid ${selected ? "#2563eb" : "#1e293b"}`, background: selected ? "#1e3a5f" : "#0d1324", cursor: "pointer", transition: "all .15s" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <div style={{ width: 18, height: 18, borderRadius: 4, border: `2px solid ${selected ? "#2563eb" : "#334155"}`, background: selected ? "#2563eb" : "transparent", display: "flex", alignItems: "center", justifyContent: "center" }}>
                    {selected && <span style={{ color: "#fff", fontSize: 12, fontWeight: 700 }}>{"\u2713"}</span>}
                  </div>
                  <span style={{ fontSize: 13, fontWeight: 600, color: selected ? "#e2e8f0" : "#64748b" }}>{e}</span>
                </div>
                <span style={{ fontSize: 11, color: "#64748b" }}>{stat?.count || 0}</span>
              </button>
            );
          })}
        </div>

        <div style={{ padding: "12px 16px", background: "#0a0f1a", borderRadius: 8, border: "1px solid #1e293b", marginBottom: 20, textAlign: "center" }}>
          <span style={{ fontSize: 13, color: "#94a3b8" }}>{entities.length} entity type{entities.length !== 1 ? "s" : ""} selected</span>
          <span style={{ margin: "0 8px", color: "#334155" }}>&bull;</span>
          <span style={{ fontSize: 13, color: "#e2e8f0", fontWeight: 600 }}>~{estimatedCount} event types to analyze</span>
        </div>

        <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
          <button onClick={onClose} style={{ padding: "10px 20px", borderRadius: 6, border: "1px solid #334155", background: "transparent", color: "#94a3b8", cursor: "pointer", fontSize: 13 }}>Cancel</button>
          <button onClick={() => onRun(entities)} disabled={noneSelected} style={{ padding: "10px 20px", borderRadius: 6, border: "none", background: noneSelected ? "#334155" : "#c2410c", color: "#fff", cursor: noneSelected ? "not-allowed" : "pointer", fontSize: 13, fontWeight: 600 }}>
            Run Analysis
          </button>
        </div>
      </div>
    </div>
  );
}

function MergeCard({ proposal, confColor, confBg, onToggle, onUpdate }) {
  const [expanded, setExpanded] = useState(false);
  const s = { input: { width: "100%", padding: "6px 10px", borderRadius: 5, border: "1px solid #334155", background: "#0a0f1a", color: "#e2e8f0", fontSize: 12 } };

  return (
    <div style={{ borderRadius: 8, border: `1px solid ${proposal.accepted ? "#c2410c" : "#1e293b"}`, background: proposal.accepted ? "#1a0f07" : "#111827", transition: "all .2s" }}>
      <div style={{ padding: "14px 18px", display: "flex", alignItems: "flex-start", gap: 14, cursor: "pointer" }} onClick={() => setExpanded(!expanded)}>
        <div onClick={(e) => { e.stopPropagation(); onToggle(); }} style={{ width: 22, height: 22, borderRadius: 4, border: `2px solid ${proposal.accepted ? "#c2410c" : "#334155"}`, background: proposal.accepted ? "#c2410c" : "transparent", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", flexShrink: 0, marginTop: 2 }}>
          {proposal.accepted && <span style={{ color: "#fff", fontSize: 14, fontWeight: 700 }}>{"\u2713"}</span>}
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6, flexWrap: "wrap" }}>
            <span style={{ padding: "2px 8px", borderRadius: 4, fontSize: 10, fontWeight: 700, background: confBg[proposal.confidence] || confBg.low, color: confColor[proposal.confidence] || confColor.low, textTransform: "uppercase" }}>{proposal.confidence}</span>
            <span style={{ fontSize: 12, color: "#64748b" }}>Merge {proposal.events.filter(ev => !(proposal.excludedIds || []).includes(ev.id)).length} of {proposal.events.length} events &rarr;</span>
            <span style={{ fontSize: 13, fontWeight: 600, color: "#f1f5f9" }}>{proposal.editedName}</span>
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 6 }}>
            {proposal.events.map(ev => {
              const excl = (proposal.excludedIds || []).includes(ev.id);
              return <span key={ev.id} style={{ padding: "3px 10px", borderRadius: 4, fontSize: 11, background: excl ? "transparent" : "#1e293b", color: excl ? "#475569" : "#94a3b8", border: `1px solid ${excl ? "#1e293b" : "#334155"}`, textDecoration: excl ? "line-through" : "none" }}>{ev.name}</span>;
            })}
          </div>
          <div style={{ fontSize: 12, color: "#64748b", lineHeight: 1.4 }}>{proposal.reason}</div>
          <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginTop: 6 }}>
            {proposal.editedEntities.map(e => <span key={e} style={{ padding: "1px 7px", borderRadius: 3, fontSize: 10, fontWeight: 600, background: ENTITY_COLORS[e] || "#1e293b", color: "#e2e8f0" }}>{e}</span>)}
          </div>
        </div>
        <div style={{ color: "#64748b", fontSize: 16, transform: expanded ? "rotate(180deg)" : "rotate(0)", transition: "transform .2s", flexShrink: 0 }}>{"\u25BC"}</div>
      </div>

      {expanded && (
        <div style={{ padding: "0 18px 18px", borderTop: "1px solid #1e293b", paddingTop: 16 }}>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 12 }}>
            <div>
              <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "#64748b", marginBottom: 3 }}>Merged Name</label>
              <input style={s.input} value={proposal.editedName} onChange={e => onUpdate({ editedName: e.target.value })} />
            </div>
            <div>
              <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "#64748b", marginBottom: 3 }}>Merged Key</label>
              <input style={s.input} value={proposal.editedKey} onChange={e => onUpdate({ editedKey: e.target.value })} />
            </div>
          </div>
          <div style={{ marginBottom: 12 }}>
            <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "#64748b", marginBottom: 3 }}>Merged Definition</label>
            <textarea style={{ ...s.input, minHeight: 60, resize: "vertical" }} value={proposal.editedDef} onChange={e => onUpdate({ editedDef: e.target.value })} />
          </div>
          <div>
            <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "#64748b", marginBottom: 6 }}>Entity Mappings</label>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {ENTITIES.map(e => (
                <button key={e} onClick={() => {
                  const cur = proposal.editedEntities;
                  onUpdate({ editedEntities: cur.includes(e) ? cur.filter(x => x !== e) : [...cur, e].sort() });
                }} style={{ padding: "4px 12px", borderRadius: 5, border: `1px solid ${proposal.editedEntities.includes(e) ? "#c2410c" : "#334155"}`, background: proposal.editedEntities.includes(e) ? "#451a03" : "transparent", color: proposal.editedEntities.includes(e) ? "#fb923c" : "#64748b", cursor: "pointer", fontSize: 11, fontWeight: 600 }}>{e}</button>
              ))}
            </div>
          </div>
          <div style={{ marginTop: 14, padding: 12, background: "#0a0f1a", borderRadius: 6, border: "1px solid #1e293b" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: "#64748b" }}>Select Events to Merge</div>
              <div style={{ fontSize: 10, color: "#94a3b8" }}>{proposal.events.filter(ev => !(proposal.excludedIds || []).includes(ev.id)).length} of {proposal.events.length} selected</div>
            </div>
            {proposal.events.map(ev => {
              const excluded = (proposal.excludedIds || []).includes(ev.id);
              return (
                <div key={ev.id} style={{ marginBottom: 8, paddingBottom: 8, borderBottom: "1px solid #111827", opacity: excluded ? 0.4 : 1, display: "flex", gap: 10, alignItems: "flex-start" }}>
                  <div onClick={() => {
                    const cur = proposal.excludedIds || [];
                    const remaining = proposal.events.filter(e => !(excluded ? cur.filter(x => x !== ev.id) : [...cur, ev.id]).includes(e.id));
                    if (remaining.length < 2 && !excluded) return; // must keep at least 2
                    onUpdate({ excludedIds: excluded ? cur.filter(x => x !== ev.id) : [...cur, ev.id] });
                  }} style={{ width: 18, height: 18, borderRadius: 4, border: `2px solid ${excluded ? "#334155" : "#c2410c"}`, background: excluded ? "transparent" : "#c2410c", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", flexShrink: 0, marginTop: 2 }}>
                    {!excluded && <span style={{ color: "#fff", fontSize: 11, fontWeight: 700 }}>{"\u2713"}</span>}
                  </div>
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 600, color: excluded ? "#64748b" : "#e2e8f0" }}>{ev.name} <span style={{ fontWeight: 400, color: "#64748b", fontFamily: "'JetBrains Mono', monospace", fontSize: 10 }}>{ev.key}</span></div>
                    <div style={{ fontSize: 11, color: "#94a3b8", marginTop: 2 }}>{ev.definition}</div>
                    <div style={{ display: "flex", gap: 3, marginTop: 3 }}>
                      {ev.entities.map(e => <span key={e} style={{ fontSize: 9, padding: "1px 5px", borderRadius: 2, background: "#1e293b", color: "#94a3b8" }}>{e}</span>)}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
