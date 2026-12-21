package expo.modules.apkinstaller

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import android.provider.Settings
import androidx.core.content.FileProvider
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.BufferedInputStream
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

class ApkInstallerModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exception("React context not available")

  private val executor = Executors.newSingleThreadExecutor()

  override fun definition() = ModuleDefinition {
    Name("ApkInstaller")

    Events("onApkDownloadProgress")

    Function("canRequestPackageInstalls") {
      canInstallUnknownApps()
    }

    Function("openInstallPermissionSettings") {
      openPermissionSettings()
    }

    AsyncFunction("installApkFromUrl") { url: String, fileName: String, authHeader: String?, acceptHeader: String?, promise: Promise ->
      if (!url.startsWith("https://") && !url.startsWith("http://")) {
        promise.reject("ERR_INVALID_URL", "APK URL must use http or https", null)
        return@AsyncFunction
      }

      if (!canInstallUnknownApps()) {
        promise.resolve(mapOf("status" to "needs_permission"))
        return@AsyncFunction
      }

      executor.execute {
        try {
          val apkFile = downloadApkToCache(url, fileName, authHeader, acceptHeader)
          launchInstaller(apkFile)
          promise.resolve(mapOf("status" to "launched", "path" to apkFile.absolutePath))
        } catch (e: Exception) {
          promise.reject("ERR_APK_INSTALL", e.message ?: "Failed to install APK", e)
        }
      }
    }
  }

  private fun canInstallUnknownApps(): Boolean {
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      context.packageManager.canRequestPackageInstalls()
    } else {
      true
    }
  }

  private fun openPermissionSettings(): Boolean {
    return try {
      val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES).apply {
          data = Uri.parse("package:${context.packageName}")
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
      } else {
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
          data = Uri.parse("package:${context.packageName}")
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
      }
      context.startActivity(intent)
      true
    } catch (_: Exception) {
      false
    }
  }

  private fun sanitizeFileName(raw: String): String {
    val cleaned = raw.trim().replace(Regex("[^a-zA-Z0-9._-]"), "_")
    val base = if (cleaned.isEmpty()) "release.apk" else cleaned
    return if (base.endsWith(".apk", ignoreCase = true)) base else "$base.apk"
  }

  private fun downloadApkToCache(
    rawUrl: String,
    rawFileName: String,
    authHeader: String?,
    acceptHeader: String?
  ): File {
    val safeName = sanitizeFileName(rawFileName)
    val installDir = File(context.cacheDir, "apk_installs")
    if (!installDir.exists()) {
      installDir.mkdirs()
    } else {
      installDir.listFiles()?.forEach { old ->
        if (old.isFile) old.delete()
      }
    }

    val initialUrl = URL(rawUrl)
    val initialHost = initialUrl.host
    var currentUrl = initialUrl
    var connection: HttpURLConnection? = null

    try {
      var redirects = 0
      while (true) {
        val conn = (currentUrl.openConnection() as HttpURLConnection).apply {
          instanceFollowRedirects = false
          connectTimeout = 20_000
          readTimeout = 60_000
          requestMethod = "GET"
          setRequestProperty("User-Agent", "GitPulse-Android")
          if (currentUrl.host.equals(initialHost, ignoreCase = true)) {
            if (!authHeader.isNullOrBlank()) {
              setRequestProperty("Authorization", authHeader)
            }
            if (!acceptHeader.isNullOrBlank()) {
              setRequestProperty("Accept", acceptHeader)
            }
          }
        }
        connection = conn

        val code = conn.responseCode
        if (code in listOf(
            HttpURLConnection.HTTP_MOVED_PERM,
            HttpURLConnection.HTTP_MOVED_TEMP,
            HttpURLConnection.HTTP_SEE_OTHER,
            307,
            308
          )
        ) {
          val location = conn.getHeaderField("Location")
          conn.disconnect()
          if (location.isNullOrBlank()) {
            throw Exception("Redirect missing Location header ($code)")
          }
          redirects++
          if (redirects > 8) {
            throw Exception("Too many redirects")
          }
          currentUrl = URL(currentUrl, location)
          continue
        }

        if (code !in 200..299) {
          conn.disconnect()
          throw Exception("HTTP $code downloading $safeName")
        }
        break
      }

      val conn = connection ?: throw Exception("No active connection")
      val totalBytes = conn.contentLengthLong
      val targetFile = File(installDir, safeName)
      var bytesRead = 0L
      var lastEmitMs = 0L

      BufferedInputStream(conn.inputStream, 16 * 1024).use { input ->
        FileOutputStream(targetFile).use { output ->
          val buffer = ByteArray(16 * 1024)
          while (true) {
            val read = input.read(buffer)
            if (read == -1) break
            output.write(buffer, 0, read)
            bytesRead += read
            val now = SystemClock.elapsedRealtime()
            if (now - lastEmitMs >= 150) {
              lastEmitMs = now
              val progress = if (totalBytes > 0) (bytesRead.toDouble() / totalBytes.toDouble()).coerceIn(0.0, 1.0) else -1.0
              sendEvent(
                "onApkDownloadProgress",
                mapOf(
                  "url" to rawUrl,
                  "fileName" to safeName,
                  "bytesRead" to bytesRead.toDouble(),
                  "totalBytes" to totalBytes.toDouble(),
                  "progress" to progress
                )
              )
            }
          }
          output.flush()
        }
      }

      if (targetFile.length() <= 0L) {
        throw Exception("Downloaded APK is empty")
      }

      sendEvent(
        "onApkDownloadProgress",
        mapOf(
          "url" to rawUrl,
          "fileName" to safeName,
          "bytesRead" to bytesRead.toDouble(),
          "totalBytes" to totalBytes.toDouble(),
          "progress" to 1.0
        )
      )

      return targetFile
    } finally {
      connection?.disconnect()
    }
  }

  private fun launchInstaller(apkFile: File) {
    val authority = "${context.packageName}.apkinstaller.fileprovider"
    val contentUri = FileProvider.getUriForFile(context, authority, apkFile)
    val intent = Intent(Intent.ACTION_VIEW).apply {
      setDataAndType(contentUri, "application/vnd.android.package-archive")
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
    context.startActivity(intent)
  }
}
