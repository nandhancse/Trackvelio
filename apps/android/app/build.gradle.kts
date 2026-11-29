plugins {
    id("com.android.application") version "8.13.2"
    id("org.jetbrains.kotlin.android") version "2.3.21"
    id("org.jetbrains.kotlin.plugin.compose") version "2.3.21"
}

android {
    namespace = "com.trackvelio.app"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.trackvelio.app"
        minSdk = 24
        targetSdk = 36
        versionCode = 1
        versionName = "0.1.0"

        val controllerUrl = providers.gradleProperty("trackvelio.controllerUrl")
            .orElse("http://127.0.0.1:5173/?connect=1")
            .get()
        val quotedUrl = controllerUrl.replace("\\", "\\\\").replace("\"", "\\\"")
        buildConfigField("String", "CONTROLLER_URL", "\"$quotedUrl\"")

        val apiUrl = providers.gradleProperty("trackvelio.apiUrl").orElse("").get()
        val quotedApiUrl = apiUrl.replace("\\", "\\\\").replace("\"", "\\\"")
        buildConfigField("String", "PAIRING_API_URL", "\"$quotedApiUrl\"")
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
    }
}

dependencies {
    implementation(platform("androidx.compose:compose-bom:2026.02.01"))
    implementation("androidx.activity:activity-compose:1.10.1")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.material3:material3")
}
