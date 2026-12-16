const today = new Date();
const API_BASE_URL = "";
let state = { warehouses: [], products: [], movements: [] };
let currentUser = null;
let currentView = location.hash.slice(1) || "overview";
let currentSearch = "";
let movementTypeFilter = "all";
let movementProductResults = [];
let movementProductActiveIndex = -1;
const movementBarcode = { lookup: null, camera: null };
let showArchivedProducts = false;
let showArchivedWarehouses = false;
const warehouseFilters = {location:null, sort:"name"};
const lotFilters = { warehouseId: "", status: "all" };
let reorderFilters = { warehouseId: "", historyDays: "30", leadDays: "7" };
const notificationFilters = { type: "all", warehouse: "all", category: "all", overstockFactor: "3" };
const notificationPage = { page: 1, pageSize: 6, total: 0, totalPages: 1, items: [], loading: false, error: "", request: 0 };

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const esc = (value = "") => String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const icon = (name) => `<svg aria-hidden="true"><use href="#i-${name}"></use></svg>`;
const sumStock = (product) => Object.values(product.stock || {}).reduce((total, amount) => total + Number(amount || 0), 0);
const statusFor = (quantity, minimum) => Number(quantity) === 0 ? "empty" : Number(quantity) <= Number(minimum) ? "low" : "ok";
const money = (amount) => new Intl.NumberFormat("tr-TR", { style: "currency", currency: "TRY", maximumFractionDigits: 0 }).format(amount);
const number = (amount) => new Intl.NumberFormat("tr-TR").format(amount);
const dateShort = (value) => new Intl.DateTimeFormat("tr-TR", { day: "2-digit", month: "short" }).format(new Date(value));
const dateTime = (value) => new Intl.DateTimeFormat("tr-TR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(value));
const statusOf = (product) => statusFor(sumStock(product), product.minimum);
const productById = id => [...state.products, ...listPages.products.items, ...listPages.inventory.items.map(row=>row.product), ...(state.alerts || []), ...movementProductResults].find(product=>product.id===id);
const warehouseById = id => listPages.warehouses.items.find(warehouse=>warehouse.id===id) || state.warehouses.find(warehouse=>warehouse.id===id);
const activeProducts = () => state.products.filter((product) => !product.archived);
const activeWarehouses = () => state.warehouses.filter((warehouse) => !warehouse.archived);
const getUserInitials = (user) => (user.fullName || user.email || "StokPilot").split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toLocaleUpperCase("tr-TR") || "SP";

const defaultStockFilters = () => ({ status: "all", warehouse: "all", category: "all", overstockFactor: "3", minCost: "", maxCost: "", minQuantity: "", maxQuantity: "", minWarehouses: "", maxWarehouses: "", scope: "warehouse", sort: "name", productId: "" });
const stockFilters = { products: defaultStockFilters(), inventory: defaultStockFilters() };
let modalContext = null;
const stockedWarehouseCount = (product) => activeWarehouses().filter((warehouse) => Number(product.stock?.[warehouse.id] || 0) > 0).length;
const matchesSearch = (product) => !currentSearch.trim() || [product.name, product.sku, product.category].some((value) => String(value || "").toLocaleLowerCase("tr-TR").includes(currentSearch.trim().toLocaleLowerCase("tr-TR")));
const inRange = (value, minimum, maximum) => (minimum === "" || value >= Number(minimum)) && (maximum === "" || value <= Number(maximum));



function resetStockFilters(view = currentView) {
  if (stockFilters[view]) stockFilters[view] = defaultStockFilters();
  currentSearch = "";
  $("#global-search").value = "";
}

function pageSearchControl(id, placeholder) {
  const hasQuery = Boolean(currentSearch.trim());
  return `<div class="table-search-wrap"><label class="visually-hidden" for="${id}">${esc(placeholder)}</label><input class="table-search" id="${id}" type="search" placeholder="${esc(placeholder)}" value="${esc(currentSearch)}"><button class="table-search-clear" type="button" data-action="clear-page-search" aria-label="Aramayı temizle" title="Aramayı temizle" ${hasQuery ? "" : "hidden"}>×</button></div>`;
}

function filterControls(view, resultCount, totalCount) {
  const filters = stockFilters[view];
  const statuses = [["all", "Tümü"], ["low", "Kritik stok"], ["empty", "Tükenenler"], ["overstock", "Fazla stok"], ["ok", "Stokta"]];
  const advancedKeys = ["category", "minCost", "maxCost", "minQuantity", "maxQuantity", "minWarehouses", "maxWarehouses"];
  const activeCount = Object.keys(filters).filter((key) => filters[key] !== defaultStockFilters()[key]).length + Number(Boolean(currentSearch.trim()));
  const categories = state.summary?.categories || [];
  const range = (label, key, step = "1") => `<fieldset class="filter-range"><legend>${label}</legend><div><label><span>En az</span><input type="number" name="min${key}" min="0" step="${step}" placeholder="Sınır yok" value="${esc(filters[`min${key}`])}"></label><label><span>En çok</span><input type="number" name="max${key}" min="0" step="${step}" placeholder="Sınır yok" value="${esc(filters[`max${key}`])}"></label></div></fieldset>`;
  return `<section class="stock-filters" aria-label="${view === "products" ? "Ürün" : "Stok"} filtreleri">
    <div class="page-toolbar"><div class="page-toolbar-left">${pageSearchControl(view === "products" ? "product-search" : "inventory-search", "Ürün, SKU veya barkod ara...")}<label class="visually-hidden" for="warehouse-filter">Depo</label><select class="filter-control" id="warehouse-filter"><option value="all">Tüm depolar</option>${activeWarehouses().map((warehouse) => `<option value="${esc(warehouse.id)}" ${filters.warehouse === warehouse.id ? "selected" : ""}>${esc(warehouse.name)}</option>`).join("")}</select><label class="visually-hidden" for="stock-sort">Sıralama</label><select class="filter-control" id="stock-sort">${[["name", "Ürün adına göre"], ["quantity-desc", "Stok: çoktan aza"], ["quantity-asc", "Stok: azdan çoğa"], ["cost-desc", "Maliyet: yüksekten düşüğe"], ["cost-asc", "Maliyet: düşükten yükseğe"], ["warehouses-desc", "Depo sayısı: çoktan aza"]].map(([value, label]) => `<option value="${value}" ${filters.sort === value ? "selected" : ""}>${label}</option>`).join("")}</select></div></div>
    <div class="filter-status-row"><div class="filter-tabs" role="group" aria-label="Stok durumuna göre filtrele">${statuses.map(([value, label]) => `<button type="button" class="filter-tab ${filters.status === value ? "active" : ""}" aria-pressed="${filters.status === value}" data-action="filter-stock-status" data-status="${value}">${label}</button>`).join("")}</div><span class="table-count">${number(resultCount)} / ${number(totalCount)} ${view === "products" ? "ürün" : "stok satırı"}</span>${activeCount ? `<button class="subtle-link" type="button" data-action="clear-stock-filters">Filtreleri temizle (${activeCount})</button>` : ""}</div>
    ${view === "inventory" && filters.scope === "total" ? `<p class="filter-note">Durum ve miktar ürünün tüm depolardaki toplamına göre filtreleniyor.</p>` : ""}
    ${filters.productId ? `<div class="filter-context">Seçili ürün: <strong>${esc(productById(filters.productId)?.name || "Ürün")}</strong><button type="button" data-action="clear-stock-product" aria-label="Ürün seçimini kaldır">×</button></div>` : ""}
    <details class="advanced-filters" ${filters.status === "overstock" || advancedKeys.some((key) => filters[key] !== defaultStockFilters()[key]) ? "open" : ""}><summary>Gelişmiş filtreler <span>Birim maliyet, miktar, depo sayısı ve kategori</span></summary><form id="stock-filter-form"><div class="advanced-filter-grid">${range("Birim maliyet (₺)", "Cost", "0.01")}${range(view === "inventory" && filters.scope === "warehouse" ? "Depodaki miktar" : "Stok miktarı", "Quantity")}${range("Stok bulunan depo sayısı", "Warehouses")}<label class="filter-field">Kategori<select name="category"><option value="all">Tüm kategoriler</option>${categories.map((category) => `<option value="${esc(category)}" ${filters.category === category ? "selected" : ""}>${esc(category)}</option>`).join("")}</select></label>${filters.status === "overstock" ? `<label class="filter-field">Fazla stok eşiği<select name="overstockFactor">${[[2,"Minimumun 2 katı"],[3,"Minimumun 3 katı"],[5,"Minimumun 5 katı"]].map(([value,label])=>`<option value="${value}" ${String(value)===filters.overstockFactor?"selected":""}>${label}</option>`).join("")}</select></label>` : ""}${view === "inventory" ? `<label class="filter-field">Stok değerlendirmesi<select name="scope"><option value="warehouse" ${filters.scope === "warehouse" ? "selected" : ""}>Her depoyu ayrı değerlendir</option><option value="total" ${filters.scope === "total" ? "selected" : ""}>Ürünün toplam stokunu değerlendir</option></select></label>` : ""}</div><p class="filter-note">Sınırlar dahildir. Depo sayısı yalnızca stoku sıfırdan büyük aktif depoları sayar.${filters.status === "overstock" ? ` Minimum stoğu sıfırdan büyük ürünlerde, eldeki miktar minimumun ${esc(filters.overstockFactor)} katına ulaştığında fazla stok sayılır.` : ""}${view === "inventory" && filters.scope === "total" ? " Durum ve miktar filtreleri ürün toplamına uygulanır; satırlar depo bakiyelerini gösterir." : ""}</p><div class="filter-form-footer"><span class="filter-error" role="alert" id="stock-filter-error"></span><button class="button button-primary" type="submit">Filtreleri uygula</button></div></form></details>
  </section>`;
}

function applyStockFilters(form) {
  const values = new FormData(form);
  const next = { ...stockFilters[currentView] };
  for (const [key, value] of values) next[key] = String(value).trim();
  const error = $("#stock-filter-error", form);
  for (const key of ["Cost", "Quantity", "Warehouses"]) {
    const min = next[`min${key}`], max = next[`max${key}`];
    if ((min !== "" && (!Number.isFinite(Number(min)) || Number(min) < 0)) || (max !== "" && (!Number.isFinite(Number(max)) || Number(max) < 0)) || (min !== "" && max !== "" && Number(min) > Number(max))) {
      error.textContent = "En az değeri en çok değerinden büyük olamaz. Geçerli, sıfır veya pozitif sınırlar gir.";
      return;
    }
  }
  stockFilters[currentView] = next;
  reloadList();
}

function openStockAlerts(productId = "", alertType = notificationFilters.type, warehouseId = notificationFilters.warehouse, category = notificationFilters.category) {
  resetStockFilters("inventory");
  const status = alertType === "empty" ? "empty" : alertType === "overstock" ? "overstock" : alertType === "all" ? "all" : "low";
  stockFilters.inventory = { ...defaultStockFilters(), status, warehouse: warehouseId || "all", category: category || "all",
    overstockFactor: notificationFilters.overstockFactor, scope: warehouseId && warehouseId !== "all" ? "warehouse" : "total",
    minQuantity: alertType === "critical" && !productId ? "1" : "", productId };
  invalidateList("inventory",true);
  setView("inventory");
}

function beginModal() {
  if (!$("#modal-root .modal")) return;
  modalRequest++;
  if (!modalContext) {
    modalContext = { trigger: document.activeElement, x: window.scrollX, y: window.scrollY, bodyStyle: document.body.getAttribute("style") };
    document.body.style.position = "fixed";
    document.body.style.top = `-${modalContext.y}px`;
    document.body.style.left = `-${modalContext.x}px`;
    document.body.style.width = "100%";
    document.documentElement.classList.add("modal-open");
    $("#app-shell").inert = true;
  }
}

function closeModal() {
  modalRequest++;
  closePurchaseEditor();
  closeProductImport();
  stopBarcodeLookup();
  stopBarcodeCamera();
  setMovementProductPickerOpen(false);
  $("#modal-root").innerHTML = "";
  if (!modalContext) return;
  const context = modalContext;
  modalContext = null;
  if (context.bodyStyle === null) document.body.removeAttribute("style");
  else document.body.setAttribute("style", context.bodyStyle);
  document.documentElement.classList.remove("modal-open");
  $("#app-shell").inert = false;
  window.scrollTo({ left: context.x, top: context.y, behavior: "instant" });
  if (context.trigger?.isConnected) context.trigger.focus({ preventScroll: true });
}

function notificationParams() {
  const params = new URLSearchParams({ page: String(notificationPage.page), pageSize: String(notificationPage.pageSize), type: notificationFilters.type, overstockFactor: notificationFilters.overstockFactor });
  if (notificationFilters.warehouse !== "all") params.set("warehouseId", notificationFilters.warehouse);
  if (notificationFilters.category !== "all") params.set("category", notificationFilters.category);
  return params;
}

async function loadNotificationPage(page = notificationPage.page) {
  notificationPage.page = page;
  const request = ++notificationPage.request;
  notificationPage.loading = true;
  notificationPage.error = "";
  if (!$("#notification-popover").hidden) renderNotificationPopover();
  try {
    const result = await api(`/stock-alerts?${notificationParams()}`);
    if (request !== notificationPage.request) return;
    notificationPage.items = result.items.map(item => ({ ...normalizeProduct(item), currentQuantity: item.currentQuantity, alertType: item.alertType, warehouseId: item.warehouseId, warehouseName: item.warehouseName }));
    notificationPage.page = result.pagination.page;
    notificationPage.total = result.pagination.total;
    notificationPage.totalPages = result.pagination.totalPages;
  } catch (problem) {
    if (request !== notificationPage.request) return;
    notificationPage.items = [];
    notificationPage.total = 0;
    notificationPage.totalPages = 1;
    notificationPage.error = problem.message || "Bildirimler yüklenemedi.";
  } finally {
    if (request === notificationPage.request) {
      notificationPage.loading = false;
      if (!$("#notification-popover").hidden) renderNotificationPopover();
    }
  }
}

function closeTopbarPopovers() {
  for (const [buttonId, panelId] of [["notification-button", "notification-popover"], ["top-avatar", "profile-popover"]]) {
    const button = $(`#${buttonId}`);
    const panel = $(`#${panelId}`);
    button.setAttribute("aria-expanded", "false");
    panel.hidden = true;
  }
}

function renderNotificationPopover() {
  const { items, total, page, pageSize, totalPages, loading, error } = notificationPage;
  const start = total ? (page - 1) * pageSize + 1 : 0;
  const end = Math.min(page * pageSize, total);
  const categoryOptions = state.summary?.categories || [];
  const typeOptions = [["all", "Tüm uyarılar"], ["empty", "Tükenenler"], ["critical", "Kritik seviye"], ["overstock", "Fazla stok"]];
  const typeNames = { empty: "Tükendi", critical: "Kritik", overstock: "Fazla stok" };
  $("#notification-popover").innerHTML = `
    <header class="popover-heading"><div><strong>Stok bildirimleri</strong><p>Stok türü, depo ve kategoriye göre filtrele</p></div><span class="notification-total">${loading ? "…" : number(total)}</span></header>
    <div class="notification-filters" aria-label="Bildirim filtreleri">
      <label>Stok durumu<select class="notification-filter" data-notification-filter="type">${typeOptions.map(([value,label])=>`<option value="${value}" ${notificationFilters.type===value?"selected":""}>${label}</option>`).join("")}</select></label>
      <label>Depo<select class="notification-filter" data-notification-filter="warehouse"><option value="all">Tüm depolar</option>${activeWarehouses().map(warehouse=>`<option value="${esc(warehouse.id)}" ${notificationFilters.warehouse===warehouse.id?"selected":""}>${esc(warehouse.name)}</option>`).join("")}</select></label>
      <label>Kategori<select class="notification-filter" data-notification-filter="category"><option value="all">Tüm kategoriler</option>${categoryOptions.map(category=>`<option value="${esc(category)}" ${notificationFilters.category===category?"selected":""}>${esc(category)}</option>`).join("")}</select></label>
      ${["all","overstock"].includes(notificationFilters.type)?`<label>Fazla stok eşiği<select class="notification-filter" data-notification-filter="overstockFactor">${[[2,"Minimumun 2 katı"],[3,"Minimumun 3 katı"],[5,"Minimumun 5 katı"]].map(([value,label])=>`<option value="${value}" ${String(value)===notificationFilters.overstockFactor?"selected":""}>${label}</option>`).join("")}</select></label>`:""}
    </div>
    ${loading ? `<div class="notification-state" role="status">Bildirimler yükleniyor…</div>` : error ? `<div class="notification-state notification-error" role="alert"><span>${esc(error)}</span><button type="button" class="button button-small" data-action="retry-stock-alerts">Tekrar dene</button></div>` : items.length ? `<div class="notification-list">${items.map(product => {
      const empty = product.alertType === "empty";
      const overstock = product.alertType === "overstock";
      const quantity = Number(product.currentQuantity || 0);
      const message = empty ? (product.warehouseName ? "Bu depoda stok yok" : "Stok tükendi")
        : overstock ? `${number(quantity)} ${esc(product.unit)} · minimumun ${esc(notificationFilters.overstockFactor)} katı veya üstü`
        : `${number(quantity)} ${esc(product.unit)} kaldı · minimum ${number(product.minimum)}`;
      const place = product.warehouseName || "Tüm depolar";
      return `<div class="notification-row"><button class="notification-item" type="button" data-action="open-stock-alert" data-product-id="${esc(product.id)}" data-alert-type="${product.alertType}" data-warehouse-id="${esc(product.warehouseId || notificationFilters.warehouse)}" data-category="${esc(notificationFilters.category)}" aria-label="${esc(product.name)} stok uyarısı, ${esc(message)}">
        <span class="notification-symbol ${empty ? "empty" : overstock ? "overstock" : "low"}" aria-hidden="true">${empty ? "!" : overstock ? "↑" : "↓"}</span>
        <span class="notification-item-copy"><strong>${esc(product.name)}</strong><small>${esc(product.sku)} · ${esc(product.category)} · ${esc(place)}<br>${message}</small></span>
        <span class="notification-severity ${empty ? "empty" : overstock ? "overstock" : "low"}">${typeNames[product.alertType]}</span>
      </button>${canEditCatalog() ? `<button class="button button-small notification-purchase" type="button" title="Sipariş oluştur"
        aria-label="${esc(product.name)} için sipariş oluştur" data-action="purchase-from-alert" data-id="${esc(product.id)}">${icon("plus")} Sipariş</button>` : ""}</div>`;
    }).join("")}</div>` : `<div class="notification-empty"><span aria-hidden="true">✓</span><strong>Bu filtrelerle uyarı yok</strong><p>Başka bir depo, kategori veya stok durumu seçebilirsin.</p></div>`}
    ${!loading && !error && total ? `<div class="notification-pagination"><span>${number(start)}–${number(end)} / ${number(total)}</span><div><button type="button" data-action="stock-alert-page" data-page="${page-1}" aria-label="Önceki bildirimler" ${page<=1?"disabled":""}>‹</button><span>Sayfa ${number(page)} / ${number(totalPages)}</span><button type="button" data-action="stock-alert-page" data-page="${page+1}" aria-label="Sonraki bildirimler" ${page>=totalPages?"disabled":""}>›</button></div></div>` : ""}
    <footer class="popover-footer"><button type="button" data-action="show-stock-alerts">Filtrelenmiş stok listesini aç <span aria-hidden="true">→</span></button></footer>`;
}

function renderProfilePopover() {
  const user = currentUser || {};
  const name = user.fullName || user.email || "StokPilot kullanıcısı";
  const initials = getUserInitials(user);
  $("#profile-popover").innerHTML = `
    <header class="popover-heading"><div><strong>Hesabım</strong><p>Oturum açan kullanıcı</p></div></header>
    <div class="profile-popover-user"><span class="profile-popover-avatar" aria-hidden="true">${esc(initials)}</span><span><strong>${esc(name)}</strong><small>${esc(userRoleLabel(user))}</small></span></div>
    <div class="profile-popover-email"><span>E-posta</span><strong>${esc(user.email || "—")}</strong></div>
    <p class="profile-popover-note">Daire içindeki harfler hesabı temsil eder; bu sürümde fotoğraf yükleme yoktur.</p>
    <button class="profile-logout" type="button" data-action="logout"><span aria-hidden="true">↪</span> Oturumu kapat</button>`;
}

function toggleTopbarPopover(name) {
  const buttonId = name === "notifications" ? "notification-button" : "top-avatar";
  const panelId = name === "notifications" ? "notification-popover" : "profile-popover";
  const button = $(`#${buttonId}`);
  const panel = $(`#${panelId}`);
  const shouldOpen = panel.hidden;
  closeTopbarPopovers();
  if (!shouldOpen) return;
  if (name === "notifications") renderNotificationPopover();
  else renderProfilePopover();
  panel.hidden = false;
  button.setAttribute("aria-expanded", "true");
  if (name === "notifications") void loadNotificationPage(1);
}

function updateNotificationIndicator() {
  const count = metric("criticalCount") + metric("overstockCount");
  const button = $("#notification-button");
  const badge = $("#notification-count");
  badge.hidden = count === 0;
  badge.textContent = count > 9 ? "9+" : String(count);
  button.setAttribute("aria-label", count ? `Bildirimler, ${count} stok uyarısı` : "Bildirimler, uyarı yok");
  button.title = count ? `${count} stok uyarısı` : "Stok uyarısı yok";
}

async function api(path, options = {}) {
  let response;
  try {
    response = await fetch(`${API_BASE_URL}/api${path}`, {
      credentials: "same-origin",
      ...options,
      headers: { Accept: "application/json", ...(options.body ? { "Content-Type": "application/json" } : {}), ...options.headers },
    });
  } catch {
    throw new Error("Sunucuya ulaşılamadı. API hizmetinin çalıştığını kontrol edin.");
  }
  if (response.status === 204) return null;
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(result?.error?.message || "İstek tamamlanamadı."), { response: result });
  return result;
}

