# CI, local verification and release

Status: proposal for the build (8 December 2026). Facts about platforms were checked on that date against the pages cited
inline; anything not run is marked UNVERIFIED.

## 1. Principles

- CI runs every automated check that is cheap enough, on every push: shared TypeScript, Go, app unit tests and type check,
  static build, browser end-to-end tests against the real Go server, native plugin JVM tests and the debug APK. The
  repository is small, so none of this needs a "run it locally before release" escape hatch.
- The expensive part (a Mac for iOS) is opt-in and marked UNVERIFIED.
- A release build refuses to contain a development token or test server address, and a bundle is inspected before anyone
  uploads it (it must hold the app's own build, not the website build).
- The debug build installs beside a store build under a different application id.
- The version has one source. Secrets live outside the repository and are only named in it.
- A check that cannot run on a machine says SKIPPED; a skip is never reported as a pass.

## 2. CircleCI outline

Validated with `circleci config validate` (CLI 0.1.33721), which checks syntax and structure only; no job has run.
Image tags were listed from the registry on 8 December 2026: `cimg/node:24`, `cimg/node:26`, `cimg/go:1.26` and `1.27`
(with `-node` and `-browsers` variants), `cimg/android:2026.11` (with `-node`, `-ndk`, `-browsers`).
Names that depend on the design (`places-server`, `places-native`, script names under `scripts/`) are placeholders to be
replaced when the folders exist.

Jobs and what each proves:

| Job | Executor | Proves |
|---|---|---|
| `core-ts` | `cimg/node:22.12` | the shared TypeScript compiles and its tests pass |
| `go` | `cimg/go:1.26` | formatting, `go vet`, tests with the race detector, and a no-cgo build of the server |
| `app` | `cimg/node:22.12`, large | versions agree; vue-tsc; unit and component tests; the static build; no secrets in it. Hands the build to later jobs |
| `e2e` | `cimg/go:1.26-node`, large | Playwright in Chromium against the real Go server on the test database. UNVERIFIED: that the `-node` variant carries Node 22 or newer; the job checks and fails early |
| `android-debug` | `cimg/android:2026.11-node`, large | JVM unit tests of the native plugin, a debug APK, a check of the APK, the APK kept as an artifact. UNVERIFIED: the image's documentation lists platforms 29 to 35 and does not name its JDK; the job installs platform 36 and JDK 21 if they are missing |
| `ios-simulator` | macOS, Xcode 26.6.0, `m4pro.medium` | UNVERIFIED, optional: the iOS project compiles for the simulator, unsigned. Runs only when the pipeline parameter `run_ios` is true |
| `release-android` | `cimg/android:2026.11-node` | on a `vX.Y.Z` tag, after the owner approves, a signed bundle is built and inspected. Does not upload anywhere |

Facts behind the choices:

- Capacitor 8 needs Node 22 or newer, Xcode 26.0 or newer, Android Studio 2025.2.1 or newer, Swift Package Manager is the
  default on iOS, and the latest Android is API 36
  (https://capacitorjs.com/docs/v8/getting-started/environment-setup, 8 December 2026). That page says version 8 docs are no
  longer actively maintained and version 9 is current (Node 24, Xcode 27); we stay on 8 because the owner asked for the same
  stack as the other app, and note the upgrade as a later decision.
- On CircleCI the macOS class `m4pro.medium` costs 200 credits a minute
  (https://circleci.com/changelog/macos-default-resource-class-updated-to-m4pro-medium, 8 December 2026) and the docs list
  Xcode 26.4.1 to 27.3 (https://circleci.com/docs/guides/execute/using-macos/, as summarised by a search on 8 December 2026;
  the page itself returned an error on the older path, so re-check the list before use). The M1 and M2 classes ended on 16
  February 2026. That is why iOS is opt-in.
- Compile and target SDK 36: Play requires new apps and updates to target Android 16 (API 36) from 31 August 2026
  (https://support.google.com/googleplay/android-developer/answer/11926878, 8 December 2026).
- The Android emulator is not run in CI. CircleCI's own image page calls running one in the Docker image possible but not
  recommended and points to its machine image (https://circleci.com/developer/images/image/cimg/android, 8 December 2026).
  The emulator start-up test the requirements ask for is run by `make verify-emulator` on the owner's machine, or in a
  separate machine-executor job later; it is not in this outline.

```yaml
version: 2.1

parameters:
  run_ios:
    type: boolean
    default: false

commands:
  npm-install:
    description: Install one package folder's dependencies from its lock file, with the npm download cache kept between runs
    parameters:
      dir:
        type: string
    steps:
      - restore_cache:
          keys:
            - npm-v1-<< parameters.dir >>-{{ checksum "<< parameters.dir >>/package-lock.json" }}
      - run:
          name: npm ci in << parameters.dir >>
          command: cd << parameters.dir >> && npm ci --no-audit --no-fund
      - save_cache:
          key: npm-v1-<< parameters.dir >>-{{ checksum "<< parameters.dir >>/package-lock.json" }}
          paths:
            - ~/.npm
  need-node-22:
    steps:
      - run:
          name: Node 22 or newer (Capacitor 8 needs it)
          command: |
            node -v
            test "$(node -p 'process.versions.node.split(".")[0]')" -ge 22

jobs:
  core-ts:
    docker:
      - image: cimg/node:22.12
    steps:
      - checkout
      - npm-install:
          dir: core
      - run: cd core && npx tsc --noEmit
      - run: cd core && npx vitest run --reporter=default --reporter=junit --outputFile.junit=../test-results/core/junit.xml
      - store_test_results:
          path: test-results

  go:
    docker:
      - image: cimg/go:1.26
    steps:
      - checkout
      - restore_cache:
          keys:
            - go-mod-v1-{{ checksum "go.sum" }}
      - run:
          name: Formatting
          command: test -z "$(gofmt -l server)" || { gofmt -l server; exit 1; }
      - run: go vet ./...
      - run:
          name: Tests, with the race detector
          command: |
            mkdir -p test-results/go
            go install gotest.tools/gotestsum@latest
            gotestsum --junitfile test-results/go/junit.xml -- -race -count=1 ./...
      - run:
          name: The server builds on its own, with no cgo
          command: CGO_ENABLED=0 go build -o /tmp/places-server ./server/cmd/places-server
      - save_cache:
          key: go-mod-v1-{{ checksum "go.sum" }}
          paths:
            - ~/go/pkg/mod
      - store_test_results:
          path: test-results

  app:
    docker:
      - image: cimg/node:22.12
    resource_class: large
    steps:
      - checkout
      - npm-install:
          dir: core
      - npm-install:
          dir: mobile
      - run:
          name: Versions agree (VERSION, package.json files, native projects)
          command: node scripts/check-versions.mjs
      - run:
          name: Type check
          command: cd mobile && npx nuxi prepare && npx vue-tsc --noEmit -p .
      - run:
          name: Unit and component tests
          command: cd mobile && npx vitest run --reporter=default --reporter=junit --outputFile.junit=../test-results/app/junit.xml
      - run:
          name: Static build (what the phone and the browser tests load)
          command: cd mobile && npx nuxi generate && node scripts/check-no-secrets.mjs .output/public
      - persist_to_workspace:
          root: .
          paths:
            - mobile/.output/public
      - store_test_results:
          path: test-results

  e2e:
    docker:
      - image: cimg/go:1.26-node
    resource_class: large
    steps:
      - checkout
      - need-node-22
      - attach_workspace:
          at: .
      - npm-install:
          dir: mobile
      - restore_cache:
          keys:
            - playwright-v1-{{ checksum "mobile/package-lock.json" }}
      - run:
          name: Browser for the tests
          command: cd mobile && npx playwright install --with-deps chromium
      - save_cache:
          key: playwright-v1-{{ checksum "mobile/package-lock.json" }}
          paths:
            - ~/.cache/ms-playwright
      - run:
          name: Browser tests against the real Go server (ports 7400 to 7499 only)
          command: |
            cd mobile
            E2E_WEB_PORT=7410 E2E_SERVER_PORT=7411 npx playwright test --reporter=list,junit
          environment:
            PLAYWRIGHT_JUNIT_OUTPUT_FILE: ../test-results/e2e/junit.xml
      - store_test_results:
          path: test-results
      - store_artifacts:
          path: mobile/test-results
          destination: playwright-traces
          when: on_fail

  android-debug:
    docker:
      - image: cimg/android:2026.11-node
    resource_class: large
    environment:
      GRADLE_OPTS: -Dorg.gradle.daemon=false -Xmx3g
    steps:
      - checkout
      - attach_workspace:
          at: .
      - need-node-22
      - npm-install:
          dir: mobile
      - run:
          name: JDK 21 and the SDK platform the project builds against
          command: |
            java -version 2>&1 | head -1
            if ! java -version 2>&1 | grep -q 'version "21'; then
              sudo apt-get update -qq && sudo apt-get install -y -qq openjdk-21-jdk-headless
              sudo update-alternatives --set java "$(update-alternatives --list java | grep 21 | head -1)"
            fi
            yes | sdkmanager --licenses > /dev/null
            sdkmanager "platforms;android-36" "build-tools;36.0.0" > /dev/null
      - restore_cache:
          keys:
            - gradle-v1-{{ checksum "mobile/android/gradle/wrapper/gradle-wrapper.properties" }}-{{ checksum "mobile/package-lock.json" }}
            - gradle-v1-{{ checksum "mobile/android/gradle/wrapper/gradle-wrapper.properties" }}-
      - run:
          name: Copy the web build and the plugins into the Android project
          command: cd mobile && npx cap sync android
      - run:
          name: JVM unit tests of the native plugin
          command: cd mobile/android && ./gradlew :places-native:testDebugUnitTest
      - run:
          name: Debug APK
          command: cd mobile/android && ./gradlew assembleDebug
      - run:
          name: The APK is what we think it is (id, version, no website build inside)
          command: node scripts/check-apk.mjs mobile/android/app/build/outputs/apk/debug/app-debug.apk
      - save_cache:
          key: gradle-v1-{{ checksum "mobile/android/gradle/wrapper/gradle-wrapper.properties" }}-{{ checksum "mobile/package-lock.json" }}
          paths:
            - ~/.gradle/caches
            - ~/.gradle/wrapper
      - run:
          name: Collect test results
          when: always
          command: |
            mkdir -p test-results/android
            find mobile -path '*build/test-results/*' -name '*.xml' -exec cp {} test-results/android/ \;
      - store_test_results:
          path: test-results
      - store_artifacts:
          path: mobile/android/app/build/outputs/apk/debug/app-debug.apk
          destination: interesting-rocks-debug.apk

  # UNVERIFIED: written from documentation, never run. Needs a Mac executor (paid credits), so it runs only when asked for.
  ios-simulator:
    macos:
      xcode: 26.6.0
    resource_class: m4pro.medium
    steps:
      - checkout
      - attach_workspace:
          at: .
      - npm-install:
          dir: mobile
      - run:
          name: Copy the web build into the iOS project
          command: cd mobile && npx cap sync ios
      - run:
          name: Build for the simulator, unsigned
          command: |
            set -o pipefail
            xcodebuild -project mobile/ios/App/App.xcodeproj -scheme App -configuration Debug \
              -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
              CODE_SIGNING_ALLOWED=NO build | tee xcodebuild.log | tail -20
            grep -q '\*\* BUILD SUCCEEDED \*\*' xcodebuild.log
      - store_artifacts:
          path: xcodebuild.log

  release-android:
    docker:
      - image: cimg/android:2026.11-node
    resource_class: large
    steps:
      - checkout
      - attach_workspace:
          at: .
      - npm-install:
          dir: mobile
      - run:
          name: Signing material from the context (names only here; values live in CircleCI)
          command: |
            for v in ANDROID_UPLOAD_KEYSTORE_BASE64 ANDROID_UPLOAD_STORE_PASSWORD ANDROID_UPLOAD_KEY_ALIAS ANDROID_UPLOAD_KEY_PASSWORD; do
              [ -n "${!v}" ] || { echo "Missing $v: the release context is not attached"; exit 1; }
            done
            echo "$ANDROID_UPLOAD_KEYSTORE_BASE64" | base64 --decode > "$HOME/upload.jks"
            printf 'storeFile=%s\nstorePassword=%s\nkeyAlias=%s\nkeyPassword=%s\n' "$HOME/upload.jks" "$ANDROID_UPLOAD_STORE_PASSWORD" "$ANDROID_UPLOAD_KEY_ALIAS" "$ANDROID_UPLOAD_KEY_PASSWORD" > "$HOME/upload.properties"
      - run:
          name: Release bundle
          command: |
            eval "$(node scripts/version.mjs --env)"
            cd mobile && npx cap sync android && cd android
            IR_UPLOAD_PROPERTIES="$HOME/upload.properties" ./gradlew bundleRelease
      - run:
          name: The bundle is signed, is the right id and version, and holds the app build
          command: node scripts/check-bundle.mjs mobile/android/app/build/outputs/bundle/release/app-release.aab
      - store_artifacts:
          path: mobile/android/app/build/outputs/bundle/release/app-release.aab

workflows:
  verify:
    jobs:
      - core-ts
      - go
      - app:
          requires: [core-ts]
      - e2e:
          requires: [app, go]
      - android-debug:
          requires: [app]
  ios:
    when: << pipeline.parameters.run_ios >>
    jobs:
      - app
      - ios-simulator:
          requires: [app]
  # a tag such as v0.2.0 runs every check again, then waits for the owner's approval before it signs anything
  release:
    jobs:
      - core-ts:
          filters: &tags-only
            tags:
              only: /^v\d+\.\d+\.\d+$/
            branches:
              ignore: /.*/
      - go:
          filters: *tags-only
      - app:
          requires: [core-ts]
          filters: *tags-only
      - e2e:
          requires: [app, go]
          filters: *tags-only
      - android-debug:
          requires: [app]
          filters: *tags-only
      - hold-for-owner:
          type: approval
          requires: [e2e, android-debug]
          filters: *tags-only
      - release-android:
          context: android-release
          requires: [hold-for-owner]
          filters: *tags-only
```

Notes on the outline:

- Every job writes JUnit XML into `test-results/` so CircleCI shows failing tests by name.
- `e2e` takes its two servers' ports from `E2E_WEB_PORT` and `E2E_SERVER_PORT`; on this project they are in 7400 to 7499
  on a developer machine (the Makefile sets 7410 and 7411), and Playwright's `reuseExistingServer` must be false on CI so a
  stale server cannot make a test pass.
- The `release` workflow runs on a tag only, repeats the checks, then stops at an approval job. Nothing signs until the
  owner approves in CircleCI and the `android-release` context holds the four signing values.
- `release-android` deliberately stops at a signed, inspected `.aab` kept as an artifact. Uploading to Play with a service
  account is a second step the owner can switch on once a Play developer account exists; it is not in this outline.
- Gradle needs `gradlew` with Unix line endings: put `gradlew text eol=lf` and `*.sh text eol=lf` in `.gitattributes` (a Windows
  checkout otherwise leaves carriage returns in it).
- An optional `license` job (npm and Go licence listings against an allow-list) belongs here because the repository is MIT
  licensed and the stack's dependencies must be compatible; it is not in the outline to keep it short.

## 3. One local entry point

`make verify` runs what CI runs, in the same order, and fails on the first failing part. A part that cannot run on this
machine (no Android SDK) says SKIPPED and is not counted as a pass unless `ANDROID=no` was asked for.

```make
# One entry point for everything that can be checked. `make verify` is what CI runs, in the same order, minus the Mac job.
# Needs: Go 1.26, Node 22, and for the Android targets JDK 21 and the Android SDK (ANDROID_HOME) with platform 36.
SHELL := /bin/bash
.DEFAULT_GOAL := help
.PHONY: help install verify verify-fast verify-emulator verify-ts verify-go verify-app verify-e2e verify-android \
        check-versions apk bundle hooks clean

# auto: run the Android part only if the SDK is found; yes: fail if it is not; no: skip
ANDROID ?= auto
# Servers started by the tests stay inside the project's port range
E2E_WEB_PORT ?= 7410
E2E_SERVER_PORT ?= 7411
export E2E_WEB_PORT E2E_SERVER_PORT

help:           ## list the targets
	@grep -E '^[a-z0-9-]+:.*##' $(MAKEFILE_LIST) | sed 's/:.*##/\t/'

install:        ## npm ci in core/ and mobile/, go mod download
	cd core && npm ci --no-audit --no-fund
	cd mobile && npm ci --no-audit --no-fund
	go mod download

verify: verify-fast verify-e2e verify-android  ## everything, as CI does
	@echo "verify: all parts passed"

verify-fast: check-versions verify-ts verify-go verify-app  ## no browser and no Android: a few minutes

check-versions: ## VERSION, package.json files, Gradle and Xcode settings agree
	node scripts/check-versions.mjs

verify-ts:      ## shared TypeScript: type check and tests
	cd core && npx tsc --noEmit && npx vitest run

verify-go:      ## Go: format, vet, tests with the race detector, and a build with no cgo
	test -z "$$(gofmt -l server)" || { gofmt -l server; exit 1; }
	go vet ./...
	go test -race -count=1 ./...
	CGO_ENABLED=0 go build -o /dev/null ./server/cmd/places-server

verify-app:     ## app: type check, unit tests, static build, no secrets in the build
	cd mobile && npx nuxi prepare && npx vue-tsc --noEmit -p . && npx vitest run
	cd mobile && npx nuxi generate && node scripts/check-no-secrets.mjs .output/public

verify-e2e: verify-app  ## browser tests against the real Go server (needs: npx playwright install chromium, once)
	cd mobile && npx playwright test

verify-android: verify-app  ## native plugin JVM tests and the debug APK
	@if [ "$(ANDROID)" = no ]; then echo "verify-android: skipped (ANDROID=no)"; exit 0; fi; \
	if [ -z "$$ANDROID_HOME" ] || [ ! -d "$$ANDROID_HOME/platforms/android-36" ]; then \
	  if [ "$(ANDROID)" = yes ]; then echo "verify-android: ANDROID_HOME or platform 36 missing"; exit 1; fi; \
	  echo "verify-android: SKIPPED, no Android SDK found (this is not a pass)"; exit 0; fi; \
	cd mobile && npx cap sync android && cd android && ./gradlew :places-native:testDebugUnitTest assembleDebug && \
	cd ../.. && node scripts/check-apk.mjs mobile/android/app/build/outputs/apk/debug/app-debug.apk

verify-emulator: ## install the debug APK on the emulator or phone adb sees, start it, check it reaches the map (not in verify)
	@adb get-state >/dev/null 2>&1 || { echo "verify-emulator: no device or emulator is connected"; exit 1; }
	node scripts/check-on-device.mjs mobile/android/app/build/outputs/apk/debug/app-debug.apk

apk: verify-app ## the debug APK, ready to install (adb install -r ...)
	cd mobile && npx cap sync android && cd android && ./gradlew assembleDebug
	@echo "mobile/android/app/build/outputs/apk/debug/app-debug.apk"

bundle: verify-app ## a signed release bundle; needs the upload key (see the release list)
	eval "$$(node scripts/version.mjs --env)"; cd mobile && npx cap sync android && cd android && ./gradlew bundleRelease
	node scripts/check-bundle.mjs mobile/android/app/build/outputs/bundle/release/app-release.aab

hooks:          ## turn on the repository's git hooks
	git config core.hooksPath .githooks

clean:          ## remove build output (generated folders only)
	cd mobile && rm -rf .output .nuxt android/app/build android/build
	rm -rf test-results
```

Fast loops: `make verify-fast` (shared tests, Go, app type check, unit tests and static build; no browser, no Android) is
the one to run before a commit; `make verify` before a push or hand-over. `make apk` is the single command for "give me an
installable debug APK" and prints the path.

Git hook (optional, turned on with `make hooks`): `.githooks/pre-commit` runs `make verify-fast` only when staged files
are under `core/`, `mobile/` or `server/`, and refuses the commit on failure. Keep hooks quick; the full run is CI's job.

Local prerequisites measured on the build machine on 8 December 2026: Node 22.21.1, JDK 21.0.13, Android SDK present,
Go 1.23.12 (older than the Go 1.26 the outline assumes: `go.mod` must say `toolchain go1.26.x` so Go fetches it, which needs
network the first time; or install 1.26 beforehand). Expect the first Gradle build on a clean machine to take several minutes and to fill about 1.5 GB of cache (a figure from a
comparable Capacitor 8 project, not measured here); later builds are much faster.

## 4. Versioning

One source of truth: a file `VERSION` at the repository root holding `MAJOR.MINOR.PATCH` (start `0.1.0`).

- Android `versionName` = `VERSION`. Android `versionCode` = `MAJOR*1,000,000 + MINOR*10,000 + PATCH*100 + RESPIN`, where
  RESPIN (0 to 99) is for a second upload of the same version after a rejected build and is 0 normally. Play allows a
  maximum of 2,100,000,000 and demands a higher code for every upload
  (https://developer.android.com/studio/publish/versioning, 8 December 2026), so this scheme allows major versions to 2099
  and is readable at a glance (0.1.0 is 10000; 1.4.7 is 1040700).
- Debug builds use `versionCode` 1 and `versionName` `VERSION-debug`, and the application id gets the suffix `.dev`, so a
  debug build and a store build install side by side and a debug build never collides with a store version.
- iOS `MARKETING_VERSION` = `VERSION`; `CURRENT_PROJECT_VERSION` = the same number as the Android `versionCode`.
- The Go server reports `git describe --tags --always --dirty` through a linker flag, and `/health` returns it with `VERSION`.
- `scripts/version.mjs` reads `VERSION` and prints the build settings (`--env` prints shell exports); the Gradle file, the
  Nuxt config and the Xcode build read the same values. `scripts/check-versions.mjs` fails the build when `VERSION`, the
  `package.json` files, and the Gradle and Xcode settings disagree.
- A release is a git tag `vMAJOR.MINOR.PATCH` on a commit whose checks passed; the `release` workflow only reacts to tags of
  that shape.
- The place database has its own version (a build date and a schema number) in its manifest, not tied to the app version;
  the manifest also names the oldest app version that can read it.

## 5. What is checked on a release build that is not checked on a debug build

- no development token or server address of a test server is inside the static build (`scripts/check-no-secrets.mjs`, run in
  `app` for every build and again on the release path);
- the bundle contains the app's own pages (not a website build with different paths), the plugin manifests and the
  Capacitor config (`scripts/check-bundle.mjs`, because a bundle holding the website build has paths that do not exist inside the app and never gets past its start-up screen);
- the bundle's application id and version are the ones expected, and it is signed with the upload key (the check reads the
  signing certificate fingerprint and compares it with a value held in CI, never the key);
- cleartext network traffic is allowed in the debug manifest only.

## 6. What the owner must supply

A debug build and every CI job in section 2 except `release-android` need nothing from the owner: no account, no key, no
server address. `make apk` works on a clean machine with the SDK installed.

Before a first store release:

| Item | What is needed | Notes |
|---|---|---|
| Application id | Confirm `io.github.edwh.interestingrocks` or give another | Permanent once an app is uploaded to Play. Should be an id the owner controls. App Links for the emailed sign-in link need a domain the owner can put a `/.well-known/assetlinks.json` file on. |
| Play developer account | Create and verify it | New personal accounts created after 13 November 2023 must run a closed test with at least 12 testers opted in for 14 consecutive days before production is allowed (https://support.google.com/googleplay/android-developer/answer/14151465, 8 December 2026); the page does not say whether organisation accounts are exempt. Start that clock early. |
| Upload keystore | Generate once with `keytool`, keep two offline copies | Use Play App Signing: Google holds the real signing key and the upload key can be replaced if lost. Names only: a keystore file and the four settings `storeFile`, `storePassword`, `keyAlias`, `keyPassword`, read from a properties file whose path is in `IR_UPLOAD_PROPERTIES` (default `~/.config/interesting-rocks/upload.properties`, never in the repository). In CI they are the context variables `ANDROID_UPLOAD_KEYSTORE_BASE64`, `ANDROID_UPLOAD_STORE_PASSWORD`, `ANDROID_UPLOAD_KEY_ALIAS`, `ANDROID_UPLOAD_KEY_PASSWORD`. Without them a release build is left unsigned and says so. |
| Sign-in link domain files | Host `assetlinks.json` with the Play app-signing certificate's fingerprint | Otherwise the emailed link opens in the browser, not the app. A debug build never verifies; its link opens in the browser or is pasted. |
| Store listing | Name, short and full description, icon 512 px, feature graphic, phone screenshots, category, contact email | Drafts can be written for the owner to paste; the images need a device or emulator run. |
| Privacy policy address | A public, non-PDF web address | Required in the Data safety form even for an app that collects nothing, and required in the app and on the listing if background location is used (https://support.google.com/googleplay/android-developer/answer/10787469 and answer/9799150, 8 December 2026). A draft can be provided; hosting it is the owner's. |
| Data safety answers | The form in Play Console | Declare what leaves the phone: the email address for sign-in, reports, any position the person attaches to a report, and any crash logs. On-device processing of position is not declared; location sent off the phone is, as precise location. Drafted answers can be prepared from the built app's real network calls. |
| Background-location declaration | The permissions declaration form, a video of 30 seconds or less, an in-app disclosure shown before the runtime prompt, the privacy policy | Required because the nearby-alert feature needs `ACCESS_BACKGROUND_LOCATION`. The form names one feature only; reviewers ask if the app works without it; every active track, including testing tracks, is reviewed (https://support.google.com/googleplay/android-developer/answer/9799150, 8 December 2026). Design consequence: the app must work fully with foreground location only, and background alerts must be a clearly separate, optional step; if the declaration is refused, release without it. |
| Content rating and target audience | Questionnaires in Play Console | Quick; the owner's account is needed. |
| Push (only if used) | A Firebase project and its Android config file | Debug builds and CI work without it; the file is gitignored. |
| iOS (only if wanted) | Apple Developer Program membership, team id, an app record, distribution certificate and profile, an App Store Connect API key | Not needed for anything in this outline. They would be CircleCI context variables. Marked UNVERIFIED throughout. |
| Public server | An address with a certificate, and a way to send mail | The release build points at it; until it exists the app works with everything that needs no server. |

Order the owner can work in: (1) confirm the application id, (2) create the Play account and start the closed-test clock,
(3) generate the upload key, (4) host the privacy policy, (5) fill the Data safety and background-location forms from the
drafts, (6) approve the first tagged release in CircleCI.

## 7. Scripts this outline assumes will exist

`scripts/version.mjs`, `scripts/check-versions.mjs`, `scripts/check-no-secrets.mjs`, `scripts/check-apk.mjs`,
`scripts/check-bundle.mjs`, `scripts/check-on-device.mjs`, `.githooks/pre-commit`, a `VERSION` file, an `.gitattributes`
with `gradlew text eol=lf`. Each is small, framework-free and has its own unit test in `core/` or `scripts/`.
