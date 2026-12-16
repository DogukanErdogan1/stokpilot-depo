import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../public/team.js',import.meta.url),'utf8')+'\n'
  +readFileSync(new URL('../public/stock-counts.js',import.meta.url),'utf8')+'\n'
  +readFileSync(new URL('../public/reports.js',import.meta.url),'utf8')+'\n'
  +readFileSync(new URL('../public/purchases.js',import.meta.url),'utf8')+'\n'
  +readFileSync(new URL('../public/product-import.js',import.meta.url),'utf8')+'\n'
  +readFileSync(new URL('../public/app.js',import.meta.url),'utf8').replace('void initializeAuth();','');
function environment(responder) {
 const elements=new Map(),listeners={},requests=[];
 const element=()=>({id:'',innerHTML:'',value:'',textContent:'',hidden:false,inert:false,style:{},isConnected:true,type:'search',selectionStart:0,selectionEnd:0,matches(){return false;},classList:{add(){},remove(){},toggle(){}},getAttribute(){return null;},setAttribute(){},removeAttribute(){},focus(){},append(){},addEventListener(){},remove(){},setSelectionRange(){},querySelector(selector){return get(selector);},querySelectorAll(){return [];} });
 const get=selector=>{if(!elements.has(selector))elements.set(selector,element());return elements.get(selector);};
 get("#notification-popover").hidden = true;
 const document={querySelector:get,querySelectorAll(){return [];},getElementById:get,body:element(),documentElement:element(),activeElement:element(),createElement:element,addEventListener(type,listener){listeners[type]=listener;}};
 const window={scrollX:0,scrollY:350,scrollTo(position){this.lastScroll=position;},addEventListener(){}};
 const overview={metrics:{productCount:10000,criticalCount:200,totalQuantity:50000},warehouses:[{id:'w1',code:'IST',name:'İstanbul',archived:0,count:50000}],alerts:[],recentMovements:[],categories:['Elektronik']};
 const context=vm.createContext({document,window,location:{hash:'#products'},console,URL,URLSearchParams,Blob,FormData,AbortController,setTimeout,clearTimeout,fetch:async(path,options={})=>{
  requests.push({path,options});
  const result=responder?await responder(path,options):path==='/api/overview'?overview:{items:[{id:'product-1',name:'Kalem',sku:'P1',unit:'adet',minimumStockQuantity:5,stock:{w1:7}}],pagination:{page:1,pageSize:25,total:10000,totalPages:400,hasNext:true,hasPrevious:false}};
  return {ok:result.ok!==false,status:result.ok===false?500:200,json:async()=>structuredClone(result)};
 }});
 vm.runInContext(source,context);vm.runInContext('render=()=>{};',context);
 return {run:code=>vm.runInContext(code,context),requests,elements,document,window,listeners};
}
test('reservation list escapes details and limits actions to active stock and permitted roles',()=>{
 const env=environment();
 env.run(`currentUser={role:"operator"}; reservationStatus="ACTIVE";
   listPages.reservations.items=[{productName:"Koli",sku:"K",warehouseName:"Ana",quantity:3,
   reference:"<b>123</b>",lots:[{code:"LOT",quantity:2}],unit:"adet",status:"ACTIVE",
   createdBy:"Operator",createdAt:"2026-12-01T10:00:00Z"}]`);
 assert.equal(env.run('listParams("reservations").get("status")'),"ACTIVE");
 const html=env.run('renderReservations()');
 assert.match(html,/&lt;b&gt;123&lt;\/b&gt;/);
 assert.match(html,/Partisiz × 1/);
 assert.match(html,/reservation-ship/);
 assert.doesNotMatch(env.run('currentUser.role="viewer";renderReservations()'),/reservation-ship/);
 assert.doesNotMatch(env.run('currentUser.role="admin";listPages.reservations.items[0].status="EXPIRED";renderReservations()'),/reservation-cancel/);
});
test('initial load requests a bounded overview and one product page, never the full inventory',async()=>{
 const env=environment();await env.run('refreshState()');
 assert.equal(env.requests.length,2);assert.equal(env.requests[0].path,'/api/overview');
 const url=new URL(env.requests[1].path,'http://local');assert.equal(url.pathname,'/api/products');assert.equal(url.searchParams.get('pageSize'),'25');
 assert.equal(env.run('state.products.length'),0);assert.equal(env.run('listPages.products.items.length'),1);assert.equal(env.run('metric("productCount")'),10000);
});
test('filters, archive status and page size are sent to the server and reset the page',()=>{
 const env=environment();env.run('listPages.products.page=8;listPages.products.pageSize=50;currentSearch="USB";Object.assign(stockFilters.products,{warehouse:"w1",maxQuantity:"0"});reloadList()');
 const params=new URLSearchParams(env.run('listParams("products").toString()'));
 assert.equal(params.get('page'),'1');assert.equal(params.get('pageSize'),'50');assert.equal(params.get('maxQuantity'),'0');assert.equal(params.get('q'),'USB');assert.equal(params.get('warehouseId'),'w1');
 env.run('showArchivedProducts=true');assert.equal(new URLSearchParams(env.run('listParams("products").toString()')).get('archived'),'true');
});
test('an older response cannot overwrite a newer search result',async()=>{
 const gates=new Map();const env=environment(path=>new Promise(resolve=>gates.set(new URL(path,'http://local').searchParams.get('q'),resolve)));
 env.run('currentSearch="old"');const old=env.run('loadListPage("products")');env.run('currentSearch="new"');const latest=env.run('loadListPage("products")');
 const response=name=>({items:[{id:name,name,minimumStockQuantity:0}],pagination:{page:1,pageSize:25,total:1,totalPages:1}});
 gates.get('new')(response('new'));await latest;gates.get('old')(response('old'));await old;
 assert.equal(env.run('listPages.products.items[0].id'),'new');assert.equal(env.run('listPages.products.loading'),false);assert.equal(env.requests[0].options.signal.aborted,true);
});
test('pagination stays compact and exposes the current page and correct filtered range',()=>{
 const env=environment();env.run('Object.assign(listPages.products,{page:37,pageSize:10,total:10000,totalPages:1000})');
 const html=env.run('paginationControls("products")');assert.match(html,/361–370 \/ 10.000 kayıt/);assert.match(html,/aria-current="page"/);
 assert.ok((html.match(/data-action="go-page"/g)||[]).length<=9);assert.match(html,/1000. sayfa/);
});
test('failed requests show a recoverable error without reusing stale rows',async()=>{
 const env=environment(()=>({ok:false,error:{message:'Bağlantı hatası'}}));await env.run('loadListPage("products")');
 assert.equal(env.run('filteredProducts().length'),0);assert.match(env.run('tableNotice("products",7)'),/Tekrar dene/);assert.match(env.run('tableNotice("products",7)'),/Bağlantı hatası/);
});
test('modal background lock and scroll restoration still work',()=>{
 const env=environment();env.run('beginModal()');assert.equal(env.document.body.style.position,'fixed');assert.equal(env.elements.get('#app-shell').inert,true);
 env.run('closeModal()');assert.equal(env.elements.get('#app-shell').inert,false);assert.equal(env.window.lastScroll.top,350);
});

