plugins {
    `java-library`
}

dependencies {
    // Typed failures (su.onno.error, ValidationException, CommandRejectedException, …) live in core.
    api(project(":onno-framework"))

    implementation(libs.spring.boot.autoconfigure)
    implementation(libs.spring.boot.starter.web)
    implementation(libs.spring.tx)

    testImplementation(libs.spring.boot.starter.test)
    testImplementation(libs.spring.security.core)
    testRuntimeOnly(libs.junit.platform.launcher)
}
