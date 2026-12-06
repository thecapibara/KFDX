# RDX. — Десктопний кінотеатр для HDRezka (Smart TV UX)

<p align="center">
  <a href="https://github.com/thecapibara/RDX/releases/latest">
    <img src="https://img.shields.io/github/v/release/thecapibara/RDX?style=flat-square&color=e11d48&label=Release" alt="Latest Release" />
  </a>
  <a href="https://github.com/thecapibara/RDX/actions/workflows/ci.yml">
    <img src="https://img.shields.io/github/actions/workflow/status/thecapibara/RDX/ci.yml?style=flat-square&label=CI" alt="CI Status" />
  </a>
  <img src="https://img.shields.io/badge/Platform-Linux%20%7C%20Windows%20%7C%20macOS-18181b?style=flat-square" alt="Platforms" />
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/License-GPL--3.0-10b981?style=flat-square" alt="GPL-3.0 License" />
  </a>
</p>

<p align="center">
  <b><a href="README.md">🇬🇧 English</a></b> &nbsp;|&nbsp; <b>🇺🇦 Українська</b>
</p>

<p align="center">
  <img src="assets/banner.jpg" width="100%" alt="RDX Hero Banner" />
</p>

<p align="center">
  <b>Нативний кросплатформний десктоп-клієнт для HDRezka та дзеркал у стилі Android TV / Apple TV з ергономікою Spotify Desktop.</b><br/>
  Побудовано на <b>Rust (Tauri v2)</b>, <b>React 19</b>, <b>TypeScript</b> та <b>Tailwind CSS</b>.
</p>

---

## ⬇️ Завантаження та встановлення

Готові збірки для **Linux**, **Windows** та **macOS** доступні у розділі **[GitHub Releases](https://github.com/thecapibara/RDX/releases/latest)** (із вбудованим автооновленням OTA).

- **Linux**: завантаж `.AppImage` (зроби виконуваним: `chmod +x RDX_*.AppImage && ./RDX_*.AppImage`), `.deb` (Ubuntu/Debian/Mint) або `.rpm` (Fedora).
- **Windows**: завантаж інсталятор `.exe` / `.msi`. Якщо з'явиться попередження Windows SmartScreen (білд без платного сертифіката), натисни **«Докладніше» → «Виконати в будь-якому разі»**.
- **macOS**: завантаж `.dmg` і перетягни `RDX.app` у `Applications`. Якщо Gatekeeper блокує запуск непідписаної збірки, виконай у терміналі: `xattr -cr /Applications/RDX.app`.

---

## ✨ Основні можливості

- **Інтерфейс Smart TV / Кінотеатр**: темна OLED/Obsidian тема з акцентними палітрами, 2:3 сітка постерів, TMDB Hero-банер, вибір українських озвучок (`🇺🇦`), сезони/серії, закладки та офлайн-завантаження.
- **Кастомний плеєр + RDX Labs**:
  - Буферизований HLS-потік (`hls.js`) через локальний Rust-проксі + плавне перемотування без скидання на `0:00`.
  - **RDX Labs**: покращення чіткості (Deband 2.0, CAS, Cinema Pro 2.0), Frame Boost (`Smooth` / `Flow 60`), Smart Upscaler (`Кіно` / `Anime4K`), OLED HDR, Smart Vibrance (Skin-Guard), Cinema Ambilight, Еко-режим ноутбука, Чіткі діалоги 2.0 та Аудіо-еквалайзер (5 пресетів).
  - **3 режими вікна**: Повноекранний OSD, Вбудований мініплеєр та Плаваючий системний PiP (Always-on-Top, із підтримкою Wayland / Niri).
  - **Wi-Fi Пульт з телефону** (QR-код у Налаштуваннях), **Discord Rich Presence** та **MPRIS**.
- **Локальний прогрес перегляду (SQLite)**: автозбереження позиції, озвучки та серії у `rdx_data.db` для миттєвого «Продовжити перегляд».
- **Менеджер дзеркал та Anti-Bot**: авто-пінг дзеркал, проксі HTTP/SOCKS5, вбудований Anubis PoW-солвер і Captcha Bridge.

---

## ⌨️ Гарячі клавіші плеєра

| Клавіша | Дія |
| :--- | :--- |
| `Space` / `K` / Клік | Пауза / Відтворення |
| Подвійний клік / `F` | Повноекранний режим |
| `←` / `→` | Перемотка **±5 сек** |
| `Shift + ←` / `Shift + →` | Перемотка **±30 сек** |
| `↑` / `↓` | Гучність **±5%** |
| `M` | Вимкнути / Увімкнути звук |
| `L` | Цикл **A–B** (повтор фрагмента) |
| `S` | Знімок кадру (`.png`) |
| `I` | Статистика потоку та діагностика |
| `ПКМ` | Контекстне меню плеєра |

---

## 🛠 Збірка з вихідного коду та верифікація

Потрібні **Rust (`1.77+`)**, **Node.js (`20+`)** та системний WebView (`webkit2gtk-4.1` + `gstreamer1` на Linux).

```bash
npm install
npm run tauri dev    # режим розробки
npm run tauri build  # продакшн-білд (.AppImage, .deb, .rpm, .exe, .dmg)
```

Перевірка перед комітом:
```bash
npx tsc --noEmit && npm run build
cd src-tauri && cargo check && cargo test --lib
```

---

## ⚠️ Відмова від відповідальності (Disclaimer)
**RDX** — це неофіційний open-source клієнт для **HDRezka** із відкритим кодом (ліцензія [GPL-3.0](LICENSE)), створений виключно для особистого та освітнього використання. Застосунок **не** зберігає і не розповсюджує медіафайли на власних серверах — усі метадані та потоки завантажуються напряму з публічних дзеркал, обраних користувачем.
