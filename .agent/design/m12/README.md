# M12 design: the Projects page in workspace settings

One design pass for one new screen, in the Margin direction from M5, built from [brief.md](brief.md). The
canvas shows three directions. The product owner picked direction C, "Ladder with a Home preview", on
2027-01-01.

- **Canvas page:** https://claude.ai/artifact/Qf4nELj16FMAKRzSWei9z5#page-m12-M12---Project-ranking
- **Screens:** `screens/`: 12 PNGs of direction C at 1440 × 900, named `<n>-ranking-<theme>-<state>.png`. Each
  state comes in light, then in dark.
- **Sources:** `source/m12/`: `RankC` is the picked screen. `RankA` and `RankB` are the two directions that
  were not picked, kept because the canvas page shows them. `SideR` is the sidebar, and `m12.css` holds the
  classes of all three.

No token was added: `m12.css` uses the M5 tokens only.

## Frames

| # | State | What it shows |
|---|---|---|
| 01–02 | `owner` | Two High projects, a Normal level with ranked and unranked projects, two Low projects, and the preview |
| 03–04 | `drag` | The Normal line on its way down past Atlas and CLI. Both rows and their tasks in the preview are marked |
| 05–06 | `fresh` | Right after the upgrade: every project Normal and unranked, High and Low empty |
| 07–08 | `member` | Read-only for a member who is not an owner or admin: no handles, one line that names who sets the order |
| 09–10 | `keys` | The Low line lifted with the keyboard, with the keys in a bar under the list |
| 11–12 | `notasks` | A person with no open task of their own: the preview says so in one sentence |

## How the page works

- **One list.** Every project of the workspace is a row. The list runs from the most important project to the
  least important one.
- **Two lines.** "Normal starts here" and "Low starts here" are rows of the same list. The projects above the
  Normal line are High, those between the lines are Normal, and those under the Low line are Low.
- **Dragging a project** changes its position, and its level when it crosses a line.
- **Dragging a line** changes the level of every project it passes. The Normal line always stays above the Low
  line. A level may be empty, and then it shows one sentence that says how to fill it.
- **Ranked and unranked.** A ranked project shows its number, counted down the whole list. Unranked projects
  show a dot and sit under a dashed line at the end of their level, by name. They tie with each other.
- **The first drop in a level** ranks every project of that level as shown.
- **Saving.** A drop saves at once. The page has no Save button and shows no toast. To undo, drag the project
  or the line back.
- **The preview.** "On Home · Assigned to you" lists the first eight of the viewer's own open tasks in the order
  Home gives them. Each row shows the task key, the priority glyph, the title and the level of its project.
  While a project or a line moves, the preview shows the order the drop would give and marks the rows that
  changed place. The sentence under the rows names what moved.
- **Members** who are not an owner or admin see the same list and their own preview. They get no handles.

## Calls made in the design

- **Open tasks on each row.** The owner sees how much work a move brings forward.
- **The sidebar keeps its order by name.** The page does not reorder it.
- **Nothing to preview.** A person without an open task of their own gets a sentence in place of the rows. It
  says that the order still applies to everyone's Home and to the task list agents read.
- **Narrow window.** Under 1100 px the preview moves below the list.
- **No Undo toast.** The product owner decided this on 2027-01-01.

## Keys

The list uses the drag and drop of React Aria Components, so the keyboard needs no model of its own.

| Key | Action |
|---|---|
| Tab | Reach the handle of a project or a line |
| Enter | Lift the project or the line, then drop it |
| ↑ ↓ | Choose the place while moving |
| Esc | Cancel the move |

While something is lifted, a bar under the list names the move and the keys.

## Opening the sources locally

The pages load the M5 stylesheets and the M9 one by relative path, so serve a folder that holds all of them:

```sh
mkdir -p /tmp/zamu-canvas && cd /tmp/zamu-canvas
cp -r <repo>/.agent/design/m5/round2/source/. . && cp -r <repo>/.agent/design/m9/source/m9 . && cp -r <repo>/.agent/design/m12/source/m12 .
python3 -m http.server 8000
# the page:  http://localhost:8000/m12/M12%20%C2%B7%20Project%20ranking.dc.html
# one frame: http://localhost:8000/m12/_Harness.dc.html#c-dark-drag   (#<a|b|c>-<theme>-<state>)
```

The runtime loads React from a CDN, so a headless screenshot needs a wait of about 15 seconds.
