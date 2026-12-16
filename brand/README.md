# Relay identity

[Concept sheet](concepts.svg) · [Primary mark](relay.svg) · [Small mark](relay-small.svg)

**Routed R** combines an angular monogram with a mint leg that suggests an outgoing connection. The aperture echoes a terminal prompt and stays open at small sizes. **Prompt pair** was more immediately recognizable as a terminal but gave Relay a less distinctive silhouette. **Switchpoint** communicated routing most directly, but its crossing lines lost definition at 16 pixels.

The mark uses periwinkle `#C6CEFF` and mint `#67E5CD` on midnight `#141B2D`, with a slate edge `#424E70` for separation on dark backgrounds. The small drawing opens up the aperture and gives the badge a stronger edge. Use it at 24 pixels and below. The title bar pairs it with Relay’s existing interface typography.

Run `npm.cmd run build` to generate the distribution assets in `dist/brand`. The SVGs are the source artwork. The build renders transparent PNGs at 16, 20, 24, 32, 40, 48, 64, 96, 128, 256, and 512 pixels. The Windows ICO contains the 16–256 pixel frames. Electron and Electron Builder use that same ICO for the window, executable, installer, and uninstaller. Windows derives the default desktop shortcut icon from the installed executable. The in-app title bar uses the small SVG and the document favicon uses the ICO.
