/**
 * Camada de Persistência em Nuvem (Serverless) — Ramos Madeireira LTD
 * -------------------------------------------------------------------
 * Detecta automaticamente o banco conectado na Vercel:
 *  1) Vercel Blob Privado (`@vercel/blob` — Nativo da Vercel, região São Paulo gru1):
 *     Variáveis: BLOB_READ_WRITE_TOKEN (ou VERCEL_OIDC_TOKEN + BLOB_STORE_ID)
 *  2) Upstash Redis / Vercel KV:
 *     Variáveis: UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN
 *  3) Supabase PostgreSQL (via REST / PostgREST):
 *     Variáveis: SUPABASE_URL + (SUPABASE_SERVICE_ROLE_KEY ou SUPABASE_ANON_KEY)
 */

import crypto from "node:crypto";
import { get as blobGet, put as blobPut } from "@vercel/blob";
import { PRODUCTS as DEFAULT_PRODUCTS } from "../js/catalog.js";

const DEFAULT_ADMIN_USER = (process.env.ADMIN_DEFAULT_USER || "ramos").trim().toLowerCase();
const DEFAULT_ADMIN_PASS = process.env.ADMIN_DEFAULT_PASSWORD || "";

const BLOB_CATALOG_PATH = "ramos/catalog-v1.json";
const BLOB_CREDS_PATH = "ramos/admin-creds-v1.json";

const REDIS_PRODUCTS_KEY = "ramos:catalog:products";
const REDIS_META_INIT_KEY = "ramos:catalog:initialized";
const REDIS_META_CREDS_KEY = "ramos:catalog:admin_creds";

// ==================== Utilitários de Criptografia e Body ====================

export function hashPasswordServer(text) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(String(text), salt, 64).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

export function verifyPasswordServer(plainPassword, storedHash) {
  if (!storedHash || typeof storedHash !== "string") return false;

  if (storedHash.startsWith("scrypt$")) {
    const parts = storedHash.split("$");
    if (parts.length !== 3) return false;
    const [, salt, expectedHex] = parts;
    const derived = crypto.scryptSync(String(plainPassword), salt, 64);
    const expected = Buffer.from(expectedHex, "hex");
    return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
  }

  // Compatibilidade com hashes SHA-256 legados
  const legacyHex = crypto
    .createHash("sha256")
    .update(`ramos_salt_231::${plainPassword}`, "utf8")
    .digest("hex");
  const a = Buffer.from(legacyHex, "utf8");
  const b = Buffer.from(storedHash, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function getSigningSecret(passwordHash = "") {
  const baseSecret =
    process.env.ADMIN_SECRET ||
    process.env.BLOB_READ_WRITE_TOKEN ||
    process.env.UPSTASH_REDIS_REST_TOKEN ||
    process.env.KV_REST_API_TOKEN ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_ANON_KEY;
  if (!baseSecret) {
    throw new Error("Segredo do servidor (ADMIN_SECRET) não configurado.");
  }
  return `${baseSecret}::${passwordHash}`;
}

export function createAdminToken(username, passwordHash) {
  const payload = Buffer.from(
    JSON.stringify({
      sub: username,
      exp: Date.now() + 1000 * 60 * 60 * 24 * 7, // 7 dias
    }),
    "utf8"
  ).toString("base64url");

  const sig = crypto
    .createHmac("sha256", getSigningSecret(passwordHash))
    .update(payload)
    .digest("base64url");

  return `${payload}.${sig}`;
}

export async function verifyAdminRequest(req) {
  const authHeader = req.headers?.authorization || req.headers?.Authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token || !token.includes(".")) return false;

  const [payloadB64, sig] = token.split(".");
  if (!payloadB64 || !sig) return false;

  const creds = await getAdminCredentials();
  const expectedSig = crypto
    .createHmac("sha256", getSigningSecret(creds.passwordHash))
    .update(payloadB64)
    .digest("base64url");

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return false;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
    if (!parsed.exp || Date.now() > parsed.exp) return false;
    return true;
  } catch {
    return false;
  }
}