test('warehouse search remains on the warehouse view and resets the current page',()=>{
 const env=environment();env.run('currentView="warehouses";listPages.warehouses.page=4;warehouseFilters.location="";warehouseFilters.sort="quantity-desc"');
 env.listeners.input({target:{value:'İstanbul',matches:selector=>selector.includes('#warehouse-search')}});
 assert.equal(env.run('currentView'),'warehouses');assert.equal(env.run('listPages.warehouses.page'),1);
 const params=new URLSearchParams(env.run('listParams("warehouses").toString()'));assert.equal(params.get('q'),'İstanbul');assert.equal(params.get('location'),'');assert.equal(params.get('sort'),'quantity-desc');
 env.run('clearTimeout(listPages.warehouses.timer)');
});
test('warehouse pages load location facets and render empty-state recovery controls',async()=>{
 const env=environment(()=>({items:[],pagination:{page:1,pageSize:25,total:0,totalPages:1},facets:{locations:[{value:'İstanbul',count:4},{value:'',count:2}]},counts:{active:6,archived:1}}));
 env.run('currentView="warehouses";currentSearch="missing"');await env.run('loadListPage("warehouses")');
 const html=env.run('renderWarehouses()');assert.match(html,/Aramana uygun depo bulunamadı/);assert.match(html,/Konum belirtilmemiş/);assert.match(html,/location:İstanbul/);assert.match(html,/clear-warehouse-filters/);assert.match(html,/warehouses-page-size/);
});
test('movement pagination is available above and below the table',()=>{
 const env=environment();env.run('Object.assign(listPages.movements,{page:2,pageSize:25,total:49,totalPages:2})');
 const html=env.run('renderMovements()');assert.match(html,/movement-pagination-top/);assert.match(html,/Sayfa 2 \/ 2 · 49 hareket/);assert.match(html,/Sonraki hareket sayfası/);assert.match(html,/movements-page-size/);assert.match(html,/Hareket sayfaları/);
});

test('warehouse location selection remains visible when facet letter casing changes',()=>{
 const env=environment();env.run('warehouseFilters.location="İSTANBUL";listPages.warehouses.facets={locations:[{value:"İstanbul",count:1}]};listPages.warehouses.counts={active:1,archived:0}');
 assert.match(env.run('renderWarehouses()'),/value="location:İstanbul" selected/);
});

