/**
 * Painel Administrativo Oculto do Dono — Ramos Madeireira LTD
 * Permite adicionar produtos (com upload otimizado de imagens), editar itens existentes,
 * controlar preços e promoções rapidamente, sincronizar com banco em nuvem na Vercel,
 * fazer backup e alterar a senha.
 */

import { STORE_CONFIG, CATEGORIES } from "./catalog.js";
import {
  saveProduct,
  deleteProduct,
  replaceAllProducts,
  resetCatalogToDefault,
  syncLocalCatalogToCloud,
  verifyAdminLogin,
  updateAdminCredentials,
  compressImageFile,
  getCloudStatus,
  getAdminToken,
  setAdminToken,
} from "./db.js";

const SESSION_KEY = "ramos_admin_session_v1";

const adminState = {
  isAuthenticated:
    sessionStorage.getItem(SESSION_KEY) === "1" || Boolean(getAdminToken()),
  activeTab: "products",
  search: "",
  categoryFilter: "todos",
  editingProductId: null,
  formVariants: [], // [{ label, colorHex, image }]
  formGallery: [], // [imageSrc, ...]
  isSaving: false,
};

let getProductsRef = () => [];
let onCatalogChangedRef = async () => {};
let showToastRef = () => {};

function escapeHtml(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function slugifyId(text) {
  const base = text
    .toString()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")
    .slice(0, 36);
  return `${base || "item"}-${Date.now().toString(36).slice(-4)}`;
}

function calcDiscount(price, oldPrice) {
  if (!oldPrice || !price || oldPrice <= price) return 0;
  return Math.round(((oldPrice - price) / oldPrice) * 100);
}

// ==================== Indicador de Status do Banco na Nuvem ====================

export function refreshAdminUI() {
  renderCloudStatusUI();
  const panelBackdrop = document.getElementById("adminPanelBackdrop");
  if (panelBackdrop && !panelBackdrop.hidden) {
    renderAdminProductsList();
  }
}

function renderCloudStatusUI() {
  const pill = document.getElementById("adminCloudStatusPill");
  const pillText = document.getElementById("adminCloudStatusText");
  const heading = document.getElementById("cloudSyncHeading");
  const desc = document.getElementById("cloudSyncDesc");
  const syncBtn = document.getElementById("syncLocalToCloudBtn");

  if (!pill || !pillText) return;

  const status = getCloudStatus();
  pill.classList.remove("is-cloud", "is-local");

  if (status.configured) {
    pill.classList.add("is-cloud");
    pillText.textContent = `Nuvem Ativa (${status.driverLabel})`;
    if (heading) heading.textContent = `Banco em Nuvem Conectado — ${status.driverLabel}`;
    if (desc) {
      desc.innerHTML =
        `Todos os móveis, fotos, preços e promoções salvos aqui ficam gravados permanentemente na nuvem e aparecem na mesma hora para qualquer cliente que acessar o site.`;
    }
    if (syncBtn) syncBtn.hidden = false;
  } else {
    pill.classList.add("is-local");
    pillText.textContent = "Salvo Local (Conecte Storage na Vercel)";
    if (heading) heading.textContent = "Modo Local Ativo (IndexedDB) — Como ativar Nuvem na Vercel";
    if (desc) {
      desc.innerHTML =
        `Neste momento as alterações ficam salvas neste navegador. Para que novos itens apareçam para <strong>todos os clientes</strong> na Vercel: abra seu projeto na Vercel &rarr; aba <strong>Storage</strong> &rarr; <strong>Create Database</strong> &rarr; <strong>Upstash Redis</strong> (gratuito) e clique em <strong>Connect</strong>. O site detectará automaticamente!`;
    }
    if (syncBtn) syncBtn.hidden = true;
  }
}

// ==================== Abrir / Fechar Modais ====================

export function openSecretAccess() {
  if (adminState.isAuthenticated) {
    openAdminPanel();
  } else {
    openLoginModal();
  }
}

function openLoginModal() {
  const backdrop = document.getElementById("adminLoginBackdrop");
  const errorEl = document.getElementById("adminLoginError");
  const form = document.getElementById("adminLoginForm");
  form.reset();
  errorEl.hidden = true;
  backdrop.hidden = false;
  backdrop.setAttribute("aria-hidden", "false");
  document.body.style.overflow = "hidden";
  setTimeout(() => document.getElementById("adminUser").focus(), 60);
}

export function closeLoginModal() {
  const backdrop = document.getElementById("adminLoginBackdrop");
  if (!backdrop || backdrop.hidden) return;
  backdrop.hidden = true;
  backdrop.setAttribute("aria-hidden", "true");
  document.body.style.overflow = "";
}

function openAdminPanel() {
  const backdrop = document.getElementById("adminPanelBackdrop");
  backdrop.hidden = false;
  backdrop.setAttribute("aria-hidden", "false");
  document.body.style.overflow = "hidden";
  renderCloudStatusUI();
  populateCategorySelects();
  renderAdminProductsList();
}

export function closeAdminPanel() {
  const backdrop = document.getElementById("adminPanelBackdrop");
  if (!backdrop || backdrop.hidden) return;
  backdrop.hidden = true;
  backdrop.setAttribute("aria-hidden", "true");
  document.body.style.overflow = "";
}

function switchAdminTab(tabName) {
  adminState.activeTab = tabName;
  document.querySelectorAll(".admin-tab").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.adminTab === tabName);
  });
  document.getElementById("adminTabProducts").hidden = tabName !== "products";
  document.getElementById("adminTabForm").hidden = tabName !== "form";
  document.getElementById("adminTabSettings").hidden = tabName !== "settings";
  if (tabName === "settings") {
    renderCloudStatusUI();
  }
}

