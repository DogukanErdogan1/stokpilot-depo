# StokPilot — uygulama ve API

StokPilot arayüzünü ve TypeScript API'sini aynı Node.js sunucusunda çalıştırır. Ürün, depo, stok bakiyesi ve hareket kayıtları SQLite veritabanında tutulur. Arayüz kayıtları tarayıcı deposuna yazmaz.

## Gereksinimler

- Node.js 22 veya üzeri
- İlk yönetici hesabı için `ADMIN_EMAIL` ve en az 12 karakterli `ADMIN_PASSWORD`

## Yerel çalıştırma

```powershell
Copy-Item .env.example .env
```

`.env` içindeki yönetici e-postasını ve parolasını kendine göre değiştir. Sonra proje kökünden:

```bash
npm install
npm run sync:ui
npm run dev
```

Tarayıcıda `http://localhost:3000` adresini aç. İlk başlatmada yönetici hesabı ve ona özel çalışma alanı oluşturulur; parola SQLite'ta scrypt özeti olarak saklanır. Kullanıcı kaydı açık değildir. Var olan yönetici hesabının parolası `.env` değiştirilerek otomatik sıfırlanmaz.

İsteğe bağlı ayrı demo hesabı oluşturmak için `DEMO_EMAIL` ve `DEMO_PASSWORD` değerlerini birlikte tanımlayın. İlk başlatmada demo hesabı, kendi çalışma alanı ve örnek ürün, depo, stok bakiyesi ve hareket kayıtlarıyla oluşturulur. Demo kullanıcısı yönetici hesabının kayıtlarını göremez; tekrar başlatmak mevcut parolayı değiştirmez.

Yerel ortamda mevcut ilk kullanıcının çalışma alanına örnek kayıt eklemek için API klasöründe `npm run seed:demo` çalıştır. Komut production ortamında çalıştırılmaz.

Parolayı değiştirmek için `.env` içindeki `ADMIN_EMAIL` ve `ADMIN_PASSWORD` değerlerini güncelle, `npm run build` çalıştır ve `npm run admin:reset` komutunu bir kez yürüt. Bu işlem etkin oturumları kapatır.

Bun ile geliştirme sunucusu: `bun install` ve `bun run dev:bun`.

## Veritabanı yedekleme ve geri yükleme

Bu komutları API klasöründe çalıştır. Hedef veritabanı `DATABASE_PATH` ayarından okunur. Varsayılan veritabanı `data/inventory.sqlite` dosyasıdır.

```powershell
npm run build
npm run db:backup
```

Yedek, veritabanının yanındaki `backups` klasörüne tarihli bir `.sqlite` dosyası olarak yazılır. Sunucu çalışırken de yedek alınabilir. Farklı bir hedef için `npm run db:backup -- "D:/yedekler/stokpilot.sqlite"` kullan. Mevcut bir dosyanın üzerine yazılmaz.

Geri yüklemeden önce StokPilot sunucusunu ve aynı veritabanını kullanan diğer işlemleri durdur. Ardından yedeğin gerçek dosya yolunu ver:

```powershell
npm run db:restore -- "D:/yedekler/stokpilot.sqlite" --offline
```

Komut yedeği doğrular ve mevcut veritabanının ayrı bir yedeğini alır. Geri yükleme tüm çalışma alanlarını yedeğin alındığı tarihe döndürür. Açık oturumlar geri yüklenmez. Sunucuyu yeniden başlatıp yedekteki kullanıcı hesabıyla giriş yap.

Mevcut veritabanı hasar nedeniyle yedeklenemiyorsa, `DATABASE_PATH` ayarını yeni bir dosya yoluna yönlendir ve geri yükleme komutunu tekrar çalıştır. Böylece hasarlı dosya inceleme için saklanır.

Yedekler işletme verilerini ve parola özetlerini içerir. Erişimi sınırlı bir klasörde sakla. Railway'de kalıcı disk yoksa yedek dosyasının bir kopyasını servis dışında tut.

## CSV ile toplu ürün ekleme

Yönetici olarak **Ürünler → CSV ile ürün ekle** ekranından şablonu indir. `SKU` ve `Ürün adı` zorunludur. Kategori, birim, barkod, birim maliyet, minimum stok ve açıklama isteğe bağlıdır. Birim maliyeti tam TL olarak, SKU ve barkodu ise baştaki sıfırları koruyacak biçimde metin olarak gir. Virgül, noktalı virgül ve sekmeyle ayrılmış dosyalar desteklenir. Bir dosya 500 KB ve 2.000 ürün satırıyla sınırlıdır.

