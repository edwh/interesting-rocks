# App versions: the oldest the server works with

Edward, 19 December 2026: "make sure we have a min app version upgrade forcing code as per eg booktastic"
(`requirements.md` REQ-26, reading 43). It lets the server retire an old version of the app, for example before a change
to the API that the old version cannot follow.

## How it works

- **Every request names the app.** The app sends `User-Agent: InterestingRocks/<version> (<platform>)` with every
  request to the server (`core/src/server/client.ts`, api.md D-API-07); every released version has. The photo upload,
  which the web view sends itself, ends its agent with `InterestingRocks/<version> (+<website>)`, and the server tells
  the platform from the rest of the agent (Android, or iPhone and iPad).
- **The server keeps a minimum and a recommended version per platform** (`android`, `ios`, `web`) as rows of its
  `meta` table (`app.min.<platform>`, `app.recommended.<platform>`), set with `rocks-server app-version` (below). No
  deploy and no restart: the server reads the rows again within 10 seconds. `MIN_APP_VERSION` in the server's
  environment still works as before and applies to every platform; where both are set, the higher one wins.
- **The gate** (`server/internal/api/middleware.go`, `upgradeCheck`): an app below its platform's minimum is answered
  426 `upgrade_required` on every `/v1` path except `/v1/health`, `/v1/me` and `/v1/app-version`. Pages, data files and
  requests without the app's token (browsers, scripts, the review pages) are never refused.
- **The rule** (E53 `GET /v1/app-version`, no token): the app asks at start, when it comes back to the foreground and
  when the phone comes back online, at most every six hours, so a phone that never signs in, and so sends nothing else,
  is told too. While the Update screen shows it asks at every start and return, so a lowered minimum takes the screen
  down straight away. With no connection it asks nobody (a first start offline sends nothing at all). The answer says whether this version must update, whether a newer one is recommended, and the versions.
- **The app** (`core/src/upgrade`, `mobile/app/stores/upgrade.ts`, ux.md S-28): on a 426 from any request, or an E53
  answer saying it must update, it shows one screen, "Update Interesting Rocks", with one button, Update, which opens
  the app's page in Google Play or the App Store. Nothing else can be used: the app under it is inert and the back
  button sends the app to the background. The refusal is kept with the installed version, so the app opens on the
  screen again, even with no connection, until it is updated; an E53 answer that lets the version through takes the
  screen down (the minimum was lowered). Below the recommended version the app shows one line over the map, "A newer
  version of Interesting Rocks is available.", with Update and Close; Close puts it away until a later version is
  recommended.
- **Nothing on the phone is lost.** Marks, reports, photos, places and comments waiting to be sent stay queued: the sync
  engine and the outboxes already stop on a 426 and keep everything (api.md D-API-10). The updated app sends them.

## What the apps in people's hands do

Version 0.8.0 (Android in production, iPhone in the App Store) and every earlier one name their version and platform,
so a minimum applies to them at once. They do not have the Update screen and never ask E53. By their code, under a
minimum they would:

- stop sending marks, reports, photos, places and comments, keeping them queued (the sync engine shows "update the
  app" in its status);
- say "This version of the app is too old to do that. Update the app." where they show a refusal (sending a report,
  signing in);
- go on working offline otherwise: the map, the places, nearby alerts and everything on the phone need no server.

So they are told, but only when they try to send something, and not with a screen.

## The rule for setting a minimum

1. **Set no minimum until the release with the Update screen is the one in use.** It is built on branch
   `min-app-version` and goes out with the next release. Until most people have it, a minimum reaches them only as the
   words above.
2. **Before raising a minimum, recommend first.** `rocks-server app-version recommend android 0.9.0` shows the line to
   everyone on an older version; give people a few days to update from their store, then set the minimum. People update
   only when their store offers the new version and they take it.
3. **Deploy the server before releasing an app that needs a new server.** Raise the minimum only once the server that
   the new app needs is live.
4. **Android and iPhone separately.** Each has its own minimum, and the iPhone build of a version can reach the App
   Store days after the Android one.

## The commands

On the host, as the service user with the server's settings, the same way `server/deploy/README.md` section 5 runs
`check-config` (here `rv` is a shell function for brevity):

```
rv() { sudo systemd-run --quiet --wait --pipe --collect -p User=rocks -p Group=rocks \
  -p EnvironmentFile=/etc/interesting-rocks/server.env -p StateDirectory=interesting-rocks \
  /usr/local/bin/rocks-server app-version "$@"; }
rv show                         # the rules in force
rv recommend android 0.9.0      # below it, the line "A newer version of Interesting Rocks is available."
rv min android 0.9.0            # below it, the Update screen, and 426 on every request but health, me and the rule
rv min android off              # no minimum
rv recommend ios off
```

Each change prints `show` afterwards, and is in force within 10 seconds. `show` also says when `MIN_APP_VERSION` is set
in the environment. Versions are three numbers, `0.9.0`; platforms are `android`, `ios` and `web`.