function newRequestId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = [...bytes].map(byte => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const listPages = Object.fromEntries(["products", "inventory", "movements", "warehouses", "lots", "reservations", "reorder"].map(view => [view, {
  page: 1, pageSize: 25, total: 0, totalPages: 1, items: [], key: "", loading: false, error: "", request: 0, controller: null, timer: null, deferred: false,
}]));
const metric = key => Number(state.summary?.metrics?.[key] || 0);
const normalizeWarehouse = warehouse => ({...warehouse, archived:Boolean(warehouse.archived)});
const normalizeProduct = p => ({ ...p, minimum: p.minimumStockQuantity, archived: Boolean(p.archived), stock: p.stock || {} });
const normalizeMovement = m => ({ ...m, delta: m.quantityDelta, at: m.createdAt,
  product: { id: m.productId, name: m.productName, sku: m.sku, unit: m.unit, symbol: m.symbol },
});
let reservationStatus = "";
const reservationLabels = { ACTIVE: "Aktif", SHIPPED: "Sevk edildi", CANCELLED: "İptal edildi", EXPIRED: "Süresi doldu" };
function listParams(view) {
  const page = listPages[view];
  const params = new URLSearchParams({ page: String(page?.page || 1), pageSize: String(page?.pageSize || 25) });
  if (currentSearch.trim()) params.set("q", currentSearch.trim());
  if (view === "reservations") {
    if (reservationStatus) params.set("status", reservationStatus);
    return params;
  }
  if (view === "reorder") {
    for (const [name, value] of Object.entries(reorderFilters)) {
      if (value) params.set(name, value);
    }
    return params;
  }
  if (view === "lots") {
    params.set("status", lotFilters.status);
    if (lotFilters.warehouseId) params.set("warehouseId", lotFilters.warehouseId);
    return params;
  }
  if (view === "warehouses") {
    params.set("archived",String(showArchivedWarehouses));
    params.set("sort",warehouseFilters.sort);
    if(warehouseFilters.location!==null)params.set("location",warehouseFilters.location);
    return params;
  }
  if (view === "movements") {
    if (movementTypeFilter !== "all") params.set("type", movementTypeFilter);
  } else {
    const filters = stockFilters[view] || defaultStockFilters();
    for (const [key, value] of Object.entries(filters)) {
      if (value === "" || value === "all") continue;
      params.set(key === "warehouse" ? "warehouseId" : key, value);
    }
    params.set("archived", String(view === "products" && showArchivedProducts));
  }
  return params;
}
function invalidateList(view, reset = false) {
  const page = listPages[view];
  if (!page) return;
  clearTimeout(page.timer); page.controller?.abort(); page.request++;
  page.key = ""; page.loading = false; page.error = ""; page.deferred = false;
  if (reset) page.page = 1;
}
function reloadList({reset = true, delay = 0} = {}) {
  const page = listPages[currentView];
  if (!page) { render(); return; }
  invalidateList(currentView, reset);
  if (delay) {
    page.deferred = true; page.loading = true;
    const view = currentView;
    page.timer = setTimeout(() => { page.deferred = false; if (currentView === view) render(); }, delay);
  }
  render();
}
async function loadListPage(view) {
  const page = listPages[view], params = listParams(view), key = params.toString();
  page.controller?.abort();
  const controller = new AbortController(), request = ++page.request;
  page.controller = controller; page.key = key; page.loading = true; page.error = "";
  try {
    const endpoint = { movements: "stock-movements", lots: "stock-lots", reorder: "reorder-suggestions" }[view] || view;
    const result = await api(`/${endpoint}?${key}`, { signal: controller.signal });
    if (request !== page.request || key !== listParams(view).toString()) return;
    page.items = view === "products" ? result.items.map(normalizeProduct)
      : view === "inventory" ? result.items.map(row => ({ ...row, product: normalizeProduct(row.product), warehouse: warehouseById(row.warehouseId) }))
      : view === "warehouses" ? result.items.map(normalizeWarehouse)
      : view === "movements" ? result.items.map(normalizeMovement) : result.items;
    if(view === "warehouses"){page.facets=result.facets;page.counts=result.counts;}
    Object.assign(page, result.pagination);
    page.key = listParams(view).toString();
  } catch (problem) {
    if (request !== page.request || controller.signal.aborted) return;
    page.items = []; page.error = problem.message || "Kayıtlar yüklenemedi.";
  } finally {
    if (request === page.request) {
      page.loading = false;
      if (currentUser && currentView === view) {
        render();
        if(page.focusAfterLoad){const selector=page.focusAfterLoad==="size"?`#${view}-page-size`:page.focusAfterLoad==="movement-top"?"#movement-top-page-status":".pagination-nav [aria-current=page]";$(selector)?.focus({preventScroll:true});page.focusAfterLoad=null;}
      }
    }
  }
}
function ensureListPage(view) {
  const page = listPages[view];
  if (page && !page.deferred && page.key !== listParams(view).toString()) void loadListPage(view);
}
function tableNotice(view, columns) {
  const page = listPages[view];
  if (!page.loading && !page.error) return "";
  return `<tr><td colspan="${columns}"><div class="empty-state paged-table-state" role="${page.error ? "alert" : "status"}"><strong>${page.loading ? "Kayıtlar yükleniyor…" : "Kayıtlar yüklenemedi"}</strong>${page.error ? `<p>${esc(page.error)}</p><button type="button" class="button button-small" data-action="retry-list">Tekrar dene</button>` : ""}</div></td></tr>`;
}
function paginationControls(view) {
  const p = listPages[view], disabled = p.loading || Boolean(p.error);
  const start = p.total ? (p.page - 1) * p.pageSize + 1 : 0, end = Math.min(p.page * p.pageSize, p.total);
  const candidates = [...new Set([1, p.totalPages, ...Array.from({length:5}, (_,i) => p.page + i - 2)])].filter(n => n >= 1 && n <= p.totalPages).sort((a,b) => a-b);
  const button = (page,label,extra="") => `<button class="page-button ${page === p.page ? "is-current" : ""}" type="button" data-action="go-page" data-page="${page}" ${extra} ${disabled ? "disabled" : ""}>${label}</button>`;
  const numbers = candidates.map((n,i) => `${i && n > candidates[i-1] + 1 ? '<span class="page-ellipsis" aria-hidden="true">…</span>' : ""}${button(n,number(n),`aria-label="${n}. sayfa" ${n === p.page ? 'aria-current="page"' : ""}`)}`).join("");
  return `<div class="pagination-bar"><div class="pagination-settings"><label for="${view}-page-size">Sayfada <select id="${view}-page-size" data-page-size ${p.loading ? "disabled" : ""}>${[10,25,50,100].map(size => `<option value="${size}" ${size === p.pageSize ? "selected" : ""}>${size}</option>`).join("")}</select> kayıt</label><span class="pagination-summary" role="status" aria-live="polite">${p.loading ? "Yükleniyor…" : `${number(start)}–${number(end)} / ${number(p.total)} kayıt`}</span></div><nav class="pagination-nav" aria-label="${({products:"Ürün",inventory:"Stok",movements:"Hareket",warehouses:"Depo",lots:"Parti",reservations:"Rezervasyon",reorder:"Öneri"})[view]} sayfaları">${button(p.page-1,"‹",`aria-label="Önceki sayfa" ${p.page <= 1 ? "disabled" : ""}`)}${numbers}${button(p.page+1,"›",`aria-label="Sonraki sayfa" ${p.page >= p.totalPages ? "disabled" : ""}`)}</nav></div>`;
}

const movementPickerState={page:1,total:0,totalPages:1,loading:false,error:"",controller:null,request:0,timer:null};
let modalRequest=0;
function launchModal(kind,presets={}){void openModal(kind,presets).catch(problem=>showToast(problem.message));}

async function refreshState() {
  const summary = await api("/overview");
  state = { ...state, products: [], summary, warehouses: summary.warehouses.map(w => ({ ...w, archived: Boolean(w.archived) })),
    alerts: summary.alerts.map(normalizeProduct), movements: summary.recentMovements.map(normalizeMovement) };
  if (!$("#notification-popover").hidden) void loadNotificationPage(notificationPage.page);
  for (const view of Object.keys(listPages)) invalidateList(view);
  invalidateStockReports();
  if (listPages[currentView]) await loadListPage(currentView);
}

function showAuthenticatedApp(user) {
  currentUser = user;
  const initials = getUserInitials(user);
  $("#profile-name").textContent = user.fullName || user.email;
  $("#profile-role").textContent = userRoleLabel(user);
  $("#profile-avatar").textContent = initials || "SP";
  $("#top-avatar").textContent = initials || "SP";
  $("#top-avatar").title = user.fullName || user.email;
  $("#top-avatar").setAttribute("aria-label", `Hesap menüsünü aç: ${user.fullName || user.email}`);
  $("#auth-screen").hidden = true;
  $("#app-shell").hidden = false;
  render();
}

async function initializeAuth() {
  $("#auth-screen").hidden = false;
  $("#app-shell").hidden = true;
  try {
    const session = await api("/auth/session");
    if (!session.authenticated) return;
    await refreshState();
    showAuthenticatedApp(session.user);
  } catch (problem) {
    const error = $("#login-error");
    error.textContent = problem.message || "Sunucuya ulaşılamadı.";
    error.hidden = false;
  }
}

async function submitLogin(form) {
  const values = new FormData(form);
  const email = String(values.get("email") || "").trim();
  const password = String(values.get("password") || "");
  const error = $("#login-error");
  const submit = $("button[type='submit']", form);
  submit.disabled = true;
  error.hidden = true;
  try {
    const session = await api("/auth/login", { method: "POST", body: JSON.stringify({ email, password }) });
    await refreshState();
    showAuthenticatedApp(session.user);
    form.reset();
  } catch (problem) {
    error.textContent = problem.message || "Giriş yapılamadı.";
    error.hidden = false;
  } finally {
    submit.disabled = false;
  }
}

async function submitDemoLogin() {
  const form = $("#login-form");
  const error = $("#login-error");
  const submit = $("button[type='submit']", form);
  const demoButton = $("#demo-login-button");
  submit.disabled = true;
  demoButton.disabled = true;
  demoButton.textContent = "Demo hesabı açılıyor…";
  error.hidden = true;
  try {
    const session = await api("/auth/demo-login", { method: "POST" });
    await refreshState();
    showAuthenticatedApp(session.user);
    form.reset();
  } catch (problem) {
    error.textContent = problem.message || "Demo hesabına giriş yapılamadı.";
    error.hidden = false;
  } finally {
    submit.disabled = false;
    demoButton.disabled = false;
    demoButton.innerHTML = 'Demo hesapla giriş yap <svg><use href="#i-chevron"/></svg>';
  }
}

async function logout() {
  try {
    await api("/auth/logout", { method: "POST" });
  } catch {
    showToast("Sunucuya ulaşılamadığı için çıkış tamamlanamadı. Bağlantı gelince yeniden dene.");
    return;
  }
  for(const view of Object.keys(listPages)){invalidateList(view,true);listPages[view].items=[];listPages[view].total=0;}
  warehouseFilters.location=null;warehouseFilters.sort="name";showArchivedWarehouses=false;currentSearch="";$("#global-search").value="";listPages.warehouses.facets={locations:[]};listPages.warehouses.counts={active:0,archived:0};
  currentUser = null;
  state = { warehouses: [], products: [], movements: [] };
  resetStockCounts();
  resetTeamScreen();
  resetStockReports();
  resetPurchasing();
  closeTopbarPopovers();
  closeModal();
  $("#app-shell").hidden = true;
  $("#auth-screen").hidden = false;
}

function setView(view, { preserveSearch = false } = {}) {
  closeTopbarPopovers();
  const allowed = ["overview", "inventory", "products", "warehouses", "movements", "counts", "reports", "suppliers", "purchases", "lots", "reservations", "reorder"];
  if (canManageTeam()) allowed.push("team");
  const nextView = allowed.includes(view) ? view : "overview";
  if (nextView !== currentView && !preserveSearch) { currentSearch = ""; $("#global-search").value = ""; }
  if (nextView !== currentView && listPages[nextView]) invalidateList(nextView,true);
  currentView = nextView;
  location.hash = currentView;
  render();
  $("#sidebar").classList.remove("open");
}

function pageHeading(eyebrow, title, subtitle, actions = "") {
  return `<div class="page-heading"><div><p class="eyebrow">${eyebrow}</p><h1>${title}</h1><p class="subtitle">${subtitle}</p></div><div class="heading-actions">${actions}</div></div>`;
}

function stockAction(label) {
  return canChangeStock() ? `<button class="button button-primary" data-action="open-movement">${icon("plus")} ${label}</button>` : "";
}

function movementActor(movement) {
  return movement.actorName ? esc(movement.actorName) : '<span class="movement-actor-unknown">Kayıt yok</span>';
}

function metricCard(label, value, unit, note, iconName, tone = "") {
  return `<article class="metric-card"><div class="metric-top"><span>${label}</span><span class="metric-icon ${tone}">${icon(iconName)}</span></div><div class="metric-value-row"><strong class="metric-value">${value}</strong><span class="metric-unit">${unit}</span></div><div class="metric-note">${note}</div></article>`;
}

function getRecentMovements(limit = 6) {
  return [...state.movements].sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, limit);
}

