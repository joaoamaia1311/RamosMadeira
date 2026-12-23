# Ramos Madeireira LTD — Catálogo Digital & Orçamento via WhatsApp

Site oficial de catálogo e orçamentos da **Ramos Madeireira LTD** (Balsas - MA), construído com foco em velocidade máxima (0ms de build, HTML5 + CSS Editorial + ES Modules nativos) e **API Serverless na Vercel** com banco de dados em nuvem para gestão de produtos em tempo real.

## Estrutura do Projeto

- `index.html` — Página principal, vitrine, modal de detalhes, gaveta de orçamento e painel administrativo oculto.
- `css/styles.css` — Design system editorial de marcenaria (`Fraunces` + `Inter`), responsivo e leve.
- `js/catalog.js` — Configurações da loja e catálogo base de fábrica (28 produtos).
- `js/app.js` — Busca instantânea, filtros por categoria/promoção, ordenação, variantes de cor e carrinho integrado ao WhatsApp.
- `js/db.js` — Camada híbrida de dados (API Cloud `/api/catalog` + cache local `IndexedDB` + compressão automática de fotos em WebP/JPEG).
- `js/admin.js` — Painel administrativo oculto do proprietário.
- `api/catalog.js`, `api/auth.js`, `api/_storage.js` — Vercel Serverless Functions (Node 20+, zero dependências externas) com suporte automático a **Upstash Redis (Vercel Storage)** e **Supabase**.
- `assets/images/` — Logo oficial e fotos otimizadas dos móveis (`p01.jpg` a `p44.jpg`).

## Acesso ao Painel Administrativo (Oculto)

Para abrir o painel de gestão no celular ou computador:
1. Clique **5 vezes rápidas** na logo do topo (ou no texto de copyright do rodapé); **ou**
2. Pressione `Ctrl + Shift + L` no computador; **ou**
3. Acesse adicionando `#painel-dono` ao final do link.

- **Usuário padrão:** `ramos`
- **Senha padrão:** `madeira231` *(recomendado alterar na aba "Banco & Senha" após conectar na Vercel)*

## Como Hospedar na Vercel com Banco de Dados Ativo (30 segundos)

1. Suba este repositório para o seu **GitHub** e importe o projeto na **Vercel**.
2. No painel do projeto dentro da Vercel, clique na aba **Storage** &rarr; **Create Database** &rarr; selecione **Upstash (Serverless Redis — plano Free)** e clique em **Connect**.
3. Faça um **Redeploy** (ou aguarde o deploy automático): a Vercel injeta `UPSTASH_REDIS_REST_URL` e `UPSTASH_REDIS_REST_TOKEN` sozinha. Pronto! Todo móvel adicionado, editado ou excluído no painel administrativo ficará salvo permanentemente na nuvem para todos os clientes.
