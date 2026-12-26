/**
 * Endpoint Serverless do Catálogo — /api/catalog
 * GET    /api/catalog        -> Lista produtos salvos na nuvem (+ status do driver)
 * POST   /api/catalog        -> Cria/atualiza 1 produto, importa lista (bulk) ou reseta padrão (requer token)
 * DELETE /api/catalog?id=... -> Remove um produto do catálogo na nuvem (requer token)
 */

import { metric } from "@vercel/functions";
import {
  getStorageConfig,
  getCloudProducts,
  saveCloudProduct,
  replaceCloudProducts,
  deleteCloudProduct,
  resetCloudProductsToDefault,
  verifyAdminRequest,
  readJsonBody,
} from "./_storage.js";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  const startedAt = performance.now();
  const cfg = getStorageConfig();

  try {
    if (req.method === "GET") {
      const result = await getCloudProducts();
      metric("catalog.read", 1, { outcome: "success", driver: result.driver });
      return res.status(200).json({
        ok: true,
        configured: result.configured,
        driver: result.driver,
        driverLabel: result.label,
        products: result.products,
      });
    }

    if (!cfg.configured) {
      return res.status(503).json({
        ok: false,
        configured: false,
        error: "Banco de dados em nuvem ainda não conectado na Vercel.",
      });
    }

    const authorized = await verifyAdminRequest(req);
    if (!authorized) {
      metric("catalog.mutation", 1, { outcome: "unauthorized", driver: cfg.driver });
      return res.status(401).json({
        ok: false,
        error: "Não autorizado. Faça login novamente no painel.",
      });
    }

    if (req.method === "POST") {
      const body = await readJsonBody(req);
      const action = body.action || "save";

      if (action === "save") {
        if (!body.product || !body.product.id || !body.product.name) {
          return res.status(400).json({ ok: false, error: "Dados do produto inválidos." });
        }
        const saved = await saveCloudProduct(body.product);
        metric("catalog.mutation", 1, { action: "save", outcome: "success", driver: cfg.driver });
        return res.status(200).json({ ok: true, product: saved });
      }

      if (action === "replaceAll") {
        if (!Array.isArray(body.products)) {
          return res.status(400).json({ ok: false, error: "Lista de produtos inválida." });
        }
        await replaceCloudProducts(body.products);
        metric("catalog.mutation", 1, { action: "replace_all", outcome: "success", driver: cfg.driver });
        return res.status(200).json({ ok: true, count: body.products.length });
      }

      if (action === "resetDefault") {
        const seeded = await resetCloudProductsToDefault();
        metric("catalog.mutation", 1, { action: "reset_default", outcome: "success", driver: cfg.driver });
        return res.status(200).json({ ok: true, products: seeded });
      }

      return res.status(400).json({ ok: false, error: "Ação desconhecida." });
    }

    if (req.method === "DELETE") {
      const urlObj = new URL(req.url, "http://localhost");
      const id = req.query?.id || urlObj.searchParams.get("id");
      if (!id) {
        return res.status(400).json({ ok: false, error: "Informe o ID do produto." });
      }
      await deleteCloudProduct(id);
      metric("catalog.mutation", 1, { action: "delete", outcome: "success", driver: cfg.driver });
      return res.status(200).json({ ok: true, deletedId: id });
    }

    res.setHeader("Allow", "GET, POST, DELETE");
    return res.status(405).json({ ok: false, error: "Método não permitido." });
  } catch (err) {
    console.error("Erro em /api/catalog:", err);
    metric("catalog.mutation", 1, { outcome: "error", driver: cfg.driver });
    const status = err?.statusCode || 500;
    return res.status(status).json({
      ok: false,
      error: status === 413 ? err.message : "Erro interno ao acessar o banco do catálogo.",
    });
  } finally {
    metric("catalog.duration_ms", performance.now() - startedAt, {
      method: req.method || "UNKNOWN",
      driver: cfg.driver,
    });
  }
}
