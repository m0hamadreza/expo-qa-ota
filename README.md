# expo-qa-ota

A learning project: one Expo app, three build variants, and a **self-hosted** over-the-air (OTA) update server.

- **Development build** ("OTA Demo Dev"): connects to Metro for local development.
- **QA build** ("OTA Demo QA"): opens on a branch picker. Testers pick a published branch, tap **Enter app**, and the app opens with that branch's code. Branches are switched only there, never inside the app.
- **Production build** ("OTA Demo"): receives OTA releases from `main`, starting at 10% of compatible Android devices.
- **Update server**: [xprem](https://www.xprem.dev/) (open source, Expo Updates protocol), running in Docker on your machine (later: your own server).

> خلاصه فارسی پایین صفحه است.

## How it works

```
Git main ──► xprem qa-main ──► qa channel          (100% of eligible devices)
         └─► xprem main ─────► production channel  (starts at 10%)
Git fix/button ──► xprem fix-button ──► available in the QA branch picker
```

| xprem concept | here |
|---|---|
| **branch** | Git `main` publishes to `qa-main` and `main`. Preview names replace `/` with `-`, so `fix/button` becomes `fix-button`. |
| **channel** | baked into the APK: `qa` or `production` |
| **channel → branch** | `qa` → `qa-main`, `production` → `main` |
| **branch surfing** | enabled on `qa` only, pattern `*`. The start screen `src/BranchGate.tsx` uses `@xprem/control-center` to list and switch branches |
| **runtimeVersion** | `1.1.0` in `app.config.ts`. Updates only reach builds with the same value |

OTA updates replace **JavaScript and assets only**. If a branch adds a native module or changes native config, bump `runtimeVersion` and build new APKs. Branches built for another runtime version don't show up in the QA picker.

Expo Router adds native dependencies. Rebuild the QA, production, and development clients to use it. QA branches need an update built with runtime `1.1.0` to appear in the new QA client.

## Project layout

```
src/app/index.tsx       Cart screen
src/app/_layout.tsx     Expo Router stack: QA opens the picker first
src/app/choose-branch.tsx  QA branch picker route
src/BranchGate.tsx      QA start screen: pick a branch → Enter app
src/variant.ts          QA vs production, read from the native channel (Updates.channel)
src/BuildInfo.tsx       shows channel / branch / update id
src/UpdateBanner.tsx    production: "new version ready, tap to restart"
app.config.ts           APP_VARIANT=development|qa|production → name, package, updates
infra/docker-compose.yml  xprem + Postgres
infra/bootstrap.mjs     creates app, API token, certificate, channels, branch surfing
scripts/publish.mjs     publishes the current git branch
certs/certificate.pem   public key the app uses to verify updates (code signing)
.github/workflows/publish-ota.yml  CI publishing (off until configured)
```

## Setup (once)

Requirements: Node 20+, Docker, Android SDK + JDK 17, an emulator or Android phone on the same Wi-Fi.

Copy `.env.example` to `.env.local` when setting up the app. Set
`NODE_AUTH_TOKEN` in `.env.local` to a GitHub classic personal access token with
`read:packages` and access to the private Design System package. Load the file
before running npm so it can read the token.

```bash
(
  set -a
  source ./.env.local && npm ci
)

cp infra/.env.example infra/.env   # set BASE_URL to your Mac's LAN IP, fill in the secrets
npm run infra:up                   # xprem on :3000, dashboard at http://localhost:3000/dashboard
npm run infra:bootstrap            # app + token + certificate + channels → .env.local
```

`BASE_URL` must be reachable from the phone (`ipconfig getifaddr en0`), not `localhost`. If your IP changes, update `infra/.env`, restart, re-run the bootstrap and rebuild the APKs (the URL is baked into the build).

## Development build

```bash
npm run build:eas:dev  # Build an Android APK with EAS
npm run start:dev      # Start Metro after installing the APK
```

Open **OTA Demo Dev** and connect to Metro using the QR code. The development
build installs alongside QA and Production and uses Metro for JavaScript changes.
It uses the existing EAS `production` environment for `NODE_AUTH_TOKEN`, which
is needed to install the private Design System package during the build.

## Build QA and Production

Both workflows build installable Android release APKs.

| Variant | Local Android build | EAS cloud build |
|---|---|---|
| QA | `npm run build:qa` | `npm run build:eas:qa` |
| Production | `npm run build:prod` | `npm run build:eas:prod` |
| Both | `npm run build:all` | `npm run build:eas:all` |

### Local

```bash
npm run build:all    # builds/ota-demo-qa.apk and builds/ota-demo-prod.apk
adb install -r builds/ota-demo-qa.apk
adb install -r builds/ota-demo-prod.apk
```

**If Google's servers are blocked on your network** (they answer 404 even through some VPNs):
- Gradle libraries: the build scripts already pass `--init-script gradle/google-mirror.init.gradle`, which swaps Google's Maven repo for Alibaba Cloud's mirror. Drop that flag from `package.json` if you don't need it.
- Android SDK packages (Expo SDK 58 needs Build Tools 37.0.0 and Platform 37):
  ```bash
  SDK_TEST_BASE_URL=https://mirrors.cloud.tencent.com/AndroidSDK/ ~/Library/Android/sdk/cmdline-tools/latest/bin/sdkmanager --install "build-tools;37.0.0" "platforms;android-37.0"
  ```
- Docker Hub: `infra/docker-compose.yml` uses `postgres:16-alpine` with `pull_policy: missing`, so an image already on your machine is enough.

Both have different package names, so they sit side by side on one phone. They're signed with the debug key, which is fine for learning but not for the Play Store.

### EAS cloud

Run `npx eas-cli@latest login` and `npx eas-cli@latest init` once to link your Expo project. If prompted to edit the dynamic config, add the project ID under `extra.eas.projectId` in `app.config.ts`.

Set `XPREM_URL` and `XPREM_APP_ID` in `build.production.env` in `eas.json`. The QA profile inherits both and sets its own `APP_VARIANT`. The current URL is only reachable on the local network; use a reachable HTTPS URL for testers outside it. Keep `EOO_TOKEN` out of the build profiles; it is only needed for publishing OTA updates.

EAS CLI prompts for Android signing credentials on the first build of each variant. `npm run build:eas:all` queues both builds and prints links to their EAS build pages, where the APKs are available when the jobs finish.

Set `NODE_AUTH_TOKEN` as a project secret in the EAS `production` environment,
which both build profiles use. For builds with `--local`, export the token in
the shell before starting the build.

## Upgrade the Design System

The [Design System repository](https://github.com/m0hamadreza/expo-qa-ota-design-system)
publishes versions to GitHub Packages after merges to its `main` branch.
To adopt a published version, export `NODE_AUTH_TOKEN` and run the following,
using the version you want to install.

```bash
npx expo install @m0hamadreza/expo-qa-ota-design-system@0.1.0 -- --save-exact
```

Commit both `package.json` and `package-lock.json` and verify the new version on
a QA branch before merging.

## Day-to-day flow

1. Bug report: "Add to cart does nothing".
2. Fix it on a branch and publish it:
   ```bash
   git checkout -b fix/button
   # ...fix, commit, push to GitHub...
   npm run publish:ota          # publishes branch "fix-button"
   ```
3. QA opens the **QA app** → the start screen lists the branches → picks `fix-button` → **Enter app** → the app reloads with the fix and opens. To change branch again, close the app fully and reopen it.
   The picker lives in the JS bundle, so a branch only shows it if it was published from code that includes `src/BranchGate.tsx`.
4. After QA approves, merge into `main` and push it to trigger CI.
   ```bash
   git checkout main && git merge fix/button && git push
   ```
5. QA devices following the default branch can get the update on the next launch. The production rollout starts at 10%. Use **Updates → Manage rollout** in xprem to increase the percentage or finish the rollout. Finish or revert the active rollout before publishing the next production update for the same runtime version and platform.

The tree must be clean to publish (every update matches a commit).

Rolling back or re-publishing an older update:
```bash
EOO_TOKEN=... npx eoas rollback --branch main --platform android
EOO_TOKEN=... npx eoas republish --branch main --platform android
```
The dashboard can do the same, and also partial rollouts (`--rollout-percentage`).

## CI

`.github/workflows/publish-ota.yml` publishes Android updates. A push to `main` publishes the same commit to `qa-main` at 100% and then to `main` with `--rollout-percentage 10`. Preview branches publish to their own OTA branches. The Git names `qa-main` and `qa/main` are reserved for the QA destination.

Bootstrap maps new QA channels to `qa-main`. On an existing xprem server where `qa` still points at `main`, seed `qa-main` with the currently served updates for each supported runtime version and platform, then change the branch mapping of `qa` to `qa-main` in the dashboard. The APKs keep their existing channel headers.

CI stays off until the repo variable `XPREM_URL` is set. GitHub's cloud runners can't reach your laptop. Either run xprem on a real server, or register a self-hosted runner on your Mac and set `RUNNER=self-hosted`.

Set the GitHub Actions repository secret `DESIGN_SYSTEM_READ_TOKEN` to a GitHub
Packages read token so the workflow can run `npm ci`.

## Going to production for real

- Put xprem behind **HTTPS** and drop `usesCleartextTraffic` / `EOAS_ALLOW_INSECURE_UPLOAD_URLS`.
- Back up `DB_KEYS_MASTER_KEY_B64`: it encrypts the signing key, and losing it means new builds.
- Use object storage for OTA bundles and assets, and a real release keystore.

### Store OTA files in Arvancloud

In `infra/.env`, set `S3_BUCKET_NAME`, `AWS_BASE_ENDPOINT`, `AWS_REGION`,
`AWS_ACCESS_KEY_ID`, and `AWS_SECRET_ACCESS_KEY` for the private bucket. Use the
regional S3 API endpoint shown in [Arvancloud Access Management](https://docs.arvancloud.ir/en/object-storage/dashboard/#access-management).
xprem uses path-style requests and provides time-limited signed download URLs.

For an existing server, pause OTA publishing and copy the contents of
`infra/data/updates/` into the bucket root, preserving relative paths. Verify
the uploaded files before setting `STORAGE_MODE=s3` in `infra/.env`. Run
`npm run infra:up` to apply the change, then check that a previously published
update can still be downloaded. Keep the local files until the migration has
been verified. The manifest endpoint, channels, and signing keys continue to use
the existing xprem server and Postgres database.

---

## خلاصه فارسی

- `npm run build:eas:dev` از طریق EAS نسخهٔ توسعهٔ اندروید رو می‌سازه. بعد از نصب APK، با `npm run start:dev` سرور Metro رو بالا بیار.
- دو اپ از یه کد: **QA** (کانال `qa`) و **Production** (کانال `production`). فرقشون فقط موقع build با `APP_VARIANT` تعیین می‌شه.
- `npm run build:all` برای هر دو اپ APK اندروید release می‌سازه و توی `builds/` می‌ذاره. برای بیلد ابری هر دو از `npm run build:eas:all` استفاده کن.
- سرور آپدیت **xprem** با Docker روی سیستم خودت بالا میاد (`npm run infra:up`) و `npm run infra:bootstrap` همه‌چیز رو تنظیم می‌کنه.
- هر برنچ git با `npm run publish:ota` روی سرور منتشر می‌شه (`/` تبدیل به `-` می‌شه).
- اپ QA با صفحه‌ی انتخاب برنچ باز می‌شه: تیم QA برنچ رو انتخاب می‌کنه، «Enter app» رو می‌زنه و اپ با کد همون برنچ باز می‌شه. داخل خود اپ برنچ عوض نمی‌شه؛ برای عوض کردن، اپ رو کامل ببند و دوباره باز کن.
- بعد از merge و push به `main`، CI همون commit اندروید رو روی `qa-main` برای ۱۰۰٪ دستگاه‌های سازگار QA و روی `main` برای ۱۰٪ دستگاه‌های سازگار Production منتشر می‌کنه. درصد Production از داشبورد xprem قابل افزایشه.
- OTA فقط JS و asset رو عوض می‌کنه. تغییر native یعنی بالا بردن `runtimeVersion` و build جدید.