Dosya seçildiğinde önizleme satır numarasıyla hataları, yinelenen SKU veya barkodları ve aktarım dışındaki sütunları gösterir. Hataları düzelttikten sonra **Ürünleri ekle** ile dosyayı topluca kaydet. Yeni ürünler sıfır stokla açılır.

## Barkodla stok işlemi

Ürünler ekranında ürün eklerken veya düzenlerken etiketteki kodu **Barkod** alanına yaz. Ardından **Stok işlemi → Barkod okut** adımlarından kamerayı aç, barkod okuyucunun kodu göndermesini sağla veya kodu elle yazıp Enter’a bas. Eşleşen ürün seçildikten sonra depo ve miktarı kontrol edip işlemi kaydet.

Kamera HTTPS veya cihazın kendi localhost adresinde kullanılabilir. Kamera görüntüsü tarayıcıda işlenir. `GET /api/products/by-barcode?code=...` oturumun çalışma alanındaki aktif ürünü kodla eşleştirir. Yeni demo hesaplarında ürün SKU’ları örnek barkod olarak tanımlanır.

## Parti ve son kullanma tarihi

**Stok işlemi → Stok girişi** veya **Satın alma → Teslim al** ekranında parti numarası ve son kullanma tarihini birlikte doldur. Bir ürünün aynı parti numarası, depolar arasında aynı tarihi taşır. İki alan da boş bırakılırsa giriş partisiz kaydedilir. Aynı sipariş kalemi farklı partilerde geldiyse her partiyi ayrı bir kısmi teslimat olarak kaydet.

**Partiler ve SKT** ekranı elde kalan partileri depo, ürün ve tarih durumuna göre listeler. Son kullanma günü geçerli sayılır. Tarihi bugün veya önümüzdeki 30 gün içinde dolacak partiler ayrı filtrelenebilir. Stok çıkışında parti seçilmezse önce tarihi en yakın geçerli partiler, ardından partisiz stok kullanılır. Transfer parti numarasını ve tarihi korur. Hareket geçmişi ve CSV çıktısı kullanılan partileri gösterir.

Tarihi geçmiş ürünü imha ettiğinde ilgili parti için **Sayım düzeltmesi** aç ve kalan fiziksel miktarı gir. Toplam depo sayımı, kayıtlı parti toplamının altına iniyorsa önce ilgili partiler tek tek düzeltilmelidir.

## Yeniden sipariş önerileri

**Sipariş önerileri** ekranında depoyu, geçmiş çıkış dönemini ve tahmini tedarik süresini seç. Varsayılan değerler 30 tamamlanmış gün ve 7 günlük tedarik süresidir. Yalnızca normal stok çıkışları tüketim sayılır. Stok kaydı, dönem içinde çıkışı veya açık siparişi bulunan ürün ve depo çiftleri değerlendirilir.

Önerilen miktar = yukarı yuvarlanan teslimat süresi tüketimi + minimum stok − kullanılabilir stok − süresinde beklenen teslimatlar. Yalnızca sıfırdan büyük sonuçlar gösterilir. Kullanılabilir miktar hesaplanırken süresi geçmiş partiler ve aktif rezervasyonlar düşülür. Açık veya kısmen teslim alınmış siparişlerin yalnızca kalan miktarı kullanılır. Teslimat tarihi geçmiş, tarihi belirsiz veya tedarik süresinden sonraki teslimatlar ayrı gösterilir.

## Stok rezervasyonu

Yönetici veya operatör olarak **Stok durumu → Ayır** ile miktarı gir. Sipariş ya da müşteri referansı ve son gün isteğe bağlıdır. Önce son kullanma tarihi en yakın geçerli partiler, ardından partisiz stok ayrılır. Rezervasyonun tamamı, seçtiğin gün ile ayrılan en erken parti SKT’sinden hangisi önceyse o günün sonunda (Türkiye saatiyle) sona erer. Tarih girilmemiş ve yalnızca partisiz stok ayrılmışsa süre sınırı yoktur.

**Rezervasyonlar** ekranında kayıtları ara ve duruma göre filtrele. **Sevk et** ayrılan miktarın tamamını tek stok çıkışıyla düşer. **İptal et** fiziksel stoğu değiştirmeden miktarı serbest bırakır. Görüntüleyiciler geçmişi inceleyebilir.

Yönetici **Forma aktar** ile ürünü, depoyu ve önerilen miktarı yeni satın alma siparişine aktarabilir. Miktar değiştirilebilir. Tedarikçiyi ve alış fiyatını seçip formu kaydettiğinde sipariş oluşur.

