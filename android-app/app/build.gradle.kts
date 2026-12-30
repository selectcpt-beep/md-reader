import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// 云希 Edge TTS 的 Worker 地址 / token 不提交仓库：放 local.properties（已 gitignore）或 CI 环境变量
val localProps = Properties().apply {
    val f = rootProject.file("local.properties")
    if (f.exists()) f.inputStream().use { load(it) }
}
val edgeTtsBase = localProps.getProperty("edge.tts.base") ?: System.getenv("EDGE_TTS_BASE") ?: ""
val edgeTtsToken = localProps.getProperty("edge.tts.token") ?: System.getenv("EDGE_TTS_TOKEN") ?: ""
val edgeTtsVoice = localProps.getProperty("edge.tts.voice") ?: "zh-CN-YunxiNeural"

android {
    namespace = "com.angete.mdreader"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.angete.mdreader"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "0.1.0"
        buildConfigField("String", "EDGE_TTS_BASE", "\"$edgeTtsBase\"")
        buildConfigField("String", "EDGE_TTS_TOKEN", "\"$edgeTtsToken\"")
        buildConfigField("String", "EDGE_TTS_VOICE", "\"$edgeTtsVoice\"")
    }

    buildFeatures {
        buildConfig = true
    }

    buildTypes {
        release {
            isMinifyEnabled = false
        }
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
    implementation("androidx.documentfile:documentfile:1.0.1")
}