test("barcode lookup selects the matched movement product without saving a movement", async () => {
  const env = environment(() => ({
    id: "barcoded-product", sku: "SKU-88", name: "Koli", barcode: "0008/A", unit: "kutu", stock: { w1: 5 },
  }));
  env.run('setBarcodePanel(true); $("#movement-barcode").value = "0008/A"');
  assert.equal(env.run('$("#movement-form button[type=\'submit\']").disabled'), true);
  await env.run("findMovementBarcode()");
  assert.equal(env.requests.length, 1);
  assert.equal(env.requests[0].path, "/api/products/by-barcode?code=0008%2FA");
  assert.equal(env.run('$("#movement-product").value'), "barcoded-product");
  assert.equal(env.run('$("#movement-barcode-panel").hidden'), true);
  assert.match(env.run('$("#movement-barcode-status").textContent'), /Koli barkodla seçildi/);
});

test("warehouse count keeps an explicit zero and saves the draft before showing review", async () => {
  const count = { id: "draft-count", warehouseName: "Ana depo", status: "DRAFT", revision: 1, counted: 1, differences: 1 };
  const row = { productId: "p1", name: "Koli", sku: "KL-1", unit: "adet", systemQuantity: 4, stockRevision: 2,
    expectedQuantity: 4, countedQuantity: 0, available: 1, conflict: 0 };
  const pagination = { page: 1, totalPages: 1, total: 1 };
  const env = environment((path, options) => options.method === "PATCH" ? count : { count, items: [row], pagination });
  env.run(`
    showToast = () => {};
    currentUser = { role: "admin" };
    countScreen.count = { id: "draft-count", warehouseName: "Ana depo", status: "DRAFT", revision: 0, counted: 0, differences: 0 };
    countScreen.results = { items: [{ productId: "p1", name: "Koli", unit: "adet", systemQuantity: 4, stockRevision: 2, countedQuantity: null }] };
    trackCountInput({
      dataset: { countQuantity: "p1" }, value: "0", valueAsNumber: 0,
      validity: { badInput: false }, closest() { return document.querySelector("#fake-count-row"); }
    });
  `);
  assert.equal(env.run("countScreen.edits.get('p1').countedQuantity"), 0);
  assert.match(env.run('$("#stock-count-pending").textContent'), /1 kaydedilmemiş satır/);
  await env.run('handleStockCountAction("count-review", {})');
  assert.equal(env.requests[0].options.method, "PATCH");
  assert.deepEqual(JSON.parse(env.requests[0].options.body), {
    revision: 0,
    items: [{ productId: "p1", countedQuantity: 0, previousCountedQuantity: null, expectedQuantity: 4, stockRevision: 2 }],
  });
  assert.match(env.requests[1].path, /filter=counted/);
  assert.equal(env.requests.length, 2);
  const html = env.run("renderStockCounts()");
  assert.match(html, /Onayla ve stoku güncelle/);
  assert.match(html, /-4 adet/);
});

test("role-specific screens show only the relevant write actions and keep viewer access to history", () => {
  const env = environment();
  env.run('currentUser = { role: "operator" }');
  assert.match(env.run('renderInventory()'), /data-action="open-movement"/);
  assert.doesNotMatch(env.run('renderProducts()'), /data-action="open-product"/);
  assert.doesNotMatch(env.run('renderWarehouses()'), /data-action="open-warehouse"/);
  assert.equal(env.run('canManageTeam()'), false);

  env.run('currentUser = { role: "viewer" }');
  assert.doesNotMatch(env.run('renderInventory()'), /data-action="open-movement"/);
  assert.match(env.run('renderMovements()'), /CSV indir/);
  assert.doesNotMatch(env.run('renderCountHistory()'), /Sayım başlat/);

  env.run('currentUser = { role: "admin", isDemo: true }');
  assert.match(env.run('renderProducts()'), /data-action="open-product"/);
  assert.equal(env.run('canManageTeam()'), false);
  env.run('currentUser = { role: "admin", isDemo: false }');
  assert.equal(env.run('canManageTeam()'), true);
});

test("movement history shows the recorded actor and labels older records separately", () => {
  const env = environment();
  env.run(`state.warehouses = [{id:"w1", code:"ANA", name:"Ana depo"}];
    const movement = { product: {name:"Koli", sku:"K-1", unit:"adet"}, warehouseId:"w1", type:"INBOUND", delta:1, at:"2026-11-20T12:00:00Z" };
    listPages.movements.items = [{...movement, actorName:"Ekip <Üyesi>"}, movement];`);
  const html = env.run('renderMovements()');
  assert.match(html, /İŞLEMİ YAPAN/);
  assert.match(html, /Ekip &lt;Üyesi&gt;/);
  assert.match(html, /Kayıt yok/);
});

