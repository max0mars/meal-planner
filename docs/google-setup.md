# Google Calendar setup (one time)

You do this once, in your own Google account. Nothing here is stored in the repo.

1. Go to console.cloud.google.com and create a project (any name).
2. APIs & Services → Library → enable **Google Calendar API**.
3. APIs & Services → OAuth consent screen → External. Add yourself as a test user.
4. **Publish the app** ("In production"). Leave it unverified. While it is in "Testing", Google expires the refresh token after 7 days, which would break the kiosk weekly. Unverified production apps are fine for your own account; you click through a warning once.
5. Credentials → Create credentials → OAuth client ID → Web application. Add `https://developers.google.com/oauthplayground` as a redirect URI. Note the client id and secret.
6. Open the OAuth Playground, click the gear, tick "Use your own OAuth credentials", paste the id and secret. Authorise the scope `https://www.googleapis.com/auth/calendar.events` and `.../calendar.readonly`, then "Exchange authorization code for tokens". Copy the **refresh token**.
7. Deploy the worker with those three values and an `APP_SECRET` you invent (see `worker/README.md`).
8. In the app: Settings → Calendar → paste the worker URL and the secret → Connect → choose a calendar.

If the refresh token is ever revoked, the app shows the calendar as unreachable and keeps the last copy; repeat step 6 and `wrangler secret put GOOGLE_REFRESH_TOKEN`.
