# Grok Usage Indicator for Ubuntu (GNOME)

Адаптация идеи [Inferro](https://github.com/serebracode/Infer-digitum-tuum-huc) под Ubuntu/GNOME.

Показывает процент недельного использования SuperGrok / Grok прямо в верхней панели.

## Возможности
- Процент в топ-панели (цвет меняется при высоком использовании)
- Автообновление каждые 3 минуты
- Настройки прямо из меню виджета (ввод токена один раз)
- Авточтение `~/.grok/auth.json`, если он есть
- Клик → меню с деталями и кнопкой открытия dashboard

## Установка

1. Скопируй папку `grok-panel-indicator` в:
   ```bash
   mkdir -p ~/.local/share/gnome-shell/extensions
   cp -r grok-panel-indicator ~/.local/share/gnome-shell/extensions/grok-usage-indicator@oldoldi
   ```

2. Скомпилируй схему:
   ```bash
   glib-compile-schemas ~/.local/share/gnome-shell/extensions/grok-usage-indicator@oldoldi/schemas/
   ```

3. Перезапусти GNOME Shell:
   - X11: `Alt+F2`, введи `r`, Enter
   - Wayland: выйди из сессии и зайди снова

4. Включи расширение:
   ```bash
   gnome-extensions enable grok-usage-indicator@oldoldi
   ```
   или через приложение Extensions / Tweaks.

## Первый запуск

1. Кликни на индикатор в панели.
2. Выбери **Set Token / Settings…**
3. Вставь токен (поле `key` из `~/.grok/auth.json`).

### Как получить токен (один раз)
```bash
# Если установлен grok CLI
cat ~/.grok/auth.json
# Скопируй значение "key" из любого объекта
```

Или оставь поле пустым — если есть `~/.grok/auth.json`, расширение попробует прочитать его само.

После сохранения процент обновляется автоматически. При изменении использования в аккаунте виджет покажет новое значение при следующем обновлении (максимум через 3 минуты, или вручную через меню).

## Примечание
Это упрощённая версия под GNOME, сфокусированная на Grok (основной запрос). Полный Inferro поддерживает много провайдеров (Claude, Codex, Copilot и т.д.) — при желании можно расширить.