test("stock reports share a date and warehouse filter and page each ranking independently", async () => {
  const summary = { trend: [{ day: "2024-11-01", value: 430 }], openingValue: 400, closingValue: 430, unreconciledRows: 1 };
  const env = environment((path) => {
    const url = new URL(path, "http://local");
    return url.pathname.endsWith("/summary") ? summary : {
      items: [{ name: "Koli", sku: "K-1", quantity: 5, unit: "adet", movements: 2, warehouseName: "Ana", lastMovement: null, daysIdle: 42 }],
      pagination: { page: Number(url.searchParams.get("page")), totalPages: 2, total: 12 },
    };
  });
  await env.run(`Object.assign(reportScreen.fields,{ from:"2024-10-31",to:"2024-11-01",warehouseId:"w1",idleDays:"42" });
    reportScreen.applied = {...reportScreen.fields};
    Promise.all(reportSectionNames.map(key => loadReportSection(key)))`);
  assert.equal(env.requests.length, 3);
  for (const { path } of env.requests) {
    const params = new URL(path, "http://local").searchParams;
    assert.equal(params.get("from"), "2024-10-31");
    assert.equal(params.get("warehouseId"), "w1");
    assert.equal(params.get("idleDays"), "42");
  }
  env.run('currentView = "reports"; $("#report-summary").outerHTML = "existing chart";');
  await env.run('loadReportSection("outbound",2)');
  assert.equal(env.requests.length, 4);
  assert.match(env.requests[3].path, /outbound\?.*page=2/);
  assert.equal(env.run('$("#report-summary").outerHTML'), "existing chart");
  assert.match(env.run('$("#report-outbound").outerHTML'), /Sayfa 2 \/ 2/);
  const html = env.run("renderStockReports()");
  assert.match(html, /tahmini değer/);
  assert.match(html, /Günlük değer tablosu/);
  assert.match(html, /hareket geçmişi mevcut bakiyeyle uyuşmuyor/);
  assert.match(html, /42 gün/);
});

test("partial purchases expose remaining quantities and reserve receipt actions for stock writers", () => {
  const env = environment();
  env.run(`purchaseDetail = { data: {
    order: { id:"order1", number:18, status:"PARTIAL", supplierName:"Örnek", warehouseName:"Ana", totalCents:125000 },
    items: [{ id:"line1", name:"Koli", sku:"K-1", unit:"adet", quantity:100, received:60, unitPriceCents:1250 }],
    receipts: [{ actorName:"Görevli", createdAt:"2026-11-23T12:00:00Z", items:[{name:"Koli",quantity:60,unit:"adet"}] }],
    receiptCount: 1
  }}; currentUser = {role:"operator"};`);
  const html = env.run("renderPurchases()");
  assert.match(html, /Kısmi teslim/);
  assert.match(html, /40 adet/);
  assert.match(html, /Görevli/);
  assert.match(html, /data-action="purchase-receive"/);
  assert.doesNotMatch(html, /data-action="purchase-cancel"/);
  env.run('currentUser = {role:"viewer"}');
  assert.doesNotMatch(env.run("renderPurchases()"), /data-action="purchase-receive"/);
});

test("CSV preview limits rendered rows and blocks confirmation when any row is invalid", async () => {
  const env = environment();
  env.run(`currentUser = {role:"admin"};
    const rows = Array.from({length:22}, (_, i) => ({line:i+2,sku:"SKU-"+i,name:"Ürün",category:"Genel",unit:"adet",cost:0,minimumStockQuantity:0,issues:i===21?["Yinelenen SKU"]:[]}));
    productImport = {fileName:"urunler.csv",csv:"fixture",loading:false,saving:false,error:"",page:1,errorsOnly:false,
      preview:{rows,total:22,valid:21,invalid:1,ignoredColumns:["Depo"]}};
    refreshProductImport();`);
  assert.match(env.run("renderProducts()"), /CSV ile ürün ekle/);
  assert.equal(env.run('$("#product-import-save").disabled'), true);
  assert.match(env.run('$("#product-import-preview").innerHTML'), /Sayfa 1 \/ 2/);
  assert.doesNotMatch(env.run('$("#product-import-preview").innerHTML'), /SKU-21/);
  assert.match(env.run('renderProductImportRows(productImport.preview,1,true)'), /Yinelenen SKU/);
  await env.run("commitProductImport()");
  assert.equal(env.requests.length, 0);
  env.run('currentUser = {role:"viewer"}');
  assert.doesNotMatch(env.run("renderProducts()"), /CSV ile ürün ekle/);
});