function movementTitle(type) {
  return ({ INBOUND: "Stok girişi", OUTBOUND: "Stok çıkışı", ADJUSTMENT: "Sayım düzeltmesi", TRANSFER_IN: "Depo transferi · giriş", TRANSFER_OUT: "Depo transferi · çıkış" })[type] || "Stok hareketi";
}

function movementMark(type) {
  const cls = type.toLowerCase().replace("_", "-");
  return `<span class="type-mark ${cls}">${movementTitle(type)}</span>`;
}

function productVisual(product) {
  return `<span class="product-avatar" aria-hidden="true">${esc(product.symbol || "□")}</span>`;
}

function statusPill(product, quantity = sumStock(product)) {
  const status = statusFor(quantity, product.minimum);
  const title = status === "empty" ? "Tükendi" : status === "low" ? "Kritik seviye" : "Stokta";
  return `<span class="status-pill ${status}">${title}</span>`;
}

function recentMovementTable(movements) {
  if (!movements.length) return `<div class="empty-state"><strong>Henüz hareket yok</strong>İlk stok girişini veya çıkışını ekleyebilirsin.</div>`;
  return `<div class="table-scroll"><table class="data-table"><thead><tr><th>ÜRÜN</th><th>İŞLEM</th><th>DEPO</th><th>MİKTAR</th><th>TARİH</th><th>İŞLEMİ YAPAN</th></tr></thead><tbody>${movements.map((movement) => {
    const product = movement.product;
    const warehouse = warehouseById(movement.warehouseId);
    if (!product || !warehouse) return "";
    const positive = movement.delta > 0;
    return `<tr><td><div class="product-cell">${productVisual(product)}<span class="product-name"><strong>${esc(product.name)}</strong><small>${esc(product.sku)}</small></span></div></td><td>${movementMark(movement.type)}</td><td><span class="warehouse-mini"><span class="warehouse-dot">${esc(warehouse.code.slice(0, 2))}</span>${esc(warehouse.name)}</span></td><td><span class="movement-qty ${positive ? "positive" : "negative"}">${positive ? "+" : "−"}${number(Math.abs(movement.delta))} ${esc(product.unit)}</span></td><td>${dateTime(movement.at)}</td><td class="movement-actor">${movementActor(movement)}</td></tr>`;
  }).join("")}</tbody></table></div>`;
}

function renderOverview() {
  const totalUnits = metric("totalQuantity");
  const stockValue = metric("stockValue");
  const lowProducts = state.alerts || [];
  const critical = lowProducts.slice(0, 4);
  const warehouseTotals = activeWarehouses();
  const maxWarehouseStock = Math.max(1, ...warehouseTotals.map((warehouse) => warehouse.count));
  const day = new Intl.DateTimeFormat("tr-TR", { weekday: "long", day: "numeric", month: "long" }).format(today);
  const actions = `<button class="button" data-action="export-csv">${icon("download")} Dışa aktar</button>${stockAction("Stok işlemi")}`;
  return `${pageHeading(day, "Genel bakış", "Depolarındaki ürün ve stok durumunu tek ekranda gör.", actions)}
    <div class="metrics-grid">
      ${metricCard("Ürün çeşidi", number(metric("productCount")), "SKU", `<em>envanterinde</em> kayıtlı`, "box")}
      ${metricCard("Toplam stok", number(totalUnits), "adet", `${activeWarehouses().length} farklı depoda`, "arrows", "blue")}
      ${metricCard("Stok değeri", money(stockValue), "tahmini", "Birim maliyet üzerinden hesaplandı", "trend", "amber")}
      ${metricCard("Kritik ürün", number(metric("criticalCount")), "ürün", `<em>${metric("emptyCount")} ürün</em> tamamen tükendi`, "alert", "red")}
    </div>
    <div class="dashboard-grid">
      <section class="panel"><header class="panel-header"><div><h2 class="panel-title">Depolara göre stok</h2><p class="panel-subtitle">Tüm depolardaki toplam ürün adedi</p></div><button class="subtle-link" data-view="warehouses">Depoları gör →</button></header>
        <div class="stock-distribution"><div class="warehouse-bars">${warehouseTotals.map((warehouse) => `<div class="warehouse-bar-row"><div class="warehouse-label"><strong>${esc(warehouse.name)}</strong><small>${warehouse.products} ürün çeşidi</small></div><div class="bar-track"><div class="bar-fill" style="width:${Math.max(3, warehouse.count / maxWarehouseStock * 100)}%"></div></div><div class="bar-amount">${number(warehouse.count)}</div></div>`).join("")}</div><div class="panel-foot"><i class="status-dot"></i> Stok bakiyeleri güncel <span style="margin-left:auto">${activeWarehouses().length} aktif depo</span></div></div>
      </section>
      <section class="panel"><header class="panel-header"><div><h2 class="panel-title">Dikkat gerektirenler</h2><p class="panel-subtitle">Minimum stok seviyesinin altındakiler</p></div><button class="subtle-link" data-action="show-stock-alerts">Tümünü gör →</button></header>
        <div class="low-list">${critical.length ? critical.map((product) => `<div class="low-item">${productVisual(product)}<div class="low-item-main"><strong>${esc(product.name)}</strong><small>${esc(product.sku)} · Min. ${number(product.minimum)} ${esc(product.unit)}</small></div><span class="stock-alert ${statusOf(product) === "empty" ? "empty" : ""}">${sumStock(product) === 0 ? "Tükendi" : `${number(sumStock(product))} kaldı`}</span></div>`).join("") : `<div class="empty-state"><strong>Harika, kritik stok yok.</strong>Stok seviyelerin kontrol altında.</div>`}</div>
      </section>
    </div>
    <section class="panel table-panel"><header class="panel-header"><div><h2 class="panel-title">Son stok hareketleri</h2><p class="panel-subtitle">Depolarında gerçekleşen son işlemler</p></div><button class="subtle-link" data-view="movements">Hareket geçmişi →</button></header>${recentMovementTable(getRecentMovements(5))}</section>`;
}

function filteredProducts() {
  const page = listPages.products;
  return page.loading || page.error ? [] : page.items;
}

function productRows(products) {
  if (listPages.products.loading || listPages.products.error) return tableNotice("products",7);
  if (!products.length) return `<tr><td colspan="7"><div class="empty-state"><strong>${showArchivedProducts ? "Arşivde eşleşen ürün yok" : "Görüntülenecek ürün yok"}</strong><p>${metric("productCount") + metric("archivedProductCount") ? "Arama veya filtreler kayıtları gizliyor olabilir. Arşivlediğin ürünler Arşivdekiler bölümündedir." : "İlk ürününü ekleyerek ürün kataloğunu oluşturmaya başla."}</p><div class="empty-actions"><button class="button button-small" data-action="clear-stock-filters">Aramayı ve filtreleri temizle</button><button class="button button-small" data-action="toggle-archived-products">${showArchivedProducts ? "Aktif ürünlere dön" : "Arşivdekileri gör"}</button></div></div></td></tr>`;
  return products.map((product) => {
    const stock = stockFilters.products.warehouse === "all" ? sumStock(product) : Number(product.stock?.[stockFilters.products.warehouse] || 0);
    const status = statusFor(stock, product.minimum);
    const meterWidth = product.minimum > 0 ? Math.min(100, stock / (product.minimum * 2) * 100) : stock > 0 ? 100 : 0;
    return `<tr class="${product.archived ? "archived-row" : ""}"><td><div class="product-cell">${productVisual(product)}<span class="product-name"><strong>${esc(product.name)}${product.archived ? " · Arşivde" : ""}</strong><small>${esc(product.category || "Genel")} · ${stockedWarehouseCount(product)} depoda stok var</small></span></div></td><td><span class="sku-code">${esc(product.sku)}</span>${product.barcode ? `<small class="product-barcode-display">Barkod: ${esc(product.barcode)}</small>` : ""}</td><td><div class="stock-cell"><div class="stock-cell-top"><b>${number(stock)} ${esc(product.unit)}</b><span>Min. ${number(product.minimum)}</span></div><div class="stock-meter"><span class="${status}" style="width:${meterWidth}%"></span></div></div></td><td>${money(Number(product.cost || 0))}</td><td>${money(stock * Number(product.cost || 0))}</td><td>${statusPill(product, stock)}</td><td><div class="row-actions">${canEditCatalog() ? `<button class="button button-small" data-action="edit-product" data-product-id="${esc(product.id)}">Düzenle</button><button class="button button-small" data-action="toggle-product-archive" data-product-id="${esc(product.id)}">${product.archived ? "Geri al" : "Arşivle"}</button>` : ""}${!product.archived && canChangeStock() ? `<button class="button button-small" data-action="open-movement" data-product-id="${esc(product.id)}">Stok işlemi</button>` : ""}</div></td></tr>`;
  }).join("");
}

function renderProducts() {
  const actions = `<button class="button" data-action="export-csv">${icon("download")} CSV indir</button>`
    + (canEditCatalog() ? `<button class="button" type="button" data-action="product-import-open">CSV ile ürün ekle</button>
      <button class="button button-primary" data-action="open-product">${icon("plus")} Yeni ürün</button>` : "");
  const archivedCount = metric("archivedProductCount");
  const products = filteredProducts();
  const total = metric(showArchivedProducts ? "archivedProductCount" : "productCount");
  return pageHeading("ENVANTER", "Ürünler", "Ürün kataloğunu ve toplam stok seviyelerini yönet.", actions)
    + '<div class="catalog-summary"><span>' + (showArchivedProducts ? "Arşivlenmiş ürünler" : "Aktif ürünler") + ' · ' + number(total) + ' kayıt</span><button class="button button-small" data-action="toggle-archived-products">' + (showArchivedProducts ? "Aktif ürünler" : "Arşivdekiler (" + archivedCount + ")") + '</button></div>'
    + filterControls("products", listPages.products.total, total)
    + '<section class="panel table-panel"><div class="table-scroll"><table class="data-table"><thead><tr><th>ÜRÜN</th><th>SKU</th><th>' + (stockFilters.products.warehouse === "all" ? "TOPLAM STOK" : "SEÇİLİ DEPO STOKU") + '</th><th>BİRİM MALİYET</th><th>STOK DEĞERİ</th><th>DURUM</th><th>İŞLEMLER</th></tr></thead><tbody>' + productRows(products) + '</tbody></table></div>' + paginationControls("products") + '</section>';
}

function inventoryRows() {
  const page = listPages.inventory;
  return page.loading || page.error ? [] : page.items;
}

