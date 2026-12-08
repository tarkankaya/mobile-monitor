# Android & iOS Event Monitor

## GitHub Pages ile yayın

`tarkankaya/mobile-monitor` reposu public olduğunda site GitHub Pages üzerinden
ücretsiz yayınlanabilir. Kaynak kod da herkese görünür olur. Diğer repoların
ve mevcut sitenin ayarlarının değiştirilmesi gerekmez.

Yayın ayarı: bu reponun **Settings → Pages** bölümünde **Source: Deploy from
a branch**, **Branch: main**, **Folder: /docs** seçilip **Save** yapılır.
Varsayılan proje adresi `https://tarkankaya.github.io/mobile-monitor/` olur;
kullanıcı sitesinin özel alan adı ayarı varsa GitHub proje adresini buna
yönlendirebilir. Kesin bağlantı Pages ayarındaki **Visit site** alanında görünür.

`npm run build:pages` yalnızca arayüz dosyalarını `docs/` klasörüne hazırlar.
HTML içindeki dosya yolları `/mobile-monitor/` gibi bir alt dizinde de çalışır.
Arayüz değişikliklerinden sonra bu komut çalıştırılır ve güncel `docs/`
dosyaları aynı commit içinde yüklenir. Pages, `main` dalındaki `docs/`
değişikliklerini otomatik yayınlar. `.nojekyll` dosyası doğrudan statik yayın içindir.

Node servisi, Android yardımcısı, kayıtlı scriptler ve cihaz verileri site
çıktısına girmez. Kullanıcının scriptleri, çalışma anahtarları ve cihaz kayıtları
git dışında kalır. Netlify kullanılacaksa mevcut `netlify.toml` ve
`npm run build:site` komutu alternatif olarak `dist/` çıktısını hazırlar.

İnternet sitesinde kullanım:

1. Telefonun bağlı olduğu bilgisayarda `Open Android Monitor.vbs` dosyasını açın.
2. Yayınlanan sitede **Bilgisayarı bağla** düğmesine basın. Chrome/Edge yerel
   ağ/loopback erişim izni sorarsa izin verin.
3. Açılan yerel onay ekranında site adresini kontrol edip **Bağla ve siteye dön**
   düğmesine basın. Siteye döndüğünüzde cihaz seçimi, olaylar ve scriptler çalışır.
4. Otomatik servis keşfi başarısızsa **Yerel servis adresini elle gir** alanına
   VBS'nin açtığı `http://localhost:PORT` adresini yazıp tekrar bağlayın.

Her ziyaretçi kendi bilgisayarındaki servise bağlanır. Site sahibi veya diğer
ziyaretçiler bu eşleştirme üzerinden başka bir bilgisayarın cihazlarını göremez.
Servis kapanınca veya 12 saat sonra yeniden eşleştirme gerekir. Eşleştirme
anahtarı yalnızca açık sekmenin sessionStorage alanında tutulur; yayın sunucusuna
gitmez. Yerel API, onaylanmış site adresi ve geçerli anahtar olmadan başka
sitelerin cihaz/script isteklerini kabul etmez. Yerel arayüz eşleştirme gerektirmez.

İlk kurulumda Node.js 22 veya üzerini kurup bu klasörde `npm ci` çalıştırın.
ADB `PATH` üzerinde olmalı veya `ADB_PATH` tanımlanmalı; mevcut yerel kopyada
`platform-tools/` varsa doğrudan kullanılır. Bu araçlar ve `node_modules/`
repoya/siteye yüklenmez. Android yardımcı APK'sının kaynağı `android-helper/`
altındadır; geliştirme imzalama anahtarı repoya alınmaz.

## Tarayıcıdan kullanım

Windows'ta `Open Android Monitor.vbs` dosyasına çift tıklayın. Yerel sunucu
arka planda başlar; monitör varsayılan web tarayıcınızda normal bir sekmede
`http://localhost:5174` adresinde açılır. Sunucu açıkken aynı adresi doğrudan
tarayıcıya yazarak da kullanabilirsiniz. Compact görünüm ayarı kaldırılmıştır.
Bu port eski bir sunucu tarafından kullanılıyorsa açıcı sonraki uygun yerel
portu seçer ve doğru adresi tarayıcıda açar.

