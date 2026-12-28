plugins {
    java
    id("org.springframework.boot") version "3.5.16" apply false
    id("io.spring.dependency-management") version "1.1.7" apply false
    // Publishes the open-source modules to Maven Central (Central Portal). Applied only to the
    // published subprojects below; the host (CENTRAL_PORTAL) and signing are driven by the
    // SONATYPE_HOST / RELEASE_SIGNING_ENABLED properties in gradle.properties.
    id("com.vanniktech.maven.publish") version "0.37.0" apply false
}

// The version a build publishes. Release pipelines pass an explicit version via the
// `releaseVersion` Gradle property or the `RELEASE_VERSION` env var. When neither is set
// (the common case for a local `publishToMavenLocal`), default to a `-SNAPSHOT` version so a
// local build can never collide with — and silently shadow — a released tag in mavenLocal.
// See issue #31: a bare `0.1.0` default meant a HEAD build published to mavenLocal masked the
// genuinely older released `0.1.0`, breaking consumers that later switched the same coordinate
// back to the registry.
val releaseVersion = providers.gradleProperty("releaseVersion")
    .orElse(providers.environmentVariable("RELEASE_VERSION"))
    .orElse("2.0.0-SNAPSHOT")

allprojects {
    // Maven coordinate group. Artifacts publish to Maven Central under the `su.onno` namespace,
    // verified on the Central Portal via ownership of the `onno.su` domain. The groupId, the Java
    // package root (`su.onno.*`) and the Gradle plugin id (`su.onno.ui`) are all aligned, so
    // consumers write `su.onno:onno-framework-starter:<ver>` and `import su.onno...`.
    group = "su.onno"
    version = releaseVersion.get()

    repositories {
        mavenCentral()
    }
}

subprojects {
    apply(plugin = "java")

java {
        sourceCompatibility = JavaVersion.VERSION_21
        targetCompatibility = JavaVersion.VERSION_21
        toolchain {
            languageVersion.set(JavaLanguageVersion.of(21))
        }
    }

    tasks.withType<JavaCompile> {
        options.encoding = "UTF-8"
        options.compilerArgs.add("-parameters")
    }

    tasks.withType<Test> {
        useJUnitPlatform()
    }

    // Tomcat and Jackson arrive through the Spring Boot starters at the version that Boot release
    // was built with. These constraints raise them to the patched versions in the catalog, and are
    // published with each module. An app using io.spring.dependency-management overrides them with
    // Boot's own versions, so it also sets `tomcat.version` and `jackson-bom.version` (see example
    // and docs/CONSUMING.md).
    dependencies {
        constraints {
            listOf(
                rootProject.libs.tomcat.embed.core,
                rootProject.libs.tomcat.embed.el,
                rootProject.libs.tomcat.embed.websocket,
                rootProject.libs.jackson.databind,
            ).forEach { add("implementation", it) }
        }
    }
}

