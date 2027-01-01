/**
 * Lưu trữ dữ liệu (phiếu mượn + thông báo).
 *
 * - Có DATABASE_URL  -> dùng PostgreSQL (Supabase, Neon, Render Postgres...). Dữ liệu KHÔNG mất khi deploy lại.
 * - Không có         -> dùng file JSON trong backend/data/ (chỉ để chạy thử trên máy).
 *
 * Mọi hàm đều async để hai chế độ dùng chung một giao diện.
 */
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.join(__dirname, "data");
const MAX_NOTIFICATIONS = 200;

function foldRecordSearch(value) {
  return String(value ?? "").normalize("NFD").toLowerCase().replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d");
}

export const newId = () => crypto.randomUUID();
const DOC_TABLES = ["equipment", "assets", "lots", "purchases", "penalties", "audits", "maintenance", "disposals", "lossreports", "rooms", "proposals", "changelog", "minlist", "settings", "consumptions", "consumerequests", "plans", "decisions", "users", "rolelog", "booktitles", "bookcopies", "bookreceipts", "shelves", "datarequests", "guests", "readers", "bookloans", "readingperiods", "libaudits", "loginlog", "backuplog", "issues"];
export { DOC_TABLES };

function countStats(list) {
  return {
    total: list.length,
    borrowing: list.filter((r) => r.status === "Mượn").length,
    returned: list.filter((r) => r.status === "Trả").length,
    pending: list.filter((r) => r.status === "Chờ duyệt").length,
  };
}

const byNewest = (a, b) => new Date(b.createdAt) - new Date(a.createdAt);