Açıcı son çalışan servisi `.monitor-state/runtime.json` üzerinden yeniden
bulur. Servisin belleğindeki kodun diskteki güncel backend ile uyumunu da
kontrol eder; eski bir Node süreci yeni sürüm gibi kabul edilmez. Bu yüzden
VBS'ye tekrar basmak, güncel servis zaten çalışıyorsa yeni sunucu başlatmaz.
Gerekirse sonraki boş port seçilir.

Eski bir localhost yer iminden açılan arayüz, aynı bilgisayardaki güncel
servisi bulup doğru adrese otomatik geçer. Önceki tek-script tarayıcı kayıtları
ve son script seçimi aktarılır; kaynak kayıtlar silinmez, hedefte var olan
kayıtların üzerine yazılmaz. Yerel durum/uyumluluk sorgusu portlar arasında
okunabilir; internet sitesinin servis keşif sorgusu cihaz verisi veya anahtar
içermez. Cihaz ve script API'leri için yukarıdaki yerel eşleştirme gerekir.

İzlemek istediğiniz uygulamayı cihazda açın, monitörde yalnızca cihazı seçip
**Connect** düğmesine basın. Girişte yüklü uygulama seçimi yoktur. Android'de
öndeki uygulama otomatik algılanır ve scriptler bu uygulamayla çalışır;
bağlanırken uygulama yeniden başlatılmaz. Farklı bir uygulama için bağlantıyı
kesip o uygulamayı öne getirin ve yeniden bağlanın. Uygulama algılanamazsa
loglar izlenmeye devam eder; script için uygulamayı açıp yeniden bağlanın.
Firebase'in ilk açılış olaylarını görmek için debug etkinleştikten sonra
uygulamayı cihazdan yeniden açmanız gerekebilir.

iOS'ta uygulamayı telefondan elle açın. Uygulama seçilmediği için otomatik
başlatma ve Firebase debug argümanları gönderilmez; geliştirme yapısında debug
loglamasını etkinleştirin. Wi-Fi proxy akışı aynı şekilde kullanılabilir.
Olay listesi, filtreler, detaylar, CSV dışa aktarma ve Android script
oluşturucunun kaydetme, tekrar, küçültme ve durdurma özellikleri korunur.

## Sade olay görünümü

Canlı liste yeni kayıtları 600 ms'lik gruplar halinde gösterir. Bekleyen
kayıtlar varken liste başlığında küçük bir yükleniyor simgesi görünür; mevcut
satırlar ekranda kalır. Güncellemeler satırları yerinde düzenler, listede eski
kayıtları incelerken kaydırma konumunu ve değişmeyen detay panelini korur.
Hareket azaltma tercihi açıkken yükleniyor simgesi dönmez.

Zaman çizelgesi **İçerikli olaylar** görünümüyle açılır. Uygulama parametresi
bulunmayan dokunma/SDK kayıtları ve conversion durum satırları bu görünümde
gizlenir; **Tüm kayıtlar** veya ilgili tür filtresinden incelenebilir.
Bağlantı mesajları üstteki bağlantı durumunda gösterilir.

Tek gelen olaylar doğrudan satır olarak gösterilir. `screen_view` gibi aynı
isim ve türdeki olaylar **aynı sayfada, ilk kayıttan itibaren 5 saniyelik bir
süre içinde** gelirse açılır grupta toplanır. Araya başka olay türleri girse
de aynı olay bu süre içinde grubuna eklenir. Sayfanın değişmesi veya
5 saniyenin dolması yeni bir grup başlatır. Alınma zamanı ve varsa kaynağın
zaman damgası birlikte kontrol edilir; filtreler grup sınırlarını değiştirmez.