## Depo sayımı

**Depo sayımı** ekranında depoyu seç ve fiziki miktarı saydığın ürünlere gir. Üründen hiç kalmadıysa `0` yaz. Boş satırlar sayım dışında kalır. Girilen miktarları taslağa kaydedip sonra **Sayım geçmişi → Devam et** ile devam edebilirsin.

**Farkları incele** tüm kaydedilen satırların sistemdeki karşılığını gösterir. **Onayla ve stoku güncelle** farklı miktarları tek işlemde uygular ve Hareketler ekranına sayım düzeltmesi olarak işler. Sayım kaydedildikten sonra stok hareketi gördüyse ilgili ürünü yeniden say veya sayım dışı bırak. İptal edilen sayımlar geçmişte görünür.

## Ekip rolleri ve hareket geçmişi

Yönetici olarak **Ekip → Üye ekle** ekranından ad, e-posta, rol ve ilk parolayı gir. Üye aynı çalışma alanına kendi hesabıyla giriş yapar. Yönetici ekibi, ürünleri, depoları ve stok işlemlerini yönetir. Depo görevlisi stok girişi, çıkışı, transfer ve sayım yapabilir. Salt okunur hesap kayıtları inceleyebilir ve CSV indirebilir.

**Ekip → Düzenle** ekranında bir hesabın rolü değiştirilebilir veya erişimi durdurulabilir. Pasife alınan hesabın mevcut oturumları kapatılır. Herkese açık demo çalışma alanında ekip yönetimi kapalıdır.

Yeni stok hareketlerindeki **İşlemi yapan** alanı, işlemi kaydeden hesabın adını gösterir. Bu alan hareket aramasına ve CSV dışa aktarımına dahildir. Eski hareketlerdeki boş alan, o hareket için kullanıcı bilgisinin kaydedilmediğini gösterir.

## Stok raporları

**Raporlar** ekranında tek depo veya tüm depolar için UTC+03:00 takvimine göre en fazla 366 günlük bir dönem seçilir. Çıkış sıralaması yalnızca stok çıkışlarını sayar. Hareketsiz stoklar seçilen bitiş gününde bakiyesi pozitif olan ve belirtilen süredir hareket görmeyen kayıtlardır.

Stok değeri grafiği tahminidir. Ürünlerin gün sonu miktarları hareket geçmişinden hesaplanır ve güncel birim maliyetle çarpılır. Mevcut bakiyesiyle hareket geçmişi uyuşmayan ürün/depo kayıtları değer hesabından çıkarılır. Grafik klavyeyle gezilebilir ve günlük değerler tablo olarak görülebilir.

## Tedarikçiler ve satın alma

Yönetici, **Tedarikçiler** ekranından iletişim kaydı açıp **Satın alma → Yeni sipariş** ekranında teslimat deposunu, ürünleri, miktarları ve alış fiyatlarını seçer. Kritik stok bildirimindeki artı düğmesi sipariş formunu seçilen ürünle açar.

Yönetici veya depo görevlisi, siparişteki **Teslim al** düğmesiyle gelen miktarları işler. Her teslimat için stok girişi ve işlemi yapan kişi kaydedilir. Eksik kalemler sonraki teslimata kalır. Yönetici kalan siparişi iptal edebilir. O ana kadar kaydedilen teslimatlar stokta ve işlem geçmişinde korunur. Siparişteki alış fiyatı ürün kartındaki birim maliyeti değiştirmez.

## Dağıtım

Proje Docker ile paketlenebilir:

```bash
npm run sync:ui
docker compose up --build
```

Canlı ortamda HTTPS sunan bir ters proxy/hosting kullan. `NODE_ENV=production`, `PUBLIC_ORIGIN=https://uygulama-adresin`, `ADMIN_EMAIL` ve güçlü `ADMIN_PASSWORD` değerlerini hosting'in gizli değişkenlerinde tanımla. SQLite dosyasının bulunduğu `/data` dizinini kalıcı diske bağla; geçici konteyner diskinde tutulan veriler yeniden dağıtımda kaybolabilir. `TRUST_PROXY=true` değerini yalnızca istekleri güvendiğin ters proxy iletiyorsa kullan.

Arayüz ve `/api` aynı origin üzerinden sunulur. Bu, oturum çerezinin üçüncü taraf çerezine dönüşmesini önler. Bu nedenle statik Sites yayını tek başına bu Node.js API'sini çalıştırmaz; canlı kullanım için kalıcı disk sunan Node/Docker hosting gerekir.

