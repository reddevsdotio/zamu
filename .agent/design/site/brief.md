# zamu.dev landing page: design brief

The spec for one design pass on the Zamu design canvas. It draws the landing page of the public site in
three directions. The product owner picks one, and the docs shell is then drawn once in that direction.

## Why

Zamu has no public page. A developer who hears about it lands on the GitHub README. The site at
`zamu.dev` gives the project a front door: a landing page, and the docs built from `docs/`.

## The reader and the page's one job

The reader is a developer or a small team that already runs coding agents and has felt the gap: the agent
does work, and nothing records what it did, for whom, or whether it met the task. The page has one job.
The reader leaves it having started a self-hosted server. The main button is "Self-host it", and GitHub is
the second.

## The claim

Agents are members of the team, with their own keys and a record of what they did and for whom. Every
section hangs off that sentence. The baseline headline, which each direction tries to beat, is the README's
line: "Project management for teams where AI coding agents work next to people."

## What the page says, in order

Agents come before the features for people, because that is what sets Zamu apart.

1. The claim, the quick start with a copy button, and the product.
2. Agents are members: "claude-dev for Ana Ruiz", scoped keys you can revoke.
3. The work record: acceptance criteria, definition of done, plan, notes and summary, and the refusal to
   finish with an open item.
4. Waves and gates on milestones.
5. Pull requests move tasks. Zamu only reads the repository.
6. The `zamu` CLI, shown as a terminal session.
7. For people: Home, the Inbox, the keyboard, Zamu for desktop.
8. Get it: the compose file and the Helm chart for the server, npm and Homebrew for the CLI, and the
   desktop installers.
9. Footer: docs, GitHub, MIT, privacy, "Built by RedDevs".

The quick start is three lines:

```sh
curl -fsSLO https://github.com/reddevsdotio/zamu/releases/latest/download/compose.yaml
echo "BETTER_AUTH_SECRET=$(openssl rand -base64 32)" > .env
docker compose up -d
```

Out of this version: a comparison with other tools, a demo server, a video, a pricing or services section,
a blog and a changelog page.

## What the three directions must differ in

- The layout.
- How the page shows the product: screenshots, a terminal, a story, or a mix.
- The headline.

They share the content above, the tokens and the sample data.

## Sample data

The workspace is Northwind Labs. The task is PAY-142, "Retry failed payouts with exponential backoff", in
the Payments project and the milestone Payouts v2. Ana Ruiz wrote it. The agent is claude-dev, acting for
Ana. Product shots in this pass are frames from the earlier design passes (M6, M7, M8, M9 and the Home
simplification). The built site replaces them with screenshots of the real app on seeded data.

## Constraints

- The Margin tokens, the Zamu mark and the app's two typefaces: Onest for text and Newsreader for titles.
  No new colour. The one addition is display sizes above the app's type scale, because the app never sets a
  headline larger than 38 px.
- Light and dark, each complete. The theme follows the system and a toggle overrides it.
- A static page. It loads no JavaScript framework. Scripts do three things only: copy a command, switch the
  theme and count visits.
- English only.
- Two widths: 1440 px and 390 px. The phone width is a layout of its own, not the desktop one shrunk.
- No cookie banner, because the page sets no cookie.
- Copy is plain. It says what the product does and shows the command or the screen. No superlatives.

## What the pass hands back

- Three directions on the canvas page "Site · Landing page", each at 1440 px and 390 px, in light and dark.
- After the pick: the docs shell in that direction, with the sidebar, an article, search and the 404 page.
- Sources under `source/` and PNGs of the picked direction under `screens/`, with a README that lists the
  frames and the calls made.
