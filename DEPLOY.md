# Putting the app on your phone

The camera features (barcode and receipt scanning) only work on a secure (`https://`) address, and installing the app to your home screen needs one too. Your computer's `localhost` is secure, but your phone cannot reach it. So the finished app has to be hosted somewhere. Free static hosting is enough.

**What goes online:** the app's files (the same ones in the `dist` folder). **What stays on your phone:** all your data (pantry, recipes, plan, settings). By default nothing you enter is uploaded: the app has no server and no account. If you turn on sync between devices (see [docs/sync.md](docs/sync.md)), your data is also stored in your own Dexie Cloud database, protected by your sign-in.

**Hosting choice:** GitHub Pages (2b below). It is free, serves over HTTPS and adds no badge over the app. A workflow in `.github/workflows/deploy.yml` builds and publishes the app every time `main` is pushed. Live address: https://max0mars.github.io/meal-planner/ (Netlify was used before and put a "Powered by" badge over the buttons).

**Heads up:** the online address is a different "place" for your browser than `localhost`, so it starts empty. Use **Settings > Your data > Save a backup** on the old copy and **Restore from a backup** on the new one if you want to bring anything across.

## 1. Build the files

```
npm run build
```

This makes a `dist` folder.

## 2a. Easiest: Netlify drag and drop (no git needed)

1. Create a free account at netlify.com.
2. Open **Sites**, then drag the whole `dist` folder onto the "Drag and drop your site output folder here" area.
3. Netlify gives you an address like `https://something-random.netlify.app`. You can rename it under **Site configuration > Change site name**.
4. To update the app later, run `npm run build` again and drag the new `dist` folder onto the site's **Deploys** page.

## 2b. GitHub Pages (current)

One-time setup:

1. In the repository on GitHub, open **Settings > Pages** and set **Source** to **GitHub Actions**.
2. Merge or push to `main`. The **Deploy to GitHub Pages** workflow (Actions tab) builds the app and publishes it. You can also run it by hand from the Actions tab.
3. Your address is `https://max0mars.github.io/meal-planner/`. The app uses relative paths and hash links (`#/recipes`), so it works in that subfolder with nothing else to set up.
4. Allow the new address for sync: `npx dexie-cloud whitelist https://max0mars.github.io` (see [docs/sync.md](docs/sync.md)).

The sync address is set in the workflow file (it is public by design). The repository is public on a free account. That only exposes the app's code and the starter recipes, not anything you type into the app.

## 2a. Older option: Netlify drag and drop

Build with `npm run build`, then drag the `dist` folder onto a Netlify site. Netlify's free plan shows a "Powered by Netlify" badge that can cover buttons; removing it is a paid feature.

## 2c. Turning on sync

Set `VITE_DEXIE_CLOUD_URL` before you build (in `.env.local` when you build on your own computer, or as an environment variable on the host), then follow [docs/sync.md](docs/sync.md). Without it, the build has no sync and works as before.

## 3. Install on your phone

- **iPhone (Safari):** open the address, tap Share, then **Add to Home Screen**.
- **Android (Chrome):** open the address, then the menu, then **Install app** (or **Add to Home screen**).

Open the app from the home screen icon after that. It works offline once it has loaded once.

## 4. Things to know

- **Updates:** the app updates itself the next time you open it with a connection. If something looks old, close it fully and reopen.
- **Your data and the browser:** clearing the browser's site data deletes your data. On iPhone, Safari may delete a website's stored data after about a week without using it in the browser. An app added to the home screen is not affected by that rule, so install it first, then enter your data. Save a backup now and then either way.
- **Barcode lookups:** when you scan a barcode, only the barcode number is sent, to Open Food Facts (a free food database), to find the product's name and nutrition. Nothing else leaves your phone, and no photo is uploaded.
- **Receipt scanning:** the photo is read on your phone and is never uploaded or saved.
