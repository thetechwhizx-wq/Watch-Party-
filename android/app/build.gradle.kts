plugins {
  id("com.android.application") version "8.7.3"
  id("org.jetbrains.kotlin.android") version "2.0.21"
}
android {
  namespace = "com.watchparty"
  compileSdk = 35
  defaultConfig { applicationId = "com.watchparty"; minSdk = 26; targetSdk = 34; versionCode = 3; versionName = "0.2.1" }
  compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
  kotlinOptions { jvmTarget = "17" }
  sourceSets["main"].assets.srcDirs("src/main/assets", "../../extension") // reuse sync.js
}
dependencies {
  implementation("androidx.webkit:webkit:1.12.1")
  implementation("com.squareup.okhttp3:okhttp:4.12.0")
}
