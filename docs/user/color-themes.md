# Color themes

A color theme sets the colors of the workspace, sidebar, accents, and text selection. The appearance (System, Light, or Dark) and the color theme are two different settings.

## Themes

- **Solus** — the default. A warm terracotta accent.
- **Apricot × Teal** — [Dev Patel’s palette](https://x.com/DevDsgn/status/2135462117058994455) pairs an apricot sidebar with deep teal accents in light mode. Dark mode reverses the pairing.
- **Indigo × Orange** — [Alex Cristache’s palette](https://x.com/alexcristache/status/2135409464731914521) pairs burnt orange and Natural Indigo on pale blue in light mode, with Blaze Orange accents on deep indigo in dark mode.
- **Kyoto** — a burnt-orange accent, dusk blue for information, slate for idle and working states, and peach for selection and find matches. The dusk sky in the sidebar and on the send button uses the Kyoto evening gradient.
- **Altitude** — ten themes based on [Yasir’s sky gradients](https://x.com/yasirahmadnoori/status/2128046718034084282). Choose Sunrise, Cloud Line, Cruising, Stratosphere, Kármán Line, Low Orbit, Pleiades, Orion Nebula, Andromeda, or Edge of Light. On desktop and web, turn on the sidebar sky to see the gradient in the sidebar and on the send button.
- **Textured** — twenty palettes from [Damir’s textured gradients](https://x.com/heydamir/status/2127852614994075657), from Indigo Hour to Red Horizon. Each pairs five colors with a pattern. Turn on the sidebar sky on desktop or web to see the pattern in the header and on the send button.

Status colors (danger, success, warning) are the same in all themes, so a state always has the same color.

## Choose a theme

### Desktop and web

Open **Settings → Appearance → Color theme**. Select **Show more** to see all themes. **Show less** keeps your light and dark choices visible. Each theme card has two circles: the left circle is light mode and the right circle is dark mode.

- Select the theme card outside the two circles to apply it to both modes without changing your appearance setting.
- Select a circle to apply the theme to that mode and switch to it immediately. If you were following the system and chose the opposite mode, select **System** again to resume automatic switching. Both palettes stay saved.

The previews in **Theme** above show the colors of the themes that you chose.

The choice is a personal setting. When you are signed in, it syncs to your other desktop and web clients. An agent can read and change it with `solus_theme_read` and `solus_theme_update` (`colorTheme`). Custom theme CSS applies on top of the color theme.

### Mobile

Open **Settings → Appearance**. Under **Color scheme**, leave **System** selected to follow your phone or tablet, or choose **Light** or **Dark**. Under **Themes**, choose a palette for light mode, dark mode, or both. Both settings stay on this device. Connecting to a host leaves them unchanged.
