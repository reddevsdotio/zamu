# Home, simplified: design

One design pass on Home, built from [brief.md](brief.md). Approved on 2026-11-30.

- **Canvas page:** https://claude.ai/artifact/Qf4nELj16FMAKRzSWei9z5#page-home-Home---Simplified
- **Sources:** `source/home/`: the canvas page, the `HomeC` screen component (every state), the `SideH`
  sidebar, a harness (`#<theme>-<state>`) and `home.css`. They load the Margin stylesheets and sample data
  from `r2/`, `m6/` and `m9/` on the canvas.
- **Screens:** `screens/`: 18 PNGs, every frame in section order, light then dark, named
  `<n>-<section>-<theme>-<state>.png`.

No token was added: `home.css` uses the M5 tokens only.

## Sections

| # | Section | `HomeC` state |
|---|---|---|
| 1 | Mine, first visit | `first` |
| 2 | Needs review opened all the way | `reviewall` |
| 3 | Other groups open (Mentions, Blocked) | `second` |
| 4 | Focus and hover | `focus`, `tabfocus` |
| 5 | Everyone | `everyone` |
| 6 | Agents | `agents` |
| 7 | Before and after at 1280 × 820 | `before`, `after` |

## Calls made in the design

- **Five rows, then "Show N more".** The line opens the rest of the group in place and then reads "Show
  fewer". The server still sends up to 50 per group.
- **Only the first group with rows starts open.** The browser remembers what the person opens or collapses,
  per workspace and tab.
- **One pill per row:** the group's own marker, then Blocked, Overdue, open criteria ("4 of 4" goes),
  Blocks N.
- **No project tile or name and no priority bars on the row.** The key's prefix names the project, and the
  name shows on hover. The status glyph shows only in groups that mix statuses.
- **The age is the last column.** Mentions keep the author, Everyone names who a row waits on, and Agents
  names the person.
- **Older than a week** closes Needs review on Mine and Everyone, oldest first, five at a time.
- **The greeting line goes**, with the date and "39 things need you".

## Answers at approval

- The sidebar's Home count keeps reviews older than a week.
- Groups show five rows.