Sayfa değişimleri sayfa adını taşıyan yatay çizgiyle ayrılır. Android/iOS
gezinme logları ve sayfa bilgisi içeren `screen_view` / `page_view` kayıtları
kullanılır; proxy isteklerinin sunucu adresleri sayfa geçişi sayılmaz.
Sayfa bilgisi gelmeyen kaynaklarda ayırıcı mevcut sayfa bilgisini korur.
Firebase performans raporu bağlantıları sayfa geçişi sayılmaz. URL'nin içinde
`page` geçmesi yeterli değildir; `onPageStarted`, `onPageFinished` veya açık
bir gezinme bildirimi gerekir. Uzun adresler listede en fazla iki satırda,
sayfa ayırıcılarında tek satırda gösterilir. Adresin tamamı sağ detaydan
kopyalanabilir.

Gruba basınca kayıtlar geliş sırasıyla **1. tetiklenme, 2. tetiklenme…** olarak
açılır. Her kaydın zamanı, parametreleri ve ham logu ayrı korunur. Önceki
kayda göre değişen parametre adları veya **Aynı içerikle yeniden tetiklendi**
açıklaması gösterilir. Aynı mesaj kimliği tekrar gelirse ikinci kayıt
oluşturulmaz. Liste son 500 kaydı tutar.

Sağ panelde iç içe parametreler `items[0].item_id` gibi yollarla alt alta
listelenir. Satıra basmak yalnızca değeri, **Tümünü kopyala** düğmesi alan
adlarıyla bütün detayları panoya kopyalar. **Önceki / Sonraki** aynı başlığın
kayıtları arasında geçer. **Ham log** seçilen kaydın kaynak satırını açar.

Parametreler JSON gösterimiyle listelenir: boş metin `""`, gerçek null `null`,
`null` yazısını içeren metin `"null"`, sayı `0` ve mantıksal değer `false`
olarak görünür. Eksik alan için değer üretilmez. Tek satır kopyalanırken
metnin asıl değeri alınır; **Tümünü kopyala** çıktısında metinlerin tırnakları
korunarak türler ayırt edilir. Sıradan parametrelerde JSON'a benzeyen metinler
nesneye çevrilmez; yalnızca HTTP gövdeleri yapılandırılmış görünüm için açılır.

## Android script oluşturucu

Uygulamayı Android cihazında açın, monitörde cihazı seçip **Connect**, ardından **Script oluştur** düğmesine basın.
Olay akışı açık kalırken script penceresi açılır. Android 8 veya üzeri gerekir.

**Küçült** ile scripti köşedeki küçük panele alıp olay listesini ve veri ayrıntılarını kullanabilirsiniz. Script çalışmaya ve tur bilgisi güncellenmeye devam eder; küçük panelde **Çalıştır** ve **Durdur** kullanılabilir. **Büyüt** veya üstteki **Script oluştur** düğmesi aynı adımlara geri döner. **Kapat** ise script oturumunu sonlandırır.

