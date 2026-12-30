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

// 固定签名：CI 包与手机已装版本同签名 → app 内下载新版可直接覆盖安装
val ksPath = localProps.getProperty("ks.path") ?: System.getenv("KEYSTORE_PATH") ?: ""
val ksFile = if (ksPath.isNotEmpty()) file(ksPath) else null
val ksStorePass = localProps.getProperty("ks.storePassword") ?: System.getenv("KEYSTORE_PASSWORD") ?: "android"
val ksAlias = localProps.getProperty("ks.keyAlias") ?: System.getenv("KEYSTORE_ALIAS") ?: "androiddebugkey"
val ksKeyPass = localProps.getProperty("ks.keyPassword") ?: System.getenv("KEYSTORE_KEY_PASSWORD") ?: "android"

android {
    namespace = "com.angete.mdreader"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.angete.mdreader"
        minSdk = 26
        targetSdk = 35
        versionCode = 7
        versionName = "0.1.6"
        buildConfigField("String", "EDGE_TTS_BASE", "\"$edgeTtsBase\"")
        buildConfigField("String", "EDGE_TTS_TOKEN", "\"$edgeTtsToken\"")
        buildConfigField("String", "EDGE_TTS_VOICE", "\"$edgeTtsVoice\"")
    }

    signingConfigs {
        if (ksFile != null && ksFile.exists()) {
            create("stable") {
                storeFile = ksFile
                storePassword = ksStorePass
                keyAlias = ksAlias
                keyPassword = ksKeyPass
            }
        }
    }

    buildFeatures {
        buildConfig = true
    }

    buildTypes {
        debug {
            if (ksFile != null && ksFile.exists()) signingConfig = signingConfigs.getByName("stable")
        }
        release {
            isMinifyEnabled = false
            if (ksFile != null && ksFile.exists()) signingConfig = signingConfigs.getByName("stable")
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
    implementation("androidx.core:core:1.13.1")
}