function renderReservations() {
  const page = listPages.reservations;
  const create = canChangeStock() ? '<button class="button button-primary" data-view="inventory">Stoktan ürün seç</button>' : "";
  const rows = page.items.map((row, index) => {
    const lots = row.lots.map(lot => `${esc(lot.code)} × ${number(lot.quantity)}`).join(" · ");
    const remaining = row.quantity - row.lots.reduce((sum, lot) => sum + lot.quantity, 0);
    const allocation = [lots, remaining ? `Partisiz × ${number(remaining)}` : ""].filter(Boolean).join(" · ");
    const actions = row.status === "ACTIVE" && canChangeStock() ? `
      <button class="button button-small button-primary" data-action="reservation-ship" data-index="${index}">Sevk et</button>
      <button class="button button-small" data-action="reservation-cancel" data-index="${index}">İptal et</button>` : "";
    return `<tr><td><strong>${esc(row.productName)}</strong><br><small>${esc(row.sku)} · ${esc(row.warehouseName)}</small></td>
      <td>${esc(row.reference || "—")}</td><td><strong>${number(row.quantity)} ${esc(row.unit)}</strong><br><small>${allocation}</small></td>
      <td>${reservationLabels[row.status]}<br><small>${row.expiresOn ? "Son gün " + esc(row.expiresOn.split("-").reverse().join(".")) : "Süresiz"}</small></td>
      <td>${esc(row.createdBy)} · ${dateTime(row.createdAt)}${row.closedAt ? `<br><small>${esc(row.closedBy || "Sistem")} · ${dateTime(row.closedAt)}</small>` : ""}</td>
      <td>${actions}</td></tr>`;
  }).join("");
  return `${pageHeading("ENVANTER", "Rezervasyonlar", "Stok durumunda Ayır ile ürün seç. Sevk ettiğinde fiziksel stok azalır.", create)}
    <div class="page-toolbar"><div class="page-toolbar-left">${pageSearchControl("reservation-search", "Ürün, SKU veya referans ara...")}
      <select class="filter-control" id="reservation-status" aria-label="Rezervasyon durumu"><option value="">Tüm durumlar</option>
      ${Object.entries(reservationLabels).map(([key, label]) => `<option value="${key}" ${key === reservationStatus ? "selected" : ""}>${label}</option>`).join("")}</select>
    </div></div>
    <section class="panel table-panel"><div class="table-scroll"><table class="data-table"><thead><tr>
      <th>ÜRÜN / DEPO</th><th>REFERANS</th><th>MİKTAR / PARTİ</th><th>DURUM</th><th>İŞLEM GEÇMİŞİ</th><th></th>
    </tr></thead><tbody>${tableNotice("reservations", 6) || rows || '<tr><td colspan="6" class="empty-state">Rezervasyon bulunamadı.</td></tr>'}</tbody></table></div>${paginationControls("reservations")}</section>`;
}

function openReservation({ action, index }) {
  if (!canChangeStock()) return;
  const create = action === "reservation-create";
  const ship = action === "reservation-ship";
  const row = create ? inventoryRows()[index] : listPages.reservations.items[index];
  if (!row) return;
  const title = create ? "Stok ayır" : ship ? "Rezervasyonu sevk et" : "Rezervasyonu iptal et";
  const fields = create ? `<div class="form-grid">
    <div class="form-field"><label for="reserve-quantity">Miktar (${esc(row.product.unit)})</label>
      <input id="reserve-quantity" name="quantity" type="number" required min="1" step="1" max="${row.available}" value="1">
      <span class="field-hint">${number(row.available)} kullanılabilir</span></div>
    <div class="form-field"><label for="reserve-date">Son gün (isteğe bağlı)</label><input type="date" id="reserve-date" name="expiresOn"></div>
    <div class="form-field full"><label for="reserve-reference">Sipariş veya müşteri (isteğe bağlı)</label><input id="reserve-reference" name="reference" maxlength="120">
      <span class="field-hint">Önce son kullanma tarihi en yakın uygun partiler ayrılır. Rezervasyon en geç ilk partinin son kullanma günü sonunda biter.</span></div></div>`
    : `<p>${esc(row.reference || "")} · ${number(row.quantity)} ${esc(row.unit)} ${ship ? "stoktan düşülecek." : "yeniden kullanılabilir olacak."}</p>`;
  $("#modal-root").innerHTML = `<div class="modal-backdrop" data-action="close-modal"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
    <header class="modal-head"><div><h2 id="modal-title">${title}</h2><p>${esc(row.product?.name ?? row.productName)} · ${esc(row.warehouse?.name ?? row.warehouseName)}</p></div>
    <button class="modal-close" data-action="close-modal" aria-label="Kapat">${icon("close")}</button></header>
    <form id="reservation-form" class="modal-form">${fields}<div class="form-error" id="form-error" role="alert"></div>
    <div class="modal-actions"><button type="button" class="button" data-action="close-modal">Vazgeç</button>
    <button class="button button-primary" type="submit">${create ? "Ayır" : ship ? "Sevk et" : "İptal et"}</button></div></form></section></div>`;
  const form = $("#reservation-form");
  if (create) Object.assign(form.dataset, { requestId: newRequestId(), productId: row.product.id, warehouseId: row.warehouse.id });
  else form.dataset.path = `/${encodeURIComponent(row.id)}/${ship ? "ship" : "cancel"}`;
  beginModal();
  $("input, button", form).focus();
}

async function saveReservation(form) {
  const values = new FormData(form);
  const { path, productId, warehouseId, requestId } = form.dataset;
  const body = path ? {} : { requestId, productId, warehouseId, quantity: Number(values.get("quantity")),
    reference: values.get("reference").trim() || undefined, expiresOn: values.get("expiresOn") || undefined };
  const saved = await api("/reservations" + (path || ""), { method: "POST", body: JSON.stringify(body) });
  if (form.isConnected) closeModal();
  const message = saved?.expiresOn ? `Stok ayrıldı. Son gün ${saved.expiresOn.split("-").reverse().join(".")}.` : "Stok ayrıldı.";
  showToast(path ? "Rezervasyon güncellendi." : message, path ? null : { label: "Rezervasyonlar", run: () => setView("reservations") });
  try { await refreshState(); render(); } catch { showToast("İşlem kaydedildi. Güncel stok için sayfayı yenile."); }
}

function renderInventory() {
  const rows = inventoryRows();
  const body = tableNotice("inventory",6) || (rows.length ? rows.map(({ product, warehouse, quantity, reserved = 0, available = quantity }, index) => {
    return `<tr><td><div class="product-cell">${productVisual(product)}<span class="product-name"><strong>${esc(product.name)}</strong><small>${esc(product.sku)}</small></span></div></td><td><span class="warehouse-mini"><span class="warehouse-dot">${esc(warehouse.code.slice(0, 2))}</span>${esc(warehouse.name)}</span></td><td><b class="qty-cell ${quantity === 0 ? "empty" : quantity <= product.minimum ? "low" : ""}">${number(quantity)} ${esc(product.unit)}</b><br><small>${number(reserved)} rezerve · ${number(available)} kullanılabilir</small></td><td>${number(product.minimum)} ${esc(product.unit)}</td><td>${statusPill(product, quantity)}</td><td>${canChangeStock() ? `<button class="button button-small" data-action="open-movement" data-product-id="${esc(product.id)}" data-warehouse-id="${esc(warehouse.id)}">İşlem ekle</button> <button class="button button-small" data-action="reservation-create" data-index="${index}" ${available > 0 ? "" : "disabled"}>Ayır</button>` : ""}</td></tr>`;
  }).join("") : `<tr><td colspan="6"><div class="empty-state"><strong>Sonuç bulunamadı</strong>Seçili filtrelere uygun stok kaydı yok.<div class="empty-actions"><button class="button button-small" data-action="clear-stock-filters">Aramayı ve filtreleri temizle</button></div></div></td></tr>`);
  const actions = `<button class="button" data-action="export-csv">${icon("download")} CSV indir</button>${stockAction("Stok işlemi")}`;
  return `${pageHeading("ENVANTER", "Stok durumu", "Ürün bakiyelerini depo bazında incele.", actions)}
    ${filterControls("inventory", listPages.inventory.total, metric("productCount") * activeWarehouses().length)}
    <section class="panel table-panel"><div class="table-scroll"><table class="data-table"><thead><tr><th>ÜRÜN</th><th>DEPO</th><th>MEVCUT</th><th>MİNİMUM</th><th>DEPO DURUMU</th><th></th></tr></thead><tbody>${body}</tbody></table></div>${paginationControls("inventory")}</section>`;
}

function renderReorder() {
  const page = listPages.reorder;
  const average = new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 2 });
  const rows = page.items.map(row => `<tr>
    <td><strong>${esc(row.productName)}</strong><br><small>${esc(row.sku)}</small></td>
    <td>${esc(row.warehouseName)}</td>
    <td><strong>${number(row.available)} ${esc(row.unit)}</strong>${row.expiredQuantity ? `<br><small>${number(row.expiredQuantity)} tarihi geçmiş</small>` : ""}</td>
    <td>${average.format(row.dailyOutbound)} / gün<br><small>${number(row.leadDemand)} teslimata kadar</small></td>
    <td>${number(row.minimum)}</td>
    <td>${number(row.dueQuantity)}${row.otherPendingQuantity ? `<br><small>${number(row.otherPendingQuantity)} bu hesaba dahil değil</small>` : ""}</td>
    <td><strong>${number(row.suggestedQuantity)} ${esc(row.unit)}</strong></td>
    <td>${canEditCatalog() ? `<button type="button" class="button button-small" data-action="purchase-from-reorder" data-id="${esc(row.productId)}" data-warehouse-id="${esc(row.warehouseId)}">Forma aktar</button>` : ""}</td>
  </tr>`).join("");
  const empty = '<tr><td colspan="8"><div class="empty-state"><strong>Sipariş önerisi yok</strong>Seçilen depolarda kayıtlı stok, çıkış veya açık siparişi olan ürünler değerlendirilir.</div></td></tr>';
  return `${pageHeading("SATIN ALMA", "Yeniden sipariş önerileri", "Hangi depoya ne kadar sipariş vereceğini planla.")}
    <section class="panel warehouse-search-panel" aria-label="Sipariş önerisi ayarları">
      <form id="reorder-filters" class="warehouse-filter-grid">
        <label class="warehouse-filter-field" for="reorder-warehouse"><span>Depo</span><select id="reorder-warehouse" name="warehouseId"><option value="">Tüm depolar</option>${warehouseOptions(reorderFilters.warehouseId)}</select></label>
        <label class="warehouse-filter-field" for="reorder-history"><span>Çıkış geçmişi</span><select id="reorder-history" name="historyDays">${[7,14,30,60,90].map(days => `<option value="${days}" ${String(days) === reorderFilters.historyDays ? "selected" : ""}>${days} gün</option>`).join("")}</select></label>
        <label class="warehouse-filter-field form-field" for="reorder-lead"><span>Tedarik süresi (gün)</span><input id="reorder-lead" name="leadDays" type="number" required min="1" max="90" step="1" value="${esc(reorderFilters.leadDays)}"></label>
        <button type="submit" class="button button-primary">Hesapla</button>
      </form>
      <p class="filter-note">Öneri, teslimata kadarki tahmini çıkış ve minimum stoktan kullanılabilir stok ile süresinde beklenen teslimatları düşer. Tarihi geçmiş partiler kullanılabilir stoka dahil edilmez.</p>
    </section>
    <div class="page-toolbar"><div class="page-toolbar-left">${pageSearchControl("reorder-search", "Ürün veya SKU ara...")}</div><span class="table-count">${number(page.total)} öneri</span></div>
    <section class="panel table-panel" aria-busy="${page.loading}"><div class="table-scroll"><table class="data-table"><thead><tr>
      <th>ÜRÜN</th><th>DEPO</th><th>KULLANILABİLİR</th><th>TAHMİNİ ÇIKIŞ</th><th>MİNİMUM</th><th>SÜRESİNDE BEKLENEN</th><th>ÖNERİLEN</th><th></th>
    </tr></thead><tbody>${tableNotice("reorder", 8) || rows || empty}</tbody></table></div>${paginationControls("reorder")}</section>`;
}

function renderLots() {
  const page = listPages.lots;
  const statuses = { all: "Tüm partiler", expired: "Tarihi geçmiş", soon: "30 gün içinde", valid: "30 günden uzun süre var" };
  const rows = page.items.map(lot => {
    const date = lot.expiresOn.split("-").reverse().join(".");
    const movement = lot.status === "expired" ? "ADJUSTMENT" : "OUTBOUND";
    return `<tr><td><strong>${esc(lot.productName)}</strong><br><small>${esc(lot.sku)}</small></td>
      <td>${esc(lot.code)}</td><td>${esc(lot.warehouseName)}</td><td>${number(lot.quantity)} ${esc(lot.unit)}</td>
      <td>${esc(date)}</td><td><span class="notification-severity ${lot.status === "expired" ? "empty" : lot.status === "soon" ? "low" : "overstock"}">${statuses[lot.status]}</span></td>
      <td>${canChangeStock() ? `<button type="button" class="button button-small" data-action="open-movement" data-product-id="${esc(lot.productId)}" data-warehouse-id="${esc(lot.warehouseId)}" data-lot-code="${esc(lot.code)}" data-movement-type="${movement}">İşlem ekle</button>` : ""}</td></tr>`;
  }).join("");
  return `${pageHeading("ENVANTER", "Partiler ve SKT", "Depolardaki partileri son kullanma tarihine göre izle.", stockAction("Stok işlemi"))}
    <div class="page-toolbar"><div class="page-toolbar-left">${pageSearchControl("lot-search", "Ürün, SKU veya parti numarası ara...")}
      <select class="filter-control" id="lot-warehouse" aria-label="Depo"><option value="">Tüm depolar</option>${activeWarehouses().map(w => `<option value="${esc(w.id)}" ${w.id === lotFilters.warehouseId ? "selected" : ""}>${esc(w.name)}</option>`).join("")}</select>
      <select class="filter-control" id="lot-status" aria-label="Son kullanma durumu">${Object.entries(statuses).map(([value, label]) => `<option value="${value}" ${value === lotFilters.status ? "selected" : ""}>${label}</option>`).join("")}</select>
    </div></div>
    <section class="panel table-panel"><div class="table-scroll"><table class="data-table"><thead><tr><th>ÜRÜN</th><th>PARTİ</th><th>DEPO</th><th>MİKTAR</th><th>SON KULLANMA</th><th>DURUM</th><th></th></tr></thead>
    <tbody>${tableNotice("lots", 7) || rows || '<tr><td colspan="7"><div class="empty-state"><strong>Parti bulunamadı</strong>Stok girişi yaparken parti numarası ve son kullanma tarihi ekleyebilirsin.</div></td></tr>'}</tbody></table></div>${paginationControls("lots")}</section>`;
}

