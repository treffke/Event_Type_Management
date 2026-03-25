const BASE = "http://localhost:3001/api/event-types";

async function request(url, opts = {}) {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json", ...opts.headers },
    ...opts,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error || res.statusText);
  }
  return res.json();
}

export const api = {
  list: (params = {}) => {
    const qs = new URLSearchParams(
      Object.fromEntries(Object.entries(params).filter(([, v]) => v))
    ).toString();
    return request(`${BASE}?${qs}`);
  },
  get: (id) => request(`${BASE}/${id}`),
  create: (data) => request(BASE, { method: "POST", body: JSON.stringify(data) }),
  update: (id, data) => request(`${BASE}/${id}`, { method: "PUT", body: JSON.stringify(data) }),
  delete: (id) => request(`${BASE}/${id}`, { method: "DELETE" }),
  categories: (entity) => {
    const qs = entity ? `?entity=${encodeURIComponent(entity)}` : "";
    return request(`${BASE}/meta/categories${qs}`);
  },
  stats: () => request(`${BASE}/meta/stats`),
  reset: () => request(`${BASE}/meta/reset`, { method: "POST" }),
  mergeReview: (entities, onProgress) => {
    const qs = entities && entities.length ? `?entities=${entities.join(",")}` : "";
    return new Promise((resolve, reject) => {
      fetch(`${BASE}/meta/merge-review${qs}`).then((res) => {
        if (!res.ok) return reject(new Error(`HTTP ${res.status}`));
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        function read() {
          reader.read().then(({ done, value }) => {
            if (done) return;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split("\n");
            buffer = lines.pop() || "";
            for (const line of lines) {
              if (!line.startsWith("data: ")) continue;
              try {
                const data = JSON.parse(line.slice(6));
                if (data.type === "progress" && onProgress) onProgress(data);
                else if (data.type === "result") resolve(data);
                else if (data.type === "error") reject(new Error(data.error));
              } catch {}
            }
            read();
          }).catch(reject);
        }
        read();
      }).catch(reject);
    });
  },
  executeMerges: (merges) =>
    request(`${BASE}/meta/execute-merges`, { method: "POST", body: JSON.stringify({ merges }) }),
  uploadCsv: (file, onProgress) => {
    const form = new FormData();
    form.append("file", file);
    return new Promise((resolve, reject) => {
      fetch(`${BASE}/upload-csv`, { method: "POST", body: form }).then((res) => {
        if (!res.ok) return reject(new Error(`HTTP ${res.status}`));
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        function read() {
          reader.read().then(({ done, value }) => {
            if (done) return;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split("\n");
            buffer = lines.pop() || "";
            for (const line of lines) {
              if (!line.startsWith("data: ")) continue;
              try {
                const data = JSON.parse(line.slice(6));
                if (data.type === "progress" && onProgress) onProgress(data);
                else if (data.type === "parsed" && onProgress) onProgress(data);
                else if (data.type === "result") resolve(data);
                else if (data.type === "error") reject(new Error(data.error));
              } catch {}
            }
            read();
          }).catch(reject);
        }
        read();
      }).catch(reject);
    });
  },
  importRows: (actions) =>
    request(`${BASE}/import`, { method: "POST", body: JSON.stringify({ actions }) }),
};
