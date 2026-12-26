plugins {
    id("com.android.library")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.kfdx.mobile"
    compileSdk = 35

    defaultConfig {
        minSdk = 24
        consumerProguardFiles("consumer-rules.pro")
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    api("androidx.core:core-ktx:1.15.0")
    api("androidx.core:core-splashscreen:1.0.1")
    api("androidx.appcompat:appcompat:1.7.0")
    api("androidx.webkit:webkit:1.12.1")

    // Media3 ExoPlayer (HLS + OkHttp DoH + Offline DownloadService + Session + Effects)
    api("androidx.media3:media3-exoplayer:1.5.1")
    api("androidx.media3:media3-exoplayer-hls:1.5.1")
    api("androidx.media3:media3-datasource-okhttp:1.5.1")
    api("androidx.media3:media3-database:1.5.1")
    api("androidx.media3:media3-ui:1.5.1")
    api("androidx.media3:media3-session:1.5.1")
    api("androidx.media3:media3-effect:1.5.1")

    // OkHttp with DNS-over-HTTPS
    api("com.squareup.okhttp3:okhttp:4.12.0")
    api("com.squareup.okhttp3:okhttp-dnsoverhttps:4.12.0")
}
