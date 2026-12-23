/**
 * Camada Híbrida de Persistência (Cloud API + Cache Local IndexedDB) — Ramos Madeireira LTD
 * -----------------------------------------------------------------------------------------
 * 1) Em produção na Vercel com Storage conectado (Upstash Redis ou Supabase):
 *    Lê e grava todos os produtos diretamente na nuvem via `/api/catalog` e `/api/auth`,
 *    para que todos os clientes vejam imediatamente os móveis adicionados/editados,
 *    mantendo cópia local em IndexedDB para carregamento instantâneo.
 * 2) Em ambiente local (ou antes de conectar o Storage na Vercel):
 *    Salva perfeitamente no IndexedDB local (com correção do bug de auto-commit de transação).
 */

import { PRODUCTS as DEFAULT_PRODUCTS } from "./catalog.js";

const DB_NAME = "RamosMadeireiraDB";
const DB_VERSION = 1;
const STORE_PRODUCTS = "products";
const STORE_META = "meta";

const ADMIN_TOKEN_KEY = "ramos_admin_token_v1";
const DEFAULT_ADMIN_USER = "ramos";

let dbPromise = null;

const cloudStatus = {
  checked: false,
  apiAvailable: false,
  configured: false,
  driver: "none",
  driverLabel: "Modo Local (IndexedDB)",
};

export function getCloudStatus() {
  return { ...cloudStatus };
}

export function getAdminToken() {
  try {
    return localStorage.getItem(ADMIN_TOKEN_KEY) || "";
  } catch {
    return "";
  }
}

export function setAdminToken(token) {
  try {
    if (token) {
      localStorage.setItem(ADMIN_TOKEN_KEY, token);
    } else {
      localStorage.removeItem(ADMIN_TOKEN_KEY);
    }
  } catch {
    // Ignora bloqueio de storage privado
  }
}

// ==================== IndexedDB Local (Corrigido) ====================

function openDB() {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains(STORE_PRODUCTS)) {
        db.createObjectStore(STORE_PRODUCTS, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: "key" });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      dbPromise = null;
      reject(request.error);
    };
  });

  return dbPromise;
}

function txPromise(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("Transação cancelada"));
  });
}

function reqPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function cloneDefaultProducts() {
  return DEFAULT_PRODUCTS.map((p, idx) => ({
    ...structuredClone(p),
    _order: idx,
  }));
}

async function writeLocalProducts(products) {
  const db = await openDB();
  const tx = db.transaction([STORE_PRODUCTS, STORE_META], "readwrite");
  const prodStore = tx.objectStore(STORE_PRODUCTS);
  const metaStore = tx.objectStore(STORE_META);

  prodStore.clear();
  products.forEach((p, idx) => {
    prodStore.put({ ...p, _order: p._order ?? idx });
  });
  metaStore.put({ key: "initialized", value: true, updatedAt: Date.now() });

  await txPromise(tx);
}

async function readLocalProducts() {
  try {
    const db = await openDB();
    const tx = db.transaction([STORE_PRODUCTS, STORE_META], "readonly");
    // IMPORTANTE: As duas requisições DEVEM ser disparadas no mesmo tick síncrono
    // antes de qualquer `await`, evitando TransactionInactiveError no IndexedDB!
    const initReq = tx.objectStore(STORE_META).get("initialized");
    const itemsReq = tx.objectStore(STORE_PRODUCTS).getAll();
    const [initialized, items] = await Promise.all([
      reqPromise(initReq),
      reqPromise(itemsReq),
    ]);

    if (!initialized || !initialized.value) {
      const seeded = cloneDefaultProducts();
      await writeLocalProducts(seeded);
      return seeded;
    }

    return items.sort((a, b) => (a._order ?? 999999) - (b._order ?? 999999));
  } catch (err) {
    console.warn("IndexedDB indisponível, usando catálogo padrão em memória:", err);
    return cloneDefaultProducts();
  }
}

