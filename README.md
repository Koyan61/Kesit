# Kesit

A small, fast video editor for cutting trailers and project videos. Version 0.1.0.

*Türkçe açıklama aşağıda.*

![Kesit with the dark theme](docs/screenshot-dark.png)

## What it does

- Imports video, audio and still images. Files the built-in decoder cannot read (ProRes, AVI, numbered PNG or EXR sequences and others) are converted once through FFmpeg and cached.
- Multi-track timeline with linked video and audio, overwrite placement, snapping, and four tools: Select, Razor, Ripple and Slip.
- Real-time preview with audio, frame stepping and J/K/L shuttle.
- Per-clip scale, position, opacity and volume.
- Export to MP4 (H.264 or H.265, AAC) using the graphics card's encoder, with presets for YouTube 4K, YouTube 1080p and Steam trailers.
- Undo and redo, project files (`.kesit`), autosave and crash recovery.
- Dark and light themes, English and Turkish, and every keyboard shortcut can be changed.

## Requirements

- Windows 10 or 11 with the WebView2 runtime (part of Windows 11).
- [FFmpeg](https://ffmpeg.org) on the `PATH`, for formats that need conversion. Editing MP4, MOV (H.264/H.265), WebM, WAV, MP3 and images works without it.

## Default shortcuts

| Action | Key | Action | Key |
|---|---|---|---|
| Play / pause | Space | Select tool | V |
| Shuttle reverse / stop / forward | J / K / L | Razor tool | C |
| Previous / next frame | ← / → | Ripple tool | B |
| Previous / next edit | ↑ / ↓ | Slip tool | Y |
| Mark in / out | I / O | Snap | S |
| Split at playhead | Ctrl+K | Zoom in / out / fit | = / - / \ |
| Ripple trim start / end to playhead | Q / W | Add selected media to timeline | . |
| Delete / ripple delete | Del / Shift+Del | Import / export | Ctrl+I / Ctrl+M |

Shortcuts follow the physical key position, so they are the same on a Turkish Q keyboard. Change them in Settings.

Mouse: drag a clip to move it, drag its edge to trim (hold Ctrl for a ripple trim), hold Alt to work on one half of a linked pair, Shift+click to add to the selection, wheel to scroll, Ctrl+wheel to zoom.

## Build from source

Needs Node.js 20 or newer, Rust (stable, MSVC) and the Visual Studio C++ build tools.

```
npm install
npm run tauri dev      # run with live reload
npm run tauri build    # installer in src-tauri/target/release/bundle
```

`npm run dev` alone serves the interface in a browser at `http://localhost:1420`; file dialogs and FFmpeg conversion only work in the desktop app.

The version number lives in `src-tauri/Cargo.toml`. The app and the installer read it from there.

## Credits

Made by BAKKAL. Third-party software is listed in [THIRD-PARTY.md](THIRD-PARTY.md).

## License

Kesit is free to use, at home, at school and at work. The source code is available under the
[PolyForm Shield License 1.0.0](LICENSE): read it, change it and share it for any purpose except offering a competing product.

---

# Kesit (Türkçe)

Fragman ve proje videoları kesmek için küçük ve hızlı bir video düzenleyici. Sürüm 0.1.0.

![Açık tema ve Türkçe arayüz](docs/screenshot-light-tr.png)

## Neler yapar

- Video, ses ve görüntü dosyalarını içe aktarır. Yerleşik çözücünün okuyamadığı dosyalar (ProRes, AVI, numaralı PNG veya EXR dizileri ve diğerleri) FFmpeg ile bir kez dönüştürülür ve önbelleğe alınır.
- Bağlı video ve ses klipleri, üzerine yazarak yerleştirme, yakalama ve dört araç içeren çok izli zaman çizelgesi: Seçim, Jilet, Kaydırarak kırp ve İçeriği kaydır.
- Sesli gerçek zamanlı önizleme, kare kare ilerleme ve J/K/L ile sarma.
- Her klip için ölçek, konum, opaklık ve ses düzeyi.
- Ekran kartının kodlayıcısıyla MP4 (H.264 veya H.265, AAC) dışa aktarma; YouTube 4K, YouTube 1080p ve Steam fragmanı için hazır ayarlar.
- Geri al ve yinele, proje dosyaları (`.kesit`), otomatik kayıt ve çökme sonrası kurtarma.
- Koyu ve açık tema, İngilizce ve Türkçe; tüm klavye kısayolları değiştirilebilir.

## Gereksinimler

- WebView2 çalışma zamanı kurulu Windows 10 veya 11 (Windows 11'de hazır gelir).
- Dönüştürme gerektiren biçimler için `PATH` üzerinde [FFmpeg](https://ffmpeg.org). MP4, MOV (H.264/H.265), WebM, WAV, MP3 ve görüntüler FFmpeg olmadan da düzenlenir.

## Varsayılan kısayollar

Kısayollar yukarıdaki tabloyla aynıdır ve tuşun klavyedeki yerine göre çalışır; Türkçe Q klavyede de değişmez. Ayarlar bölümünden değiştirilebilir.

Fare: klibi taşımak için sürükleyin, kırpmak için kenarından sürükleyin (boşluğu kapatarak kırpmak için Ctrl basılı tutun), bağlı çiftin tek yarısıyla çalışmak için Alt basılı tutun, seçime eklemek için Shift+tık, kaydırmak için tekerlek, yakınlaştırmak için Ctrl+tekerlek.

## Kaynaktan derleme

Node.js 20 veya üstü, Rust (stable, MSVC) ve Visual Studio C++ derleme araçları gerekir.

```
npm install
npm run tauri dev      # canlı yenilemeyle çalıştırır
npm run tauri build    # kurulum dosyası: src-tauri/target/release/bundle
```

Sürüm numarası `src-tauri/Cargo.toml` dosyasındadır; uygulama ve kurulum dosyası oradan okur.

## Emeği geçenler

Yapan: BAKKAL. Kullanılan üçüncü taraf yazılımlar [THIRD-PARTY.md](THIRD-PARTY.md) dosyasında listelenir.

## Lisans

Kesit'i evde, okulda ve işte ücretsiz kullanabilirsiniz. Kaynak kodu
[PolyForm Shield License 1.0.0](LICENSE) ile sunulur: rakip bir ürün sunmak dışında her amaçla okuyabilir, değiştirebilir ve paylaşabilirsiniz.
