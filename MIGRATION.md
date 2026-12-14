# План переноса

## Граница модулей

| Компонент | Сейчас | Rust-версия |
|---|---|---|
| Окно приложения | Electron | Tauri 2 + WebView2 |
| Навигация и сцены | Vue-бандл | HTML/CSS/JS UI через Tauri |
| HID-поиск | WebHID и JS worker | `hidapi` в `commands.rs` |
| RGB-кадры | JS-массивы | `Rgb`, `EffectFrame`, `Effect` |
| Масштабирование матрицы | В renderer worker | `sample_to_device` |
| Медиаданные | IndexedDB | UI-first, далее Rust storage |
| Профили | JS-файлы Feifan | Rust `DeviceProfile` registry |
| Синхронизация RGB | раздельный вызов worker | общая временная отметка, несколько playback handles и абсолютный frame clock |

## Дизайн

Новая компоновка использует постоянную панель устройств, сцену предпросмотра и инспектор. В ней предусмотрены состояния preview, connected, saved, media source и custom scene. Она сохраняет плотность управления приложением для периферии, но не копирует чужой интерфейс.
