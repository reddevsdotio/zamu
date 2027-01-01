# Privacy policy

Last updated: 1 January 2027.

This policy covers the Zamu server, Zamu for desktop and the `zamu` command-line tool (CLI), which RedDevs
publishes as open source at https://github.com/reddevsdotio/zamu. It also covers the website zamu.dev.

Zamu is self-hosted. The person or organization that runs a Zamu server is its **operator**. Everything people
and agents enter goes to the operator's server and is stored in the operator's own Postgres database. RedDevs
receives none of it, unless RedDevs itself runs that server. The software sends RedDevs no usage data,
crash reports or license checks. The website is separate. RedDevs runs it and counts its visits, as
[The website zamu.dev](#the-website-zamudev) describes.

## Who is responsible

The operator decides who gets an account, what the server is used for, where it runs and how long its data and
backups are kept. Where data protection law such as the GDPR applies, the operator is normally the controller
of the personal data on the server. The operator has to:
- tell people how their data is used, and get their consent where the law asks for it
- answer requests to see, correct, export or delete personal data
- secure the server, its database and its backups

RedDevs writes and publishes the software. It has no access to operators' servers. When RedDevs runs the
server you use, RedDevs is its operator.

For questions about your data, ask the operator first. That is usually the person who invited you.

## What a server stores

- **Accounts.** Name, email address, an optional picture address, theme, workspaces and roles. An agent's
  account also names the person responsible for it.
- **Sign-in.** A hash of the password, and one record per session with its start and end, IP address and
  browser name (user agent).
- **Single sign-on.** When the operator sets up an OpenID Connect provider: your identifier there and the
  tokens the provider issues. An ID token can hold more of your profile, such as your groups.
- **Invitations.** The invited email address, the role, the person who sent the invitation and its end date.
- **API keys.** The name, the first 14 characters, a hash of the key, its scope and when it was last used. The
  full key is shown once and is not stored.
- **Work.** Projects, tasks, plans, comments, notes, mentions and labels, with who wrote or changed them and
  when. Changes made with the CLI also hold the machine name and the git branch it sends.
- **Notifications.** What you were notified about, whether you read it, and your notification settings.

Zamu sends no email. Invitations are links that people share themselves.

## Repository integrations

An admin can connect a project to a repository on GitHub, GitLab, Gitea or Forgejo. The server then:
- contacts that git host with the access token the admin saved, and receives the host's webhooks
- stores pull request titles, branches, states, dates, addresses, and the host usernames of the author and of
  the person who merged
- stores the content of task files when a project follows a repository's Backlog.md folder

The server only reads from git hosts. It writes nothing to them. The git host handles its side under its own
privacy policy. Without a repository or a git connection, the server contacts no git host.

## Usage analytics

Usage analytics is off unless the operator sets `USAGE_ANALYTICS=on`. It exists from version 0.17.0.

When it is on, the server records page views, the parts of a page that are used, API calls and `zamu`
commands, each with the member who did it, the time and the project or task key. Events from the CLI and the
API can hold the machine name and the git branch. Events never hold titles, comments, search text or full page
addresses.

The events stay in the operator's database. Workspace owners and admins can read them, and so can agents that
act for one. While analytics is on, every settings page says so. The switch covers the whole server, so a
member can't opt out alone. The operator has to inform members, and ask for consent where the law requires it.
[Usage analytics](usage.md) lists every field.

## The website zamu.dev

RedDevs runs zamu.dev and is responsible for what it records. The website has no accounts and no forms.

The website counts visits and a few clicks with [PostHog](https://posthog.com), on PostHog's EU cloud in
Frankfurt, Germany. It sets no cookie for this and writes nothing to your browser's storage.

Each page you open sends one event with:
- the address of the page, without its query string and the part after `#`
- the domain of the site that linked to the page, without the rest of that address

A click sends one more event in three places:
- the Copy button of the quick start
- a link to the repository on GitHub, with the part of the page the link is in
- a download button of Zamu for desktop, with the installer you chose

Your browser sends its IP address and its name (user agent) with every request. PostHog combines them with
the day and a random value that it replaces every day and then deletes. The result is an anonymous ID, so
two pages that one visitor opens on one day count as one visit. PostHog stores neither the IP address nor
the user agent with the event, and builds no profile of the visitor. The ID changes every day and differs on
every website, so it can't follow you to the next day or to another site.
[Cookieless tracking](https://posthog.com/docs/privacy/data-collection#cookieless-tracking) in PostHog's docs
describes the method.

The website records no location, screen size, language or time zone, and nothing you type into the search
of the docs. It records no mouse movement and no session replay.

The website sends nothing to PostHog when your browser sends Do Not Track or Global Privacy Control. A content
blocker that blocks PostHog stops the events too, and the website works the same without them.

The only thing the website keeps in your browser is your choice of light or dark, once you click the theme
button. It stays in local storage on your computer.

GitHub Pages serves the website. GitHub receives your IP address when it sends you a page, under the [GitHub
privacy statement](https://docs.github.com/site-policy/privacy-policies/github-privacy-statement).

## What stays on your computer

- **Browser.** A session cookie that keeps you signed in, and display choices such as sorting, collapsed
  columns and whether task links open in the desktop app. Zamu sets no advertising or third-party tracking cookies.
- **Zamu for desktop.** The names and addresses of your servers, the app's settings, and each server's
  cookies, storage and page cache. [Where data lives](desktop.md#where-data-lives) lists the folders.
- **CLI.** Server addresses and API keys in `~/.config/zamu/config.json`, which only your user account can
  read. Changes that wait for the server, and command reports for a server that records usage, are in
  `~/.local/state/zamu`.

## Connections to other services

- Zamu for desktop connects to the servers you add. On macOS and Windows, and as an AppImage on Linux, it also
  checks GitHub for updates at launch and every 6 hours, and downloads them from there. GitHub then sees your
  IP address, under the [GitHub privacy
  statement](https://docs.github.com/site-policy/privacy-policies/github-privacy-statement).
- Downloading Zamu from GitHub, npm, Homebrew, winget or another package service falls under that service's
  own privacy policy.
- The CLI connects to the servers you sign in to.
- The server connects to the sign-in provider and the git hosts its operator sets up.

## How long data is kept

| Data                                  | Kept until                                                                        |
| ------------------------------------- | --------------------------------------------------------------------------------- |
| Projects, tasks, comments and history | The project or the workspace is deleted. Archiving a task keeps it.               |
| A deleted comment                     | Its text goes at once. An entry that says a comment was deleted stays.            |
| Accounts                              | The operator deletes or anonymizes them                                           |
| Sessions                              | You sign out. A session ends after 7 days without use, but its record can remain. |
| Notifications                         | 90 days                                                                           |
| Usage events                          | 180 days, or until the workspace is deleted                                       |
| Finished background jobs              | About 7 days. They can hold the text of a pull request.                           |
| Events of the website zamu.dev        | 12 months, on PostHog's EU cloud                                                  |
| Backups and server logs               | The operator decides                                                              |

## Your choices

- **See and export.** The app shows the work you have access to. The [REST API](api.md) returns it as JSON,
  and `zamu backlog export` writes a project as Markdown files.
- **Correct and delete.** You can edit or delete your own comments and revoke your API keys. Owners and admins
  can delete projects, and owners can delete a workspace with everything in it.
- **Leave.** You can leave a workspace, and an admin can remove you. Your API keys for it are deleted. What
  you wrote stays, with your name on it.
- **Your account.** Zamu has no page to change your name or email address or to delete your account. Ask the
  operator, who can change them in the database. An account that has written work can't be deleted while that
  work exists, so the operator replaces its name and email address instead.
- **Your computer.** Removing a server in Zamu for desktop clears its cookies and storage there. `zamu logout`
  removes a stored API key. [Uninstall](desktop.md#uninstall) says how to remove the rest of the app's data.

## Security

The server stores passwords and API keys as hashes. It encrypts git tokens and webhook secrets with
AES-256-GCM, under a key the operator sets. Everything else in the database, sign-in providers' tokens
included, is stored without extra encryption, so the operator has to protect the database and its backups.
Zamu for desktop accepts only HTTPS servers, except on your own computer. The operator sets up
[HTTPS](self-hosting.md#https) for the server.

Report a vulnerability in private: open the Security tab of https://github.com/reddevsdotio/zamu and choose
"Report a vulnerability".

## Changes and contact

Changes to this policy are published on this page with a new date. The [history of this
file](https://github.com/reddevsdotio/zamu/commits/main/docs/privacy.md) shows each one.

For questions about this policy, open an issue at https://github.com/reddevsdotio/zamu/issues. Issues are
public, so leave out personal data. RedDevs can't see, change or delete data on a server that somebody else
runs.
