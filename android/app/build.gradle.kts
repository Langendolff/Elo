plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "dev.smartband.bridge"
    compileSdk = 35
    defaultConfig {
        applicationId = "dev.smartband.bridge"
        minSdk = 31
        targetSdk = 35
        versionCode = 1
        versionName = "0.1"
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    buildFeatures { aidl = true }
    sourceSets["main"].apply {
        // OsmAnd's AIDL API (vendored), for the Rumo navigation app.
        aidl.srcDirs("../osmand-api/src")
        java.srcDirs("../osmand-api/src")
    }
}