async function saveLocalProduct(product) {
  const db = await openDB();
  // Lê ordem existente em transação própria e grava em seguida
  let existingOrder = null;
  try {
    const readTx = db.transaction(STORE_PRODUCTS, "readonly");
    const existing = await reqPromise(readTx.objectStore(STORE_PRODUCTS).get(product.id));
    existingOrder = existing?._order ?? null;
  } catch {
    existingOrder = null;
  }

  const record = {
    ...product,
    _order: existingOrder ?? product._order ?? Date.now(),
    updatedAt: Date.now(),
  };

  const writeTx = db.transaction([STORE_PRODUCTS, STORE_META], "readwrite");
  writeTx.objectStore(STORE_PRODUCTS).put(record);
  writeTx.objectStore(STORE_META).put({ key: "initialized", value: true, updatedAt: Date.now() });
  await txPromise(writeTx);

  return record;
}

async function deleteLocalProduct(productId) {
  const db = await openDB();
  const tx = db.transaction(STORE_PRODUCTS, "readwrite");
  tx.objectStore(STORE_PRODUCTS).delete(productId);
  await txPromise(tx);
}

// ==================== Comunicação com a API Serverless (/api/*) ====================

async function apiFetch(path, options = {}) {
  const headers = {
    "Content-Type": "application/json",
    ...(options.headers || {}),
  };

  const token = getAdminToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const response = await fetch(path, {
    ...options,
    cache: "no-store",
    headers,
  });

  const contentType = response.headers.get("content-type") || "";
  if (!contentType.includes("application/json")) {
    throw new Error("API Serverless indisponível neste servidor local.");
  }

  const data = await response.json();
  if (!response.ok || data.ok === false) {
    const err = new Error(data.error || `Erro HTTP ${response.status}`);
    err.status = response.status;
    throw err;
  }
  return data;
}

// ==================== Operações Públicas do Catálogo ====================

export async function getAllProducts() {
  try {
    const data = await apiFetch("/api/catalog", { method: "GET" });
    cloudStatus.checked = true;
    cloudStatus.apiAvailable = true;
    cloudStatus.configured = Boolean(data.configured);
    cloudStatus.driver = data.driver || "none";
    cloudStatus.driverLabel = data.configured
      ? data.driverLabel || "Nuvem Ativa"
      : "Modo Local (Conecte o Storage na Vercel)";

    if (data.configured && Array.isArray(data.products)) {
      const sorted = [...data.products].sort(
        (a, b) => (a._order ?? 999999) - (b._order ?? 999999)
      );
      // Atualiza cache local silenciosamente
      writeLocalProducts(sorted).catch(() => {});
      return sorted;
    }
  } catch {
    cloudStatus.checked = true;
    cloudStatus.apiAvailable = false;
    cloudStatus.configured = false;
    cloudStatus.driver = "none";
    cloudStatus.driverLabel = "Modo Local (IndexedDB)";
  }

  return readLocalProducts();
}

export async function saveProduct(product) {
  if (cloudStatus.configured) {
    const data = await apiFetch("/api/catalog", {
      method: "POST",
      body: JSON.stringify({ action: "save", product }),
    });
    const saved = data.product || product;
    await saveLocalProduct(saved).catch(() => {});
    return saved;
  }

  return saveLocalProduct(product);
}

export async function deleteProduct(productId) {
  if (cloudStatus.configured) {
    await apiFetch(`/api/catalog?id=${encodeURIComponent(productId)}`, {
      method: "DELETE",
    });
    await deleteLocalProduct(productId).catch(() => {});
    return;
  }

  await deleteLocalProduct(productId);
}

export async function replaceAllProducts(products) {
  if (cloudStatus.configured) {
    await apiFetch("/api/catalog", {
      method: "POST",
      body: JSON.stringify({ action: "replaceAll", products }),
    });
  }
  await writeLocalProducts(products);
}

export async function resetCatalogToDefault() {
  if (cloudStatus.configured) {
    const data = await apiFetch("/api/catalog", {
      method: "POST",
      body: JSON.stringify({ action: "resetDefault" }),
    });
    const seeded = data.products || cloneDefaultProducts();
    await writeLocalProducts(seeded).catch(() => {});
    return seeded;
  }

  const seeded = cloneDefaultProducts();
  await writeLocalProducts(seeded);
  return seeded;
}