export async function readJsonBody(req, maxBytes = 8 * 1024 * 1024) {
  if (req.body && typeof req.body === "object") return req.body;
  if (typeof req.body === "string") {
    if (Buffer.byteLength(req.body, "utf8") > maxBytes) {
      const err = new Error("Payload excede o limite permitido.");
      err.statusCode = 413;
      throw err;
    }
    return req.body.trim() ? JSON.parse(req.body) : {};
  }

  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
    total += buf.length;
    if (total > maxBytes) {
      const err = new Error("Payload excede o limite permitido.");
      err.statusCode = 413;
      throw err;
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  return raw ? JSON.parse(raw) : {};
}

// ==================== Detecção de Driver ====================

export function getStorageConfig() {
  const hasBlobToken = Boolean(process.env.BLOB_READ_WRITE_TOKEN);
  const hasBlobOidc = Boolean(process.env.VERCEL_OIDC_TOKEN && process.env.BLOB_STORE_ID);

  if (hasBlobToken || hasBlobOidc) {
    return {
      configured: true,
      driver: "vercel-blob",
      label: "Vercel Storage (São Paulo)",
    };
  }

  const redisUrl = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const redisToken = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;

  if (redisUrl && redisToken) {
    return {
      configured: true,
      driver: "upstash-redis",
      label: "Upstash Redis (Vercel Storage)",
      redisUrl: redisUrl.replace(/\/+$/, ""),
      redisToken,
    };
  }

  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY;

  if (supabaseUrl && supabaseKey) {
    return {
      configured: true,
      driver: "supabase",
      label: "Supabase PostgreSQL",
      supabaseUrl: supabaseUrl.replace(/\/+$/, ""),
      supabaseKey,
    };
  }

  return {
    configured: false,
    driver: "none",
    label: "Sem banco em nuvem configurado",
  };
}

function cloneSeedProducts() {
  return DEFAULT_PRODUCTS.map((p, idx) => ({
    ...structuredClone(p),
    _order: idx,
  }));
}

// ==================== Driver 1: Vercel Blob Privado ====================

async function blobReadJson(pathname) {
  try {
    const opts = {
      access: "private",
      useCache: false,
    };
    if (process.env.BLOB_READ_WRITE_TOKEN) {
      opts.token = process.env.BLOB_READ_WRITE_TOKEN;
    }
    const result = await blobGet(pathname, opts);
    if (!result || result.statusCode !== 200 || !result.stream) return null;
    const raw = await new Response(result.stream).text();
    return raw ? JSON.parse(raw) : null;
  } catch (err) {
    const msg = String(err?.message || "").toLowerCase();
    if (
      err?.name === "BlobNotFoundError" ||
      err?.status === 404 ||
      msg.includes("not found") ||
      msg.includes("does not exist")
    ) {
      return null;
    }
    throw err;
  }
}

async function blobWriteJson(pathname, payload) {
  const opts = {
    access: "private",
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: "application/json",
  };
  if (process.env.BLOB_READ_WRITE_TOKEN) {
    opts.token = process.env.BLOB_READ_WRITE_TOKEN;
  }
  await blobPut(pathname, JSON.stringify(payload), opts);
}

const ALL_DEFAULT_IDS = DEFAULT_PRODUCTS.map((p) => p.id);

async function blobGetAllProducts() {
  const doc = await blobReadJson(BLOB_CATALOG_PATH);
  if (!doc || !doc.initialized || !Array.isArray(doc.products)) {
    const seeded = cloneSeedProducts();
    await blobWriteJson(BLOB_CATALOG_PATH, {
      initialized: true,
      seededIds: ALL_DEFAULT_IDS,
      updatedAt: Date.now(),
      products: seeded,
    });
    return seeded;
  }

  // Auto-mescla novos itens adicionados ao catalog.js que ainda não foram sincronizados no banco
  const prevSeeded = new Set(
    Array.isArray(doc.seededIds) ? doc.seededIds : doc.products.map((p) => p.id)
  );
  const existingIds = new Set(doc.products.map((p) => p.id));
  const newFactoryItems = DEFAULT_PRODUCTS.filter(
    (p) => !prevSeeded.has(p.id) && !existingIds.has(p.id)
  );

  if (newFactoryItems.length > 0) {
    const defaultOrderMap = new Map(DEFAULT_PRODUCTS.map((p, i) => [p.id, i]));
    const merged = [
      ...newFactoryItems.map((p) => ({
        ...structuredClone(p),
        _order: defaultOrderMap.get(p.id) ?? 0,
        updatedAt: Date.now(),
      })),
      ...doc.products.map((p, idx) => ({
        ...p,
        _order: defaultOrderMap.has(p.id)
          ? defaultOrderMap.get(p.id)
          : (p._order ?? idx) + DEFAULT_PRODUCTS.length,
      })),
    ].sort((a, b) => (a._order ?? 999999) - (b._order ?? 999999));

    const updatedSeeded = Array.from(new Set([...prevSeeded, ...ALL_DEFAULT_IDS]));
    await blobWriteJson(BLOB_CATALOG_PATH, {
      ...doc,
      initialized: true,
      seededIds: updatedSeeded,
      updatedAt: Date.now(),
      products: merged,
    });
    return merged;
  }

  return [...doc.products].sort((a, b) => (a._order ?? 999999) - (b._order ?? 999999));
}

async function blobReplaceAllProducts(products) {
  const normalized = products.map((p, idx) => ({
    ...p,
    _order: p._order ?? idx,
    updatedAt: Date.now(),
  }));
  await blobWriteJson(BLOB_CATALOG_PATH, {
    initialized: true,
    seededIds: ALL_DEFAULT_IDS,
    updatedAt: Date.now(),
    products: normalized,
  });
}

async function blobSaveProduct(product) {
  const doc = await blobReadJson(BLOB_CATALOG_PATH);
  const seededIds = Array.isArray(doc?.seededIds) ? doc.seededIds : ALL_DEFAULT_IDS;
  const list = await blobGetAllProducts();
  const idx = list.findIndex((p) => p.id === product.id);
  const existingOrder = idx >= 0 ? list[idx]._order : null;

  const record = {
    ...product,
    _order: existingOrder ?? product._order ?? Date.now(),
    updatedAt: Date.now(),
  };

  if (idx >= 0) {
    list[idx] = record;
  } else {
    list.push(record);
  }

  await blobWriteJson(BLOB_CATALOG_PATH, {
    initialized: true,
    seededIds,
    updatedAt: Date.now(),
    products: list,
  });

  return record;
}

async function blobDeleteProduct(productId) {
  const doc = await blobReadJson(BLOB_CATALOG_PATH);
  const seededIds = Array.from(
    new Set([...(Array.isArray(doc?.seededIds) ? doc.seededIds : []), ...ALL_DEFAULT_IDS])
  );
  const list = await blobGetAllProducts();
  const filtered = list.filter((p) => p.id !== productId);
  await blobWriteJson(BLOB_CATALOG_PATH, {
    initialized: true,
    seededIds,
    updatedAt: Date.now(),
    products: filtered,
  });
}

// ==================== Driver 2: Upstash Redis / Vercel KV ====================

async function redisCommand(cfg, commandArray) {
  const res = await fetch(cfg.redisUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${cfg.redisToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(commandArray),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Erro Upstash Redis (${res.status}): ${text}`);
  }
  const data = await res.json();
  if (data.error) throw new Error(data.error);
  return data.result;
}

async function redisPipeline(cfg, commands) {
  const res = await fetch(`${cfg.redisUrl}/pipeline`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${cfg.redisToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(commands),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Erro Pipeline Redis (${res.status}): ${text}`);
  }
  const data = await res.json();
  for (const item of data) {
    if (item && item.error) throw new Error(item.error);
  }
  return data.map((item) => item.result);
}

async function redisGetAllProducts(cfg) {
  const [initialized, rawHash] = await redisPipeline(cfg, [
    ["GET", REDIS_META_INIT_KEY],
    ["HGETALL", REDIS_PRODUCTS_KEY],
  ]);

  if (!initialized) {
    const seeded = cloneSeedProducts();
    await redisReplaceAllProducts(cfg, seeded);
    return seeded;
  }

  const products = [];
  if (Array.isArray(rawHash)) {
    for (let i = 0; i < rawHash.length; i += 2) {
      const jsonStr = rawHash[i + 1];
      if (jsonStr) {
        try {
          products.push(JSON.parse(jsonStr));
        } catch {
          // Ignora registro corrompido
        }
      }
    }
  } else if (rawHash && typeof rawHash === "object") {
    for (const val of Object.values(rawHash)) {
      try {
        products.push(typeof val === "string" ? JSON.parse(val) : val);
      } catch {
        // Ignora
      }
    }
  }

  return products.sort((a, b) => (a._order ?? 999999) - (b._order ?? 999999));
}

async function redisReplaceAllProducts(cfg, products) {
  const commands = [["DEL", REDIS_PRODUCTS_KEY]];
  products.forEach((p, idx) => {
    const record = { ...p, _order: p._order ?? idx, updatedAt: Date.now() };
    commands.push(["HSET", REDIS_PRODUCTS_KEY, record.id, JSON.stringify(record)]);
  });
  commands.push(["SET", REDIS_META_INIT_KEY, "1"]);
  await redisPipeline(cfg, commands);
}

async function redisSaveProduct(cfg, product) {
  const existingRaw = await redisCommand(cfg, ["HGET", REDIS_PRODUCTS_KEY, product.id]);
  let existingOrder = null;
  if (existingRaw) {
    try {
      existingOrder = JSON.parse(existingRaw)._order;
    } catch {
      existingOrder = null;
    }
  }

  const record = {
    ...product,
    _order: existingOrder ?? product._order ?? Date.now(),
    updatedAt: Date.now(),
  };

  await redisPipeline(cfg, [
    ["HSET", REDIS_PRODUCTS_KEY, record.id, JSON.stringify(record)],
    ["SET", REDIS_META_INIT_KEY, "1"],
  ]);
  return record;
}

async function redisDeleteProduct(cfg, productId) {
  await redisCommand(cfg, ["HDEL", REDIS_PRODUCTS_KEY, productId]);
}

// ==================== Driver 3: Supabase (PostgREST) ====================

function supabaseHeaders(cfg, extra = {}) {
  return {
    apikey: cfg.supabaseKey,
    Authorization: `Bearer ${cfg.supabaseKey}`,
    "Content-Type": "application/json",
    ...extra,
  };
}

async function supabaseGetMeta(cfg, key) {
  const res = await fetch(
    `${cfg.supabaseUrl}/rest/v1/ramos_meta?key=eq.${encodeURIComponent(key)}&select=value`,
    { headers: supabaseHeaders(cfg) }
  );
  if (!res.ok) return null;
  const rows = await res.json();
  return rows?.[0]?.value ?? null;
}

async function supabaseSetMeta(cfg, key, value) {
  const res = await fetch(`${cfg.supabaseUrl}/rest/v1/ramos_meta`, {
    method: "POST",
    headers: supabaseHeaders(cfg, { Prefer: "resolution=merge-duplicates" }),
    body: JSON.stringify({ key, value, updated_at: new Date().toISOString() }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Erro Supabase Meta (${res.status}): ${text}`);
  }
}

async function supabaseGetAllProducts(cfg) {
  const initialized = await supabaseGetMeta(cfg, "initialized");
  const res = await fetch(
    `${cfg.supabaseUrl}/rest/v1/ramos_products?select=id,data,sort_order&order=sort_order.asc`,
    { headers: supabaseHeaders(cfg) }
  );

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Erro Supabase Products (${res.status}): ${text}`);
  }

  const rows = await res.json();
  if (!initialized && (!rows || rows.length === 0)) {
    const seeded = cloneSeedProducts();
    await supabaseReplaceAllProducts(cfg, seeded);
    return seeded;
  }

  return rows.map((r) => ({ ...r.data, id: r.id, _order: r.sort_order }));
}

async function supabaseReplaceAllProducts(cfg, products) {
  await fetch(`${cfg.supabaseUrl}/rest/v1/ramos_products?id=neq.__none__`, {
    method: "DELETE",
    headers: supabaseHeaders(cfg),
  });

  if (products.length > 0) {
    const payload = products.map((p, idx) => {
      const order = p._order ?? idx;
      return {
        id: p.id,
        sort_order: order,
        data: { ...p, _order: order, updatedAt: Date.now() },
        updated_at: new Date().toISOString(),
      };
    });

    const res = await fetch(`${cfg.supabaseUrl}/rest/v1/ramos_products`, {
      method: "POST",
      headers: supabaseHeaders(cfg, { Prefer: "resolution=merge-duplicates" }),
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Erro ao popular Supabase (${res.status}): ${text}`);
    }
  }

  await supabaseSetMeta(cfg, "initialized", { initialized: true, at: Date.now() });
}

async function supabaseSaveProduct(cfg, product) {
  const existingRes = await fetch(
    `${cfg.supabaseUrl}/rest/v1/ramos_products?id=eq.${encodeURIComponent(product.id)}&select=sort_order`,
    { headers: supabaseHeaders(cfg) }
  );
  const existingRows = existingRes.ok ? await existingRes.json() : [];
  const sortOrder = existingRows?.[0]?.sort_order ?? product._order ?? Date.now();

  const record = { ...product, _order: sortOrder, updatedAt: Date.now() };
  const res = await fetch(`${cfg.supabaseUrl}/rest/v1/ramos_products`, {
    method: "POST",
    headers: supabaseHeaders(cfg, { Prefer: "resolution=merge-duplicates" }),
    body: JSON.stringify({
      id: record.id,
      sort_order: sortOrder,
      data: record,
      updated_at: new Date().toISOString(),
    }),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Erro ao salvar no Supabase (${res.status}): ${text}`);
  }

  await supabaseSetMeta(cfg, "initialized", { initialized: true, at: Date.now() });
  return record;
}

async function supabaseDeleteProduct(cfg, productId) {
  const res = await fetch(
    `${cfg.supabaseUrl}/rest/v1/ramos_products?id=eq.${encodeURIComponent(productId)}`,
    {
      method: "DELETE",
      headers: supabaseHeaders(cfg),
    }
  );
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Erro ao excluir no Supabase (${res.status}): ${text}`);
  }
}

// ==================== API Unificada de Storage ====================

export async function getCloudProducts() {
  const cfg = getStorageConfig();
  if (!cfg.configured) {
    return { configured: false, driver: "none", label: cfg.label, products: cloneSeedProducts() };
  }

  let products;
  if (cfg.driver === "vercel-blob") {
    products = await blobGetAllProducts();
  } else if (cfg.driver === "upstash-redis") {
    products = await redisGetAllProducts(cfg);
  } else {
    products = await supabaseGetAllProducts(cfg);
  }

  return { configured: true, driver: cfg.driver, label: cfg.label, products };
}

export async function saveCloudProduct(product) {
  const cfg = getStorageConfig();
  if (!cfg.configured) throw new Error("Banco em nuvem não configurado.");

  if (cfg.driver === "vercel-blob") return blobSaveProduct(product);
  if (cfg.driver === "upstash-redis") return redisSaveProduct(cfg, product);
  return supabaseSaveProduct(cfg, product);
}

export async function replaceCloudProducts(products) {
  const cfg = getStorageConfig();
  if (!cfg.configured) throw new Error("Banco em nuvem não configurado.");

  if (cfg.driver === "vercel-blob") {
    await blobReplaceAllProducts(products);
  } else if (cfg.driver === "upstash-redis") {
    await redisReplaceAllProducts(cfg, products);
  } else {
    await supabaseReplaceAllProducts(cfg, products);
  }
}

export async function deleteCloudProduct(productId) {
  const cfg = getStorageConfig();
  if (!cfg.configured) throw new Error("Banco em nuvem não configurado.");

  if (cfg.driver === "vercel-blob") {
    await blobDeleteProduct(productId);
  } else if (cfg.driver === "upstash-redis") {
    await redisDeleteProduct(cfg, productId);
  } else {
    await supabaseDeleteProduct(cfg, productId);
  }
}

export async function resetCloudProductsToDefault() {
  const seeded = cloneSeedProducts();
  await replaceCloudProducts(seeded);
  return seeded;
}

export async function getAdminCredentials() {
  const cfg = getStorageConfig();
  const fallback = {
    username: DEFAULT_ADMIN_USER,
    passwordHash: DEFAULT_ADMIN_PASS
      ? crypto.createHash("sha256").update(`ramos_salt_231::${DEFAULT_ADMIN_PASS}`, "utf8").digest("hex")
      : "",
  };

  if (!cfg.configured) return fallback;

  try {
    if (cfg.driver === "vercel-blob") {
      const val = await blobReadJson(BLOB_CREDS_PATH);
      if (val?.username && val?.passwordHash) return val;
    } else if (cfg.driver === "upstash-redis") {
      const raw = await redisCommand(cfg, ["GET", REDIS_META_CREDS_KEY]);
      if (raw) {
        const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
        if (parsed?.username && parsed?.passwordHash) return parsed;
      }
    } else if (cfg.driver === "supabase") {
      const val = await supabaseGetMeta(cfg, "admin_creds");
      if (val?.username && val?.passwordHash) return val;
    }
  } catch {
    // Usa credencial padrão caso registro ainda não exista
  }

  return fallback;
}

export async function saveAdminCredentials(newUsername, newPassword) {
  const cfg = getStorageConfig();
  if (!cfg.configured) throw new Error("Banco em nuvem não configurado.");

  const creds = {
    username: (newUsername || DEFAULT_ADMIN_USER).trim().toLowerCase(),
    passwordHash: hashPasswordServer(newPassword),
    updatedAt: Date.now(),
  };

  if (cfg.driver === "vercel-blob") {
    await blobWriteJson(BLOB_CREDS_PATH, creds);
  } else if (cfg.driver === "upstash-redis") {
    await redisCommand(cfg, ["SET", REDIS_META_CREDS_KEY, JSON.stringify(creds)]);
  } else if (cfg.driver === "supabase") {
    await supabaseSetMeta(cfg, "admin_creds", creds);
  }

  return creds;
}
