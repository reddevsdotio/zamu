# zamu.dev design: the landing page and the docs shell

One design pass for the public site, built from [brief.md](brief.md). The canvas shows three directions for
the landing page. Francis picked C, Install first, on 1 January 2027. The docs shell is drawn in the same
direction.

- **Canvas page:** https://claude.ai/artifact/Qf4nELj16FMAKRzSWei9z5#page-site-Site---Landing-page
- **Sources:** `source/site/`. `LandC` is the picked landing page. `DocsShell` is the docs shell, with a
  `view` of `page`, `search`, `menu` or `notfound`. `SiteNav` and `SiteTail` (Get it and the footer) are
  shared. `LandA` and `LandB` are the two directions that were not picked. `site.css` holds the classes of
  all of them, and `img/` the product shots.
- **Screens:** `screens/` has 14 PNGs of the picked direction, at 1440 px and at 390 px (the phone ones at
  twice the size), in light and dark.

No colour was added: `site.css` uses the M5 tokens. It adds display sizes above 38 px, which the app never
needs.

## What was decided

- Direction C. The headline is the README's sentence: "Project management for teams where AI coding agents
  work next to people."
- The page names the current version next to the quick start. The build reads it from the newest release.
- A and B are not built. Their sources stay here as a record.

## The three directions

| | Headline | How it shows the product |
|---|---|---|
| A · The shift | People and agents, taking turns on the same work. | One task, PAY-142, in six turns on one day |
| B · Two sides | Agents get a CLI. You get the record. | Each part twice: the agent's terminal and the person's screen |
| C · Install first (picked) | Project management for teams where AI coding agents work next to people. | The three commands in the hero, one large screenshot, six cards |

## Screens

| File | What it shows |
|---|---|
| `01` to `04`, `landing-*` | The landing page: desktop and phone, light and dark |
| `05` to `08`, `docs-page-*` | A docs page, Self-hosting: the sidebar, the article and "On this page" |
| `09` to `11`, `docs-search-*` | Search: a dialog on a desktop, the whole screen on a phone |
| `12-docs-menu-dark-phone` | The sidebar, which a phone shows in place of the article |
| `13`, `14`, `docs-notfound-*` | The 404 page |

## Calls made on the landing page

- The quick start is shown with a line continuation, so the long address stays on one line at 1440 px. The
  Copy button copies all three commands.
- The navigation has Docs, For agents, Self-hosting and GitHub, the theme toggle, and "Self-host it", which
  scrolls to Get it.
- Get it has three cards, one per reader: the server, the CLI and the desktop app.
- The product shots are frames from the M6, M7, M8, M9 and Home passes. The built site replaces them with
  screenshots of the app on seeded data.

## Calls made in the docs shell

- The bar is the landing page's bar, with "Docs" beside the name and a search field in place of the links.
- The sidebar has six groups: Start, Agents, Repository, Desktop and keyboard, Reference and Contributing.
  They hold the eleven pages of `docs/` and the contributing guide.
- The article column is 720 px wide. "On this page" sits to its right, and on a phone it is a bar under the
  top bar.
- Each page ends with two links: "Edit this page on GitHub" and "Read it as Markdown".
- Search is the static search that ships with Starlight. It opens with the slash key, and the field in the
  bar opens it too. Results are grouped by page.
- A table on a phone drops its header and stacks each row. A long command on a phone stays on one line and
  scrolls sideways inside its card.
- There is one kind of note: the accent tint with a bar on its left.

## Opening the sources locally

The pages load the M5 stylesheet and the M9 one by relative path, so serve a folder that holds all of them:

```sh
mkdir -p /tmp/zamu-canvas && cd /tmp/zamu-canvas
cp -r <repo>/.agent/design/m5/round2/source/. . && cp -r <repo>/.agent/design/m9/source/m9 . && cp -r <repo>/.agent/design/site/source/site .
python3 -m http.server 8000
# the page:  http://localhost:8000/site/Site%20%C2%B7%20Landing%20page.dc.html
# one frame: http://localhost:8000/site/_Harness.dc.html#c-dark-phone   (#<a|b|c>-<light|dark>-<desk|phone>)
# the docs:  http://localhost:8000/site/_Harness.dc.html#d-light-desk-search   (#d-<light|dark>-<desk|phone>-<page|search|menu|notfound>)
```

The runtime loads React from a CDN, so a headless screenshot needs a wait of a few seconds.