// ---------------------------------------------------------------------------
// Maven Central publishing
// ---------------------------------------------------------------------------
// One convention for every published open-source module instead of a per-module `publishing {}`
// block. The vanniktech plugin auto-creates the sources + javadoc jars, signs the artifacts
// (RELEASE_SIGNING_ENABLED, skipped for -SNAPSHOT) and targets the Central Portal
// (SONATYPE_HOST=CENTRAL_PORTAL) — see gradle.properties. Here we only supply the shared POM
// metadata Central requires; the per-module name/description comes from the map below.
//
// `example` is not published; the `su.onno.ui` Gradle plugin lives in a separate included build and is
// released on its own.
val publishedModules = mapOf(
    "onno-framework" to "Core domain model, JDBI persistence, and entity-change events for the onno ERP toolkit.",
    "onno-framework-starter" to "Spring Boot autoconfiguration for the onno core: datasource, JDBC repositories, JobRunr background jobs, and the transport-neutral query/command/access service layer.",
    "onno-error-starter" to "Shared RFC 9457 HTTP error contract (problem+json) for onno Spring MVC controllers and API security filters.",
    "onno-web-starter" to "Web layer for onno: the generic REST API, live events and the endpoints the React UI calls over the core service layer; serves the bundled default UI.",
    "onno-auth-starter" to "Authentication starter for onno: in-memory and OIDC / OAuth2 (Keycloak, Zitadel) single sign-on.",
    "onno-mcp-starter" to "Model Context Protocol (MCP) server starter exposing onno query and command services to AI agents.",
    "onno-import-starter" to "Data import starter for onno: xlsx / csv ingestion into catalogs and documents.",
    "onno-print-starter" to "Print forms for onno: fill Word (.docx) and Excel (.xlsx) templates from catalog and document records.",
    "onno-crm-channels-starter" to "Opt-in Telegram, Gmail, Instagram and WhatsApp adapters for the onno CRM inbox.",
    "onno-archunit" to "ArchUnit rules for applications built on onno: posting outside Spring transactions, record-scoped controllers, framework-neutral domain classes and paged collection endpoints.",
    "onno-crm-starter" to "Reusable CRM module for onno with customers, opportunities, unified inboxes, comments, activity timelines, and a packaged workspace UI.",
)

