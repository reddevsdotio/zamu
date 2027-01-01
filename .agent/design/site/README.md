# zamu.dev design: the landing page

One design pass for the landing page of the public site, built from [brief.md](brief.md). The canvas shows
three directions. Nothing is picked yet.

- **Canvas page:** https://claude.ai/artifact/Qf4nELj16FMAKRzSWei9z5#page-site-Site---Landing-page
- **Sources:** `source/site/`. `LandA`, `LandB` and `LandC` are the three directions. `SiteNav` and `SiteTail`
  (Get it and the footer) are shared. `site.css` holds the classes of all three, and `img/` the product shots.
- **Screens:** the PNGs of the picked direction go in `screens/` after the pick.

No colour was added: `site.css` uses the M5 tokens. It adds display sizes above 38 px, which the app never
needs.

## The three directions

| | Headline | How it shows the product |
|---|---|---|
| A · The shift | People and agents, taking turns on the same work. | One task, PAY-142, in six turns on one day |
| B · Two sides | Agents get a CLI. You get the record. | Each part twice: the agent's terminal and the person's screen |
| C · Install first | Project management for teams where AI coding agents work next to people. | The three commands in the hero, one large screenshot, six cards |

Each is drawn at 1440 px and 390 px, in light and dark.

## Calls made in all three

- The quick start is shown with a line continuation, so the long address stays on one line at 1440 px. The
  Copy button copies all three commands.
- The navigation has Docs, For agents, Self-hosting and GitHub, the theme toggle, and "Self-host it", which
  scrolls to Get it.
- Get it has three cards, one per reader: the server, the CLI and the desktop app.
- A and B draw the waves of a milestone in markup. A screenshot of a whole milestone is unreadable at half
  size.
- The refusals in the terminals use the CLI's real wording. Other terminal output is written by hand, and the
  built page pastes real output.
- The product shots are frames from the M6, M7, M8, M9 and Home passes. The built site replaces them with
  screenshots of the app on seeded data.

## Opening the sources locally

The pages load the M5 stylesheet and the M9 one by relative path, so serve a folder that holds all of them:

```sh
mkdir -p /tmp/zamu-canvas && cd /tmp/zamu-canvas
cp -r <repo>/.agent/design/m5/round2/source/. . && cp -r <repo>/.agent/design/m9/source/m9 . && cp -r <repo>/.agent/design/site/source/site .
python3 -m http.server 8000
# the page:  http://localhost:8000/site/Site%20%C2%B7%20Landing%20page.dc.html
# one frame: http://localhost:8000/site/_Harness.dc.html#b-dark-phone   (#<a|b|c>-<light|dark>-<desk|phone>)
```

The runtime loads React from a CDN, so a headless screenshot needs a wait of a few seconds.