## Oturum güvenliği

- Oturum anahtarı `HttpOnly`, `SameSite=Strict` çerezde taşınır; sunucuda yalnızca SHA-256 özeti saklanır.
- Parolalar scrypt ile özetlenir; giriş denemeleri IP başına sınırlandırılır.
- Her envanter API rotası geçerli oturum ister. Kayıt veya arşivleme kuralları sunucuda da doğrulanır.
- Yeni kullanıcı kaydı yoktur. İlk yönetici `.env`/hosting gizli değişkenleriyle kurulur.

## API

- `GET /health` — dağıtım sağlık kontrolü
- `GET /api/auth/session`, `POST /api/auth/login`, `POST /api/auth/logout` — oturum
- `/api/products`, `/api/warehouses` — ürün ve depo yönetimi
- `/api/inventory`, `/api/stock-movements` — stok bakiyesi ve hareket geçmişi
- `POST /api/stock-movements`, `POST /api/inventory/adjustments`, `POST /api/transfers` — atomik stok işlemleri

Envanter uçları oturum çereziyle korunur. Giriş örneği: `{ "email": "...", "password": "..." }`. Ayrıntılı stok istek alanları kaynak kodundaki Zod şemalarında tanımlıdır.

## Yedekleme

Canlı SQLite dosyasını düzenli olarak kalıcı disk dışına yedekle. Yedek alırken SQLite'ın tutarlı bir snapshot oluşturduğundan emin ol; yalnızca ana `.sqlite` dosyasını uygulama çalışırken kopyalama.

## Sayfalama

Ürünler, stok durumu ve hareket geçmişi sunucuda sayfalanır. Örnek: `GET /api/products?page=2&pageSize=25&q=usb&sort=name`. `pageSize` 1–100 arasında, varsayılan 25'tir. Yanıt biçimi `{ items: [...], pagination: { page, pageSize, total, totalPages, hasNext, hasPrevious } }` şeklindedir. Eski doğrudan dizi yanıtını kullanan istemciler `items` alanına geçmelidir.

Arama, kategori, depo, stok durumu, maliyet/miktar/depo sayısı sınırları ve sıralama veritabanında, sayfa seçilmeden önce uygulanır. `q` ürün adı/SKU/kategori arar; hareketlerde depo ve açıklama da aranır. Eşit değerler ürün ve depo kimliğiyle kararlı sıralanır. Geçersiz sayfa boyutu veya aralıklar 400 döndürür; son sayfayı aşan istek son geçerli sayfaya alınır.

`GET /api/overview` toplamları, depo özetlerini, en fazla sekiz stok uyarısını ve beş son hareketi döndürür. Ürün seçici her istekte 20 sonuç getirir. `GET /api/export?view=inventory` (veya `products`, `movements`) aynı filtrelere uyan bütün kayıtları CSV olarak 500 satırlık parçalarla gönderir; ekranın sayfa boyutu dışa aktarımı sınırlandırmaz.

`npm test` derlemeyi, geçici test veritabanında 10.000 ürünlük API kontrollerini ve arayüzün istek/sayfalama kontrollerini çalıştırır. Gerçek uygulama veritabanını kullanmaz.

## Depo arama ve konum filtreleri

`GET /api/warehouses?page=1&pageSize=25&q=istanbul&location=İstanbul&sort=quantity-desc&archived=false` depoları ad, kod, adres ve konum üzerinden arar; sayfalama SQL filtrelerinden sonra uygulanır. `sort`: `name`, `quantity-desc`, `products-desc`, `critical-desc`. Yanıt `items` ve `pagination` yanında çalışma alanına özel `facets.locations` ve aktif/arşivlenmiş depo sayılarını içeren `counts` alanlarını döndürür. Konum seçeneklerinin sayıları seçilen aktif/arşiv görünümüne aittir.

Depo oluşturma ve düzenlemede isteğe bağlı, en fazla 160 karakterli `location` alanı şehir/ilçe bilgisini saklar. `null` konumu temizler; alan gönderilmezse mevcut değer korunur. Konumu olmayan eski kayıtlarda mevcut adres filtre değeri olarak kullanılır; adresi de olmayanlar `location=` ile bulunabilir. Geçiş mevcut adresleri değiştirmez.

Stok hareketleri ekranında mevcut alt sayfalama çubuğuna ek olarak tablonun üstünde de önceki/sonraki sayfa düğmeleri ve sayfa bilgisi bulunur.
