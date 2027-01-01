# Project ranking: design brief

The spec for one design pass on the Zamu design canvas. It draws one new screen, the Projects page in
workspace settings, in three directions. The product owner picks one.

## Why

A workspace holds projects of unequal weight: products the team earns money with next to side projects.
From 0.18.0 every project has a priority level (High, Normal or Low), and Home and the cross-project task
list sort by it. The level alone can be set in a project's own settings. What is missing is one place that
shows every project at once, lets an owner move a project to another level, and lets them rank the projects
inside a level.

## What the screen does

- It lists every project of the workspace in three sections: High, Normal and Low.
- An owner or admin drags a project into another section to change its level, and up or down inside a
  section to change its position. A drop saves at once. There is no Save button.
- Every other member sees the same list and can't move anything.
- The keyboard moves a project the same way a pointer does.

## Rules the screen has to make clear

1. Urgent tasks come first and High tasks second, from any project. A security task marked High in a Low
   project still rises.
2. Every other task sorts by its project's level, then by its own priority, then by the project's position
   inside the level.
3. A project without a position is unranked. Unranked projects come after the ranked ones of their level
   and tie with each other, so their tasks sort by task priority alone.
4. After an upgrade every project is Normal and unranked. A new project starts the same way.
5. The first drop in a section saves the order of that whole section, as shown.
6. A level set elsewhere (project settings, the CLI) puts the project at the end of its new section,
   unranked.

## States to draw

| State | What it shows |
| --- | --- |
| `owner` | The usual case: two High projects, a Normal section with ranked and unranked projects, two Low ones |
| `drag` | A project lifted with the pointer on its way into another section, with the place it will land |
| `fresh` | Right after the upgrade: all projects Normal and unranked, High and Low empty |
| `member` | Read-only for a member who is not an owner or admin |
| `keys` | A project being moved with the keyboard, with the keys shown |

Each direction shows `owner` in light and dark, and the other four states once, alternating themes. The
picked direction then gets every state in both themes for the PNG export.

## Sample data

Workspace Northwind Labs with nine projects: Harbor (HBR), Payments (PAY), Atlas (ATL), CLI (CLI), Docs site
(DOC), Lighthouse (LHT), Marketing site (WEB), Platform ops (OPS) and Experiments (LAB). Harbor and Payments
are the products. Platform ops is the low project with a High security task, OPS-41.

## Constraints

- The Margin kit and tokens from the earlier pages. No new token and no new colour.
- The settings shell as it is: the sidebar, the settings navigation with a new Projects entry after
  Members, the page title in Newsreader.
- 1440 × 900 frames, light and dark.
- The web app builds on React Aria Components. Its drag and drop gives the keyboard model: Enter lifts,
  the arrow keys choose a place, Enter drops, Escape cancels. The design must not need another model.
- The sidebar keeps listing projects by name. The page does not reorder it.
- Copy in sentence case, plain verbs, no exclamation marks.

## Out of scope

Home, the task list, the project's own settings, the New project dialog and the CLI. They ship in 0.18.0
and reuse existing components.

## What the pass hands back

- An "M12 · Project ranking" page on the canvas with the three directions, their trade-offs and a
  recommendation.
- After the pick: the sources and PNGs of the picked direction in this folder, and a README with the calls
  made in the design.
