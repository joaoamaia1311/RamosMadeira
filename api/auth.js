/**
 * Endpoint Serverless de Autenticação do Dono — /api/auth
 * POST /api/auth -> Valida login e retorna token assinado (HMAC-SHA256)
 * PUT  /api/auth -> Atualiza usuário e senha do dono na nuvem (requer token)
 */

import { metric } from "@vercel/functions";
import {
  getStorageConfig,
  getAdminCredentials,
  saveAdminCredentials,
  verifyPasswordServer,
  createAdminToken,
  verifyAdminRequest,
  readJsonBody,
} from "./_storage.js";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  const startedAt = performance.now();

  try {
    const cfg = getStorageConfig();

    if (req.method === "POST") {
      const body = await readJsonBody(req, 16 * 1024);
      const username = String(body.username || "").trim().toLowerCase();
      const password = String(body.password || "");

      const creds = await getAdminCredentials();
      const validUser = username && username === creds.username.toLowerCase();
      const validPass = verifyPasswordServer(password, creds.passwordHash);

      if (!validUser || !validPass) {
        await new Promise((r) => setTimeout(r, 400 + Math.floor(Math.random() * 150)));
        metric("admin.login", 1, { outcome: "invalid_credentials" });
        return res.status(401).json({ ok: false, error: "Usuário ou senha incorretos." });
      }

      const token = createAdminToken(creds.username, creds.passwordHash);
      metric("admin.login", 1, { outcome: "success", driver: cfg.driver });
      return res.status(200).json({
        ok: true,
        token,
        username: creds.username,
        cloudConfigured: cfg.configured,
        driver: cfg.driver,
        driverLabel: cfg.label,
      });
    }

    if (req.method === "PUT") {
      if (!cfg.configured) {
        return res.status(400).json({
          ok: false,
          error: "Banco em nuvem não configurado na Vercel.",
        });
      }

      const authorized = await verifyAdminRequest(req);
      if (!authorized) {
        metric("admin.credentials_update", 1, { outcome: "unauthorized" });
        return res.status(401).json({ ok: false, error: "Sessão expirada. Faça login novamente." });
      }

      const body = await readJsonBody(req, 16 * 1024);
      const newUsername = String(body.username || "").trim().toLowerCase();
      const newPassword = String(body.password || "");

      if (!newUsername || newPassword.length < 6) {
        return res.status(400).json({
          ok: false,
          error: "Informe um usuário válido e senha com no mínimo 6 caracteres.",
        });
      }

      const updated = await saveAdminCredentials(newUsername, newPassword);
      const token = createAdminToken(updated.username, updated.passwordHash);
      metric("admin.credentials_update", 1, { outcome: "success", driver: cfg.driver });

      return res.status(200).json({
        ok: true,
        token,
        username: updated.username,
      });
    }

    res.setHeader("Allow", "POST, PUT");
    return res.status(405).json({ ok: false, error: "Método não permitido." });
  } catch (err) {
    console.error("Erro em /api/auth:", err);
    metric("admin.login", 1, { outcome: "error" });
    const status = err?.statusCode || 500;
    return res.status(status).json({
      ok: false,
      error: status === 413 ? err.message : "Erro interno na autenticação.",
    });
  } finally {
    metric("admin.auth_duration_ms", performance.now() - startedAt);
  }
}
