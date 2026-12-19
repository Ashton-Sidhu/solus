# Color themes

A color theme sets the palette of Solus: the accent, the information color, the color of idle states, and the text selection. The appearance (System, Light, or Dark) and the color theme are two different settings.

## Themes

- **Solus** — the default. A warm terracotta accent.
- **Kyoto** — a burnt-orange accent, dusk blue for information, slate for idle and working states, and peach for selection and find matches. The dusk sky in the sidebar and on the send button uses the Kyoto evening gradient.

Status colors (danger, success, warning) are the same in all themes, so a state always has the same color.

## Choose a theme

### Desktop and web

Open **Settings → Appearance → Color theme**. Each theme card has two circles: the left circle is light mode and the right circle is dark mode.

- Select the card to use the theme in light mode and dark mode.
- Select one circle to use the theme in that mode only. For example, use Solus in light mode and Kyoto in dark mode.

The line under the theme name shows the modes that use it. The previews in **Theme** above show the colors of the themes that you chose.

The choice is a personal setting. When you are signed in, it syncs to your other desktop and web clients. An agent can read and change it with `solus_theme_read` and `solus_theme_update` (`colorTheme`). Custom theme CSS applies on top of the color theme.

### Mobile

Open **Settings → Appearance → Themes** and select Kyoto, for light mode, dark mode, or both. On mobile the theme is a setting of the device. It does not sync with the desktop and web choice.
