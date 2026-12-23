import { STORE_CONFIG, CATEGORIES, PRODUCTS as FALLBACK_PRODUCTS } from "./catalog.js";
import { getAllProducts } from "./db.js";
import { initAdmin, closeLoginModal, closeAdminPanel, refreshAdminUI } from "./admin.js";

const STORAGE_CART_KEY = "ramos_madeireira_cart_v1";
const STORAGE_CUSTOMER_KEY = "ramos_madeireira_customer_v1";

// ==================== State ====================
const state = {
  products: [...FALLBACK_PRODUCTS],
  category: "todos",
  search: "",
  promoOnly: false,
  sort: "featured",
  selectedVariants: {}, // { [productId]: variantIndex }
  cart: loadCart(),
  activeModalProductId: null,
  modalQty: 1,
};

// ==================== Helpers ====================
function normalizeText(str = "") {
  return str
    .toString()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function formatBRL(value) {
  return Number(value).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

function getDiscountPercent(product) {
  if (!product.oldPrice || !product.price || product.oldPrice <= product.price) return 0;
  return Math.round(((product.oldPrice - product.price) / product.oldPrice) * 100);
}

function loadCart() {
  try {
    const raw = localStorage.getItem(STORAGE_CART_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveCart() {
  try {
    localStorage.setItem(STORAGE_CART_KEY, JSON.stringify(state.cart));
  } catch {
    // Ignore storage quota errors
  }
}

function loadCustomer() {
  try {
    const raw = localStorage.getItem(STORAGE_CUSTOMER_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveCustomer(data) {
  try {
    localStorage.setItem(STORAGE_CUSTOMER_KEY, JSON.stringify(data));
  } catch {
    // Ignore
  }
}

function showToast(message) {
  const container = document.getElementById("toastContainer");
  const toast = document.createElement("div");
  toast.className = "toast";
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = "0";
    toast.style.transform = "translateY(8px)";
    toast.style.transition = "all 0.25s ease";
    setTimeout(() => toast.remove(), 260);
  }, 2400);
}

function openWhatsApp(message) {
  const cleanNumber = STORE_CONFIG.whatsappNumber.replace(/\D/g, "");
  const url = `https://wa.me/${cleanNumber}?text=${encodeURIComponent(message)}`;
  window.open(url, "_blank", "noopener,noreferrer");
}

function getSelectedVariant(product) {
  const idx = state.selectedVariants[product.id] ?? 0;
  return product.variants[idx] || product.variants[0];
}

// ==================== Filtering & Sorting ====================
function getFilteredProducts() {
  const query = normalizeText(state.search.trim());

  let list = state.products.filter((p) => {
    if (state.category !== "todos" && p.category !== state.category) return false;
    if (state.promoOnly && !p.oldPrice && p.badge !== "Promoção" && p.badge !== "Oferta Especial") {
      return false;
    }
    if (query) {
      const haystack = normalizeText(
        [
          p.name,
          p.categoryLabel,
          p.material,
          p.dimensions,
          p.description,
          ...(p.variants || []).map((v) => v.label),
        ].join(" ")
      );
      const terms = query.split(/\s+/).filter(Boolean);
      if (!terms.every((t) => haystack.includes(t))) return false;
    }
    return true;
  });

  if (state.sort === "price-asc") {
    list = [...list].sort((a, b) => {
      if (a.onRequest) return 1;
      if (b.onRequest) return -1;
      return (a.price ?? 0) - (b.price ?? 0);
    });
  } else if (state.sort === "price-desc") {
    list = [...list].sort((a, b) => {
      if (a.onRequest) return 1;
      if (b.onRequest) return -1;
      return (b.price ?? 0) - (a.price ?? 0);
    });
  } else if (state.sort === "discount") {
    list = [...list].sort((a, b) => getDiscountPercent(b) - getDiscountPercent(a));
  } else {
    list = [...list].sort((a, b) => Number(Boolean(b.featured)) - Number(Boolean(a.featured)));
  }

  return list;
}

// ==================== Category Scroll & Drag ====================
function updateCategoryScrollButtons() {
  const pills = document.getElementById("categoryPills");
  const wrap = document.getElementById("categoryScrollWrap");
  const prevBtn = document.getElementById("catScrollPrev");
  const nextBtn = document.getElementById("catScrollNext");
  if (!pills || !wrap || !prevBtn || !nextBtn) return;

  const maxScroll = pills.scrollWidth - pills.clientWidth;
  const hasOverflow = maxScroll > 6;
  const atStart = pills.scrollLeft <= 6;
  const atEnd = pills.scrollLeft >= maxScroll - 6;

  prevBtn.hidden = !hasOverflow || atStart;
  nextBtn.hidden = !hasOverflow || atEnd;
  wrap.classList.toggle("has-left", hasOverflow && !atStart);
  wrap.classList.toggle("has-right", hasOverflow && !atEnd);
}

function setupCategoryDragAndScroll() {
  const pills = document.getElementById("categoryPills");
  const prevBtn = document.getElementById("catScrollPrev");
  const nextBtn = document.getElementById("catScrollNext");
  if (!pills) return;

  prevBtn.addEventListener("click", () => {
    pills.scrollBy({ left: -240, behavior: "smooth" });
  });

  nextBtn.addEventListener("click", () => {
    pills.scrollBy({ left: 240, behavior: "smooth" });
  });

  pills.addEventListener("scroll", updateCategoryScrollButtons, { passive: true });
  window.addEventListener("resize", updateCategoryScrollButtons);

  // Roda do mouse horizontal sobre os filtros
  pills.addEventListener(
    "wheel",
    (e) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && pills.scrollWidth > pills.clientWidth) {
        e.preventDefault();
        pills.scrollLeft += e.deltaY;
      }
    },
    { passive: false }
  );

  // Arrastar com o mouse (drag-to-scroll) no desktop
  let isDown = false;
  let startX = 0;
  let startScrollLeft = 0;
  let dragged = false;

  pills.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    isDown = true;
    dragged = false;
    startX = e.pageX - pills.offsetLeft;
    startScrollLeft = pills.scrollLeft;
    pills.classList.add("is-dragging");
  });

  window.addEventListener("mousemove", (e) => {
    if (!isDown) return;
    const x = e.pageX - pills.offsetLeft;
    const walk = x - startX;
    if (Math.abs(walk) > 5) dragged = true;
    pills.scrollLeft = startScrollLeft - walk;
  });

  window.addEventListener("mouseup", () => {
    if (!isDown) return;
    isDown = false;
    pills.classList.remove("is-dragging");
    if (dragged) {
      pills.dataset.justDragged = "1";
      setTimeout(() => {
        delete pills.dataset.justDragged;
      }, 80);
    }
  });
}

// ==================== Rendering ====================
function renderCategoryPills() {
  const container = document.getElementById("categoryPills");
  container.innerHTML = CATEGORIES.map((cat) => {
    const count =
      cat.id === "todos"
        ? state.products.length
        : state.products.filter((p) => p.category === cat.id).length;
    const isActive = state.category === cat.id;
    return `
      <button
        type="button"
        class="cat-pill ${isActive ? "active" : ""}"
        data-category="${cat.id}"
        role="tab"
        aria-selected="${isActive}"
      >
        <span>${cat.label}</span>
        <span class="pill-count">${count}</span>
      </button>
    `;
  }).join("");

  requestAnimationFrame(updateCategoryScrollButtons);
}

function renderProducts() {
  const grid = document.getElementById("productsGrid");
  const emptyState = document.getElementById("emptyState");
  const resultsCount = document.getElementById("resultsCount");
  const resetFiltersBtn = document.getElementById("resetFiltersBtn");

  const filtered = getFilteredProducts();
  const hasFilters = state.category !== "todos" || state.search.trim() !== "" || state.promoOnly;
  resetFiltersBtn.hidden = !hasFilters;

  if (filtered.length === 0) {
    grid.innerHTML = "";
    emptyState.hidden = false;
    resultsCount.textContent = "Nenhum móvel encontrado";
    return;
  }

  emptyState.hidden = true;
  resultsCount.textContent =
    filtered.length === 1
      ? "1 móvel encontrado"
      : `${filtered.length} móveis encontrados`;

  grid.innerHTML = filtered
    .map((product) => {
      const variantIdx = state.selectedVariants[product.id] ?? 0;
      const variant = product.variants[variantIdx] || product.variants[0];
      const discount = getDiscountPercent(product);

      const badgesHtml = `
        <div class="card-badges">
          ${product.badge ? `<span class="card-badge">${product.badge}</span>` : ""}
          ${discount >= 5 ? `<span class="card-badge discount">-${discount}%</span>` : ""}
        </div>
      `;

      const swatchesHtml =
        product.variants.length > 1
          ? `
            <div class="card-variants">
              <span class="variants-label">Cor: ${variant.label}</span>
              <div class="swatch-list">
                ${product.variants
                  .map(
                    (v, idx) => `
                  <button
                    type="button"
                    class="swatch-btn ${idx === variantIdx ? "active" : ""}"
                    data-action="select-variant"
                    data-product-id="${product.id}"
                    data-variant-idx="${idx}"
                    title="${v.label}"
                    aria-label="Selecionar cor ${v.label}"
                  >
                    <span style="background-color: ${v.colorHex}"></span>
                  </button>
                `
                  )
                  .join("")}
              </div>
            </div>
          `
          : "";

      const priceHtml = product.onRequest
        ? `<div class="price-block"><span class="price-on-request">Sob Consulta</span></div>`
        : `
          <div class="price-block">
            ${product.oldPrice ? `<span class="price-old">${formatBRL(product.oldPrice)}</span>` : ""}
            <span class="price-current">${formatBRL(product.price)}</span>
          </div>
        `;

      return `
        <article class="product-card" data-product-id="${product.id}">
          <div class="card-media" data-action="open-modal" data-product-id="${product.id}">
            ${badgesHtml}
            <img src="${variant.image}" alt="${product.name}" loading="lazy" width="400" height="400" />
            <button
              type="button"
              class="card-quick-view"
              data-action="open-modal"
              data-product-id="${product.id}"
            >
              Ver detalhes
            </button>
          </div>
          <div class="card-body">
            <span class="card-category">${product.categoryLabel}</span>
            <h3 class="card-title" data-action="open-modal" data-product-id="${product.id}">
              ${product.name}
            </h3>
            <p class="card-meta">${product.dimensions} • ${product.material}</p>
            ${swatchesHtml}
            <div class="card-footer">
              ${priceHtml}
              <button
                type="button"
                class="btn-add-cart"
                data-action="add-to-cart"
                data-product-id="${product.id}"
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="M12 5v14"/></svg>
                Adicionar ao Orçamento
              </button>
            </div>
          </div>
        </article>
      `;
    })
    .join("");
}

// ==================== Cart Logic ====================
function addToCart(productId, variantIdx = null, qty = 1) {
  const product = state.products.find((p) => p.id === productId);
  if (!product) return;

  const chosenIdx = variantIdx !== null ? variantIdx : (state.selectedVariants[productId] ?? 0);
  const variant = product.variants[chosenIdx] || product.variants[0];
  const key = `${product.id}::${variant.label}`;

  const existing = state.cart.find((item) => item.key === key);
  if (existing) {
    existing.qty += qty;
    existing.price = product.price;
    existing.onRequest = Boolean(product.onRequest);
  } else {
    state.cart.push({
      key,
      productId: product.id,
      name: product.name,
      variantLabel: variant.label,
      image: variant.image,
      price: product.price,
      onRequest: Boolean(product.onRequest),
      qty,
    });
  }

  saveCart();
  renderCart();
  bumpCartBadge();
  showToast(`"${product.name}" adicionado ao orçamento!`);
}

function updateCartQty(key, delta) {
  const item = state.cart.find((i) => i.key === key);
  if (!item) return;
  item.qty += delta;
  if (item.qty <= 0) {
    state.cart = state.cart.filter((i) => i.key !== key);
  }
  saveCart();
  renderCart();
}

function removeFromCart(key) {
  state.cart = state.cart.filter((i) => i.key !== key);
  saveCart();
  renderCart();
}

function clearCart() {
  state.cart = [];
  saveCart();
  renderCart();
  showToast("Lista de orçamento limpa.");
}

function getCartTotals() {
  let totalItems = 0;
  let subtotal = 0;
  let hasOnRequest = false;

  for (const item of state.cart) {
    totalItems += item.qty;
    if (item.onRequest) {
      hasOnRequest = true;
    } else {
      subtotal += (item.price || 0) * item.qty;
    }
  }
  return { totalItems, subtotal, hasOnRequest };
}

function bumpCartBadge() {
  const badge = document.getElementById("headerCartBadge");
  badge.classList.remove("bump");
  void badge.offsetWidth;
  badge.classList.add("bump");
}

function renderCart() {
  const { totalItems, subtotal, hasOnRequest } = getCartTotals();

  // Header Badge
  const badge = document.getElementById("headerCartBadge");
  badge.textContent = totalItems;
  badge.hidden = totalItems === 0;

  // Mobile Floating Bar
  const mobileBar = document.getElementById("mobileCartBar");
  const mobileCount = document.getElementById("mobileCartCount");
  const mobileTotal = document.getElementById("mobileCartTotal");
  mobileBar.hidden = totalItems === 0;
  mobileCount.textContent = totalItems === 1 ? "1 item no orçamento" : `${totalItems} itens no orçamento`;
  mobileTotal.textContent =
    subtotal > 0
      ? `${formatBRL(subtotal)}${hasOnRequest ? " + sob consulta" : ""}`
      : "Sob consulta";

  // Drawer Content
  const itemsList = document.getElementById("cartItemsList");
  const emptyState = document.getElementById("cartEmptyState");
  const checkoutForm = document.getElementById("checkoutForm");
  const cartFooter = document.getElementById("cartFooter");

  if (state.cart.length === 0) {
    itemsList.innerHTML = "";
    emptyState.hidden = false;
    checkoutForm.hidden = true;
    cartFooter.hidden = true;
    return;
  }

  emptyState.hidden = true;
  checkoutForm.hidden = false;
  cartFooter.hidden = false;

  itemsList.innerHTML = state.cart
    .map(
      (item) => `
      <div class="cart-item">
        <img src="${item.image}" alt="${item.name}" width="70" height="70" />
        <div class="cart-item-info">
          <div class="cart-item-top">
            <h4 class="cart-item-title">${item.name}</h4>
            <button
              type="button"
              class="cart-remove-btn"
              data-cart-action="remove"
              data-key="${item.key}"
              aria-label="Remover ${item.name}"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
            </button>
          </div>
          <span class="cart-item-variant">${item.variantLabel}</span>
          <div class="cart-item-bottom">
            <div class="qty-control">
              <button type="button" class="qty-btn" data-cart-action="dec" data-key="${item.key}" aria-label="Diminuir quantidade">−</button>
              <span class="qty-value">${item.qty}</span>
              <button type="button" class="qty-btn" data-cart-action="inc" data-key="${item.key}" aria-label="Aumentar quantidade">+</button>
            </div>
            <span class="cart-item-price">
              ${item.onRequest ? "Sob consulta" : formatBRL(item.price * item.qty)}
            </span>
          </div>
        </div>
      </div>
    `
    )
    .join("");

  document.getElementById("cartTotalItems").textContent =
    totalItems === 1 ? "1 unidade" : `${totalItems} unidades`;
  document.getElementById("cartSubtotal").textContent =
    subtotal > 0 ? formatBRL(subtotal) : "Sob consulta";
  document.getElementById("cartOnRequestNote").hidden = !hasOnRequest;
}

// ==================== WhatsApp Message Builder ====================
function buildWhatsAppBudgetMessage() {
  const name = document.getElementById("customerName").value.trim();
  const city = document.getElementById("customerCity").value.trim();
  const usage = document.getElementById("customerUsage").value;
  const notes = document.getElementById("customerNotes").value.trim();

  const { totalItems, subtotal, hasOnRequest } = getCartTotals();

  const lines = [
    `Olá, *${STORE_CONFIG.companyName}*!`,
    `Gostaria de solicitar um orçamento com os seguintes móveis do catálogo:`,
    ``,
    `*ITENS DO ORÇAMENTO:*`,
  ];

  state.cart.forEach((item, index) => {
    const unitText = item.onRequest
      ? "Sob consulta"
      : `${formatBRL(item.price)} cada (Subtotal: ${formatBRL(item.price * item.qty)})`;
    lines.push(`${index + 1}. *${item.qty}x ${item.name}*`);
    lines.push(`   • Acabamento/Cor: ${item.variantLabel}`);
    lines.push(`   • Valor: ${unitText}`);
  });

  lines.push(``);
  lines.push(`*RESUMO:*`);
  lines.push(`• Total de itens: ${totalItems}`);
  if (subtotal > 0) {
    lines.push(
      `• Estimativa dos itens: *${formatBRL(subtotal)}*${hasOnRequest ? " (+ itens sob consulta)" : ""}`
    );
  } else {
    lines.push(`• Estimativa: *Sob consulta*`);
  }

  lines.push(``);
  lines.push(`*DADOS DO CLIENTE:*`);
  if (name) lines.push(`• Nome: ${name}`);
  if (city) lines.push(`• Cidade/CEP (Frete): ${city}`);
  if (usage) lines.push(`• Tipo de uso: ${usage}`);
  if (notes) lines.push(`• Observações: ${notes}`);

  lines.push(``);
  lines.push(`Aguardo o retorno com o valor do frete e prazo de entrega. Obrigado!`);

  return lines.join("\n");
}

function handleSendWhatsAppBudget() {
  if (state.cart.length === 0) return;

  const nameInput = document.getElementById("customerName");
  const cityInput = document.getElementById("customerCity");

  if (!nameInput.value.trim()) {
    nameInput.focus();
    showToast("Por favor, informe seu nome para o orçamento.");
    return;
  }
  if (!cityInput.value.trim()) {
    cityInput.focus();
    showToast("Informe sua cidade ou CEP para cotação de frete.");
    return;
  }

  saveCustomer({
    name: nameInput.value.trim(),
    city: cityInput.value.trim(),
    usage: document.getElementById("customerUsage").value,
  });

  const message = buildWhatsAppBudgetMessage();
  openWhatsApp(message);
}

// ==================== Product Modal ====================
function openProductModal(productId) {
  const product = state.products.find((p) => p.id === productId);
  if (!product) return;

  state.activeModalProductId = productId;
  state.modalQty = 1;

  const variantIdx = state.selectedVariants[product.id] ?? 0;
  const variant = product.variants[variantIdx] || product.variants[0];
  const discount = getDiscountPercent(product);

  const allImages = [variant.image, ...(product.gallery || [])].filter(
    (img, i, arr) => img && arr.indexOf(img) === i
  );

  const modalContent = document.getElementById("modalContent");
  modalContent.innerHTML = `
    <div class="modal-grid">
      <div class="modal-gallery">
        <div class="modal-gallery-main">
          <img id="modalMainImg" src="${variant.image}" alt="${product.name}" />
        </div>
        ${
          allImages.length > 1
            ? `
          <div class="modal-thumbs">
            ${allImages
              .map(
                (src, i) => `
              <button type="button" class="modal-thumb ${i === 0 ? "active" : ""}" data-modal-img="${src}">
                <img src="${src}" alt="${product.name} - foto ${i + 1}" />
              </button>
            `
              )
              .join("")}
          </div>
        `
            : ""
        }
      </div>

      <div class="modal-info">
        <span class="card-category">${product.categoryLabel}</span>
        <h2 id="modalProductTitle">${product.name}</h2>

        <div class="price-block">
          ${
            product.onRequest
              ? `<span class="price-on-request">Orçamento Sob Consulta</span>`
              : `
                ${product.oldPrice ? `<span class="price-old">${formatBRL(product.oldPrice)}</span>` : ""}
                <span class="price-current">${formatBRL(product.price)}</span>
                ${discount >= 5 ? `<span class="card-badge discount">-${discount}% OFF</span>` : ""}
              `
          }
        </div>

        <p class="modal-desc">${product.description}</p>

        <div class="specs-list">
          <div><span>Material</span><strong>${product.material}</strong></div>
          <div><span>Dimensões / Modelo</span><strong>${product.dimensions}</strong></div>
          <div><span>Diferencial</span><strong>${product.capacity}</strong></div>
        </div>

        <div class="modal-variant-group">
          <label>Acabamento / Cor:</label>
          <div class="variant-pills">
            ${product.variants
              .map(
                (v, idx) => `
              <button
                type="button"
                class="variant-pill ${idx === variantIdx ? "active" : ""}"
                data-modal-variant="${idx}"
              >
                <span class="variant-dot" style="background-color: ${v.colorHex}"></span>
                ${v.label}
              </button>
            `
              )
              .join("")}
          </div>
        </div>

        <div class="modal-qty-row">
          <span style="font-size: 0.85rem; font-weight: 600;">Quantidade:</span>
          <div class="qty-control">
            <button type="button" class="qty-btn" id="modalQtyDec" aria-label="Diminuir">−</button>
            <span class="qty-value" id="modalQtyVal">1</span>
            <button type="button" class="qty-btn" id="modalQtyInc" aria-label="Aumentar">+</button>
          </div>
        </div>

        <div class="modal-actions">
          <button type="button" class="btn btn-primary btn-block" id="modalAddBtn">
            + Adicionar ao Orçamento
          </button>
          <button type="button" class="btn btn-whatsapp btn-block" id="modalDirectWaBtn">
            Tirar dúvida deste item no WhatsApp
          </button>
        </div>
      </div>
    </div>
  `;

  const backdrop = document.getElementById("productModalBackdrop");
  backdrop.hidden = false;
  backdrop.setAttribute("aria-hidden", "false");
  document.body.style.overflow = "hidden";
}

function closeProductModal() {
  const backdrop = document.getElementById("productModalBackdrop");
  if (!backdrop || backdrop.hidden) return;
  backdrop.hidden = true;
  backdrop.setAttribute("aria-hidden", "true");
  document.body.style.overflow = "";
  state.activeModalProductId = null;
}

// ==================== Cart Drawer Open/Close ====================
function openCartDrawer() {
  const backdrop = document.getElementById("cartBackdrop");
  backdrop.hidden = false;
  backdrop.setAttribute("aria-hidden", "false");
  document.body.style.overflow = "hidden";
}

function closeCartDrawer() {
  const backdrop = document.getElementById("cartBackdrop");
  if (!backdrop || backdrop.hidden) return;
  backdrop.hidden = true;
  backdrop.setAttribute("aria-hidden", "true");
  document.body.style.overflow = "";
}

// ==================== Reload Products from DB ====================
async function reloadCatalogFromDB() {
  state.products = await getAllProducts();
  renderCategoryPills();
  renderProducts();
}

// ==================== Event Listeners ====================
function bindEvents() {
  document.getElementById("currentYear").textContent = new Date().getFullYear();

  const savedCustomer = loadCustomer();
  if (savedCustomer.name) document.getElementById("customerName").value = savedCustomer.name;
  if (savedCustomer.city) document.getElementById("customerCity").value = savedCustomer.city;
  if (savedCustomer.usage) document.getElementById("customerUsage").value = savedCustomer.usage;

  // Quick search button in header
  document.getElementById("quickSearchBtn").addEventListener("click", () => {
    const searchInput = document.getElementById("searchInput");
    document.getElementById("catalogo").scrollIntoView({ behavior: "smooth" });
    setTimeout(() => searchInput.focus(), 420);
  });

  // Search input
  const searchInput = document.getElementById("searchInput");
  const clearSearchBtn = document.getElementById("clearSearchBtn");
  searchInput.addEventListener("input", (e) => {
    state.search = e.target.value;
    clearSearchBtn.hidden = state.search.length === 0;
    renderProducts();
  });

  clearSearchBtn.addEventListener("click", () => {
    state.search = "";
    searchInput.value = "";
    clearSearchBtn.hidden = true;
    renderProducts();
    searchInput.focus();
  });

  // Promo toggle & sort
  document.getElementById("promoOnlyToggle").addEventListener("change", (e) => {
    state.promoOnly = e.target.checked;
    renderProducts();
  });

  document.getElementById("sortSelect").addEventListener("change", (e) => {
    state.sort = e.target.value;
    renderProducts();
  });

  // Category pills
  const categoryPills = document.getElementById("categoryPills");
  categoryPills.addEventListener("click", (e) => {
    if (categoryPills.dataset.justDragged === "1") return;
    const pill = e.target.closest(".cat-pill");
    if (!pill) return;
    state.category = pill.dataset.category;
    renderCategoryPills();
    renderProducts();
  });

  setupCategoryDragAndScroll();

  // Footer category shortcuts
  document.querySelectorAll("[data-footer-cat]").forEach((link) => {
    link.addEventListener("click", () => {
      state.category = link.dataset.footerCat;
      renderCategoryPills();
      renderProducts();
    });
  });

  // Reset filters
  const resetFilters = () => {
    state.category = "todos";
    state.search = "";
    state.promoOnly = false;
    state.sort = "featured";
    searchInput.value = "";
    clearSearchBtn.hidden = true;
    document.getElementById("promoOnlyToggle").checked = false;
    document.getElementById("sortSelect").value = "featured";
    renderCategoryPills();
    renderProducts();
  };
  document.getElementById("resetFiltersBtn").addEventListener("click", resetFilters);
  document.getElementById("emptyResetBtn").addEventListener("click", resetFilters);

  // Products Grid Delegation
  document.getElementById("productsGrid").addEventListener("click", (e) => {
    const swatch = e.target.closest("[data-action='select-variant']");
    if (swatch) {
      e.stopPropagation();
      const productId = swatch.dataset.productId;
      const variantIdx = Number(swatch.dataset.variantIdx);
      state.selectedVariants[productId] = variantIdx;
      renderProducts();
      return;
    }

    const addBtn = e.target.closest("[data-action='add-to-cart']");
    if (addBtn) {
      e.stopPropagation();
      const productId = addBtn.dataset.productId;
      addToCart(productId);
      addBtn.classList.add("added");
      const originalHtml = addBtn.innerHTML;
      addBtn.textContent = "Adicionado!";
      setTimeout(() => {
        addBtn.classList.remove("added");
        addBtn.innerHTML = originalHtml;
      }, 950);
      return;
    }

    const modalTrigger = e.target.closest("[data-action='open-modal']");
    if (modalTrigger) {
      openProductModal(modalTrigger.dataset.productId);
    }
  });

  // Product Modal Events
  const modalBackdrop = document.getElementById("productModalBackdrop");
  document.getElementById("closeModalBtn").addEventListener("click", closeProductModal);
  modalBackdrop.addEventListener("click", (e) => {
    if (e.target === modalBackdrop) closeProductModal();
  });

  document.getElementById("modalContent").addEventListener("click", (e) => {
    const thumb = e.target.closest("[data-modal-img]");
    if (thumb) {
      document.getElementById("modalMainImg").src = thumb.dataset.modalImg;
      document.querySelectorAll(".modal-thumb").forEach((t) => t.classList.remove("active"));
      thumb.classList.add("active");
      return;
    }

    const variantBtn = e.target.closest("[data-modal-variant]");
    if (variantBtn && state.activeModalProductId) {
      const idx = Number(variantBtn.dataset.modalVariant);
      state.selectedVariants[state.activeModalProductId] = idx;
      const product = state.products.find((p) => p.id === state.activeModalProductId);
      if (product) {
        const v = product.variants[idx];
        document.getElementById("modalMainImg").src = v.image;
        document.querySelectorAll(".variant-pill").forEach((b) => b.classList.remove("active"));
        variantBtn.classList.add("active");
        renderProducts();
      }
      return;
    }

    if (e.target.id === "modalQtyDec") {
      if (state.modalQty > 1) {
        state.modalQty--;
        document.getElementById("modalQtyVal").textContent = state.modalQty;
      }
      return;
    }

    if (e.target.id === "modalQtyInc") {
      state.modalQty++;
      document.getElementById("modalQtyVal").textContent = state.modalQty;
      return;
    }

    if (e.target.id === "modalAddBtn" && state.activeModalProductId) {
      addToCart(state.activeModalProductId, null, state.modalQty);
      closeProductModal();
      openCartDrawer();
      return;
    }

    if (e.target.id === "modalDirectWaBtn" && state.activeModalProductId) {
      const product = state.products.find((p) => p.id === state.activeModalProductId);
      if (product) {
        const variant = getSelectedVariant(product);
        const msg = `Olá, *${STORE_CONFIG.companyName}*! Tenho interesse no item:\n\n• *${product.name}*\n• Acabamento/Cor: ${variant.label}\n• Quantidade desejada: ${state.modalQty}\n\nPoderia me passar mais informações e frete?`;
        openWhatsApp(msg);
      }
    }
  });

  // Cart Drawer Events
  document.getElementById("openCartBtn").addEventListener("click", openCartDrawer);
  document.getElementById("mobileCartBarBtn").addEventListener("click", openCartDrawer);
  document.getElementById("closeCartBtn").addEventListener("click", closeCartDrawer);
  document.getElementById("cartBrowseBtn").addEventListener("click", () => {
    closeCartDrawer();
    document.getElementById("catalogo").scrollIntoView({ behavior: "smooth" });
  });

  const cartBackdrop = document.getElementById("cartBackdrop");
  cartBackdrop.addEventListener("click", (e) => {
    if (e.target === cartBackdrop) closeCartDrawer();
  });

  document.getElementById("cartItemsList").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-cart-action]");
    if (!btn) return;
    const { cartAction, key } = btn.dataset;
    if (cartAction === "inc") updateCartQty(key, 1);
    else if (cartAction === "dec") updateCartQty(key, -1);
    else if (cartAction === "remove") removeFromCart(key);
  });

  document.getElementById("sendWhatsappBtn").addEventListener("click", handleSendWhatsAppBudget);
  document.getElementById("clearCartBtn").addEventListener("click", clearCart);

  document.getElementById("copySummaryBtn").addEventListener("click", async () => {
    const msg = buildWhatsAppBudgetMessage();
    try {
      await navigator.clipboard.writeText(msg);
      showToast("Resumo do orçamento copiado!");
    } catch {
      showToast("Não foi possível copiar automaticamente.");
    }
  });

  // B2B / General WhatsApp Buttons
  document.getElementById("addCustomToCartBtn").addEventListener("click", () => {
    const customItem = state.products.find((p) => p.id === "conj-personalizado-logo") || state.products.find((p) => p.category === "personalizados");
    if (customItem) {
      addToCart(customItem.id);
      openCartDrawer();
    } else {
      openWhatsApp(
        `Olá, *${STORE_CONFIG.companyName}*! Gostaria de solicitar um orçamento de móveis personalizados com a logo da minha empresa.`
      );
    }
  });

  const openGeneralWa = () => {
    openWhatsApp(
      `Olá, *${STORE_CONFIG.companyName}*! Vim pelo catálogo online e gostaria de tirar uma dúvida sobre os móveis em madeira maciça.`
    );
  };
  document.getElementById("heroWhatsappBtn").addEventListener("click", openGeneralWa);
  document.getElementById("footerWhatsappBtn").addEventListener("click", openGeneralWa);
  document.getElementById("b2bWhatsappBtn").addEventListener("click", () => {
    openWhatsApp(
      `Olá, *${STORE_CONFIG.companyName}*! Gostaria de falar sobre conjuntos personalizados com a logo da minha empresa / pedido no atacado.`
    );
  });

  // Escape key closes overlays
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeProductModal();
      closeCartDrawer();
      closeLoginModal();
      closeAdminPanel();
    }
  });
}

// ==================== Init ====================
async function init() {
  bindEvents();
  renderCategoryPills();
  renderProducts();
  renderCart();

  // Inicializa o sistema oculto do dono imediatamente
  initAdmin({
    getProducts: () => state.products,
    onCatalogChanged: reloadCatalogFromDB,
    showToast,
  });

  // Carrega dados persistidos na Nuvem (/api/catalog) ou IndexedDB local
  await reloadCatalogFromDB();
  refreshAdminUI();
}

init();