function renderWarehouses() {
  const page = listPages.warehouses;
  const warehouses = page.loading || page.error ? [] : page.items;
  const locations = page.facets?.locations || [];
  const activeFilters = Number(Boolean(currentSearch.trim())) + Number(warehouseFilters.location !== null) + Number(warehouseFilters.sort !== "name");
  const archivedCount = page.counts?.archived ?? state.warehouses.filter(w => w.archived).length;
  const actions = `<button class="button button-small" data-action="toggle-archived-warehouses">${showArchivedWarehouses ? "Aktif depolar" : `Arşivdekiler (${number(archivedCount)})`}</button>${canEditCatalog() ? `<button class="button button-primary" data-action="open-warehouse">${icon("plus")} Yeni depo</button>` : ""}`;
  const cards = warehouses.map(warehouse => `<article class="warehouse-card ${warehouse.archived ? "archived-row" : ""}">
    <div class="warehouse-card-top"><span class="warehouse-card-icon">${icon("warehouse")}</span><span class="warehouse-code">${esc(warehouse.code)}</span></div>
    <h3>${esc(warehouse.name)}${warehouse.archived ? " · Arşivde" : ""}</h3>
    ${warehouse.location ? `<span class="warehouse-location-tag">${esc(warehouse.location)}</span>` : ""}
    <p>${esc(warehouse.address || "Adres eklenmemiş")}</p>
    <div class="warehouse-card-stats"><span><strong>${number(warehouse.count)}</strong>Toplam adet</span><span><strong>${number(warehouse.products)}</strong>Ürün çeşidi</span><span><strong>${number(warehouse.lowCount)}</strong>Kritik stok</span></div>
    <div class="panel-foot"><i class="status-dot ${warehouse.archived ? "warn" : ""}"></i> ${warehouse.archived ? "Arşivlenmiş depo" : "Aktif depo"}${canEditCatalog() ? `<span class="warehouse-card-actions"><button class="button button-small" data-action="edit-warehouse" data-warehouse-id="${esc(warehouse.id)}">Düzenle</button><button class="button button-small" data-action="toggle-warehouse-archive" data-warehouse-id="${esc(warehouse.id)}">${warehouse.archived ? "Geri al" : "Arşivle"}</button></span>` : ""}</div>
  </article>`).join("");
  const empty = page.loading ? '<section class="panel empty-state warehouse-list-message" role="status"><strong>Depolar yükleniyor…</strong></section>'
    : page.error ? `<section class="panel empty-state warehouse-list-message" role="alert"><strong>Depolar yüklenemedi</strong><p>${esc(page.error)}</p><button class="button button-small" type="button" data-action="retry-list">Tekrar dene</button></section>`
    : `<section class="panel empty-state warehouse-list-message"><strong>${activeFilters ? "Aramana uygun depo bulunamadı" : showArchivedWarehouses ? "Arşivlenmiş depo yok" : "Henüz depo eklenmedi"}</strong><p>${activeFilters ? "Aramayı veya konum filtresini değiştirerek yeniden deneyebilirsin." : showArchivedWarehouses ? "Arşivlediğin depolar burada görünür." : "İlk deponu ekleyerek stoklarını konumlara göre düzenleyebilirsin."}</p>${activeFilters ? '<button class="button button-small" type="button" data-action="clear-warehouse-filters">Aramayı ve filtreleri temizle</button>' : ""}</section>`;
  return `${pageHeading("LOKASYONLAR", "Depolar", "Depolarını ad, kod veya adresle ara; konumlarına göre incele.", actions)}
    <section class="panel warehouse-search-panel" aria-label="Depo arama ve filtreleri">
      <div class="warehouse-filter-grid"><div class="warehouse-search-field"><span class="warehouse-filter-label">Depo ara</span>${pageSearchControl("warehouse-search", "Depo adı, kodu veya adres ara...")}</div>
        <label class="warehouse-filter-field" for="warehouse-location-filter"><span>Konum</span><select id="warehouse-location-filter"><option value="all">Tüm konumlar</option>${locations.map(item => `<option value="${esc('location:' + item.value)}" ${warehouseFilters.location !== null && warehouseFilters.location.normalize("NFKC").toLocaleLowerCase("tr-TR") === item.value.normalize("NFKC").toLocaleLowerCase("tr-TR") ? "selected" : ""}>${esc(item.value || "Konum belirtilmemiş")} (${number(item.count)})</option>`).join("")}</select></label>
        <label class="warehouse-filter-field" for="warehouse-sort"><span>Sıralama</span><select id="warehouse-sort">${[["name","Depo adına göre"],["quantity-desc","Stok: çoktan aza"],["products-desc","Ürün çeşidi: çoktan aza"],["critical-desc","Kritik stok: çoktan aza"]].map(([value,label])=>`<option value="${value}" ${warehouseFilters.sort===value?"selected":""}>${label}</option>`).join("")}</select></label>
      </div>
      <div class="warehouse-filter-footer"><span>${showArchivedWarehouses ? "Arşivlenmiş depolar" : "Aktif depolar"} · ${number(page.total)} / ${number(page.counts?.[showArchivedWarehouses ? "archived" : "active"] || 0)} depo</span>${activeFilters ? `<button type="button" class="subtle-link" data-action="clear-warehouse-filters">Filtreleri temizle (${activeFilters})</button>` : ""}</div>
    </section>
    <div class="warehouse-card-grid" aria-busy="${page.loading}">${cards || empty}</div>
    <section class="panel warehouse-pagination" aria-label="Depo listeleme seçenekleri">${paginationControls("warehouses")}</section>`;
}
function movementPaginationTop() {
  const p = listPages.movements, disabled = p.loading || Boolean(p.error);
  return `<nav class="movement-pagination-top" aria-label="Stok hareketleri sayfa geçişleri"><span id="movement-top-page-status" class="movement-page-summary" tabindex="-1" role="status" aria-live="polite">${p.loading ? "Hareketler yükleniyor…" : `Sayfa ${number(p.page)} / ${number(p.totalPages)} · ${number(p.total)} hareket`}</span><div><button type="button" class="button button-small" data-action="go-page" data-page="${p.page-1}" aria-label="Önceki hareket sayfası" ${disabled||p.page<=1?"disabled":""}>‹ Önceki</button><button type="button" class="button button-small" data-action="go-page" data-page="${p.page+1}" aria-label="Sonraki hareket sayfası" ${disabled||p.page>=p.totalPages?"disabled":""}>Sonraki ›</button></div></nav>`;
}

function renderMovements() {
  const page = listPages.movements;
  const rows = page.items.map(movement => {
    const product = movement.product, warehouse = warehouseById(movement.warehouseId);
    if (!product || !warehouse) return "";
    return `<tr><td>${dateTime(movement.at)}</td><td><div class="product-cell">${productVisual(product)}<span class="product-name"><strong>${esc(product.name)}</strong><small>${esc(product.sku)}</small></span></div></td><td>${movementMark(movement.type)}</td><td><span class="warehouse-mini"><span class="warehouse-dot">${esc(warehouse.code.slice(0,2))}</span>${esc(warehouse.name)}</span></td><td><span class="movement-qty ${movement.delta > 0 ? "positive" : "negative"}">${movement.delta > 0 ? "+" : "−"}${number(Math.abs(movement.delta))} ${esc(product.unit)}</span></td><td>${esc(movement.note || "—")}${movement.lotDetails ? `<br><small>Parti: ${esc(movement.lotDetails)}</small>` : ""}</td><td class="movement-actor">${movementActor(movement)}</td></tr>`;
  }).join("");
  const types = [["all","Tüm hareketler"],["INBOUND","Stok girişleri"],["OUTBOUND","Stok çıkışları"],["ADJUSTMENT","Sayım düzeltmeleri"],["TRANSFER_IN","Transfer girişleri"],["TRANSFER_OUT","Transfer çıkışları"]];
  const actions = `<button class="button" data-action="export-csv">${icon("download")} CSV indir</button>${stockAction("Hareket ekle")}`;
  return `${pageHeading("İŞLEM GEÇMİŞİ","Stok hareketleri","Stok girişlerini, çıkışlarını ve transferlerini takip et.",actions)}
    <div class="page-toolbar movement-toolbar"><div class="page-toolbar-left">${pageSearchControl("movement-search","Ürün, depo, kişi veya not ara...")}<label class="visually-hidden" for="movement-filter">İşlem türü</label><select class="filter-control" id="movement-filter">${types.map(([value,label])=>`<option value="${value}" ${movementTypeFilter === value ? "selected" : ""}>${label}</option>`).join("")}</select></div><span class="table-count">${number(page.total)} hareket</span></div>
    ${movementPaginationTop()}
    <section class="panel table-panel" aria-busy="${page.loading}"><div class="table-scroll"><table class="data-table"><thead><tr><th>TARİH</th><th>ÜRÜN</th><th>İŞLEM</th><th>DEPO</th><th>MİKTAR</th><th>AÇIKLAMA</th><th>İŞLEMİ YAPAN</th></tr></thead><tbody>${tableNotice("movements",7) || rows || '<tr><td colspan="7"><div class="empty-state"><strong>Hareket bulunamadı</strong>Aramayı veya işlem türünü değiştirerek yeniden deneyebilirsin.</div></td></tr>'}</tbody></table></div>${paginationControls("movements")}</section>`;
}

function render() {
  const views = {overview:["Genel bakış",renderOverview],inventory:["Stok durumu",renderInventory],products:["Ürünler",renderProducts],warehouses:["Depolar",renderWarehouses],movements:["Hareketler",renderMovements],counts:["Depo sayımı",renderStockCounts],team:["Ekip",renderTeam],reports:["Raporlar",renderStockReports],suppliers:["Tedarikçiler",renderSuppliers],purchases:["Satın alma",renderPurchases],lots:["Partiler ve SKT",renderLots],reservations:["Rezervasyonlar",renderReservations],reorder:["Yeniden sipariş önerileri",renderReorder]};
  if (!Object.hasOwn(views, currentView) || (currentView === "team" && !canManageTeam())) currentView = "overview";
  const focused=document.activeElement;
  const preserve=focused?.matches?.("#product-search, #inventory-search, #movement-search, #warehouse-search, #warehouse-location-filter, #warehouse-sort, #stock-count-search, #lot-search, #lot-warehouse, #lot-status, #reservation-search, #reorder-search, #reorder-lead, [data-page-size]") ? {id:focused.id,start:focused.selectionStart,end:focused.selectionEnd} : null;
  ensureListPage(currentView);
  if (currentView === "counts") ensureStockCountView();
  if (currentView === "team") ensureTeam();
  if (currentView === "reports") ensureStockReports();
  if (currentView === "suppliers" || currentView === "purchases") ensurePurchasingView(currentView);
  $("#team-nav").hidden = !canManageTeam();
  $$(".nav-link").forEach(link=>link.classList.toggle("active",link.dataset.view===currentView));
  $("#breadcrumb-current").textContent=views[currentView][0];
  $("#page-content").innerHTML=views[currentView][1]();
  if (currentView === "reports") bindReportChart();
  $("#nav-stock-count").textContent=metric("criticalCount");
  updateNotificationIndicator();
  if (!$("#notification-popover").hidden) renderNotificationPopover();
  if (preserve) {const replacement=document.getElementById(preserve.id);replacement?.focus({preventScroll:true});if(replacement?.type==="search")replacement.setSelectionRange(preserve.start,preserve.end);}
}

function renderMovementProductOptions(query="",resetActive=false) {
  const search=$("#movement-product-search"), list=$("#movement-product-options"), p=movementPickerState;
  if(!search||!list)return;
  const selectedId=$("#movement-product")?.value;
  if(resetActive)movementProductActiveIndex=movementProductResults.length?0:-1;
  if(p.loading||p.error){list.innerHTML=`<div class="product-picker-empty" role="status">${p.loading?"Ürünler aranıyor…":esc(p.error)}</div>`;search.removeAttribute("aria-activedescendant");return;}
  list.innerHTML=movementProductResults.map((product,index)=>`<button id="movement-product-option-${index}" class="product-picker-option ${index===movementProductActiveIndex?"is-active":""}" type="button" role="option" aria-selected="${product.id===selectedId}" data-action="select-movement-product" data-product-id="${esc(product.id)}"><span><strong>${esc(product.name)}</strong><small>${esc(product.sku)} · ${esc(product.category||"Genel")}</small></span>${product.id===selectedId?'<span class="product-picker-selected">Seçili</span>':""}</button>`).join("")||'<div class="product-picker-empty" role="status">Aramana uygun ürün bulunamadı.</div>';
  const active=movementProductActiveIndex>=0?document.getElementById(`movement-product-option-${movementProductActiveIndex}`):null;
  if(active)search.setAttribute("aria-activedescendant",active.id);else search.removeAttribute("aria-activedescendant");
}
async function loadMovementProducts(query="",page=1) {
  const p=movementPickerState;
  clearTimeout(p.timer);p.controller?.abort();p.controller=new AbortController();
  const controller=p.controller, request=++p.request;
  p.loading=true;p.error="";movementProductResults=[];movementProductActiveIndex=-1;
  renderMovementProductOptions();
  try{
    const result=await api(`/products?${new URLSearchParams({q:query,page:String(page),pageSize:"20"})}`,{signal:controller.signal});
    if(request!==p.request||!$("#movement-product-panel")||$("#movement-product-panel").hidden)return;
    movementProductResults=result.items.map(normalizeProduct);Object.assign(p,result.pagination);p.loading=false;
    renderMovementProductOptions(query,true);
    $("#movement-product-pagination").innerHTML=`<span>${number(p.total)} ürün · ${p.page}/${p.totalPages}</span><span><button type="button" data-action="picker-page" data-page="${p.page-1}" ${p.page<=1?"disabled":""} aria-label="Önceki ürün sonuçları">‹</button><button type="button" data-action="picker-page" data-page="${p.page+1}" ${p.page>=p.totalPages?"disabled":""} aria-label="Sonraki ürün sonuçları">›</button></span>`;
  }catch(error){if(request!==p.request||controller.signal.aborted)return;p.loading=false;p.error=error.message;renderMovementProductOptions();}
}
function scheduleMovementProductSearch(query){
  const p=movementPickerState;clearTimeout(p.timer);p.controller?.abort();p.request++;p.loading=true;p.error="";movementProductResults=[];movementProductActiveIndex=-1;renderMovementProductOptions();
  $("#movement-product-pagination").textContent="";
  p.timer=setTimeout(()=>void loadMovementProducts(query,1),250);
}

function setMovementProductActive(index) {
  if (!movementProductResults.length) return;
  movementProductActiveIndex = Math.max(0, Math.min(index, movementProductResults.length - 1));
  renderMovementProductOptions($("#movement-product-search").value, false);
  document.getElementById(`movement-product-option-${movementProductActiveIndex}`)?.scrollIntoView({ block: "nearest" });
}

function setMovementProductPickerOpen(open,returnFocus=false) {
  const panel=$("#movement-product-panel"),trigger=$("#movement-product-trigger"),search=$("#movement-product-search");
  if(!panel||!trigger||!search)return;
  panel.hidden=!open;trigger.setAttribute("aria-expanded",String(open));search.setAttribute("aria-expanded",String(open));
  if(open){search.value="";search.focus();void loadMovementProducts();}
  else{clearTimeout(movementPickerState.timer);movementPickerState.controller?.abort();movementPickerState.request++;movementProductResults=[];movementProductActiveIndex=-1;search.removeAttribute("aria-activedescendant");if(returnFocus)trigger.focus();}
}

function selectMovementProduct(productId) {
  const product=movementProductResults.find(p=>p.id===productId)||productById(productId);
  if(!product||product.archived)return;
  setBarcodePanel(false);
  applyMovementProduct(product);
  setMovementProductPickerOpen(false,true);
}

function applyMovementProduct(product) {
  state.products=[product,...state.products.filter(p=>p.id!==product.id).slice(0,2)];
  if ($("#movement-product").value !== product.id) {
    $("#movement-lot-code").value = "";
    $("#movement-expires-on").value = "";
  }
  $("#movement-product").value=product.id;
  $("#movement-product-value").innerHTML=`<strong>${esc(product.name)}</strong><small>${esc(product.sku)} · ${esc(product.category||"Genel")}</small>`;
  $("#movement-product-trigger").setAttribute("aria-label",`Seçili ürün: ${product.name}, SKU ${product.sku}. Değiştirmek için aç.`);
  updateMovementFields();
}

