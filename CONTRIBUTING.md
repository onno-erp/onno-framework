# Contributing to onno-framework

Thanks for helping build onno-framework. There are two ways to contribute, and they have different
bars:

- **[Contribute code](#contributing-code)** to the framework, a starter, or the example app.
- **[List a community integration](#listing-a-community-integration)** you built on top of the
  framework — your own published project, added to the catalog.

By contributing you agree your contributions are licensed under the repository's
[GNU Affero General Public License v3.0](LICENSE) with the
[onno Linking Exception](LICENSE-EXCEPTION) (AGPL-3.0-only). Changes to existing files and new
files you add stay under those terms.

## Contributing code

### Develop & verify

Use Vite and a separate backend for the normal edit loop. After `npm install` at the repository
root, run `npm run dev:backend`, `npm run dev:watch`, and `npm run dev` in separate terminals;
open **http://localhost:5173**. If a backend already runs on 8091, frontend work needs only
`npm run dev`. React pages, styles and shared UI sources hot-reload without rebuilding jars.
The Java watcher recompiles the application and regenerates its typed UI model; DevTools
restarts the development backend. Keep the existing `example/data/bookstore` database.
See [the intended development workflow](docs/RUNNING.md#intended-development-workflow) for
backend switching and framework dependency reload limits.

Run verification checks before handing back a change:

```bash
./gradlew clean check          # compile + test everything, incl. the example app and frontend
./gradlew publishToMavenLocal  # verify the artifacts are consumable (sources, javadoc, POM)
```

Narrower loops: `./gradlew :onno-framework:test` for core changes,
`./gradlew :onno-web-starter:testFrontend :onno-web-starter:buildFrontend` for `@onno/ui` changes
(or `npx vitest run` and `npx tsc --noEmit -p tsconfig.app.json` in `onno-ui/` after one `npm install`
at the repository root). Java 21 is required (the Gradle toolchain pins it).

### Keep docs in sync — required

Docs are part of the public surface; update them in the **same change** as the code. The mapping
from "what you changed" to "what to update" is the table in
[AGENTS.md → Keeping Docs In Sync](AGENTS.md#keeping-docs-in-sync). When a doc and the code disagree,
the code wins — fix the doc.

### Generated documentation

`docs/CONFIGURATION.md` is generated from the starters'
`spring-configuration-metadata.json`. Change a configuration property's Javadoc, then regenerate;
never hand-edit its table.

```bash
./gradlew generateConfigDocs
./gradlew checkConfigDocs
```

Preview the complete docs site:

```bash
./gradlew generateConfigDocs aggregateJavadoc
mkdir -p docs/public/api
cp -R build/docs/javadoc/. docs/public/api/
cd docs
npm install
npm run docs:dev
```

### Respect the open-core boundary

This repository is the **open-core** (AGPL-3.0 with the onno Linking Exception, Maven group `su.onno`). Commercial
vertical connectors live in the separate, commercially licensed
[onno-enterprise](https://github.com/onno-erp/onno-enterprise) repo (`su.onno.enterprise`). Don't
add commercial or proprietary code here. See the [License section](README.md#license).

### Pull requests

- Branch from `main`, keep the change focused, and fill in the PR template.
- Make sure `./gradlew clean check` passes and docs are updated.
- New auto-configured beans need a `META-INF/spring/...AutoConfiguration.imports` entry and tests.

### Reporting bugs

Use the issue tracker. For a framework bug, reduce it to the smallest repro (a minimal
catalog/document/posting that triggers it), state the version, what you did, expected vs. actual.
Check for duplicates first.

## Publishing a release

Releases are tag-driven and published by CI to Maven Central. A tag named `vX.Y.Z` publishes version
`X.Y.Z`, verifies the signed artifacts, and creates a GitHub release:

```bash
git tag v5.0.0
git push origin v5.0.0
```

Pre-releases use tags such as `v5.1.0-rc1` or `v5.0.0-alpha.2` (any version with a `-`). They are
published only to the onno Maven repository, `https://repo.onno.su/releases`; full releases go to
Maven Central and are copied there too. The npm packages (`@onno/ui`, `@onno/crm`,
`@onno/crm-channels`, `@onno/print`) are published in the same run at the same version, to the onno
npm registry `https://npm.onno.su/` (and npmjs.org for full releases, when `NPM_TOKEN` is set).
At most `CENTRAL_MONTHLY_RELEASES` (default 4) full releases a month go to Central — its free tier
counts files per month — so test a release as `-rc1` first. Published versions are immutable, so
publishing is intentionally CI-only. See
[`.github/workflows/publish-packages.yml`](.github/workflows/publish-packages.yml) for the required
Central Portal, registry and signing secrets, and [Consuming releases](docs/CONSUMING.md) for the
consumer side.

## Listing a community integration

Built a connector, SPI implementation, UI extension, or skill on the framework? Get it into the
[community catalog](INTEGRATIONS.md). First build it well — see
[docs/EXTENDING.md](docs/EXTENDING.md) for the starter shape, naming/namespace conventions, and the
"definition of done".

### Listing criteria

To be listed, a project must:

- Be **public** and have a **README** describing what it does and how to configure it.
- Have a **declared license** (an SPDX id).
- **Build against a supported onno-framework version** (state which one).
- Use its **own Maven group and Java package** — not `su.onno` or `su.onno.*` (reserved).
- For a starter: be gated by an `onno.<name>.enabled` flag with beans that are
  `@ConditionalOnMissingBean`.

Listed projects are maintained by their authors and are **not endorsed** by the onno-framework team.
Maintainers may decline or remove entries that are abandoned, broken, or misrepresented.

### How to get listed

1. Add an entry to [`community/registry.json`](community/registry.json) — the source of truth. It
   validates against [`community/registry.schema.json`](community/registry.schema.json); see
   [community/README.md](community/README.md) for the field reference and an example.
2. Regenerate the catalog (never edit `INTEGRATIONS.md` by hand):

   ```bash
   ./gradlew generateIntegrationsDoc
   ```

3. Open a PR including **both** `community/registry.json` and the regenerated `INTEGRATIONS.md`.

Prefer not to open a PR? File a
[community integration submission](https://github.com/onno-erp/onno-framework/issues/new?template=integration-submission.yml)
issue with the same details and a maintainer will add it.
