# marketing-site

The public site at **sevenbam.com**. Plain static HTML, no build step, no
dependencies, no toolchain. Open `index.html` in a browser and what you see is what
ships.

It is deliberately *not* part of the Expo app. The app is a React Native web export
deployed to EAS Hosting; this is four HTML files on a CDN. They share a repo because
the site references the app, the sign-in link, and the account-deletion
wording in `terms.html` and `privacy.html`, which describes what the database
actually does. When that behaviour changes, the pages describing it should change in
the same commit.

## Deploying

Push to `main` with anything under `marketing-site/` changed.
`.github/workflows/marketing-site.yml` publishes this directory to GitHub Pages.

To republish without a commit: Actions → *Deploy marketing site* → Run workflow.

There is no `CNAME` file on purpose. With Actions-based publishing GitHub ignores
one; the custom domain is set in the repo's Settings → Pages instead.

## Previewing locally

```sh
cd marketing-site && python3 -m http.server 8097 --bind 127.0.0.1
```

Then open <http://127.0.0.1:8097/>. The homepage uses fictional data, while
sign-in and getting-started links open the deployed app.

## Layout

- `brand.css` shares the app palette and locally bundled Poppins fonts across
  all four pages. Keep the font license in `assets/fonts` with those files.
- `index.html` and `home.css` contain the homepage. Each walkthrough button
  references its screenshot by ID through `aria-controls`.
- The six walkthrough images are browser screenshots of the Expo app at
  390 × 810 CSS pixels and 2× resolution. Use isolated fictional data when
  recapturing. Check all three selections under each role after updating.
- `assets/ribbon.svg` uses the hero path from `src/components/kit/ribbon.tsx`.
- `assets/league-night.jpg` and `assets/at-the-table-organizer.webp` are the generated closing and hero images.
  `assets/mark.png` is a smaller copy of the existing logo. The older app
  screenshots are unused.
- Support, terms and privacy remain standalone HTML pages with fixed URLs
  in the sitemap.

The desktop QR code in `assets/iphone-qr.svg` encodes the same URL as the App Store badge.
If the listing changes, regenerate the QR code and check the decoded destination.
The calculator multiplies rounded per-registration proceeds by the number of paid registrations.
A shared registration counts once.

The black App Store badge comes from [Apple’s marketing tools](https://toolbox.marketingtools.apple.com/api/v2/badges/download-on-the-app-store/black/en-us).
Keep the artwork unchanged. See [Apple’s guidelines](https://developer.apple.com/app-store/marketing/guidelines/).

The homepage emits local `sevenbam:action` events for App Store and web links,
walkthrough selections and fee estimator opens. No listener sends or persists them.
Clicks do not measure installs, registrations or payments.

**The app URL is hardcoded**, across the four pages. There is no
build step to interpolate it from, and adding templating for one string would cost
more than it saves. To move the app to its own subdomain later:

```sh
cd marketing-site
grep -rl 'tschusters-team-mahjong.expo.app' . \
  | xargs sed -i '' 's|https://tschusters-team-mahjong.expo.app|https://app.sevenbam.com|g'
```

Note that pointing `app.sevenbam.com` at the Expo deployment needs a paid EAS
Hosting plan, custom domains are a premium feature, one per project.