configure(subprojects.filter { it.name in publishedModules.keys }) {
    apply(plugin = "com.vanniktech.maven.publish")

    // AGPL §4/§6: every conveyed jar carries the license, the linking exception and the notice.
    tasks.withType<Jar>().configureEach {
        from(rootProject.files("LICENSE", "LICENSE-EXCEPTION", "NOTICE")) { into("META-INF") }
    }

    configure<com.vanniktech.maven.publish.MavenPublishBaseExtension> {
        pom {
            name.set(project.name)
            description.set(publishedModules.getValue(project.name))
            inceptionYear.set("2025")
            url.set("https://github.com/onno-erp/onno-framework")
            licenses {
                license {
                    name.set("GNU Affero General Public License v3.0 only, with the onno Linking Exception 1.0")
                    url.set("https://github.com/onno-erp/onno-framework/blob/main/LICENSE-EXCEPTION")
                    distribution.set("repo")
                }
            }
            developers {
                developer {
                    id.set("onno-erp")
                    name.set("onno-erp")
                    url.set("https://github.com/onno-erp")
                }
            }
            scm {
                url.set("https://github.com/onno-erp/onno-framework")
                connection.set("scm:git:https://github.com/onno-erp/onno-framework.git")
                developerConnection.set("scm:git:ssh://git@github.com/onno-erp/onno-framework.git")
            }
        }
    }

    // The onno Maven repository (Reposilite at repo.onno.su, artifacts in S3). Pre-releases are
    // published here only; full releases go to Maven Central and are copied here too, so a fresh core
    // resolves right away instead of waiting for Central to sync. The repository name stays
    // "onnoCloud" so the CI task names (publish…ToOnnoCloudRepository) are unchanged. The PUT is
    // authenticated by the publish credential (CI secrets ONNO_REGISTRY_USER/ONNO_REGISTRY_TOKEN).
    // Defined unconditionally — it's only exercised by `publish…ToOnnoCloudRepository`, so a local
    // `publishToMavenLocal` (no token) is unaffected.
    val onnoRegistryUrl = providers.gradleProperty("onnoRegistryUrl")
        .orElse(providers.environmentVariable("ONNO_REGISTRY_URL"))
        .orElse("https://repo.onno.su/releases").get()
    val onnoRegistryUser = providers.gradleProperty("onnoRegistryUser")
        .orElse(providers.environmentVariable("ONNO_REGISTRY_USER"))
        .orElse("publisher").get()
    val onnoRegistryToken = providers.gradleProperty("onnoRegistryToken")
        .orElse(providers.environmentVariable("ONNO_REGISTRY_TOKEN"))
        .orElse("").get()
    configure<org.gradle.api.publish.PublishingExtension> {
        repositories {
            maven {
                name = "onnoCloud"
                setUrl(onnoRegistryUrl)
                isAllowInsecureProtocol = onnoRegistryUrl.startsWith("http://")
                credentials {
                    username = onnoRegistryUser
                    password = onnoRegistryToken
                }
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Community integrations catalog
// ---------------------------------------------------------------------------
// INTEGRATIONS.md is *generated* from community/registry.json (the source of truth). Edit the JSON,
// then run `./gradlew generateIntegrationsDoc` and commit both files. Validation uses Gradle's
// bundled groovy-json, so it needs no extra dependency.
tasks.register("checkCommunityRegistry") {
    group = "verification"
    description = "Validate community/registry.json against its public schema contract."
    val registryFile = layout.projectDirectory.file("community/registry.json")
    inputs.file(registryFile)
    doLast {
        @Suppress("UNCHECKED_CAST")
        val root = groovy.json.JsonSlurper().parse(registryFile.asFile) as? Map<String, Any?>
            ?: throw GradleException("community/registry.json must contain a JSON object")
        val rootKeys = setOf("\$schema", "integrations")
        val unexpectedRoot = root.keys - rootKeys
        if (unexpectedRoot.isNotEmpty()) {
            throw GradleException("community/registry.json has unknown root keys: $unexpectedRoot")
        }
        @Suppress("UNCHECKED_CAST")
        val integrations = root["integrations"] as? List<Map<String, Any?>>
            ?: throw GradleException("community/registry.json must contain an integrations array")
        val required = setOf("name", "description", "author", "repository", "category",
            "onnoVersion", "license", "status")
        val allowed = required + setOf("homepage", "coordinates", "tags")
        val categories = setOf("connector", "spi", "ui", "skill", "library")
        val statuses = setOf("active", "experimental", "unmaintained")
        val coordinates = Regex("""^[^:\s]+:[^:\s]+(:[^:\s]+)?$""")
        val names = mutableSetOf<String>()
        val repositories = mutableSetOf<String>()

        fun text(row: Map<String, Any?>, key: String, index: Int, max: Int? = null): String {
            val value = row[key] as? String
                ?: throw GradleException("integrations[$index].$key must be a string")
            if (value.isBlank()) throw GradleException("integrations[$index].$key must not be blank")
            if (max != null && value.length > max) {
                throw GradleException("integrations[$index].$key exceeds $max characters")
            }
            return value
        }

        integrations.forEachIndexed { index, row ->
            val missing = required - row.keys
            val unexpected = row.keys - allowed
            if (missing.isNotEmpty()) throw GradleException("integrations[$index] is missing $missing")
            if (unexpected.isNotEmpty()) throw GradleException("integrations[$index] has unknown keys $unexpected")
            val name = text(row, "name", index, 80)
            text(row, "description", index, 280)
            text(row, "author", index)
            text(row, "onnoVersion", index)
            text(row, "license", index)
            val repository = text(row, "repository", index)
            if (!repository.startsWith("https://") && !repository.startsWith("http://")) {
                throw GradleException("integrations[$index].repository must be an HTTP(S) URL")
            }
            (row["homepage"] as? String)?.let {
                if (!it.startsWith("https://") && !it.startsWith("http://")) {
                    throw GradleException("integrations[$index].homepage must be an HTTP(S) URL")
                }
            }
            if (row["category"] !in categories) {
                throw GradleException("integrations[$index].category must be one of $categories")
            }
            if (row["status"] !in statuses) {
                throw GradleException("integrations[$index].status must be one of $statuses")
            }
            (row["coordinates"] as? String)?.let {
                if (!coordinates.matches(it)) {
                    throw GradleException("integrations[$index].coordinates is not group:artifact[:version]")
                }
            }
            row["tags"]?.let { raw ->
                val tags = raw as? List<*>
                    ?: throw GradleException("integrations[$index].tags must be an array")
                if (tags.any { it !is String || it.isBlank() } || tags.toSet().size != tags.size) {
                    throw GradleException("integrations[$index].tags must contain unique non-blank strings")
                }
            }
            if (!names.add(name.lowercase())) throw GradleException("Duplicate integration name: $name")
            if (!repositories.add(repository.lowercase())) {
                throw GradleException("Duplicate integration repository: $repository")
            }
        }
        logger.lifecycle("community/registry.json is valid (${integrations.size} integration(s)).")
    }
}

tasks.register("generateIntegrationsDoc") {
    group = "documentation"
    description = "Regenerate INTEGRATIONS.md from community/registry.json"
    dependsOn("checkCommunityRegistry")

    val registryFile = layout.projectDirectory.file("community/registry.json")
    val outputFile = layout.projectDirectory.file("INTEGRATIONS.md")
    inputs.file(registryFile)
    outputs.file(outputFile)

    doLast {
        @Suppress("UNCHECKED_CAST")
        val data = groovy.json.JsonSlurper().parse(registryFile.asFile) as Map<String, Any?>
        @Suppress("UNCHECKED_CAST")
        val integrations = (data["integrations"] as? List<Map<String, Any?>>).orEmpty()

        // Display order + heading + blurb per category (keys match registry.schema.json).
        val categories = linkedMapOf(
            "connector" to ("Connectors" to "Integrations that bind onno to an external system."),
            "spi" to ("SPI implementations" to "Pluggable implementations of framework contracts (storage, mail, auth, …)."),
            "ui" to ("UI extensions" to "Custom widgets, pages, and actions."),
            "skill" to ("Agent skills & plugins" to "Skills/plugins that make AI agents good at a domain."),
            "library" to ("Libraries & tools" to "General helpers built on the framework.")
        )

        fun cell(value: Any?): String = (value as? String ?: "").replace("|", "\\|")

        val sb = StringBuilder()
        sb.appendLine("<!-- GENERATED FILE — do not edit by hand.")
        sb.appendLine("     Source of truth: community/registry.json")
        sb.appendLine("     Regenerate:      ./gradlew generateIntegrationsDoc -->")
        sb.appendLine()
        sb.appendLine("# Community integrations")
        sb.appendLine()
        sb.appendLine("Third-party integrations the community has built on onno-framework. These projects are")
        sb.appendLine("maintained by their authors and are not endorsed by the onno-framework team — review before use.")
        sb.appendLine()
        sb.appendLine("> **Want to add yours?** Build it with [docs/EXTENDING.md](docs/EXTENDING.md), then add an entry")
        sb.appendLine("> to [`community/registry.json`](community/registry.json) and run `./gradlew generateIntegrationsDoc`.")
        sb.appendLine("> See [CONTRIBUTING.md](CONTRIBUTING.md#listing-a-community-integration).")
        sb.appendLine()

        if (integrations.isEmpty()) {
            sb.appendLine("## No integrations listed yet")
            sb.appendLine()
            sb.appendLine("Be the first — see [docs/EXTENDING.md](docs/EXTENDING.md) and open a PR adding your project to")
            sb.appendLine("[`community/registry.json`](community/registry.json).")
        } else {
            for ((key, meta) in categories) {
                val rows = integrations
                    .filter { it["category"] == key }
                    .sortedBy { (it["name"] as? String)?.lowercase() ?: "" }
                if (rows.isEmpty()) continue
                sb.appendLine("## ${meta.first}")
                sb.appendLine()
                sb.appendLine(meta.second)
                sb.appendLine()
                sb.appendLine("| Name | Description | Install | onno | License | Status |")
                sb.appendLine("| --- | --- | --- | --- | --- | --- |")
                for (row in rows) {
                    val name = row["name"] as? String ?: ""
                    val repo = row["repository"] as? String ?: ""
                    val nameCell = if (repo.isNotBlank()) "[${cell(name)}]($repo)" else cell(name)
                    val coords = row["coordinates"] as? String
                    val install = if (!coords.isNullOrBlank()) "`${coords}`" else "—"
                    sb.appendLine(
                        "| $nameCell | ${cell(row["description"])} | $install | " +
                            "${cell(row["onnoVersion"])} | ${cell(row["license"])} | ${cell(row["status"])} |"
                    )
                }
                sb.appendLine()
            }
        }

        outputFile.asFile.writeText(sb.toString().trimEnd() + "\n")
        logger.lifecycle("Wrote ${outputFile.asFile.relativeTo(projectDir)} (${integrations.size} integration(s)).")
    }
}
// ---------------------------------------------------------------------------
// Generated configuration reference  (docs/CONFIGURATION.md)
// ---------------------------------------------------------------------------
// The property / type / default / meaning grid in docs/CONFIGURATION.md is GENERATED from each
// starter's `META-INF/spring-configuration-metadata.json` — emitted on every build by
// spring-boot-configuration-processor from the `@ConfigurationProperties` field Javadoc. The
// generator never invents content: descriptions come from the Javadoc, defaults from the metadata.
// Editorial prose (section intros, cross-references) lives under docs/_config/ and is merged in.
//
//   ./gradlew generateConfigDocs   # rewrite docs/CONFIGURATION.md from the metadata
//   ./gradlew checkConfigDocs      # fail if it drifted (wired into `check`)
//
// Missing a default the processor can't see (set in a constructor, not a field initializer)? Add it
// to that module's src/main/resources/META-INF/additional-spring-configuration-metadata.json — the
// canonical Spring mechanism — rather than hand-editing the table here.

val configDocFile = file("docs/CONFIGURATION.md")
val configNotesDir = file("docs/_config")

// Render order + human section titles. One entry per published starter that owns `onno.*` props.
val configModuleProjects = listOf(
    "onno-framework-starter", "onno-web-starter", "onno-auth-starter", "onno-mcp-starter",
    "onno-import-starter", "onno-print-starter", "onno-crm-channels-starter",
)

// Make property descriptions deterministic. spring-boot-configuration-processor reads each
// `@ConfigurationProperties` field's Javadoc into the metadata's `description`, but two Gradle
// optimisations silently defeat it on the property-owning modules:
//   * INCREMENTAL annotation processing wraps `Elements.getDocComment()` so it returns null — the
//     processor then emits names/types with blank descriptions.
//   * the BUILD CACHE can restore a stale metadata JSON produced before a Javadoc edit.
// Either makes `generateConfigDocs` / `checkConfigDocs` flaky. Forcing a non-incremental, uncached
// compile on just these small modules makes the processor read the doc comments fresh every run, so
// the generated docs are complete and identical across machines/CI.
configure(subprojects.filter { it.name in configModuleProjects }) {
    // Only the main compile emits spring-configuration-metadata.json, so scope this to compileJava
    // and leave test compilation on the fast incremental/cached path.
    tasks.named<JavaCompile>("compileJava") {
        options.isIncremental = false
        outputs.cacheIf { false }
    }
}
val configModuleTitles = mapOf(
    "onno-framework-starter" to "Core — `onno-framework-starter` (`OnnoProperties` prefix `onno`, `WebProperties` prefix `onno.web`, `RecordAccessProperties` prefix `onno.access.records`)",
    "onno-web-starter" to "Web — `onno-web-starter` (`UiProperties` prefix `onno.ui`, `UpdateProperties` prefix `onno.web.update-check`, `MediaProperties` prefix `onno.media`, `CommentProperties` prefix `onno.comments`)",
    "onno-auth-starter" to "Auth — `onno-auth-starter` (`OnnoAuthProperties`, prefix `onno.auth`)",
    "onno-mcp-starter" to "MCP — `onno-mcp-starter` (`OnnoMcpProperties`, prefix `onno.mcp`)",
    "onno-import-starter" to "Import — `onno-import-starter` (`OnnoImportProperties`, prefix `onno.import`)",
    "onno-print-starter" to "Print — `onno-print-starter` (`OnnoPrintProperties`, prefix `onno.print`)",
)

// Collapse a fully-qualified type to readable simple names: java.util.List<java.lang.String> -> List<String>,
// su.onno.auth.OnnoAuthProperties$Mode -> Mode. Only identifier runs are rewritten; <,> are kept.
fun simplifyConfigType(type: String?): String {
    if (type.isNullOrBlank()) return ""
    return Regex("[A-Za-z0-9_.$]+").replace(type) { m -> m.value.substringAfterLast('.').substringAfterLast('$') }
}

// Replace Javadoc inline tags with plain text, brace-aware so {@code {baseUrl}} survives.
fun stripJavadocTags(input: String): String {
    val sb = StringBuilder()
    var i = 0
    while (i < input.length) {
        if (input.startsWith("{@", i)) {
            val space = input.indexOf(' ', i)
            var depth = 0
            var close = -1
            var j = i
            while (j < input.length) {
                val c = input[j]
                if (c == '{') depth++ else if (c == '}') { depth--; if (depth == 0) { close = j; break } }
                j++
            }
            if (space == -1 || close == -1 || space > close) { sb.append(input[i]); i++; continue }
            val tag = input.substring(i + 2, space).trim()
            val content = input.substring(space + 1, close).trim()
            when (tag) {
                "link", "linkplain" -> sb.append(content.substringBefore("(").substringAfterLast('.').substringAfterLast('#').trim())
                "code" -> sb.append('`').append(content).append('`')
                else -> sb.append(content) // literal, value, …
            }
            i = close + 1
        } else { sb.append(input[i]); i++ }
    }
    return sb.toString()
}

fun renderConfigDefault(value: Any?): String = when (value) {
    null -> "—"
    is List<*> -> if (value.isEmpty()) "—" else value.joinToString(", ") { "`$it`" }
    else -> "`$value`"
}

// Javadoc <p> paragraph breaks are dropped: a table cell can't hold paragraphs, and VitePress's Vue
// compiler rejects the unclosed <p> as "Element is missing end tag".
fun cleanConfigDescription(raw: String?): String =
    stripJavadocTags(raw ?: "").replace(Regex("</?p\\s*/?>", RegexOption.IGNORE_CASE), " ")
        .replace("|", "\\|").replace(Regex("\\s+"), " ").trim()

@Suppress("UNCHECKED_CAST")
fun renderConfigDocs(): String {
    val sb = StringBuilder()
    sb.append("# Configuration Reference\n\n")
    sb.append("<!-- GENERATED FILE — do not edit by hand.\n")
    sb.append("     Tables come from each starter's spring-configuration-metadata.json (the\n")
    sb.append("     @ConfigurationProperties Javadoc). Prose comes from docs/_config/. Regenerate with\n")
    sb.append("     `./gradlew generateConfigDocs`; `./gradlew check` fails if this file drifts. -->\n\n")

    file("$configNotesDir/intro.md").takeIf { it.exists() }?.let { sb.append(it.readText().trim()).append("\n\n") }

    val slurper = groovy.json.JsonSlurper()
    for (proj in configModuleProjects) {
        val json = file("$proj/build/classes/java/main/META-INF/spring-configuration-metadata.json")
        if (!json.exists()) throw GradleException("Missing config metadata for $proj ($json). Run `:$proj:classes` first.")
        val parsed = slurper.parse(json) as Map<String, Any?>
        val props = (parsed["properties"] as? List<Map<String, Any?>> ?: emptyList())
            .filter { (it["name"] as? String)?.startsWith("onno") == true }
            .sortedBy { it["name"] as String }

        sb.append("## ").append(configModuleTitles[proj] ?: proj).append("\n\n")
        sb.append("| Property | Type | Default | Meaning |\n| --- | --- | --- | --- |\n")
        for (p in props) {
            val type = simplifyConfigType(p["type"] as? String)
            sb.append("| `").append(p["name"] as String).append("` | ")
                // Backtick the type: it reads as code, and keeps generics like `List<String>` from
                // being parsed as HTML tags by Markdown renderers (e.g. VitePress's Vue compiler).
                .append(if (type.isBlank()) "" else "`$type`").append(" | ")
                .append(renderConfigDefault(p["defaultValue"])).append(" | ")
                .append(cleanConfigDescription(p["description"] as? String)).append(" |\n")
        }
        sb.append("\n")
        file("$configNotesDir/notes/$proj.md").takeIf { it.exists() }?.let { sb.append(it.readText().trim()).append("\n\n") }
    }

    file("$configNotesDir/appendix.md").takeIf { it.exists() }?.let { sb.append(it.readText().trim()).append("\n") }
    return sb.toString().trimEnd() + "\n"
}

tasks.register("generateConfigDocs") {
    group = "documentation"
    description = "Regenerate docs/CONFIGURATION.md from the starters' spring-configuration-metadata.json."
    configModuleProjects.forEach { dependsOn(":$it:compileJava") }
    inputs.dir(configNotesDir)
    // The rendered tables come from each starter's generated metadata; without these inputs a
    // Javadoc-only change leaves the task UP-TO-DATE and the doc stale.
    inputs.files(configModuleProjects.map { file("$it/build/classes/java/main/META-INF/spring-configuration-metadata.json") })
        .optional()
    outputs.file(configDocFile)
    doLast {
        configDocFile.writeText(renderConfigDocs())
        logger.lifecycle("Wrote ${configDocFile.relativeTo(projectDir)} from @ConfigurationProperties metadata.")
    }
}

tasks.register("checkConfigDocs") {
    group = "verification"
    description = "Fail if docs/CONFIGURATION.md is out of sync with the @ConfigurationProperties metadata."
    configModuleProjects.forEach { dependsOn(":$it:compileJava") }
    doLast {
        val expected = renderConfigDocs()
        val actual = if (configDocFile.exists()) configDocFile.readText() else ""
        if (expected != actual) {
            throw GradleException(
                "docs/CONFIGURATION.md is out of date with the @ConfigurationProperties metadata.\n" +
                "Run `./gradlew generateConfigDocs` and commit the result."
            )
        }
        logger.lifecycle("docs/CONFIGURATION.md is in sync with the configuration metadata.")
    }
}

// Make the drift guard part of the standard verification lifecycle.
tasks.named("check") { dependsOn("checkConfigDocs", "checkCommunityRegistry") }

// ---------------------------------------------------------------------------
// Formal models (docs/formal) — TLA+ checked by TLC
// ---------------------------------------------------------------------------
// Deliberately NOT part of `check`: the first run downloads the pinned tla2tools.jar from GitHub
// (into build/tla), so offline builds stay green. Run it when touching the process engine.
tasks.register<Exec>("checkFormalModels") {
    group = "verification"
    description = "Model-check docs/formal/*.tla with TLC (downloads the pinned tla2tools.jar on first run)."
    commandLine("bash", file("docs/formal/check.sh").absolutePath, "--counterexamples")
    inputs.files(fileTree("docs/formal"))
}

// ---------------------------------------------------------------------------
// Aggregated Javadoc  (build/docs/javadoc) — the API reference for the docs site
// ---------------------------------------------------------------------------
// One combined Javadoc tree across the published modules. The docs workflow copies the output under
// the MkDocs site at /api, so the site's "Reference → Java API (Javadoc)" link resolves. Evaluating
// children first makes each module's `main` source set available here at configuration time.
evaluationDependsOnChildren()

tasks.register<Javadoc>("aggregateJavadoc") {
    group = "documentation"
    description = "Build combined Javadoc for the published modules into build/docs/javadoc."
    setDestinationDir(layout.buildDirectory.dir("docs/javadoc").get().asFile)

    val mains = subprojects
        .filter { it.name in publishedModules.keys }
        .map { it.extensions.getByType<SourceSetContainer>()["main"] }
    source(mains.map { it.allJava })
    classpath = files(mains.map { it.compileClasspath }, mains.map { it.output })
    subprojects.filter { it.name in publishedModules.keys }.forEach { dependsOn("${it.path}:classes") }

    title = "onno-framework API"
    (options as StandardJavadocDocletOptions).apply {
        encoding = "UTF-8"
        addBooleanOption("Xdoclint:reference", true)
        addBooleanOption("Werror", true)
    }
    isFailOnError = true
}
