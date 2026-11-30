# Home, simplified: design brief

The spec for one design pass on the Zamu design canvas. It changes Home (`/`, the Mine, Everyone and Agents
tabs) and nothing else.

## Why

Home is overwhelming with real data. One workspace shows 50 rows on Mine. "Needs your review" alone holds
27, and each group lists up to 50 rows before it says so. Every row carries ten cells: priority bars, the
project tile and name, key, status glyph, title, the criteria pill, "blocked", "blocks 1", "claude · 3 d ago"
and an avatar. Most rows repeat the same project and the same In review glyph. Reviews from 35 days ago sit
between ones from 21 hours ago, so nothing reads as urgent. The header says "Home", then a second, larger
line says "Good afternoon, <name> · Monday, November 30 · 50 things need you". The count 50 appears three
times on screen.

## Agreed scope

Picked by the product owner on 2026-11-30:

1. **Trim and cap.** Keep the groups and their order. Each group shows its first 5 rows, then a
   "Show N more" line. Only the first group with rows starts open; the others start collapsed, as one line
   each with the title, count and hint.
2. **Quieter rows.** Key, title, one pill, age. Priority bars go. The status glyph goes where the group
   already says the status (Needs review: In review; Merged with open criteria: Done). The project tile and
   name go: the key's prefix already names the project, and the project name shows on hover.
3. **Old reviews.** Needs review shows reviews from the last 7 days first. Older ones sit behind a
   collapsed "Older than a week · N" line at the end of the group.
4. **One header line.** The greeting line under the header goes. The view header keeps Home, the tabs with
   their counts, Filter, Search and New task.

Out of scope: the sidebar, the Inbox, the task view, the deadlines strip's content, "All clear", the empty
workspace and the API's group rules (which task lands in which group).

## Rules to draw

**The one pill.** A row shows at most one pill, picked in this order:

1. The group's own marker: "Merged with 2 open criteria" in Merged, the check-again chip in Check again,
   the due chip in Overdue and Due this week, the blocker in Blocked ("Waits on PAY-120").
2. Blocked (danger).
3. Overdue (danger) on rows outside Overdue.
4. Criteria progress, "3 of 4 criteria", only while some are open. "4 of 4" says nothing new, so it goes.
5. Blocks N.

Everything else (urgent, cycle, unassigned, question) appears only in the peek and the task view.

**The age.** Right-aligned, tabular, short: "21 h", "5 d", "5 w". Review rows count from the move to In
review. Mention rows keep the author before the age ("Tomás · 2 h"): who asked matters there. On
Everyone, rows name who they wait on ("Ana · 21 h"). On Agents, "Waiting on a person" rows keep the person
("for Ana · 3 h").

**The cap.** "Show 22 more" sits as a quiet line under the fifth row and opens the rest in place. Once
open, the line reads "Show fewer". The server cap stays at 50; past it, the existing "Filter by project or
label to see the rest" line stays.

**Open and collapsed groups.** The browser remembers which groups the person opened or collapsed, per
workspace and tab. Until then, the first group with rows is open. A collapsed group is one 40 px line:
▸, title, count, hint.

**Old reviews.** Inside Needs review: up to 5 recent rows, "Show N more" if there are more recent ones,
then the "Older than a week · 15" line, collapsed. Opened, it lists the old reviews oldest first, also
capped at 5. With no recent review, the old ones show without the extra line. Everyone's Needs review
follows the same rule.

**Keys.** J / K move over task rows only, as now. A "Show N more" or "Older than a week" line is a button:
Tab reaches it, and Enter or Space opens it. Moving down past the last visible row of a group does not
open the rest.

## Screens

1440 × 900 unless stated, light and dark, in the Margin kit with the M9 sidebar (Inbox under Home), the
Northwind Labs sample data and no new token.

1. **Mine, first visit.** Deadlines strip; Needs review open with 5 recent rows, "Show 3 more" and "Older
   than a week · 19"; Merged with open criteria, Check again, Mentions, Blocked, Overdue and Assigned
   collapsed.
2. **Mine, Needs review opened all the way.** The 8 recent rows, then the opened older line with its
   first 5 rows and "Show 14 more".
3. **Mine, a second group open.** Needs review collapsed by the person, Mentions and Blocked open: rows
   that keep their status glyph, the author on mention rows, the blocker in the pill.
4. **Focus and hover.** J / K focus on a row next to a hovered "Show 3 more" line, and the focus ring on
   that line after Tab.
5. **Everyone.** The same rules: Needs review open, the rest collapsed.
6. **Agents.** Agent cards, then "Waiting on a person" capped at 5.
7. **Before and after.** Today's Mine and the new Mine side by side, at 1280 × 820, with the same data.

## Hand-back

- A new page on the Zamu canvas next to M9, built from its stylesheets, sample data and sidebar, with a
  notes section: calls made, keys, open questions.
- Under `.agent/design/home-calm/`: this brief, a README, the canvas sources in `source/` and the exported
  PNGs in `screens/`.
