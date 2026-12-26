# Plan with Claude

A connector that lets Claude (the website, phone and desktop apps) read and change your plan. You can say "help me plan my week", "move the dentist to Thursday" or "what keeps getting put off?", and the changes appear on every screen by the normal sync.

It is a small Cloudflare Worker in `worker/claude/`. It is separate from the calendar worker and from the old `meal-planner` worker.

## Before you start

The planner's data must be in the cloud: open the app, go to Settings, Sync between devices, and sign in on the device that has your plan.

## Set it up (about five questions)

In a terminal, in the project folder:

```
node worker/claude/setup.mjs
```

It asks for your sync email, your time zone and a passphrase, makes a key that can only read and write planner data, and puts the Worker online. Dexie Cloud emails you a code the first time. Cloudflare may open a browser to sign in.

Then, in Claude: Settings, Connectors, Add custom connector. The address is the `workers.dev` one the script shows, with `/mcp` on the end. Type the passphrase once. It asks again after 30 days.

Run the script again to change the passphrase or time zone. That also signs Claude out everywhere, because it makes a new signing key.

## What Claude can do

| Looks at | Changes |
|---|---|
| Any 14 days of the plan, with the times on your screens | Add tasks and appointments, one or a whole week |
| What does not fit, what is still open, the inbox | Move, edit, start, tick off, drop and bring back |
| The usual week of meals, portions ready, the pantry | Swap or skip a meal, or change the usual week |
| Recipes, with your food sensitivities checked | The weekly batch cook |
| Routines, work hours and meal times | Routines, and inbox notes |
| Insights: what got done and when, real times against estimates, meals, how full next week is | |

It cannot tick off meals (that also counts the food, so it is done in the app), change Google events, change Settings, or delete recipes or food. A recipe with a Major sensitivity is refused.

It is told to look before changing, to suggest a day or week and wait for a yes, to plan lightly, and never to call anything overdue or missed.

## Good to know

- **Google Calendar:** when it is connected in the app, Claude sees those events, and things it adds at a set time are sent there.
- **Privacy:** what Claude looks up becomes part of your chat with Claude. The Worker stores nothing. The calendar secret is never shown to Claude.
- **Time zone:** fixed in the setup. If you travel, run the setup again.
- **Changes at the same moment:** if you change something in the app in the second Claude is saving the same thing, the later one wins.

## If something goes wrong

- **"The connector is not finished being set up":** run the setup again.
- **"Did not accept the connector's sign-in":** the key was removed. Delete `claude-connector.key` if it is there and run the setup again.
- **Claude sees an empty plan:** the app is not signed in to sync, or uses a different email.
- **Turn it off:** remove the connector in Claude, then `npx --prefix worker wrangler delete --config worker/claude/wrangler.toml`.

## In the code

- `index.ts`: routes and the MCP protocol, and the instructions Claude is given. `oauth.ts`: sign-in (OAuth with PKCE; only Claude and this computer can be sent a sign-in; ten tries a minute).
- `tools.ts`: the tools and the checks on what is sent. All changes of one call are worked out first, then saved, so a mistake saves nothing.
- `cloud.ts`: Dexie Cloud over its REST API, acting as you. Saving replaces whole rows, so rows are read first and unknown fields kept.
- `view.ts`, `insights.ts`: use the app's own `buildDays`, so Claude and the screens agree. `edit.ts` follows the same rules as `src/time/taskEdit.ts`; change both together.
- `zone.ts`: a Worker's clock is UTC, so moments are moved to your wall-clock time on the way in and back on the way out.
- Tests: `src/connector.test.ts`, against a stand-in for the cloud.