// Chế độ 1: PostgreSQL
async function createPgDriver(databaseUrl) {
  const { default: pg } = await import("pg");

  // Bỏ sslmode trong URL để tự cấu hình SSL (Supabase/Neon dùng chứng chỉ riêng)
  const url = new URL(databaseUrl);
  url.searchParams.delete("sslmode");
  const isLocal = ["localhost", "127.0.0.1"].includes(url.hostname);
  const useSsl = process.env.PGSSL ? process.env.PGSSL !== "false" : !isLocal;

  const pool = new pg.Pool({
    connectionString: url.toString(),
    ssl: useSsl ? { rejectUnauthorized: false } : false,
    max: 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
  pool.on("error", (err) => console.error("[DB] Lỗi kết nối:", err.message));

  const q = (text, params) => pool.query(text, params);

  async function init() {
    await q(`
      CREATE TABLE IF NOT EXISTS records (
        id          TEXT PRIMARY KEY,
        subject_id  TEXT NOT NULL,
        status      TEXT NOT NULL,
        created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
        data        JSONB NOT NULL
      );
      CREATE INDEX IF NOT EXISTS records_subject_idx ON records (subject_id);
      CREATE INDEX IF NOT EXISTS records_status_idx  ON records (status);
      CREATE INDEX IF NOT EXISTS records_created_idx ON records (created_at DESC);
      CREATE INDEX IF NOT EXISTS records_user_idx    ON records ((data->>'userId'));

      CREATE TABLE IF NOT EXISTS notifications (
        id          TEXT PRIMARY KEY,
        read        BOOLEAN NOT NULL DEFAULT false,
        created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
        data        JSONB NOT NULL
      );
      CREATE INDEX IF NOT EXISTS notifications_created_idx ON notifications (created_at DESC);
    `);
    // Các bảng của phân hệ kho: thiết bị, phiếu nhập kho, điểm thi đua
    for (const t of DOC_TABLES) {
      await q(`CREATE TABLE IF NOT EXISTS ${t} (
        id TEXT PRIMARY KEY,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        data JSONB NOT NULL
      ); CREATE INDEX IF NOT EXISTS ${t}_created_idx ON ${t} (created_at DESC);`);
    }
    await importLegacyJson();
  }

  /** Lần đầu chuyển sang Postgres: nếu bảng trống mà còn file records.json cũ thì chép sang. */
  async function importLegacyJson() {
    const file = path.join(dataDir, "records.json");
    if (!fs.existsSync(file)) return;
    const { rows } = await q("SELECT COUNT(*)::int AS n FROM records");
    if (rows[0].n > 0) return;
    let old = [];
    try { old = JSON.parse(fs.readFileSync(file, "utf-8")); } catch { return; }
    for (const r of old) {
      if (!r?.id) continue;
      await q(
        "INSERT INTO records (id, subject_id, status, created_at, data) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING",
        [r.id, r.subjectId || "", r.status || "Chờ duyệt", r.createdAt || new Date().toISOString(), r]
      );
    }
    if (old.length) console.log(`[DB] Đã chép ${old.length} phiếu từ records.json sang Postgres`);
  }

  const escapeLike = (s) => s.replace(/[\\%_]/g, (c) => "\\" + c);

  const records = {
    async findAll({ subjectId, status, search } = {}) {
      const where = [];
      const params = [];
      if (subjectId) { params.push(subjectId); where.push(`subject_id = $${params.length}`); }
      if (status) { params.push(status); where.push(`status = $${params.length}`); }
      if (search) {
        params.push(`%${escapeLike(foldRecordSearch(search))}%`);
        const p = `$${params.length}`;
        const fields = ["teacherName", "equipment", "className", "code"];
        const clauses = fields.map(field =>
          `regexp_replace(translate(lower(normalize(data->>'${field}', NFD)), 'Đđ', 'dd'), '[̀-ͯ]', '', 'g') LIKE ${p}`);
        where.push(`(${clauses.join(" OR ")})`);
      }
      const sql = `SELECT data FROM records ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY created_at DESC`;
      const { rows } = await q(sql, params);
      return rows.map((r) => r.data);
    },
    async findById(id) {
      const { rows } = await q("SELECT data FROM records WHERE id = $1", [id]);
      return rows[0]?.data || null;
    },
    async create(record) {
      await q(
        "INSERT INTO records (id, subject_id, status, created_at, data) VALUES ($1,$2,$3,$4,$5)",
        [record.id, record.subjectId, record.status, record.createdAt, record]
      );
      return record;
    },
    async update(id, updates) {
      const { rows } = await q(
        `UPDATE records SET data = data || $2::jsonb, status = COALESCE($3, status)
         WHERE id = $1 RETURNING data`,
        [id, JSON.stringify(updates), updates.status ?? null]
      );
      return rows[0]?.data || null;
    },
    async remove(id) {
      const { rowCount } = await q("DELETE FROM records WHERE id = $1", [id]);
      return rowCount > 0;
    },
    async stats(subjectId) {
      const { rows } = await q(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE status = 'Mượn')::int      AS borrowing,
                COUNT(*) FILTER (WHERE status = 'Trả')::int       AS returned,
                COUNT(*) FILTER (WHERE status = 'Chờ duyệt')::int AS pending
         FROM records ${subjectId ? "WHERE subject_id = $1" : ""}`,
        subjectId ? [subjectId] : []
      );
      return rows[0];
    },
    /** Phiếu còn giữ thiết bị (Chờ duyệt / Đã duyệt / Sẵn sàng / Mượn) - dùng để tính tồn kho */
    async findActive() {
      const { rows } = await q("SELECT data FROM records WHERE status IN ('Chờ duyệt','Đã duyệt','Sẵn sàng','Mượn')");
      return rows.map((r) => r.data);
    },
    /** Phiếu do một tài khoản tạo (trang "Phiếu của tôi") */
    async findByUser(userId) {
      const { rows } = await q("SELECT data FROM records WHERE data->>'userId' = $1 ORDER BY created_at DESC", [userId]);
      return rows.map((r) => r.data);
    },
  };

  const notifications = {
    async create(n) {
      await q("INSERT INTO notifications (id, read, created_at, data) VALUES ($1,$2,$3,$4)", [n.id, n.read, n.createdAt, n]);
      await q(
        `DELETE FROM notifications WHERE id IN (
           SELECT id FROM notifications ORDER BY created_at DESC OFFSET ${MAX_NOTIFICATIONS})`
      );
      return n;
    },
    async list({ limit = 50, unreadOnly = false } = {}) {
      const { rows } = await q(
        `SELECT data || jsonb_build_object('read', read) AS data FROM notifications
         ${unreadOnly ? "WHERE read = false" : ""} ORDER BY created_at DESC LIMIT $1`,
        [limit]
      );
      return rows.map((r) => r.data);
    },
    async unreadCount() {
      const { rows } = await q("SELECT COUNT(*)::int AS n FROM notifications WHERE read = false");
      return rows[0].n;
    },
    async markReadBy(ids, userId) {
      if (!ids.length) return;
      await q(`UPDATE notifications SET data = jsonb_set(data, '{readBy}',
        coalesce(data->'readBy', '[]'::jsonb) || to_jsonb($2::text))
        WHERE id = ANY($1::text[]) AND NOT (coalesce(data->'readBy', '[]'::jsonb) ? $2::text)`, [ids, userId]);
    },
    async markRead(id) {
      const { rows } = await q(
        "UPDATE notifications SET read = true WHERE id = $1 RETURNING data || jsonb_build_object('read', true) AS data",
        [id]
      );
      return rows[0]?.data || null;
    },
    async markAllRead() {
      const { rowCount } = await q("UPDATE notifications SET read = true WHERE read = false");
      return { updated: rowCount };
    },
    async remove(id) {
      const { rowCount } = await q("DELETE FROM notifications WHERE id = $1", [id]);
      return rowCount > 0;
    },
  };

  /** Bảng dạng tài liệu đơn giản (id, created_at, data JSONB) */
  function makeCollection(queryFn, t, lock = false) {
    if (!DOC_TABLES.includes(t)) throw new Error("Bảng không hợp lệ: " + t);
    return {
      async all() {
        const { rows } = await queryFn(`SELECT data FROM ${t} ORDER BY created_at DESC`);
        return rows.map((r) => r.data);
      },
      async get(id) {
        const { rows } = await queryFn(`SELECT data FROM ${t} WHERE id = $1${lock ? " FOR UPDATE" : ""}`, [id]);
        return rows[0]?.data || null;
      },
      async insert(doc) {
        await queryFn(`INSERT INTO ${t} (id, created_at, data) VALUES ($1, $2, $3)`, [doc.id, doc.createdAt || new Date().toISOString(), doc]);
        return doc;
      },
      async update(id, patch) {
        const { rows } = await queryFn(`UPDATE ${t} SET data = data || $2::jsonb WHERE id = $1 RETURNING data`, [id, JSON.stringify(patch)]);
        return rows[0]?.data || null;
      },
      async remove(id) {
        const { rowCount } = await queryFn(`DELETE FROM ${t} WHERE id = $1`, [id]);
        return rowCount > 0;
      },
      async count() {
        const { rows } = await queryFn(`SELECT COUNT(*)::int AS n FROM ${t}`);
        return rows[0].n;
      },
    };
  }
  const collection = (t) => makeCollection(q, t);

  async function withTransaction(tables, fn) {
    if (!Array.isArray(tables) || tables.length === 0) {
      throw new Error("Danh sách bảng giao dịch không hợp lệ");
    }
    const allowed = new Set(tables);
    for (const t of allowed) {
      if (t !== "records" && !DOC_TABLES.includes(t)) throw new Error("Bảng không hợp lệ: " + t);
    }
    const client = await pool.connect();
    let releaseErr;
    try {
      await client.query("BEGIN");
      const cq = (text, params) => client.query(text, params);
      const txDb = {
        records: allowed.has("records") ? {
          async findById(id) {
            const { rows } = await cq("SELECT data FROM records WHERE id = $1 FOR UPDATE", [id]);
            return rows[0]?.data || null;
          },
          async findActive() {
            const { rows } = await cq("SELECT data FROM records WHERE status IN ('Chờ duyệt','Đã duyệt','Sẵn sàng','Mượn')");
            return rows.map(r => r.data);
          },
          async update(id, patch) {
            const { rows } = await cq(
              "UPDATE records SET data = data || $2::jsonb, status = COALESCE($3, status) WHERE id = $1 RETURNING data",
              [id, JSON.stringify(patch), patch.status ?? null]);
            return rows[0]?.data || null;
          },
        } : undefined,
        collection(t) {
          if (!allowed.has(t)) throw new Error("Bảng ngoài phạm vi giao dịch: " + t);
          return makeCollection(cq, t, true);
        },
        async advisoryLock(lockKey) {
          await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [String(lockKey)]);
        },
      };
      const result = await fn(txDb);
      await client.query("COMMIT");
      return result;
    } catch (err) {
      try { await client.query("ROLLBACK"); } catch (rbErr) { releaseErr = rbErr; }
      throw err;
    } finally {
      client.release(releaseErr);
    }
  }

  return { kind: "postgres", pool, init, records, notifications, collection, withTransaction };
}

// Chế độ 2: file JSON (chạy thử trên máy)
function createFileDriver() {
  const cache = new Map(); // đọc file một lần, sau đó dùng bộ nhớ

  // Chế độ file chỉ hỗ trợ một tiến trình. Nếu bị ngắt giữa hai lần ghi,
  // phục hồi cả nhóm trước khi bất kỳ bảng nào được nạp vào cache.
  const journal = path.join(dataDir, ".rollback.json");
  function recover() {
    if (!fs.existsSync(journal)) return;
    for (const [name, content] of JSON.parse(fs.readFileSync(journal, "utf8"))) {
      if (name !== "records" && !DOC_TABLES.includes(name)) throw new Error("Bảng phục hồi không hợp lệ");
      const file = path.join(dataDir, name + ".json");
      if (content === null) fs.rmSync(file, { force: true });
      else {
        fs.writeFileSync(file + ".restore", content, "utf8");
        renameWithRetry(file + ".restore", file);
      }
    }
    fs.unlinkSync(journal);
  }
  recover();

  function load(name) {
    if (cache.has(name)) return cache.get(name);
    const file = path.join(dataDir, `${name}.json`);
    let list = [];
    try { list = JSON.parse(fs.readFileSync(file, "utf-8")); } catch { /* chưa có file */ }
    cache.set(name, list);
    return list;
  }

  function save(name) {
    fs.mkdirSync(dataDir, { recursive: true });
    const file = path.join(dataDir, `${name}.json`);
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(cache.get(name), null, 2), "utf-8");
    renameWithRetry(tmp, file); // ghi nguyên tử: không hỏng file nếu tắt máy giữa chừng
  }

  // Trên Windows, diệt virus / Windows Search hay giữ tệp vừa ghi khiến rename báo EPERM.
  // Thử lại vài lần, cuối cùng chép đè (an toàn vì tệp tạm đã ghi đủ).
  function renameWithRetry(tmp, file) {
    const wait = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
    for (let i = 0; i < 8; i++) {
      try { fs.renameSync(tmp, file); return; }
      catch (e) { if (!["EPERM", "EBUSY", "EACCES"].includes(e.code)) throw e; wait(15 * (i + 1)); }
    }
    fs.copyFileSync(tmp, file);
    try { fs.unlinkSync(tmp); } catch { /* bỏ qua */ }
  }

  const records = {
    async findAll({ subjectId, status, search } = {}) {
      let list = load("records");
      if (subjectId) list = list.filter((r) => r.subjectId === subjectId);
      if (status) list = list.filter((r) => r.status === status);
      if (search) {
        const s = foldRecordSearch(search);
        list = list.filter((r) =>
          [r.teacherName, r.equipment, r.className, r.code].some((v) => foldRecordSearch(v).includes(s))
        );
      }
      return [...list].sort(byNewest);
    },
    async findById(id) {
      return load("records").find((r) => r.id === id) || null;
    },
    create(record) {
      return enqueueWrite(() => {
        load("records").push(record);
        save("records");
        return record;
      });
    },
    update(id, updates) {
      return enqueueWrite(() => {
        const list = load("records");
        const i = list.findIndex((r) => r.id === id);
        if (i === -1) return null;
        list[i] = { ...list[i], ...updates };
        save("records");
        return list[i];
      });
    },
    remove(id) {
      return enqueueWrite(() => {
        const list = load("records");
        const i = list.findIndex((r) => r.id === id);
        if (i === -1) return false;
        list.splice(i, 1);
        save("records");
        return true;
      });
    },
    async stats(subjectId) {
      const list = load("records");
      return countStats(subjectId ? list.filter((r) => r.subjectId === subjectId) : list);
    },
    async findActive() {
      return load("records").filter((r) => ["Chờ duyệt", "Đã duyệt", "Sẵn sàng", "Mượn"].includes(r.status));
    },
    async findByUser(userId) {
      return load("records").filter((r) => r.userId === userId).sort(byNewest);
    },
  };

  const notifications = {
    async create(n) {
      const list = load("notifications");
      list.unshift(n);
      if (list.length > MAX_NOTIFICATIONS) list.splice(MAX_NOTIFICATIONS);
      save("notifications");
      return n;
    },
    async list({ limit = 50, unreadOnly = false } = {}) {
      let list = load("notifications");
      if (unreadOnly) list = list.filter((n) => !n.read);
      return list.slice(0, limit);
    },
    async unreadCount() {
      return load("notifications").filter((n) => !n.read).length;
    },
    async markReadBy(ids, userId) {
      const wanted = new Set(ids);
      for (const n of load("notifications")) {
        if (!wanted.has(n.id)) continue;
        n.readBy = [...new Set([...(n.readBy || []), userId])];
      }
      save("notifications");
    },
    async markRead(id) {
      const n = load("notifications").find((x) => x.id === id);
      if (!n) return null;
      n.read = true;
      save("notifications");
      return n;
    },
    async markAllRead() {
      const list = load("notifications");
      let updated = 0;
      for (const n of list) if (!n.read) { n.read = true; updated++; }
      save("notifications");
      return { updated };
    },
    async remove(id) {
      const list = load("notifications");
      const i = list.findIndex((n) => n.id === id);
      if (i === -1) return false;
      list.splice(i, 1);
      save("notifications");
      return true;
    },
  };

  let writeChain = Promise.resolve();
  function enqueueWrite(task) {
    const run = () => { recover(); return task(); };
    const next = writeChain.then(run, run);
    writeChain = next.catch(() => {});
    return next;
  }

  function collection(t) {
    if (!DOC_TABLES.includes(t)) throw new Error("Bảng không hợp lệ: " + t);
    return {
      async all() { return [...load(t)].sort(byNewest); },
      async get(id) { return load(t).find((x) => x.id === id) || null; },
      insert(doc) {
        return enqueueWrite(() => {
          load(t).push(doc);
          save(t);
          return doc;
        });
      },
      update(id, patch) {
        return enqueueWrite(() => {
          const list = load(t);
          const i = list.findIndex((x) => x.id === id);
          if (i === -1) return null;
          list[i] = { ...list[i], ...patch };
          save(t);
          return list[i];
        });
      },
      remove(id) {
        return enqueueWrite(() => {
          const list = load(t);
          const i = list.findIndex((x) => x.id === id);
          if (i === -1) return false;
          list.splice(i, 1);
          save(t);
          return true;
        });
      },
      async count() { return load(t).length; },
    };
  }

  async function withTransaction(tables, fn) {
    if (!Array.isArray(tables) || tables.length === 0) {
      throw new Error("Danh sách bảng giao dịch không hợp lệ");
    }
    const tableList = [...new Set(tables)];
    for (const t of tableList) {
      if (t !== "records" && !DOC_TABLES.includes(t)) throw new Error("Bảng không hợp lệ: " + t);
    }
    return enqueueWrite(async () => {
      const snapshots = new Map();
      const working = new Map();
      const dirty = new Set();
      for (const t of tableList) {
        const snap = structuredClone(load(t));
        snapshots.set(t, snap);
        working.set(t, structuredClone(snap));
      }
      const txDb = {
        collection(t) {
          if (!working.has(t)) throw new Error("Bảng ngoài phạm vi giao dịch: " + t);
          const list = working.get(t);
          return {
            async all() { return [...list].sort(byNewest); },
            async get(id) { return list.find((x) => x.id === id) || null; },
            async insert(doc) { list.push(doc); dirty.add(t); return doc; },
            async update(id, patch) {
              const i = list.findIndex((x) => x.id === id);
              if (i === -1) return null;
              list[i] = { ...list[i], ...patch };
              dirty.add(t);
              return list[i];
            },
            async remove(id) {
              const i = list.findIndex((x) => x.id === id);
              if (i === -1) return false;
              list.splice(i, 1);
              dirty.add(t);
              return true;
            },
            async count() { return list.length; },
          };
        },
        async advisoryLock(_lockKey) {},
      };

      if (working.has("records")) {
        const rows = txDb.collection("records");
        txDb.records = {
          findById: rows.get, update: rows.update,
          async findActive() {
            return working.get("records").filter(r => ["Chờ duyệt", "Đã duyệt", "Sẵn sàng", "Mượn"].includes(r.status));
          },
        };
      }
      const result = await fn(txDb);
      if (!dirty.size) return result;
      fs.mkdirSync(dataDir, { recursive: true });
      const originals = [...dirty].map(t => {
        const file = path.join(dataDir, t + ".json");
        return [t, fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null];
      });
      fs.writeFileSync(journal + ".tmp", JSON.stringify(originals), { flush: true });
      fs.renameSync(journal + ".tmp", journal);
      try {
        for (const t of dirty) {
          cache.set(t, working.get(t));
          save(t);
        }
        fs.unlinkSync(journal);
        return result;
      } catch (diskErr) {
        for (const t of tableList) cache.set(t, snapshots.get(t));
        recover();
        throw diskErr;
      }
    });
  }

  return { kind: "file", pool: null, init: async () => {}, records, notifications, collection, withTransaction };
}

const db = process.env.DATABASE_URL
  ? await createPgDriver(process.env.DATABASE_URL)
  : createFileDriver();

export default db;