function movementBarcodePanel() {
  return `<button id="movement-barcode-toggle" class="button barcode-toggle" type="button" data-action="toggle-barcode-panel"
    aria-expanded="false" aria-controls="movement-barcode-panel">${icon("barcode")} Barkod okut</button>
    <section id="movement-barcode-panel" class="barcode-panel" aria-label="Barkodla ürün seç" hidden>
      <label for="movement-barcode">Barkod numarası</label>
      <div class="barcode-input-row">
        <input id="movement-barcode" type="text" maxlength="80" autocomplete="off" spellcheck="false" autocapitalize="off"
          aria-describedby="movement-barcode-hint" placeholder="Barkodu gir">
        <button class="button" type="button" data-action="find-barcode">Ürünü bul</button>
      </div>
      <span id="movement-barcode-hint" class="field-hint">Barkod okuyucunu kullan veya kodu yazıp Enter’a bas.</span>
      <button id="barcode-camera-button" class="button barcode-camera-button" type="button" data-action="toggle-barcode-camera"
        aria-expanded="false" aria-controls="barcode-camera-preview">${icon("camera")} <span>Kamerayı aç</span></button>
      <div id="barcode-camera-preview" class="barcode-camera-preview" hidden>
        <video id="barcode-camera-video" aria-label="Kamera önizlemesi" playsinline muted></video>
        <span aria-hidden="true"></span>
      </div>
    </section>
    <p id="movement-barcode-status" class="barcode-status" role="status"></p>`;
}

function setBarcodeStatus(message, isError = false) {
  const status = $("#movement-barcode-status");
  if (!status) return;
  status.textContent = message;
  status.classList.toggle("is-error", isError);
}

function stopBarcodeLookup() {
  movementBarcode.lookup?.abort();
  movementBarcode.lookup = null;
}

function stopBarcodeCamera() {
  movementBarcode.camera?.abort();
  movementBarcode.camera = null;
  const button = $("#barcode-camera-button");
  if (!button) return;
  button.setAttribute("aria-expanded", "false");
  $("span", button).textContent = "Kamerayı aç";
  $("#barcode-camera-preview").hidden = true;
}

function setBarcodePanel(open, restoreFocus = false) {
  const panel = $("#movement-barcode-panel");
  if (!panel) return;
  stopBarcodeLookup();
  stopBarcodeCamera();
  setBarcodeStatus("");
  const toggle = $("#movement-barcode-toggle");
  panel.hidden = !open;
  toggle.setAttribute("aria-expanded", String(open));
  $("#movement-form button[type='submit']").disabled = open;
  if (open) {
    setMovementProductPickerOpen(false);
    $("#movement-barcode").focus();
  } else if (restoreFocus) {
    toggle.focus();
  }
}

async function findMovementBarcode() {
  const input = $("#movement-barcode");
  const code = input.value.trim();
  stopBarcodeLookup();
  stopBarcodeCamera();
  if (!code) {
    setBarcodeStatus("Okutmak veya aramak için bir barkod gir.", true);
    input.focus();
    return;
  }
  const request = new AbortController();
  movementBarcode.lookup = request;
  setBarcodeStatus("Barkod aranıyor…");
  try {
    const result = await api(`/products/by-barcode?${new URLSearchParams({ code })}`, { signal: request.signal });
    if (request.signal.aborted) return;
    const product = normalizeProduct(result);
    setBarcodePanel(false, true);
    applyMovementProduct(product);
    setBarcodeStatus(`${product.name} barkodla seçildi.`);
  } catch (error) {
    if (!request.signal.aborted) setBarcodeStatus(error.message, true);
  } finally {
    if (movementBarcode.lookup === request) movementBarcode.lookup = null;
  }
}

async function toggleBarcodeCamera() {
  if (movementBarcode.camera) {
    stopBarcodeCamera();
    setBarcodeStatus("");
    return;
  }
  stopBarcodeLookup();
  const camera = new AbortController();
  movementBarcode.camera = camera;
  const button = $("#barcode-camera-button");
  button.setAttribute("aria-expanded", "true");
  $("span", button).textContent = "Kamerayı kapat";
  $("#barcode-camera-preview").hidden = false;
  setBarcodeStatus("Kamera açılıyor…");
  const video = $("#barcode-camera-video");
  try {
    const { scanBarcode } = await import("./barcode-camera.js");
    const code = await scanBarcode(video, camera.signal, () => setBarcodeStatus("Barkodu kameraya hizala."));
    if (camera.signal.aborted) return;
    $("#movement-barcode").value = code;
    await findMovementBarcode();
  } catch (error) {
    if (camera.signal.aborted) return;
    stopBarcodeCamera();
    const message = error.name === "NotAllowedError" ? "Kamera izni verilmedi. Barkodu elle girebilirsin."
      : error.name === "NotFoundError" ? "Kamera bulunamadı. Barkodu elle girebilirsin."
      : error.name === "NotReadableError" ? "Kamera kullanılamıyor. Barkodu elle girebilirsin."
      : error.message;
    setBarcodeStatus(message, true);
  }
}

function productBarcodeField(barcode = "") {
  return `<div class="form-field full"><label for="product-barcode">Barkod <span class="field-hint">(isteğe bağlı)</span></label>
    <input id="product-barcode" name="barcode" maxlength="80" autocomplete="off" spellcheck="false"
      placeholder="Örn. 8690000000012" value="${esc(barcode ?? "")}"></div>`;
}

function movementProductPicker(selected = "") {
  const product = productById(selected) || activeProducts()[0];
  return `<input id="movement-product" type="hidden" name="productId" value="${esc(product.id)}"><div class="product-picker" id="movement-product-picker">
    <button class="product-picker-trigger" id="movement-product-trigger" type="button" data-action="toggle-movement-product-picker" aria-haspopup="listbox" aria-expanded="false" aria-controls="movement-product-panel" aria-label="Seçili ürün: ${esc(product.name)}, SKU ${esc(product.sku)}. Değiştirmek için aç.">
      <span class="product-picker-value" id="movement-product-value"><strong>${esc(product.name)}</strong><small>${esc(product.sku)} · ${esc(product.category || "Genel")}</small></span><span class="product-picker-caret" aria-hidden="true">⌄</span>
    </button>
    <div class="product-picker-panel" id="movement-product-panel" hidden>
      <label class="visually-hidden" for="movement-product-search">Ürün adı, SKU veya barkod ara</label>
      <input class="product-picker-search" id="movement-product-search" type="search" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="movement-product-options" autocomplete="off" placeholder="Ürün adı, SKU veya barkod ara...">
      <div class="product-picker-options" id="movement-product-options" role="listbox" aria-label="Ürünler"></div><div class="product-picker-pagination" id="movement-product-pagination"></div>
    </div>
  </div>`;
}

function warehouseOptions(selected = "") {
  return activeWarehouses().map((warehouse) => `<option value="${esc(warehouse.id)}" ${selected === warehouse.id ? "selected" : ""}>${esc(warehouse.name)}</option>`).join("");
}

async function openModal(kind, presets = {}) {
  const request=++modalRequest;
  let selectedForMovement;
  if(kind==="movement"){
    if(!metric("productCount")||!activeWarehouses().length){showToast("Önce en az bir ürün ve depo ekle.");return;}
    const selected=presets.productId?await api(`/products/${encodeURIComponent(presets.productId)}`):(await api("/products?pageSize=1")).items[0];
    if(request!==modalRequest||!selected)return;
    selectedForMovement=normalizeProduct(selected);
    state.products=[selectedForMovement,...state.products.filter(p=>p.id!==selectedForMovement.id).slice(0,2)];
  }
  const root = $("#modal-root");
  if (kind === "product") {
    root.innerHTML = `<div class="modal-backdrop" data-action="close-modal"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><header class="modal-head"><div><h2 id="modal-title">Yeni ürün ekle</h2><p>Ürün kataloğuna yeni bir kayıt oluştur.</p></div><button class="modal-close" data-action="close-modal" aria-label="Kapat">${icon("close")}</button></header><form class="modal-form" id="product-form"><div class="form-grid"><div class="form-field"><label for="product-sku">SKU / Ürün kodu</label><input id="product-sku" name="sku" maxlength="40" placeholder="Örn. KBL-1042" required></div><div class="form-field"><label for="product-name">Ürün adı</label><input id="product-name" name="name" maxlength="100" placeholder="Ürün adını yaz" required></div><div class="form-field"><label for="product-category">Kategori</label><input id="product-category" name="category" maxlength="50" placeholder="Örn. Elektronik" value="Genel"></div><div class="form-field"><label for="product-unit">Birim</label><select id="product-unit" name="unit"><option>adet</option><option>kutu</option><option>paket</option><option>rulo</option><option>kg</option><option>litre</option></select></div><div class="form-field"><label for="product-minimum">Minimum stok</label><input id="product-minimum" name="minimum" type="number" min="0" step="1" value="5" required></div><div class="form-field"><label for="product-cost">Birim maliyet (₺)</label><input id="product-cost" name="cost" type="number" min="0" step="1" value="0"></div>${productBarcodeField()}</div><div class="form-error" id="form-error"></div><div class="modal-actions"><button type="button" class="button" data-action="close-modal">Vazgeç</button><button class="button button-primary" type="submit">Ürünü kaydet</button></div></form></section></div>`;
  } else if (kind === "warehouse") {
    root.innerHTML = `<div class="modal-backdrop" data-action="close-modal"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><header class="modal-head"><div><h2 id="modal-title">Yeni depo ekle</h2><p>Stoklarını takip edeceğin bir konum oluştur.</p></div><button class="modal-close" data-action="close-modal" aria-label="Kapat">${icon("close")}</button></header><form class="modal-form" id="warehouse-form"><div class="form-grid"><div class="form-field"><label for="warehouse-code">Depo kodu</label><input id="warehouse-code" name="code" maxlength="20" placeholder="Örn. IST-01" required></div><div class="form-field"><label for="warehouse-name">Depo adı</label><input id="warehouse-name" name="name" maxlength="80" placeholder="Örn. İstanbul Deposu" required></div><div class="form-field full"><label for="warehouse-location">Konum (şehir / ilçe)</label><input id="warehouse-location" name="location" maxlength="160" placeholder="Örn. İstanbul / Esenyurt"><span class="field-hint">Depolarını bu konuma göre filtreleyebilirsin.</span></div><div class="form-field full"><label for="warehouse-address">Adres</label><input id="warehouse-address" name="address" maxlength="500" placeholder="İlçe, şehir"></div></div><div class="form-error" id="form-error"></div><div class="modal-actions"><button type="button" class="button" data-action="close-modal">Vazgeç</button><button class="button button-primary" type="submit">Depoyu kaydet</button></div></form></section></div>`;
  } else if (kind === "movement") {
    if (!selectedForMovement || !activeWarehouses().length) {
      showToast("Önce en az bir ürün ve depo ekle.");
      return;
    }
    const selectedProduct = selectedForMovement.id;
    const selectedWarehouse = presets.warehouseId || activeWarehouses()[0].id;
    root.innerHTML = `<div class="modal-backdrop" data-action="close-modal"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><header class="modal-head"><div><h2 id="modal-title">Stok işlemi oluştur</h2><p>Giriş, çıkış, sayım düzeltmesi veya depo transferi.</p></div><button class="modal-close" data-action="close-modal" aria-label="Kapat">${icon("close")}</button></header><form class="modal-form" id="movement-form"><div class="form-grid"><div class="form-field full"><label for="movement-type">İşlem türü</label><select id="movement-type" name="type"><option value="INBOUND">Stok girişi</option><option value="OUTBOUND">Stok çıkışı</option><option value="ADJUSTMENT">Sayım düzeltmesi</option><option value="TRANSFER">Depolar arası transfer</option></select></div><div class="form-field full"><label for="movement-product-trigger">Ürün</label>${movementProductPicker(selectedProduct)}${movementBarcodePanel()}</div><div class="form-field full" id="single-warehouse-field"><label for="movement-warehouse">Depo</label><select id="movement-warehouse" name="warehouseId">${warehouseOptions(selectedWarehouse)}</select></div><div class="form-field" id="source-warehouse-field" hidden><label for="movement-source">Kaynak depo</label><select id="movement-source" name="sourceWarehouseId">${warehouseOptions(selectedWarehouse)}</select></div><div class="form-field" id="target-warehouse-field" hidden><label for="movement-target">Hedef depo</label><select id="movement-target" name="targetWarehouseId">${warehouseOptions(activeWarehouses().find((item) => item.id !== selectedWarehouse)?.id || "")}</select></div><div class="form-field full"><label for="movement-quantity" id="movement-quantity-label">Miktar</label><input id="movement-quantity" name="quantity" type="number" min="1" step="1" value="1" required><span class="field-hint" id="movement-hint">${esc(productById(selectedProduct)?.unit || "adet")} cinsinden miktar gir.</span></div><div class="form-field full"><label for="movement-lot-code">Parti numarası (isteğe bağlı)</label><input id="movement-lot-code" name="lotCode" maxlength="64" value="${esc(presets.lotCode || "")}"><span class="field-hint" id="movement-lot-hint"></span></div><div class="form-field full" id="movement-expiry-field"><label for="movement-expires-on">Son kullanma tarihi</label><input id="movement-expires-on" name="expiresOn" type="date"></div><div class="form-field full"><label for="movement-note">Açıklama <span style="font-weight:400;color:#9aa39c">(isteğe bağlı)</span></label><input id="movement-note" name="note" maxlength="120" placeholder="Örn. Tedarikçi teslimatı"></div></div><div class="form-error" id="form-error"></div><div class="modal-actions"><button type="button" class="button" data-action="close-modal">Vazgeç</button><button class="button button-primary" type="submit">İşlemi kaydet</button></div></form></section></div>`;
    if (presets.movementType) $("#movement-type", root).value = presets.movementType;
    updateMovementFields();
  }
  beginModal();
  const firstInput = $("input:not([type=hidden]), select", root);
  firstInput?.focus();
}

function openProductEditor(productId) {
  const product = productById(productId);
  if (!product) return;
  const units = ["adet", "kutu", "paket", "rulo", "kg", "litre"];
  $("#modal-root").innerHTML = `<div class="modal-backdrop" data-action="close-modal"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><header class="modal-head"><div><h2 id="modal-title">Ürünü düzenle</h2><p>Ürün bilgilerini güncelle.</p></div><button class="modal-close" data-action="close-modal" aria-label="Kapat">${icon("close")}</button></header><form class="modal-form" id="product-form" data-product-id="${esc(product.id)}"><div class="form-grid"><div class="form-field"><label for="product-sku">SKU / Ürün kodu</label><input id="product-sku" name="sku" maxlength="40" value="${esc(product.sku)}" required></div><div class="form-field"><label for="product-name">Ürün adı</label><input id="product-name" name="name" maxlength="100" value="${esc(product.name)}" required></div><div class="form-field"><label for="product-category">Kategori</label><input id="product-category" name="category" maxlength="50" value="${esc(product.category || "Genel")}"></div><div class="form-field"><label for="product-unit">Birim</label><select id="product-unit" name="unit">${units.map((unit) => `<option ${unit === product.unit ? "selected" : ""}>${unit}</option>`).join("")}</select></div><div class="form-field"><label for="product-minimum">Minimum stok</label><input id="product-minimum" name="minimum" type="number" min="0" step="1" value="${esc(product.minimum)}" required></div><div class="form-field"><label for="product-cost">Birim maliyet (₺)</label><input id="product-cost" name="cost" type="number" min="0" step="1" value="${esc(product.cost || 0)}"></div>${productBarcodeField(product.barcode)}</div><div class="form-error" id="form-error"></div><div class="modal-actions"><button type="button" class="button" data-action="close-modal">Vazgeç</button><button class="button button-primary" type="submit">Değişiklikleri kaydet</button></div></form></section></div>`;
  beginModal();
  $("#product-sku").focus();
}

