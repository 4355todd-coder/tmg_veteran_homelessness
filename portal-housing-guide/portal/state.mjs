import {validateWorkspace,stateKeys} from "../portal-validation.mjs";
export {stateKeys} from "../portal-validation.mjs";
export function validateState(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid workspace.");
  const result = {};
  for (const [key, entry] of Object.entries(value)) {
    if (!stateKeys.includes(key)) throw new Error("Unknown workspace field.");
    if (!entry || typeof entry !== "object") throw new Error("Invalid workspace data.");
    if (["housing-assistance-ledger-v1", "housing-candidates-v1", "housing-requests-v1"].includes(key) && !Array.isArray(entry)) throw new Error("Expected a record list.");
    if (Array.isArray(entry) && entry.length > 5000) throw new Error("Too many records.");
    result[key] = entry;
  }
  const serialized = JSON.stringify(result);
  if (Buffer.byteLength(serialized) > 750000) throw new Error("Workspace exceeds 750 KB.");
  function visit(entry, depth = 0) {
    if (depth > 12) throw new Error("Workspace is too deeply nested.");
    if (typeof entry === "string" && entry.length > 20000) throw new Error("Text field is too long.");
    if (typeof entry === "number" && !Number.isFinite(entry)) throw new Error("Invalid number.");
    if (entry && typeof entry === "object") for (const [key, value] of Object.entries(entry)) {
      if (["__proto__", "prototype", "constructor"].includes(key)) throw new Error("Invalid field name.");
      visit(value, depth + 1);
    }
  }
  visit(result);
  return validateWorkspace(result);
}
export class WorkspaceRepository {
  constructor(db) {
    this.db = db;
    db.exec("CREATE TABLE IF NOT EXISTS workspaces (user_id TEXT PRIMARY KEY, revision INTEGER NOT NULL, data TEXT NOT NULL, updated_at TEXT NOT NULL)");
  }
  get(userId) {
    const row = this.db.prepare("SELECT revision, data, updated_at FROM workspaces WHERE user_id = ?").get(userId);
    return row ? { revision:row.revision, data:JSON.parse(row.data), updatedAt:row.updated_at } : { revision:0, data:{}, updatedAt:null };
  }
  save(userId, revision, data) {
    if (!Number.isInteger(revision) || revision < 0) throw new Error("Invalid revision.");
    const validated = validateState(data), timestamp = new Date().toISOString();
    if (revision === 0) {
      const insert = this.db.prepare("INSERT OR IGNORE INTO workspaces (user_id, revision, data, updated_at) VALUES (?, 1, ?, ?)").run(userId, JSON.stringify(validated), timestamp);
      return insert.changes ? this.get(userId) : null;
    }
    const update = this.db.prepare("UPDATE workspaces SET data = ?, revision = revision + 1, updated_at = ? WHERE user_id = ? AND revision = ?").run(JSON.stringify(validated), timestamp, userId, revision);
    return update.changes ? this.get(userId) : null;
  }
}