Ana script düğmeleri üstteki sabit araç çubuğundadır; aşağı kaydırırken de
erişilebilir. Pencerenin dışındaki gri alana tıklamak veya **Esc** tuşuna basmak
scripti kapatmadan küçültür. Pencerenin içinden dışına sürüklemek küçültmez.
**Geri al**, son 20 düzenlemeyi (silme ve temizleme dahil) geri getirebilir.
Kaydedilmemiş değişiklikler üstte belirtilir; **Ctrl+S** (Mac'te **⌘S**) açık
scripti kaydeder. Adım taşıma düğmeleri ilk/son adımda uygun şekilde pasiftir.

- Soldaki boş telefon alanında fareyle gezindiğiniz yer, **emülatörün kendi ekranında da turkuaz bir kutuyla vurgulanır**. Hover cihazda tıklama yapmaz.
- Telefon alanına tıklayarak **Tıkla** adımı ekleyin. İsterseniz **Ekran görüntüsü** seçeneğini açın.
- **Seçilen öğe görünene kadar bekle** moduyla sayfanın hazır olduğunu belirten metin veya öğeyi seçin. Bu adım ağ isteklerini değil, seçilen öğenin ekranda görünmesini bekler; zaman aşımı ayarlanabilir.
- **Bekleme ekle** ile örneğin 5 saniye bekleyin. Her tıklama adımının öncesine ayrıca süre eklenebilir.
- Sonraki sayfanın hedefini kaydetmek için o sayfayı telefonda/emülatörde açın. Varsayılan açık **Otomatik yenile**, ekran değişince hedef alanlarını günceller. **Ekranı yenile** düğmesi elle yenilemek için de kullanılabilir. Scripti başlangıç sayfasına dönerek çalıştırın.
- Adımları taşıyın, silin veya hedefini değiştirin. **Script adı** yazıp **Kaydet** ile uygulamaya özel isimli kayıt oluşturun. **Çalıştır** adımları bağlı Android cihazda uygular; **Durdur**, pencereyi kapatma ve bağlantıyı kesme sonraki adımları iptal eder.

### İsimli scriptler ve düzenlenebilir TXT

1. **Script adı** alanına örneğin `Ürünü sepete ekle` yazıp **Kaydet**'e basın.
2. Üstteki **Kayıtlı scriptler** listesinden bir kayıt seçip **Aç** ile kullanın.
   **Aç**, dosya dışarıdan düzenlenmişse güncel içeriği yeniden okur.
3. Adı veya adımları değiştirip **Kaydet**'e basmak aynı kaydı günceller.
   **Dosya → Kopyasını kaydet** ayrı bir kayıt oluşturur; **Yeni script** boş
   bir script başlatır. Kaydedilmemiş değişikliklerle geçiş yaparken kaydetme,
   değişiklikleri bırakma veya düzenlemeye dönme seçilebilir.
4. **Dosya → TXT indir** ile scripti indirin, Not Defteri gibi bir metin
   düzenleyicide değiştirin ve **Dosya → TXT yükle** ile geri açın. Yüklemek
   cihazda çalıştırmaz veya kayıt üzerine yazmaz; **Kaydet** ve **Çalıştır**
   düğmeleri ayrı işlemlerdir. Kendi dışa aktardığınız dosyanın `id` ve
   `revision` alanları korunursa Kaydet, kaynak kaydı günceller. Dosya başka
   bilgisayardan geldiyse yeni bir kayıt olarak kaydedilir.

TXT dosyaları girintili, UTF-8 JSON'dur. `name` script adıdır;
`steps` içindeki `seconds` bekleme süresini, `waitFor` adımlarında `timeout`
en fazla beklenecek süreyi belirtir. `repeat` ve `repeatDelay` tur tekrarını
ayarlar. Hedefin `selector` alanındaki metin/kimlik veya `x`, `y` koordinatları
düzenlenebilir; koordinatlar 0–1 aralığındadır. `packageName`, bağlı uygulama
ile aynı olmalıdır. Örnek bir süre bekleme scripti:

```json
{
  "format": "mobile-monitor-script",
  "version": 2,
  "name": "5 saniye bekle",
  "packageName": "com.example.app",
  "repeat": false,
  "repeatDelay": 1,
  "steps": [{ "type": "wait", "seconds": 5 }]
}
```

Kayıtlar proje içindeki `saved-scripts/<kimlik>.txt` dosyalarında tutulur;
tarayıcı veya monitör portu değişse de korunur. Bu dosyalar doğrudan da
düzenlenebilir; kimlik ve dosya adını değiştirmeden adı/adımları değiştirip
monitörde **Aç**'a basın. Dosya dışarıda veya başka sekmede değişmişse eski
sürümle üzerine yazma engellenir; güncel dosyayı açabilir veya kopya
kaydedebilirsiniz. Bozuk TXT ve geçersiz adımlar içe aktarmada açıklanır;
mevcut script değiştirilmez. Dosya sınırı 256 KiB, adım sınırı 100'dür.

Önceki tek-script tarayıcı kaydı aynı tarayıcı/adreste güncel sunucuya
bağlanıldığında **Önceki script** adıyla bir kez aktarılır. Eski tarayıcı kaydı
silinmez. Farklı portlardaki localStorage verileri tarayıcı tarafından
birbirinden ayrılır: eski bir sunucu hâlâ başka portta açıksa o adresteki
kaydı **TXT indir** ile alıp güncel monitöre **TXT yükle** ile taşıyabilirsiniz.
Eski sunucuda kütüphane kaydetme kapalıdır; TXT kurtarma kullanılabilir.

Örnek akış: **ürüne tıkla → ürün başlığının görünmesini bekle → 5 saniye bekle → sepete ekleye tıkla**.

Otomatik yenileme, görünür script panelinde yaklaşık 1,5 saniye arayla ekran
görüntüsünü kontrol eder; aynı ekran için hedef ağacını tekrar çizmez. Sistem
saati/gezinme şeridi ve monitörün kendi turkuaz vurgusu değişiklik sayılmaz.
Küçük veya yalnızca erişilebilirlik ağacındaki değişiklikleri yakalamak için
en geç 15 saniyede bir hedef ağacı da kontrol edilir. Yeni ekranın hazır olma
süresi cihazın ADB/UIAutomator yanıtına bağlıdır; bu bir video akışı değildir.

Panel küçültülünce, tarayıcı sekmesi arka plana geçince veya script çalışırken
otomatik ekran kontrolü duraklar; geri dönünce devam eder. Kontroller sırayla
yapılır; **Çalıştır** ve elle **Ekranı yenile**, devam eden otomatik kontrolü
iptal ederek öncelik alır. Yenileme kaydedilmiş adımları değiştirmez ve fare
basılıyken hedef haritası değiştirilmez. **Otomatik yenile** seçeneği
kapatılabilir. WebView/özel çizim ekranları öğe ağacı sunmuyorsa görüntü ve
koordinatla seçim kullanılabilir; öğe bekleme aynı sınırlamalara tabidir.

Vurgu servisinin bağlantısı veya ADB port yönlendirmesi koparsa monitör aynı
oturum için yeni yönlendirme kurar; servis durmuşsa yeniden başlatır. Eşzamanlı
istekler tek bir onarım işlemini paylaşır. Cihaz hâlâ bağlı değilse en az
5 saniye bekleyerek yeniden dener; her fare hareketinde hata mesajı üretmez.
Bağlantı durumu telefon alanının üstünde görünür, editördeki son işlem mesajı
korunur. Aktif başka bir script oturumu algılanırsa onun servisi yeniden
başlatılmaz veya kapatılmaz; önce diğer script penceresini kapatın. Kapanışta
yalnızca bu oturuma ait yönlendirmeler kaldırılır.

**Sürekli tekrarla** seçeneği açıkken son adımdan sonra script başa döner ve durdurulana kadar çalışır. **Turlar arası** alanından tekrarlar arasındaki beklemeyi ayarlayın; durum alanında güncel tur görünür. Bu ayarlar scriptle birlikte kaydedilir. Her turun sonunda uygulamanın ilk adıma uygun ekranda kalmasını sağlayın. **Durdur**, pencereyi kapatma, bağlantıyı kesme veya bir adım hatası tekrarları sonlandırır.

Öğe kimliği/metni bulunan hedefler her adımda yeniden bulunur. Öğe ağacı sunmayan ekranlarda koordinatla tıklama kullanılabilir; ekran düzeninin aynı kalması gerekir. Ekran yönü/boyutu değişirse hedefleri yeniden seçin. Öğe görünmesini bekleme, Android'in erişilebilirlik ağacında görünen öğelerde çalışır; WebView, oyun veya özel çizim ekranları tüm öğelerini sunmayabilir. Android'in üstte çizimi engellediği sistem, izin ve güvenlik ekranlarında vurgu gösterilmez; ilgili pencereyi kapatıp uygulama ekranına dönün.

Emülatörün içindeki vurgu için `android-helper/monitor-highlight.apk` script penceresi açıldığında ADB ile kurulur ve yalnızca üstte çizim izni verilir. Yardımcı servis dokunuşları engellemez; yerel, oturuma özel anahtarla korunan ADB bağlantısını kullanır. Pencere kapandığında servis durur ve ADB yönlendirmesi kaldırılır. Tarayıcı/sunucu aniden kapanırsa vurgu kendiliğinden silinir ve servis zaman aşımıyla kapanır.

APK hazır olarak projededir; kullanıcı bilgisayarında Android SDK gerekmez. Yardımcı bileşeni kaynak kodundan yeniden derlemek için Android SDK, build-tools ve JDK kurulu Windows bilgisayarda:

```powershell
powershell -ExecutionPolicy Bypass -File android-helper/build.ps1
```

Testler için `npm install`, ardından `npm test` çalıştırın. Gerçek ADB/Android entegrasyon testi, yalnızca test amaçlı bir emülatörde:

```powershell
$env:ANDROID_SCRIPT_TEST_SERIAL = 'emulator-5554'
npm run test:android-script
```

Entegrasyon testi Google Clock uygulamasını kullanır. Emülatörde farklı bir test uygulaması kullanmak için `ANDROID_SCRIPT_TEST_PACKAGE` ortam değişkenini paket adıyla ayarlayın. Test, vurgunun Android ekran görüntüsünde gerçekten çizildiğini de kontrol eder; görüntü `test-artifacts/android-highlight.png` dosyasına yazılır.

## Windows'ta iPhone Wi-Fi proxy

### iOS Firebase / GA4 ikili yüklemeleri

`app-measurement.com`, `app-analytics-services.com` ve
`app-analytics-services-att.com` isteklerinin ham HTTP gövdesi Base64 olarak
korunur. Yanıltıcı `application/x-www-form-urlencoded` başlığı olsa da bu
gövdeler form verisi olarak okunmaz. Gzip yalnızca `1f 8b` imzası varsa açılır;
proxy tarafından önceden açılmış gövde ikinci kez açılmaya çalışılmaz.

Tanınan Firebase batch'lerindeki olaylar zaman çizelgesine ayrı ayrı eklenir.
`_vs`, `_e`, `_s` sırasıyla `screen_view`, `user_engagement`, `session_start`
olarak gösterilir; özgün isimler ve parametre adları da korunur. Olayın kendi
zaman damgası kullanılır; ağ yüklemesinin geliş zamanı olay zamanı sayılmaz.
HTTP yüklemesi ayrıca **Network** türünde saklanır. Parametrelerin metin,
tamsayı ve ondalık değerleri korunur; JavaScript'in güvenli tamsayı aralığını
aşan kimlikler hassasiyet kaybetmemek için metin olarak gösterilir.

Detaylarda **Base64 kopyala** ve **Ham .bin indir** ile özgün baytları
alabilirsiniz. **Çözümlenen JSON ve ham protobuf alanları**, eşlenemeyen alanları
numaralarıyla incelemeyi sağlar. Bilinen alan eşlemesi topluluk şemasına
dayanır; resmi Google şeması değildir:
https://github.com/lari/firebase-ga4-app-measurement-protobuf
SDK farklı bir yapı gönderirse başarılı çözüm yapılmış gibi gösterilmez;
durum/hata açıklaması ve ham gövde korunur. Gerçek Defacto yüklemesiyle bu
sürümün alan eşlemesini ayrıca doğrulamak gerekir. `-att` alan adından tek
başına ATT izin durumu çıkarılmaz.

Yakalanan ikili gövde başına sınır 1 MiB, gzip açma sınırı 4 MiB'dir. Kesilen
gövde açıkça işaretlenir ve tamamı çözülmüş gibi yorumlanmaz. Görünüm son 500
kaydı tutar; korunacak ham veriyi kaydın detayından indirin.

Testler:

```bash
npm test
npm run test:proxy-capture
npm run test:firebase-proxy
```

Son iki komut Python ve mitmproxy gerektirir. Entegrasyon testi gerçek
mitmproxy üzerinden yalnızca yerel bir HTTP sunucusuna sentetik gzip/protobuf
gövdesi gönderir; Firebase'e veya başka bir dış adrese veri göndermez.

Monitör aynı yerel ağa bağlı bir iPhone'un HTTP/HTTPS trafiğini mitmproxy
üzerinden okuyabilir. Bir kez kurulum:

```powershell
py -m pip install --user mitmproxy
```

Monitörde **iPhone via Wi-Fi Proxy** kaynağını seçip **Connect** düğmesine
basın. iPhone'da bağlı Wi-Fi ağının **Proxy'yi Yapılandır > Elle** ekranına
monitörde gösterilen Windows IP adresini ve `7777` portunu girin. Safari ile
`http://mitm.it` adresini açıp sertifikayı kurun; ardından
**Ayarlar > Genel > Hakkında > Sertifika Güven Ayarları** bölümünde sertifikaya
tam güven verin.

Certificate pinning kullanan uygulamalar istek içeriklerini göstermeyebilir.
App Store ve temel Apple servisleri, proxy açıkken çalışmaya devam etmeleri için
TLS çözümlemesinden hariç tutulur; bu Apple istekleri zaman çizelgesinde görünmez.

Bu araç bağlı Android ve iOS cihazlardaki Firebase/GA4, Adjust, ecommerce, URL ve desteklenen gezinme olaylarını canlı olarak gösterir.

## Arkadaşının Mac'inde iPhone ile çalıştırma

Gerekenler:

- macOS ve Xcode 15 veya daha yenisi
- Node.js
- Homebrew
- USB ile bağlanmış, kilidi açık ve Mac'e güven izni verilmiş iPhone
- iOS 16 veya sonrasında telefonda **Developer Mode**

Terminal'de proje klasörüne girip bir kez şunları çalıştırmalı:

```bash
brew install libimobiledevice ideviceinstaller
chmod +x "Open Mobile Monitor.command"
```

Sonra `Open Mobile Monitor.command` dosyasına çift tıklayabilir veya Terminal'den çalıştırabilir:

```bash
./Open\ Mobile\ Monitor.command
```

Tarayıcı açılınca iOS cihazını seçip **Connect** düğmesine basmalı ve izlenecek uygulamayı iPhone'dan elle açmalı. Firebase olayları için geliştirme yapısında `-FIRDebugEnabled` ve `-FIRAnalyticsDebugEnabled` argümanlarını Xcode üzerinden etkinleştirebilir; Adjust için verbose loglamayı açabilir.

## iOS sınırlamaları

iOS, fiziksel cihazdaki sistem geneli ham dokunma koordinatlarını üçüncü taraf araçlara açmaz. Bu nedenle Android'deki tap/scroll satırları iOS'ta oluşmaz. Sayfa/gezinme olayları uygulamanın loglarına yazılıyorsa gösterilir.

Firebase olayları için uygulamanın debug edilebilir bir geliştirme yapısı olması en güvenilir seçenektir. Adjust olaylarının ayrıntılı görünmesi için iOS uygulamasında Adjust log seviyesi `verbose` olmalıdır. App Store üretim yapıları SDK loglarını gizliyorsa monitör bu olayları cihaz dışından zorla açamaz.

## Android

Android tarafı yerel kopyada varsa `platform-tools/adb.exe` dosyasını kullanır.
GitHub'dan yeni indirilen kopyada Android SDK Platform Tools ayrıca kurulmalı;
`adb` PATH'e eklenmeli veya `ADB_PATH` ortam değişkeni ayarlanmalıdır.

Windows'ta `Open Android Monitor.vbs` kullanılabilir veya her platformda şu komut çalıştırılabilir:

```bash
npm start
```

Ardından `http://localhost:5174` adresi açılır.

Yerel ADB dosyası bulunamazsa uygulama önce `ADB_PATH` ortam değişkenini, ardından sistemdeki `adb` komutunu yedek olarak dener.

## Sorun giderme

Cihaz görünmüyorsa:

```bash
idevice_id -l
ideviceinfo -u TELEFON_UDID -k DeviceName
```

İlk komut UDID döndürmüyorsa telefonu yeniden bağlayıp kilidini açın, **Trust This Computer** iznini onaylayın ve Xcode'un **Window > Devices and Simulators** ekranında cihazın hazır görünmesini bekleyin.