function openWarehouseEditor(warehouseId) {
  const warehouse = warehouseById(warehouseId);
  if (!warehouse) return;
  $("#modal-root").innerHTML = `<div class="modal-backdrop" data-action="close-modal"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><header class="modal-head"><div><h2 id="modal-title">Depoyu düzenle</h2><p>Depo konum bilgilerini güncelle.</p></div><button class="modal-close" data-action="close-modal" aria-label="Kapat">${icon("close")}</button></header><form class="modal-form" id="warehouse-form" data-warehouse-id="${esc(warehouse.id)}"><div class="form-grid"><div class="form-field"><label for="warehouse-code">Depo kodu</label><input id="warehouse-code" name="code" maxlength="20" value="${esc(warehouse.code)}" required></div><div class="form-field"><label for="warehouse-name">Depo adı</label><input id="warehouse-name" name="name" maxlength="80" value="${esc(warehouse.name)}" required></div><div class="form-field full"><label for="warehouse-location">Konum (şehir / ilçe)</label><input id="warehouse-location" name="location" maxlength="160" placeholder="Örn. İstanbul / Esenyurt" value="${esc(warehouse.location || "")}"><span class="field-hint">Konum boşsa filtrelerde mevcut adres kullanılır.</span></div><div class="form-field full"><label for="warehouse-address">Adres</label><input id="warehouse-address" name="address" maxlength="500" value="${esc(warehouse.address || "")}"></div></div><div class="form-error" id="form-error"></div><div class="modal-actions"><button type="button" class="button" data-action="close-modal">Vazgeç</button><button class="button button-primary" type="submit">Değişiklikleri kaydet</button></div></form></section></div>`;
  beginModal();
  $("#warehouse-code").focus();
}

function updateMovementFields() {
  const form = $("#movement-form");
  if (!form) return;
  const type = $("#movement-type", form).value;
  updateMovementLotFields(form, type);
  const isTransfer = type === "TRANSFER";
  $("#single-warehouse-field", form).hidden = isTransfer;
  $("#source-warehouse-field", form).hidden = !isTransfer;
  $("#target-warehouse-field", form).hidden = !isTransfer;
  const quantity = $("#movement-quantity", form);
  const label = $("#movement-quantity-label", form);
  const hint = $("#movement-hint", form);
  if (type === "ADJUSTMENT") {
    label.textContent = "Fiziki sayım miktarı";
    quantity.min = "0";
    quantity.value = "0";
    hint.textContent = "Depodaki güncel gerçek adedi gir.";
  } else {
    label.textContent = isTransfer ? "Aktarılacak miktar" : "Miktar";
    quantity.min = "1";
    if (Number(quantity.value) < 1) quantity.value = "1";
    hint.textContent = `${productById($("#movement-product", form).value)?.unit || "adet"} cinsinden miktar gir.`;
  }
}

function updateMovementLotFields(form, type = $("#movement-type", form).value) {
  const inbound = type === "INBOUND";
  const expiry = $("#movement-expires-on", form);
  const code = $("#movement-lot-code", form);
  $("#movement-expiry-field", form).hidden = !inbound;
  expiry.disabled = !inbound;
  expiry.required = inbound && Boolean(code.value.trim());
  code.required = inbound && Boolean(expiry.value);
  $("#movement-lot-hint", form).textContent = {
    INBOUND: "Partili stok için numara ve tarih birlikte girilir.",
    OUTBOUND: "Boş bırakırsan tarihi en yakın geçerli parti önce kullanılır.",
    TRANSFER: "Boş bırakırsan en yakın tarihli partiler önce aktarılır.",
    ADJUSTMENT: "Bir partiyi saydıysan numarasını gir. Boş bırakırsan toplam depo miktarını düzeltirsin.",
  }[type];
}

function showToast(message, action = null) {
  const toast = document.createElement("div");
  toast.className = "toast";
  toast.textContent = message;
  if (action) { const button = document.createElement("button"); button.type = "button"; button.textContent = action.label; button.addEventListener("click", () => { action.run(); toast.remove(); }); toast.append(button); }
  $("#toast-region").append(toast);
  setTimeout(() => toast.remove(), action ? 8000 : 4000);
}

async function saveProduct(form) {
  const data = new FormData(form);
  const productId = form.dataset.productId;
  const fields = {
    sku: String(data.get("sku")).trim(),
    barcode: String(data.get("barcode") || "").trim() || null,
    name: String(data.get("name")).trim(),
    category: String(data.get("category") || "Genel").trim(),
    unit: String(data.get("unit")),
    minimumStockQuantity: Math.max(0, Number(data.get("minimum") || 0)),
    cost: Math.max(0, Number(data.get("cost") || 0)),
  };
  await api(productId ? `/products/${encodeURIComponent(productId)}` : "/products", {
    method: productId ? "PATCH" : "POST", body: JSON.stringify(fields),
  });
  await refreshState();
  closeModal();
  render();
  showToast(productId ? "Ürün bilgileri güncellendi." : "Ürün envantere eklendi.");
}

async function saveWarehouse(form) {
  const data = new FormData(form);
  const code = String(data.get("code")).trim().toLocaleUpperCase("tr-TR");
  const warehouseId = form.dataset.warehouseId;
  const fields = { code, location:String(data.get("location")||"").trim()||null, name: String(data.get("name")).trim(), address: String(data.get("address") || "").trim() };
  await api(warehouseId ? `/warehouses/${encodeURIComponent(warehouseId)}` : "/warehouses", {
    method: warehouseId ? "PATCH" : "POST", body: JSON.stringify(fields),
  });
  await refreshState();
  closeModal();
  render();
  showToast(warehouseId ? "Depo bilgileri güncellendi." : "Yeni depo oluşturuldu.");
}

function confirmArchive(kind, id) {
  const item = kind === "product" ? productById(id) : warehouseById(id);
  if (!item) return;
  const hasStock = kind === "product" ? sumStock(item) > 0 : Number(item.count) > 0;
  if (hasStock) { showToast("Arşivlemeden önce bu kayıttaki stokları aktar veya sıfırla."); return; }
  $("#modal-root").innerHTML = '<div class="modal-backdrop" data-action="close-modal"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><header class="modal-head"><div><h2 id="modal-title">' + (kind === "product" ? "Ürünü" : "Depoyu") + ' arşivle</h2><p>' + esc(item.name) + '</p></div><button class="modal-close" type="button" data-action="close-modal" aria-label="Kapat">' + icon("close") + '</button></header><div class="modal-form"><p class="archive-explanation">Kayıt ve hareket geçmişi korunur. Arşivlenen kayıt yeni stok işlemlerinde görünmez. İstediğinde Arşivdekiler bölümünden geri alabilirsin.</p><p class="filter-error" id="archive-error" role="alert"></p><div class="modal-actions"><button class="button" type="button" data-action="close-modal">Vazgeç</button><button class="button button-primary" type="button" data-action="confirm-archive" data-kind="' + kind + '" data-id="' + esc(id) + '">Arşivle</button></div></div></section></div>';
  beginModal();
  $("#modal-root [data-action='confirm-archive']").focus();
}

async function toggleProductArchive(productId, desiredArchived) {
  const product=normalizeProduct(await api(`/products/${encodeURIComponent(productId)}`));
  const archived=desiredArchived ?? !product.archived;
  if(archived===product.archived)return;
  if(archived&&sumStock(product)>0){showToast("Arşivlemeden önce ürünün tüm depolardaki stokunu sıfırla.");return;}
  await api(`/products/${encodeURIComponent(productId)}`,{method:"PATCH",body:JSON.stringify({archived})});
  await refreshState();
  if(archived&&!showArchivedProducts&&currentSearch&&!filteredProducts().length){currentSearch="";$("#global-search").value="";invalidateList("products",true);}
  render();
  showToast(archived?"Ürün arşivlendi. Diğer ürünler korunuyor.":"Ürün yeniden etkinleştirildi.",archived?{label:"Geri al",run:()=>void toggleProductArchive(productId,false).catch(error=>showToast(error.message))}:null);
}

async function toggleWarehouseArchive(warehouseId) {
  const warehouse = warehouseById(warehouseId);
  if (!warehouse) return;
  if (!warehouse.archived && Number(warehouse.count) > 0) {
    showToast("Arşivlemeden önce bu depodaki stokları başka depoya aktar veya çıkış yap.");
    return;
  }
  const archived = !warehouse.archived;
  await api(`/warehouses/${encodeURIComponent(warehouseId)}`, { method: "PATCH", body: JSON.stringify({ archived }) });
  await refreshState();
  if (archived) for (const filters of Object.values(stockFilters)) if (filters.warehouse === warehouseId) filters.warehouse = "all";
  render();
  showToast(archived ? "Depo arşivlendi." : "Depo yeniden etkinleştirildi.");
}

async function saveMovement(form) {
  const data = new FormData(form);
  const type = String(data.get("type"));
  const productId = String(data.get("productId"));
  const lotCode = String(data.get("lotCode") || "").trim() || undefined;
  const expiresOn = String(data.get("expiresOn") || "") || undefined;
  const note = String(data.get("note") || "").trim();
  const quantity = Number(data.get("quantity"));
  if (!Number.isInteger(quantity) || quantity < (type === "ADJUSTMENT" ? 0 : 1)) throw new Error("Geçerli bir miktar gir.");
  if (type === "TRANSFER") {
    const sourceWarehouseId = String(data.get("sourceWarehouseId"));
    const targetWarehouseId = String(data.get("targetWarehouseId"));
    if (sourceWarehouseId === targetWarehouseId) throw new Error("Kaynak ve hedef depo farklı olmalı.");
    await api("/transfers", { method: "POST", body: JSON.stringify({
      productId, sourceWarehouseId, targetWarehouseId, quantity, lotCode, note: note || "Depolar arası transfer",
    }) });
  } else if (type === "ADJUSTMENT") {
    const warehouseId = String(data.get("warehouseId"));
    await api("/inventory/adjustments", { method: "POST", body: JSON.stringify({
      productId, warehouseId, countedQuantity: quantity, lotCode, note: note || "Fiziki sayım düzeltmesi",
    }) });
  } else {
    await api("/stock-movements", { method: "POST", body: JSON.stringify({
      productId, warehouseId: String(data.get("warehouseId")), type, quantity, note, lotCode, expiresOn,
    }) });
  }
  await refreshState();
  closeModal();
  render();
  showToast("Stok hareketi kaydedildi.");
}

async function submitForm(form) {
  const submit = $("button[type='submit']", form);
  if (submit.disabled || !form.reportValidity()) return;
  const error = $("#form-error", form);
  const barcodeToggle = $("#movement-barcode-toggle", form);
  if (barcodeToggle) barcodeToggle.disabled = true;
  submit.disabled = true;
  error.textContent = "";
  error.classList.remove("visible");
  try {
    if (form.id === "reservation-form") await saveReservation(form);
    if (form.id === "product-form") await saveProduct(form);
    if (form.id === "warehouse-form") await saveWarehouse(form);
    if (form.id === "movement-form") await saveMovement(form);
  } catch (problem) {
    error.textContent = problem.message || "İşlem kaydedilemedi.";
    error.classList.add("visible");
  } finally {
    if (barcodeToggle) barcodeToggle.disabled = false;
    submit.disabled = false;
  }
}

function exportCsv() {
  const view=["products","inventory","movements"].includes(currentView)?currentView:"inventory";
  const params=listPages[currentView]?listParams(view):new URLSearchParams();params.delete("page");params.delete("pageSize");params.set("view",view);
  const link=document.createElement("a");link.href=`${API_BASE_URL}/api/export?${params}`;link.download=`stokpilot-${view}.csv`;link.click();
  showToast("Filtrelere uyan tüm kayıtlar CSV olarak indiriliyor.");
}

function showHelp() {
  const root = $("#modal-root");
  root.innerHTML = `<div class="modal-backdrop" data-action="close-modal"><section class="modal help-modal" role="dialog" aria-modal="true" aria-labelledby="help-title" aria-describedby="help-intro-text">
    <header class="modal-head help-modal-head"><div><p class="help-eyebrow">STOKPILOT KULLANIM REHBERİ</p><h2 id="help-title" tabindex="-1">Stoklarını adım adım yönet</h2><p>Ürünleri ve depoları tanımla, hareketleri kaydet, kritik seviyeleri erkenden fark et.</p></div><button class="modal-close" type="button" data-action="close-modal" aria-label="Rehberi kapat">${icon("close")}</button></header>
    <div class="help-content">
      <div class="help-intro"><span class="help-intro-icon">${icon("spark")}</span><div><strong>Önerilen başlangıç sırası</strong><p id="help-intro-text">Önce ürün kataloğunu ve depo konumlarını oluştur. Ardından her ürünün mevcut miktarını stok girişi olarak ekle. Sonraki giriş, çıkış, sayım ve transferler hareket geçmişine kaydedilir.</p></div></div>
      <div class="help-step-grid">
        <article class="help-step"><span class="help-step-number">01</span><div><h3>Ürün kataloğunu oluştur</h3><p>Ürünler ekranından ürün adı, benzersiz SKU kodu, kategori ve birimi ekle. Minimum stok seviyesi, sistemin ne zaman uyarı vereceğini belirler. Birim maliyet stok değerinin hesaplanmasına yardımcı olur.</p><button class="button button-small" type="button" data-view="products">Ürünlere git <span aria-hidden="true">→</span></button></div></article>
        <article class="help-step"><span class="help-step-number">02</span><div><h3>Depo konumlarını tanımla</h3><p>Her fiziksel lokasyon için benzersiz bir depo kodu ve anlaşılır bir ad kullan. Böylece aynı ürünün hangi depoda bulunduğunu ayrı ayrı takip edebilirsin.</p><button class="button button-small" type="button" data-view="warehouses">Depolara git <span aria-hidden="true">→</span></button></div></article>
        <article class="help-step"><span class="help-step-number">03</span><div><h3>Stok işlemlerini kaydet</h3><p>Stok girişinde miktar artar, çıkışta azalır. Sayım düzeltmesinde gerçek sayım miktarını gir; sistem farkı hesaplar. Transferde kaynak ve hedef depoyu seç. Yetersiz stokla çıkış yapılamaz.</p><button class="button button-small" type="button" data-view="movements">Hareket geçmişini gör <span aria-hidden="true">→</span></button></div></article>
        <article class="help-step"><span class="help-step-number">04</span><div><h3>Stok seviyelerini izle</h3><p>Genel bakış toplam ürün çeşidini, stok miktarını ve yaklaşık stok değerini özetler. Stok Durumu ekranında ürünleri ve depoları filtreleyebilir; miktarı minimum seviyede olanları görebilirsin.</p><button class="button button-small" type="button" data-view="inventory">Stok durumuna git <span aria-hidden="true">→</span></button></div></article>
        <article class="help-step"><span class="help-step-number">05</span><div><h3>Bildirimleri takip et</h3><p>Zil simgesinde tükenen, kritik seviyedeki ve fazla stoklu ürünleri izle. Bildirimleri depoya veya kategoriye göre daralt; fazla stok eşiğini minimum seviyenin 2, 3 veya 5 katı olarak seç. Bir kayda tıklayarak filtrelenmiş stok ekranına geç.</p></div></article>
        <article class="help-step"><span class="help-step-number">06</span><div><h3>Raporla ve hesabını yönet</h3><p>Genel bakıştaki Dışa aktar düğmesi envanteri CSV olarak indirir. Profil dairesi oturum açan kişinin baş harflerini gösterir; menüden e-posta bilgini görebilir ve güvenli şekilde çıkış yapabilirsin.</p></div></article>
      </div>
      <div class="help-tip"><strong>İpucu</strong><span>Ürün veya depo geçmişi varsa silmek yerine arşivle. Kayıtlar korunur, arşivlenenler yeni stok işlemlerinde seçilemez.</span></div>
    </div>
  </section></div>`;
  beginModal();
  $("#help-title").focus();
}

