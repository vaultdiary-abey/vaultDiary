# vaultdiary.app website

The public website for Vault Diary: plain static HTML and one CSS file, no JavaScript, no
external resources, no cookies or analytics. It is not deployed with the web app; it has its own
Firebase Hosting site.

| Page      | File           | URL                              |
| --------- | -------------- | -------------------------------- |
| Home      | `index.html`   | `https://vaultdiary.app/`        |
| Privacy   | `privacy.html` | `https://vaultdiary.app/privacy` |
| Support   | `support.html` | `https://vaultdiary.app/support` |
| Terms     | `terms.html`   | `https://vaultdiary.app/terms`   |
| Not found | `404.html`     | any missing page                 |

## Hosting

- Firebase project `vault-diary-513304`, Hosting site `vaultdiary-website`, target `website`
  (see `firebase.json` and `.firebaserc` at the repository root). Custom domains:
  `vaultdiary.app` and `www.vaultdiary.app` (www redirects, set in the Firebase console).
- `cleanUrls: true` and `trailingSlash: false`: `/privacy.html` and `/privacy/` redirect to
  `/privacy`.
- Headers: a strict Content Security Policy (only this site's own CSS and images), no referrer,
  no framing. HTML is cached for 5 minutes, icons for a day, `/assets/**` for a year.
- This README and dotfiles (like `.htmlvalidate.json`) are not uploaded.

## Editing

- **CSS is cached for a year.** When you change it, copy `assets/site.v1.css` to
  `assets/site.v2.css`, edit the new file, update the `<link>` in every page, and delete the old
  file. Otherwise visitors keep the old styles.
- Header and footer are repeated in each page (no build step). Change all five pages together.
- When the privacy policy or terms change, update their "Last updated" date.
- Format with `npx prettier --write website` (CI checks formatting).

## Checks

```sh
npx html-validate@11.25.0 website       # also runs in CI
npx firebase-tools emulators:start --only hosting --project vault-diary-513304
```

The emulator serves the website at http://127.0.0.1:5005 (and the web app's `dist/` at :5000).

## Deploying

Merging to `main` a change under `website/` deploys only the website (GitHub Actions,
`.github/workflows/deploy.yml`, job `deploy-website`). By hand:

```sh
npx firebase-tools deploy --only hosting:website --project vault-diary-513304
```
