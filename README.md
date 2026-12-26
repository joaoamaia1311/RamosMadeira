# Ramos Madeireira LTD — Catálogo Digital & Orçamento via WhatsApp

Site oficial de catálogo e orçamentos da **Ramos Madeireira LTD** (Balsas - MA), construído com foco em velocidade máxima (HTML5 + CSS Editorial + ES Modules nativos) e **API Serverless na Vercel** com banco de dados privado em nuvem para gestão de produtos em tempo real.

## Estrutura do Projeto

- `index.html` — Página principal, vitrine, modal de detalhes, gaveta de orçamento e área de gestão.
- `css/styles.css` — Design system editorial de marcenaria (`Fraunces` + `Inter`), responsivo e leve.
- `js/catalog.js` — Configurações da loja e catálogo base de fábrica (28 produtos).
- `js/app.js` — Busca instantânea, filtros por categoria/promoção, ordenação, variantes de cor e carrinho integrado ao WhatsApp.
- `js/db.js` — Camada híbrida de dados (API Cloud `/api/catalog` + cache local `IndexedDB` + compressão automática de fotos em WebP/JPEG).
- `js/admin.js` — Painel administrativo autenticado.
- `api/catalog.js`, `api/auth.js`, `api/_storage.js` — Vercel Serverless Functions (Node 20+) com suporte a **Vercel Blob Private Storage**, **Upstash Redis** e **Supabase**, autenticação `HMAC-SHA256` e hash `scrypt` com salt aleatório.
- `assets/images/` — Logo oficial e fotos otimizadas dos móveis.

## Variáveis de Ambiente (Vercel)

Consulte `.env.example` para a referência das variáveis configuradas como **Sensitive / Encrypted** no painel da Vercel (`BLOB_READ_WRITE_TOKEN`, `ADMIN_SECRET`, `ADMIN_DEFAULT_USER`, `ADMIN_DEFAULT_PASSWORD`).