document.addEventListener("click", (event) => {
  if (!event.target.closest(".popover-anchor")) closeTopbarPopovers();
  if (!event.target.closest("#movement-product-picker")) setMovementProductPickerOpen(false);
  if (event.target.closest("#demo-login-button")) { void submitDemoLogin(); return; }
  const viewLink = event.target.closest("[data-view]");
  if (viewLink) {
    event.preventDefault();
    if (viewLink.closest("#modal-root")) closeModal();
    setView(viewLink.dataset.view);
    return;
  }
  const actionElement = event.target.closest("[data-action]");
  if (!actionElement) return;
  const { action } = actionElement.dataset;
  if (action?.startsWith("reservation-")) { openReservation(actionElement.dataset); return; }
  if (action?.startsWith("count-")) { void handleStockCountAction(action, actionElement); return; }
  if (action?.startsWith("team-")) { handleTeamAction(action, actionElement); return; }
  if (action?.startsWith("purchase-")) { handlePurchaseAction(action, actionElement); return; }
  if (action?.startsWith("product-import-")) { handleProductImportAction(action, actionElement); return; }
  if (action === "report-page") { handleReportClick(actionElement); return; }
  if(action==="go-page"){const p=listPages[currentView];const target=Number(actionElement.dataset.page);if(p&&!p.loading&&Number.isInteger(target)&&target>=1&&target<=p.totalPages){p.page=target;p.focusAfterLoad=actionElement.closest(".movement-pagination-top")?"movement-top":"page";reloadList({reset:false});}return;}
  if(action==="clear-warehouse-filters"){warehouseFilters.location=null;warehouseFilters.sort="name";currentSearch="";$("#global-search").value="";reloadList();$("#warehouse-search")?.focus();return;}
  if(action==="retry-list"){reloadList({reset:false});return;}
  if(action==="picker-page"){void loadMovementProducts($("#movement-product-search").value,Number(actionElement.dataset.page));return;}
  if (action === "clear-page-search") {
    currentSearch = "";
    $("#global-search").value = "";
    const searchId = currentView === "reservations" ? "#reservation-search" : currentView === "products" ? "#product-search" : currentView === "inventory" ? "#inventory-search" : currentView === "warehouses" ? "#warehouse-search" : "#movement-search";
    reloadList();
    $(searchId)?.focus();
    return;
  }
  if (action === "toggle-movement-product-picker") { setMovementProductPickerOpen(Boolean($("#movement-product-panel")?.hidden), true); return; }
  if (action === "select-movement-product") { selectMovementProduct(actionElement.dataset.productId); return; }
  if (action === "toggle-barcode-panel") { setBarcodePanel($("#movement-barcode-panel").hidden, true); return; }
  if (action === "find-barcode") { void findMovementBarcode(); return; }
  if (action === "toggle-barcode-camera") { void toggleBarcodeCamera(); return; }
  if (action === "open-stock-alert") { openStockAlerts(actionElement.dataset.productId, actionElement.dataset.alertType, actionElement.dataset.warehouseId, actionElement.dataset.category); return; }
  if (action === "show-stock-alerts") { openStockAlerts("", notificationFilters.type, notificationFilters.warehouse, notificationFilters.category); return; }
  if (action === "stock-alert-page") { const target = Number(actionElement.dataset.page); if (!notificationPage.loading && target >= 1 && target <= notificationPage.totalPages) void loadNotificationPage(target); return; }
  if (action === "retry-stock-alerts") { void loadNotificationPage(notificationPage.page); return; }
  if (action === "filter-stock-status") { stockFilters[currentView].status = actionElement.dataset.status; reloadList(); return; }
  if (action === "clear-stock-filters") { resetStockFilters(); reloadList(); return; }
  if (action === "clear-stock-product") { stockFilters[currentView].productId = ""; reloadList(); return; }
  if (action === "confirm-archive") {
    actionElement.disabled = true;
    const operation = actionElement.dataset.kind === "product" ? toggleProductArchive : toggleWarehouseArchive;
    void operation(actionElement.dataset.id).then(() => closeModal()).catch((problem) => { const error = $("#archive-error"); if (error) error.textContent = problem.message; actionElement.disabled = false; });
    return;
  }
  if (action === "toggle-notifications") { toggleTopbarPopover("notifications"); return; }
  if (action === "toggle-profile") { toggleTopbarPopover("profile"); return; }
  if (action === "logout") { logout(); return; }
  if (action === "open-product") launchModal("product");
  if (action === "edit-product") openProductEditor(actionElement.dataset.productId);
  if (action === "toggle-product-archive") {
    const product = productById(actionElement.dataset.productId);
    if (product?.archived) void toggleProductArchive(actionElement.dataset.productId).catch((problem) => showToast(problem.message || "Ürün güncellenemedi."));
    else confirmArchive("product", actionElement.dataset.productId);
  }
  if (action === "open-warehouse") launchModal("warehouse");
  if (action === "edit-warehouse") openWarehouseEditor(actionElement.dataset.warehouseId);
  if (action === "toggle-warehouse-archive") {
    const warehouse = warehouseById(actionElement.dataset.warehouseId);
    if (warehouse?.archived) void toggleWarehouseArchive(actionElement.dataset.warehouseId).catch((problem) => showToast(problem.message || "Depo güncellenemedi."));
    else confirmArchive("warehouse", actionElement.dataset.warehouseId);
  }
  if (action === "toggle-archived-products") { showArchivedProducts = !showArchivedProducts; currentSearch = ""; $("#global-search").value=""; reloadList(); }
  if (action === "toggle-archived-warehouses") { showArchivedWarehouses = !showArchivedWarehouses; currentSearch="";$("#global-search").value="";reloadList(); }
  if (action === "open-movement") launchModal("movement", { productId: actionElement.dataset.productId, warehouseId: actionElement.dataset.warehouseId, lotCode: actionElement.dataset.lotCode, movementType: actionElement.dataset.movementType });
  if (action === "export-csv") exportCsv();
  if (action === "show-help") showHelp();
  if (action === "close-modal" && (actionElement === event.target || actionElement.closest(".modal"))) closeModal();
});

document.addEventListener("submit", (event) => {
  if (event.target.matches("#reorder-filters")) {
    event.preventDefault();
    const values = new FormData(event.target);
    reorderFilters = {
      warehouseId: String(values.get("warehouseId") || ""),
      historyDays: String(values.get("historyDays")),
      leadDays: String(values.get("leadDays")),
    };
    reloadList();
    $("#reorder-lead")?.focus({ preventScroll: true });
    return;
  }
  if (event.target.matches("#purchasing-filter")) {
    event.preventDefault();
    const view = event.target.dataset.viewName;
    const fields = Object.fromEntries(new FormData(event.target));
    purchasingLists[view].fields = fields;
    purchasingLists[view].query = { ...fields };
    void loadPurchasingList(view);
    return;
  }
  if (event.target.matches("#purchase-supplier-form, #purchase-order-form, #purchase-receipt-form, #purchase-cancel-form")) {
    event.preventDefault();
    void savePurchasingForm(event.target);
    return;
  }
  if (event.target.matches("#stock-report-filters")) { event.preventDefault(); applyStockReports(event.target); return; }
  if (event.target.matches("#team-member-form")) { event.preventDefault(); void saveTeamMember(event.target); return; }
  if (event.target.matches("#stock-count-start-form")) { event.preventDefault(); void startCountFromForm(event.target); return; }
  if (event.target.matches("#stock-filter-form")) { event.preventDefault(); applyStockFilters(event.target); return; }
  if (event.target.matches("#login-form")) {
    event.preventDefault();
    void submitLogin(event.target);
    return;
  }
  if (event.target.matches("#product-form, #warehouse-form, #movement-form, #reservation-form")) {
    event.preventDefault();
    void submitForm(event.target);
  }
});

document.addEventListener("change", (event) => {
  if (event.target.matches("#reservation-status")) {
    reservationStatus = event.target.value;
    reloadList();
    return;
  }
  if (event.target.matches("[data-notification-filter]")) {
    notificationFilters[event.target.dataset.notificationFilter] = event.target.value;
    void loadNotificationPage(1);
    return;
  }
  if (event.target.matches("#product-import-file")) {
    const [file] = event.target.files;
    event.target.value = "";
    if (file) void loadProductImport(file);
    return;
  }
  if (event.target.matches("#product-import-errors-only") && productImport) {
    productImport.errorsOnly = event.target.checked;
    productImport.page = 1;
    refreshProductImport();
    $("#product-import-errors-only").focus({ preventScroll: true });
    return;
  }
  if (event.target.matches("#stock-count-warehouse")) { countScreen.warehouse = event.target.value; return; }
  if (event.target.matches("#stock-count-differences")) {
    countScreen.differencesOnly = event.target.checked;
    countScreen.page = 1;
    void readCountScreen();
    return;
  }
  if(event.target.matches("#warehouse-location-filter")){warehouseFilters.location=event.target.value==="all"?null:event.target.value.slice("location:".length);reloadList();return;}
  if(event.target.matches("#warehouse-sort")){warehouseFilters.sort=event.target.value;reloadList();return;}
  if(event.target.matches("[data-page-size]")){listPages[currentView].pageSize=Number(event.target.value);listPages[currentView].focusAfterLoad="size";reloadList();return;}
  if (event.target.matches("#lot-warehouse, #lot-status")) {
    lotFilters[event.target.id === "lot-warehouse" ? "warehouseId" : "status"] = event.target.value;
    reloadList();
    return;
  }
  if (event.target.matches("#movement-type, #movement-product")) updateMovementFields();
  if (event.target.matches("#warehouse-filter")) { stockFilters[currentView].warehouse = event.target.value; reloadList(); }
  if (event.target.matches("#stock-sort")) { stockFilters[currentView].sort = event.target.value; reloadList(); }
  if (event.target.matches("#movement-filter")) { movementTypeFilter = event.target.value; reloadList(); }
});

document.addEventListener("input", (event) => {
  if (event.target.matches("#movement-lot-code, #movement-expires-on")) updateMovementLotFields(event.target.form);
  if (event.target.matches("#purchasing-filter [name], [data-line-field], [data-purchase-search]")) { updatePurchasingInput(event.target); return; }
  if (event.target.matches("#stock-report-filters [name]")) { updateReportField(event.target); return; }
  if (event.target.matches("#report-chart-day")) { selectReportDay(Number(event.target.value)); return; }
  if (event.target.matches("[data-count-quantity]")) { trackCountInput(event.target); return; }
  if (event.target.matches("#stock-count-search") || (currentView === "counts" && countScreen.count && event.target.matches("#global-search"))) {
    updateStockCountSearch(event.target.value);
    return;
  }
  if (event.target.matches("#movement-barcode")) { stopBarcodeLookup(); stopBarcodeCamera(); setBarcodeStatus(""); return; }
  if(event.target.matches("#movement-product-search")){scheduleMovementProductSearch(event.target.value);return;}
  if(event.target.matches("#global-search, #product-search, #inventory-search, #movement-search, #warehouse-search, #lot-search, #reservation-search, #reorder-search")){
    currentSearch=event.target.value;$("#global-search").value=currentSearch;
    if(["overview", "counts", "team", "reports", "suppliers", "purchases"].includes(currentView)){currentView="products";location.hash="products";$("#sidebar").classList.remove("open");}
    reloadList({delay:250});
  }
});

$("#mobile-menu").addEventListener("click", () => $("#sidebar").classList.toggle("open"));
document.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && event.target?.matches?.("[data-purchase-search]")) {
    event.preventDefault();
    void searchPurchasePicker(event.target.dataset.purchaseSearch, event.target.value.trim());
    return;
  }
  if (event.key === "Enter" && event.target?.matches?.("[data-count-quantity]")) {
    event.preventDefault();
    const fields = $$("[data-count-quantity]");
    const next = fields[fields.indexOf(event.target) + 1];
    next?.focus();
    return;
  }
  if (event.key === "Enter" && event.target?.matches?.("#movement-barcode, #product-barcode")) {
    event.preventDefault();
    if (event.target.id === "movement-barcode") void findMovementBarcode();
    return;
  }
  if (event.target?.matches?.("#movement-product-search") && !$("#movement-product-panel")?.hidden) {
    if (event.key === "ArrowDown") { event.preventDefault(); setMovementProductActive(movementProductActiveIndex + 1); return; }
    if (event.key === "ArrowUp") { event.preventDefault(); setMovementProductActive(movementProductActiveIndex - 1); return; }
    if (event.key === "Enter") { event.preventDefault(); const product = movementProductResults[movementProductActiveIndex]; if (product) selectMovementProduct(product.id); return; }
    if (event.key === "Escape") { event.preventDefault(); setMovementProductPickerOpen(false, true); return; }
  }
  if (modalContext && event.key === "Tab") {
    const modal = $("#modal-root .modal");
    const focusable = $$("button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex='0']", modal).filter((element) => !element.closest("[hidden]") && element.getClientRects().length);
    const first = focusable[0], last = focusable.at(-1);
    if (!first) { event.preventDefault(); return; }
    if (event.shiftKey && (document.activeElement === first || !focusable.includes(document.activeElement))) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && (document.activeElement === last || !focusable.includes(document.activeElement))) { event.preventDefault(); first.focus(); }
  }
  if (event.key === "Escape") {
    closeModal();
    $("#sidebar").classList.remove("open");
    closeTopbarPopovers();
  }
  if (!modalContext && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    $("#global-search").focus();
  }
});
window.addEventListener("hashchange", () => { const view = location.hash.slice(1) || "overview"; if (view !== currentView) { currentSearch = ""; $("#global-search").value = ""; closeModal(); } currentView = view; render(); });
window.addEventListener("resize", () => { if (currentView === "reports") drawReportTrend(); });
document.addEventListener("visibilitychange", () => {
  if (document.hidden && movementBarcode.camera) {
    stopBarcodeCamera();
    setBarcodeStatus("");
  }
});
window.addEventListener("beforeunload", (event) => {
  if (!countScreen.edits.size) return;
  event.preventDefault();
  event.returnValue = "";
});

void initializeAuth();