export async function syncLocalCatalogToCloud(products) {
  const data = await apiFetch("/api/catalog", {
    method: "POST",
    body: JSON.stringify({ action: "replaceAll", products }),
  });
  return data;
}

// ==================== Autenticação do Dono ====================

export async function hashPassword(text) {
  if (window.crypto && window.crypto.subtle) {
    const data = new TextEncoder().encode(`ramos_salt_231::${text}`);
    const hashBuffer = await window.crypto.subtle.digest("SHA-256", data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  let h = 2166136261;
  const str = `ramos_salt_231::${text}`;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

async function getStoredLocalCredentials() {
  try {
    const db = await openDB();
    const tx = db.transaction(STORE_META, "readonly");
    const creds = await reqPromise(tx.objectStore(STORE_META).get("admin_creds"));
    if (creds && creds.username && creds.passwordHash) {
      return creds;
    }
  } catch {
    // fallback
  }
  const defaultHash = await hashPassword("madeira231");
  return {
    key: "admin_creds",
    username: DEFAULT_ADMIN_USER,
    passwordHash: defaultHash,
  };
}

export async function verifyAdminLogin(username, password) {
  // Tenta autenticar na API Serverless (gera token assinado para salvar na nuvem)
  try {
    const data = await apiFetch("/api/auth", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    });
    if (data.ok && data.token) {
      setAdminToken(data.token);
      if (typeof data.cloudConfigured === "boolean") {
        cloudStatus.apiAvailable = true;
        cloudStatus.configured = data.cloudConfigured;
        cloudStatus.driver = data.driver || cloudStatus.driver;
        cloudStatus.driverLabel = data.cloudConfigured
          ? data.driverLabel || "Nuvem Ativa"
          : "Modo Local (Conecte o Storage na Vercel)";
      }
      return true;
    }
  } catch (err) {
    if (err.status === 401) {
      return false;
    }
    // Se a API não existir (ex: abrindo via Live Server estático), valida localmente
  }

  const creds = await getStoredLocalCredentials();
  const inputHash = await hashPassword(password);
  return (
    username.trim().toLowerCase() === creds.username.toLowerCase() &&
    inputHash === creds.passwordHash
  );
}

export async function updateAdminCredentials(newUsername, newPassword) {
  if (cloudStatus.configured) {
    const data = await apiFetch("/api/auth", {
      method: "PUT",
      body: JSON.stringify({ username: newUsername, password: newPassword }),
    });
    if (data.token) {
      setAdminToken(data.token);
    }
  }

  const db = await openDB();
  const tx = db.transaction(STORE_META, "readwrite");
  const passwordHash = await hashPassword(newPassword);
  tx.objectStore(STORE_META).put({
    key: "admin_creds",
    username: newUsername.trim().toLowerCase() || DEFAULT_ADMIN_USER,
    passwordHash,
    updatedAt: Date.now(),
  });
  await txPromise(tx);
}

// ==================== Otimização Rápida de Upload de Imagens (WebP / JPEG) ====================

/**
 * Converte imagem enviada do celular ou PC para WebP (ou JPEG fallback)
 * redimensionada (máx 900px), reduzindo fotos de 5MB+ para ~65KB em milissegundos.
 */
export function compressImageFile(file, maxSize = 900, quality = 0.82) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith("image/")) {
      reject(new Error("Selecione um arquivo de imagem válido (JPG, PNG ou WebP)."));
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Erro ao ler a imagem."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Não foi possível processar esta imagem."));
      img.onload = () => {
        let { width, height } = img;
        if (width > maxSize || height > maxSize) {
          if (width >= height) {
            height = Math.round((height * maxSize) / width);
            width = maxSize;
          } else {
            width = Math.round((width * maxSize) / height);
            height = maxSize;
          }
        }

        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);

        // Prefere WebP (muito mais leve e rápido na nuvem); faz fallback para JPEG se o browser não suportar
        let dataUrl = canvas.toDataURL("image/webp", quality);
        if (!dataUrl.startsWith("data:image/webp")) {
          dataUrl = canvas.toDataURL("image/jpeg", quality);
        }
        resolve(dataUrl);
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}