function handleAuthErrorIfNeeded(err) {
  if (err && err.status === 401) {
    adminState.isAuthenticated = false;
    sessionStorage.removeItem(SESSION_KEY);
    setAdminToken("");
    closeAdminPanel();
    openLoginModal();
    showToastRef("Sua sessão expirou. Faça login novamente.");
    return true;
  }
  return false;
}

// ==================== Categorias ====================

function populateCategorySelects() {
  const realCats = CATEGORIES.filter((c) => c.id !== "todos");

  const filterSelect = document.getElementById("adminCategoryFilter");
  filterSelect.innerHTML = [
    `<option value="todos">Todas as categorias</option>`,
    ...realCats.map((c) => `<option value="${c.id}">${escapeHtml(c.label)}</option>`),
  ].join("");
  filterSelect.value = adminState.categoryFilter;

  const formSelect = document.getElementById("prodCategory");
  const prevVal = formSelect.value;
  formSelect.innerHTML = realCats
    .map((c) => `<option value="${c.id}">${escapeHtml(c.label)}</option>`)
    .join("");
  if (prevVal && realCats.some((c) => c.id === prevVal)) {
    formSelect.value = prevVal;
  }
}

// ==================== Aba 1: Lista + Controle Rápido de Preços/Promoções ====================

function renderAdminProductsList() {
  const listEl = document.getElementById("adminProductsList");
  const products = getProductsRef();
  const q = adminState.search.trim().toLowerCase();

  const filtered = products.filter((p) => {
    if (adminState.categoryFilter !== "todos" && p.category !== adminState.categoryFilter) {
      return false;
    }
    if (q) {
      const hay = `${p.name} ${p.categoryLabel} ${p.dimensions} ${p.badge || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (filtered.length === 0) {
    listEl.innerHTML = `<p style="color: var(--text-muted); text-align: center; padding: 24px 0;">Nenhum produto encontrado com este filtro.</p>`;
    return;
  }

  listEl.innerHTML = filtered
    .map((p) => {
      const thumb = p.variants?.[0]?.image || "assets/images/logo.jpg";
      const disc = calcDiscount(p.price, p.oldPrice);
      return `
        <div class="admin-prod-row" data-prod-id="${escapeHtml(p.id)}">
          <img src="${thumb}" alt="${escapeHtml(p.name)}" class="admin-prod-thumb" loading="lazy" />

          <div class="admin-prod-info">
            <h4 class="admin-prod-title">${escapeHtml(p.name)}</h4>
            <div class="admin-prod-meta">
              ${escapeHtml(p.categoryLabel)} • ${escapeHtml(p.dimensions || "")}
              ${disc > 0 ? `<span class="admin-promo-tag">-${disc}% PROMO</span>` : ""}
              ${p.onRequest ? `<span class="admin-promo-tag" style="background:#efe8dd;color:#6e350e;">Sob Consulta</span>` : ""}
            </div>

            <div class="admin-quick-price">
              <label class="quick-field">
                Preço (R$)
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  class="js-quick-price"
                  value="${p.price != null ? p.price : ""}"
                  ${p.onRequest ? "disabled" : ""}
                />
              </label>

              <label class="quick-field">
                De (Promo)
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  class="js-quick-oldprice"
                  placeholder="Sem promo"
                  value="${p.oldPrice != null ? p.oldPrice : ""}"
                  ${p.onRequest ? "disabled" : ""}
                />
              </label>

              <label class="quick-field">
                Selo
                <input
                  type="text"
                  class="badge-input js-quick-badge"
                  placeholder="Ex: Promoção"
                  value="${escapeHtml(p.badge || "")}"
                />
              </label>
            </div>
          </div>

          <div class="admin-prod-actions">
            <button type="button" class="btn btn-primary btn-sm" data-admin-action="quick-save" data-id="${escapeHtml(p.id)}">
              Salvar Preço
            </button>
            <button type="button" class="btn btn-outline-dark btn-sm" data-admin-action="edit" data-id="${escapeHtml(p.id)}">
              Editar
            </button>
            <button type="button" class="btn btn-danger-outline btn-sm" data-admin-action="delete" data-id="${escapeHtml(p.id)}">
              Excluir
            </button>
          </div>
        </div>
      `;
    })
    .join("");
}

// ==================== Aba 2: Formulário de Novo / Editar Produto ====================

function resetProductForm() {
  adminState.editingProductId = null;
  document.getElementById("adminProductForm").reset();
  document.getElementById("prodEditId").value = "";
  document.getElementById("prodMaterial").value = "100% Madeira Maciça";
  document.getElementById("prodPrice").disabled = false;
  document.getElementById("prodOldPrice").disabled = false;
  document.getElementById("prodDiscountPreview").textContent = "";
  document.getElementById("adminFormHeading").textContent = "Cadastrar Novo Móvel no Catálogo";
  document.getElementById("adminSaveProductBtn").textContent = "Salvar no Catálogo";
  document.getElementById("adminCancelEditBtn").hidden = true;
  document.getElementById("adminFormTabBtn").textContent = "+ Novo Produto";
  document.getElementById("variantsSectionBox")?.classList.remove("upload-highlight-error");

  adminState.formVariants = [
    { label: "Verniz Mel", colorHex: "#A0522D", image: "" },
  ];
  adminState.formGallery = [];

  renderVariantsEditor();
  renderGalleryEditor();
}

function loadProductIntoForm(product) {
  adminState.editingProductId = product.id;
  document.getElementById("prodEditId").value = product.id;
  document.getElementById("prodName").value = product.name || "";
  document.getElementById("prodCategory").value = product.category || "conjuntos-dobraveis";
  document.getElementById("prodBadge").value = product.badge || "";
  document.getElementById("prodPrice").value = product.price != null ? product.price : "";
  document.getElementById("prodOldPrice").value = product.oldPrice != null ? product.oldPrice : "";
  document.getElementById("prodOnRequest").checked = Boolean(product.onRequest);
  document.getElementById("prodFeatured").checked = Boolean(product.featured);
  document.getElementById("prodMaterial").value = product.material || "100% Madeira Maciça";
  document.getElementById("prodDimensions").value = product.dimensions || "";
  document.getElementById("prodCapacity").value = product.capacity || "";
  document.getElementById("prodDescription").value = product.description || "";
  document.getElementById("variantsSectionBox")?.classList.remove("upload-highlight-error");

  const isOnReq = Boolean(product.onRequest);
  document.getElementById("prodPrice").disabled = isOnReq;
  document.getElementById("prodOldPrice").disabled = isOnReq;

  adminState.formVariants = (product.variants || []).map((v) => ({ ...v }));
  if (adminState.formVariants.length === 0) {
    adminState.formVariants = [{ label: "Verniz Mel", colorHex: "#A0522D", image: "" }];
  }
  adminState.formGallery = [...(product.gallery || [])];

  document.getElementById("adminFormHeading").textContent = `Editando: ${product.name}`;
  document.getElementById("adminSaveProductBtn").textContent = "Salvar Alterações";
  document.getElementById("adminCancelEditBtn").hidden = false;
  document.getElementById("adminFormTabBtn").textContent = "Editando Produto";

  updateDiscountHint();
  renderVariantsEditor();
  renderGalleryEditor();
  switchAdminTab("form");
}

function updateDiscountHint() {
  const price = parseFloat(document.getElementById("prodPrice").value);
  const oldPrice = parseFloat(document.getElementById("prodOldPrice").value);
  const hint = document.getElementById("prodDiscountPreview");
  const disc = calcDiscount(price, oldPrice);
  if (disc > 0) {
    hint.textContent = `Promoção ativa: ${disc}% de desconto será exibido no card.`;
  } else if (oldPrice && price && oldPrice <= price) {
    hint.textContent = `O preço "De:" precisa ser maior que o preço atual para ativar promoção.`;
  } else {
    hint.textContent = "";
  }
}

function renderVariantsEditor() {
  const container = document.getElementById("variantsEditorList");
  container.innerHTML = adminState.formVariants
    .map(
      (v, idx) => `
      <div class="variant-editor-row" data-var-idx="${idx}">
        <img
          src="${v.image || "assets/images/logo.jpg"}"
          alt="Prévia ${idx + 1}"
          class="variant-preview-img"
          style="${v.image ? "" : "opacity:0.4;"}"
        />
        <input
          type="text"
          class="js-var-label"
          value="${escapeHtml(v.label)}"
          placeholder="Ex: Verniz Mel, Preto Fosco"
          required
        />
        <input
          type="color"
          class="js-var-color"
          value="${v.colorHex || "#A0522D"}"
          title="Cor do círculo de seleção"
        />
        <label class="btn ${v.image ? "btn-outline-dark" : "btn-primary"} btn-sm upload-label-btn">
          ${v.image ? "Trocar Foto" : "Enviar Foto *"}
          <input type="file" class="js-var-file" accept="image/*" hidden />
        </label>
        ${
          adminState.formVariants.length > 1
            ? `<button type="button" class="btn btn-danger-outline btn-sm js-var-remove" title="Remover cor">Remover</button>`
            : `<span></span>`
        }
      </div>
    `
    )
    .join("");
}

function renderGalleryEditor() {
  const container = document.getElementById("galleryEditorPreview");
  if (adminState.formGallery.length === 0) {
    container.innerHTML = `<span style="font-size:0.8rem;color:var(--text-muted);">Nenhuma foto extra adicionada.</span>`;
    return;
  }

  container.innerHTML = adminState.formGallery
    .map(
      (src, idx) => `
      <div class="gallery-thumb-item">
        <img src="${src}" alt="Galeria ${idx + 1}" />
        <button type="button" class="gallery-thumb-remove" data-remove-gallery="${idx}" aria-label="Remover foto">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
        </button>
      </div>
    `
    )
    .join("");
}

// ==================== Exportar / Importar Banco ====================

function downloadFile(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportCatalogJs() {
  const products = getProductsRef().map(({ _order, updatedAt, ...clean }) => clean);
  const content = `/**
 * Configurações da Ramos Madeireira LTD e Catálogo de Produtos
 * Arquivo gerado pelo Painel Administrativo em ${new Date().toLocaleString("pt-BR")}
 */

export const STORE_CONFIG = ${JSON.stringify(STORE_CONFIG, null, 2)};

export const CATEGORIES = ${JSON.stringify(CATEGORIES, null, 2)};

export const PRODUCTS = ${JSON.stringify(products, null, 2)};
`;
  downloadFile("catalog.js", content, "application/javascript;charset=utf-8");
  showToastRef("Arquivo catalog.js baixado!");
}

function exportBackupJson() {
  const products = getProductsRef();
  const payload = {
    exportedAt: new Date().toISOString(),
    store: STORE_CONFIG.companyName,
    products,
  };
  downloadFile(
    `backup-catalogo-ramos-${new Date().toISOString().slice(0, 10)}.json`,
    JSON.stringify(payload, null, 2),
    "application/json;charset=utf-8"
  );
  showToastRef("Backup JSON exportado com sucesso!");
}

// ==================== Inicialização e Eventos ====================

export function initAdmin({ getProducts, onCatalogChanged, showToast }) {
  getProductsRef = getProducts;
  onCatalogChangedRef = onCatalogChanged;
  showToastRef = showToast;

  renderCloudStatusUI();

  // --- Gatilhos Ocultos para o Dono ---
  // 1) Atalho de teclado: Ctrl + Shift + L
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "l") {
      e.preventDefault();
      openSecretAccess();
    }
  });

  // 2) 5 cliques rápidos na logo ou no copyright do rodapé (funciona no celular e PC)
  const attachMultiTap = (el) => {
    if (!el) return;
    let taps = 0;
    let timer = null;
    el.addEventListener("click", (e) => {
      taps++;
      clearTimeout(timer);
      if (taps >= 5) {
        e.preventDefault();
        taps = 0;
        openSecretAccess();
        return;
      }
      timer = setTimeout(() => {
        taps = 0;
      }, 1500);
    });
  };
  attachMultiTap(document.getElementById("brandSecretTrigger"));
  attachMultiTap(document.getElementById("footerSecretTrigger"));

  // 3) URL secreta: ?acesso=painel ou #painel-dono
  const params = new URLSearchParams(window.location.search);
  if (params.get("acesso") === "painel" || window.location.hash === "#painel-dono") {
    setTimeout(() => openSecretAccess(), 250);
  }

  // --- Eventos do Modal de Login ---
  const loginBackdrop = document.getElementById("adminLoginBackdrop");
  document.getElementById("closeAdminLoginBtn").addEventListener("click", closeLoginModal);
  loginBackdrop.addEventListener("click", (e) => {
    if (e.target === loginBackdrop) closeLoginModal();
  });

  document.getElementById("adminLoginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const user = document.getElementById("adminUser").value;
    const pass = document.getElementById("adminPass").value;
    const errorEl = document.getElementById("adminLoginError");
    const submitBtn = document.getElementById("adminLoginSubmitBtn");

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = "Verificando...";
    }

    try {
      const ok = await verifyAdminLogin(user, pass);
      if (!ok) {
        errorEl.hidden = false;
        return;
      }

      errorEl.hidden = true;
      adminState.isAuthenticated = true;
      sessionStorage.setItem(SESSION_KEY, "1");
      closeLoginModal();
      openAdminPanel();
      showToastRef("Bem-vindo ao painel de gestão!");
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = "Entrar no Painel";
      }
    }
  });

  // --- Eventos do Painel Administrativo ---
  const panelBackdrop = document.getElementById("adminPanelBackdrop");
  document.getElementById("closeAdminPanelBtn").addEventListener("click", closeAdminPanel);
  panelBackdrop.addEventListener("click", (e) => {
    if (e.target === panelBackdrop) closeAdminPanel();
  });

  document.getElementById("adminQuickSettingsBtn")?.addEventListener("click", () => {
    switchAdminTab("settings");
  });

  document.getElementById("adminLogoutBtn").addEventListener("click", () => {
    adminState.isAuthenticated = false;
    sessionStorage.removeItem(SESSION_KEY);
    setAdminToken("");
    closeAdminPanel();
    showToastRef("Sessão administrativa encerrada.");
  });

  // Troca de abas
  document.querySelectorAll(".admin-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      const target = tab.dataset.adminTab;
      if (target === "form" && !adminState.editingProductId) {
        resetProductForm();
      }
      switchAdminTab(target);
    });
  });

  document.getElementById("adminNewProductQuickBtn").addEventListener("click", () => {
    resetProductForm();
    switchAdminTab("form");
  });

  document.getElementById("adminCancelEditBtn").addEventListener("click", () => {
    resetProductForm();
    switchAdminTab("products");
  });

  // Busca e filtro na lista de produtos
  document.getElementById("adminSearchInput").addEventListener("input", (e) => {
    adminState.search = e.target.value;
    renderAdminProductsList();
  });

  document.getElementById("adminCategoryFilter").addEventListener("change", (e) => {
    adminState.categoryFilter = e.target.value;
    renderAdminProductsList();
  });

  // Ações rápidas na lista (Salvar preço/promoção, Editar, Excluir)
  document.getElementById("adminProductsList").addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-admin-action]");
    if (!btn) return;
    const action = btn.dataset.adminAction;
    const id = btn.dataset.id;
    const product = getProductsRef().find((p) => p.id === id);
    if (!product) return;

    if (action === "quick-save") {
      const row = btn.closest(".admin-prod-row");
      const priceVal = parseFloat(row.querySelector(".js-quick-price").value);
      const oldPriceRaw = row.querySelector(".js-quick-oldprice").value.trim();
      const oldPriceVal = oldPriceRaw === "" ? null : parseFloat(oldPriceRaw);
      const badgeVal = row.querySelector(".js-quick-badge").value.trim() || null;

      if (!product.onRequest && (Number.isNaN(priceVal) || priceVal < 0)) {
        showToastRef("Informe um preço válido.");
        return;
      }

      const updated = {
        ...product,
        price: product.onRequest ? null : priceVal,
        oldPrice: !product.onRequest && oldPriceVal && oldPriceVal > priceVal ? oldPriceVal : null,
        badge: badgeVal,
      };

      const prevText = btn.textContent;
      btn.disabled = true;
      btn.textContent = "Salvando...";
      try {
        await saveProduct(updated);
        await onCatalogChangedRef();
        renderAdminProductsList();
        showToastRef(`Preço/promoção de "${product.name}" salvo!`);
      } catch (err) {
        if (!handleAuthErrorIfNeeded(err)) {
          showToastRef(err.message || "Erro ao salvar alteração.");
        }
      } finally {
        btn.disabled = false;
        btn.textContent = prevText;
      }
      return;
    }

    if (action === "edit") {
      loadProductIntoForm(product);
      return;
    }

    if (action === "delete") {
      if (!confirm(`Tem certeza que deseja excluir "${product.name}" do catálogo?`)) return;
      btn.disabled = true;
      try {
        await deleteProduct(id);
        await onCatalogChangedRef();
        renderAdminProductsList();
        showToastRef("Produto removido do catálogo.");
      } catch (err) {
        if (!handleAuthErrorIfNeeded(err)) {
          showToastRef(err.message || "Erro ao excluir produto.");
        }
      } finally {
        btn.disabled = false;
      }
    }
  });

  // --- Formulário Completo de Produto ---
  document.getElementById("prodPrice").addEventListener("input", updateDiscountHint);
  document.getElementById("prodOldPrice").addEventListener("input", updateDiscountHint);

  document.getElementById("prodOnRequest").addEventListener("change", (e) => {
    const checked = e.target.checked;
    document.getElementById("prodPrice").disabled = checked;
    document.getElementById("prodOldPrice").disabled = checked;
    if (checked) {
      document.getElementById("prodPrice").value = "";
      document.getElementById("prodOldPrice").value = "";
    }
    updateDiscountHint();
  });

  document.getElementById("addVariantRowBtn").addEventListener("click", () => {
    adminState.formVariants.push({ label: "", colorHex: "#1E1E1E", image: "" });
    renderVariantsEditor();
  });

  const variantsList = document.getElementById("variantsEditorList");
  variantsList.addEventListener("input", (e) => {
    const row = e.target.closest(".variant-editor-row");
    if (!row) return;
    const idx = Number(row.dataset.varIdx);
    if (e.target.classList.contains("js-var-label")) {
      adminState.formVariants[idx].label = e.target.value;
    } else if (e.target.classList.contains("js-var-color")) {
      adminState.formVariants[idx].colorHex = e.target.value;
    }
  });

  variantsList.addEventListener("change", async (e) => {
    if (!e.target.classList.contains("js-var-file")) return;
    const row = e.target.closest(".variant-editor-row");
    const idx = Number(row.dataset.varIdx);
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const dataUrl = await compressImageFile(file);
      adminState.formVariants[idx].image = dataUrl;
      document.getElementById("variantsSectionBox")?.classList.remove("upload-highlight-error");
      renderVariantsEditor();
      showToastRef("Imagem otimizada e carregada!");
    } catch (err) {
      showToastRef(err.message || "Erro ao carregar imagem.");
    }
  });

  variantsList.addEventListener("click", (e) => {
    const removeBtn = e.target.closest(".js-var-remove");
    if (!removeBtn) return;
    const row = removeBtn.closest(".variant-editor-row");
    const idx = Number(row.dataset.varIdx);
    if (adminState.formVariants.length <= 1) return;
    adminState.formVariants.splice(idx, 1);
    renderVariantsEditor();
  });

  // Upload de fotos extras da galeria
  document.getElementById("galleryUploadInput").addEventListener("change", async (e) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    for (const file of files) {
      try {
        const dataUrl = await compressImageFile(file);
        adminState.formGallery.push(dataUrl);
      } catch (err) {
        showToastRef(err.message || "Erro em uma das imagens.");
      }
    }
    e.target.value = "";
    renderGalleryEditor();
    showToastRef(`${files.length} foto(s) adicionada(s) à galeria.`);
  });

  document.getElementById("galleryEditorPreview").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-remove-gallery]");
    if (!btn) return;
    const idx = Number(btn.dataset.removeGallery);
    adminState.formGallery.splice(idx, 1);
    renderGalleryEditor();
  });

  // Submit do formulário de produto
  document.getElementById("adminProductForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (adminState.isSaving) return;

    const name = document.getElementById("prodName").value.trim();
    const category = document.getElementById("prodCategory").value;
    const categoryObj = CATEGORIES.find((c) => c.id === category);
    const onRequest = document.getElementById("prodOnRequest").checked;
    const featured = document.getElementById("prodFeatured").checked;
    const priceVal = parseFloat(document.getElementById("prodPrice").value);
    const oldPriceRaw = document.getElementById("prodOldPrice").value.trim();
    const oldPriceVal = oldPriceRaw === "" ? null : parseFloat(oldPriceRaw);
    const badge = document.getElementById("prodBadge").value.trim() || null;
    const material = document.getElementById("prodMaterial").value.trim();
    const dimensions = document.getElementById("prodDimensions").value.trim();
    const capacity = document.getElementById("prodCapacity").value.trim();
    const description = document.getElementById("prodDescription").value.trim();

    if (!onRequest && (Number.isNaN(priceVal) || priceVal < 0)) {
      document.getElementById("prodPrice").focus();
      showToastRef("Informe o preço do produto ou marque 'Sob Consulta'.");
      return;
    }

    const validVariants = adminState.formVariants.filter((v) => v.label.trim() && v.image);
    if (validVariants.length === 0) {
      const box = document.getElementById("variantsSectionBox");
      if (box) {
        box.classList.add("upload-highlight-error");
        box.scrollIntoView({ behavior: "smooth", block: "center" });
      }
      showToastRef("Envie pelo menos 1 foto do móvel na seção 'Cores / Acabamentos'.");
      return;
    }

    const isEditing = Boolean(adminState.editingProductId);
    const id = adminState.editingProductId || slugifyId(name);

    const gallerySet = new Set([
      ...validVariants.map((v) => v.image),
      ...adminState.formGallery,
    ]);

    const productData = {
      id,
      name,
      category,
      categoryLabel: categoryObj ? categoryObj.label : "Móveis",
      price: onRequest ? null : priceVal,
      oldPrice: !onRequest && oldPriceVal && oldPriceVal > priceVal ? oldPriceVal : null,
      onRequest,
      badge,
      featured,
      material,
      dimensions,
      capacity,
      description,
      variants: validVariants.map((v) => ({
        label: v.label.trim(),
        colorHex: v.colorHex || "#A0522D",
        image: v.image,
      })),
      gallery: Array.from(gallerySet),
    };

    const saveBtn = document.getElementById("adminSaveProductBtn");
    const originalText = saveBtn.textContent;
    adminState.isSaving = true;
    saveBtn.disabled = true;
    saveBtn.textContent = "Salvando...";

    try {
      await saveProduct(productData);
      await onCatalogChangedRef();
      renderAdminProductsList();
      resetProductForm();
      switchAdminTab("products");
      const cloud = getCloudStatus();
      showToastRef(
        isEditing
          ? "Produto atualizado com sucesso!"
          : cloud.configured
            ? "Novo móvel salvo na nuvem e publicado no catálogo!"
            : "Novo móvel salvo no catálogo!"
      );
    } catch (err) {
      if (!handleAuthErrorIfNeeded(err)) {
        showToastRef(err.message || "Erro ao salvar produto no catálogo.");
      }
    } finally {
      adminState.isSaving = false;
      saveBtn.disabled = false;
      saveBtn.textContent = originalText;
    }
  });

  // --- Sincronização Manual p/ Nuvem, Backup & Senha ---
  const syncBtn = document.getElementById("syncLocalToCloudBtn");
  if (syncBtn) {
    syncBtn.addEventListener("click", async () => {
      const products = getProductsRef();
      syncBtn.disabled = true;
      const prev = syncBtn.textContent;
      syncBtn.textContent = "Sincronizando...";
      try {
        await syncLocalCatalogToCloud(products);
        await onCatalogChangedRef();
        showToastRef(`Catálogo sincronizado na nuvem (${products.length} produtos)!`);
      } catch (err) {
        if (!handleAuthErrorIfNeeded(err)) {
          showToastRef(err.message || "Erro ao sincronizar com a nuvem.");
        }
      } finally {
        syncBtn.disabled = false;
        syncBtn.textContent = prev;
      }
    });
  }

  document.getElementById("exportCatalogJsBtn").addEventListener("click", exportCatalogJs);
  document.getElementById("exportBackupJsonBtn").addEventListener("click", exportBackupJson);

  document.getElementById("importBackupJsonInput").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const list = Array.isArray(parsed) ? parsed : parsed.products;
      if (!Array.isArray(list) || list.length === 0) {
        throw new Error("Arquivo de backup inválido.");
      }
      await replaceAllProducts(list);
      await onCatalogChangedRef();
      renderAdminProductsList();
      showToastRef(`Backup importado (${list.length} produtos)!`);
    } catch (err) {
      if (!handleAuthErrorIfNeeded(err)) {
        showToastRef(err.message || "Não foi possível importar o backup.");
      }
    }
    e.target.value = "";
  });

  document.getElementById("resetCatalogDefaultBtn").addEventListener("click", async () => {
    if (!confirm("Isso vai restaurar os 28 móveis originais de fábrica. Continuar?")) {
      return;
    }
    try {
      await resetCatalogToDefault();
      await onCatalogChangedRef();
      renderAdminProductsList();
      showToastRef("Catálogo padrão restaurado.");
    } catch (err) {
      if (!handleAuthErrorIfNeeded(err)) {
        showToastRef(err.message || "Erro ao restaurar catálogo.");
      }
    }
  });

  document.getElementById("adminChangePassForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const newUser = document.getElementById("newAdminUser").value.trim();
    const newPass = document.getElementById("newAdminPass").value;
    const confirmPass = document.getElementById("confirmAdminPass").value;

    if (newPass !== confirmPass) {
      showToastRef("As senhas não conferem.");
      return;
    }

    try {
      await updateAdminCredentials(newUser, newPass);
      document.getElementById("newAdminPass").value = "";
      document.getElementById("confirmAdminPass").value = "";
      showToastRef("Login e senha atualizados com sucesso!");
    } catch (err) {
      if (!handleAuthErrorIfNeeded(err)) {
        showToastRef(err.message || "Erro ao atualizar credenciais.");
      }
    }
  });

  // Inicializa o formulário com 1 variante padrão
  resetProductForm();
}
