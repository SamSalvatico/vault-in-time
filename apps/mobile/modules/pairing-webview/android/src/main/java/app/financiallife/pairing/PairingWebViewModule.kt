package app.financiallife.pairing

import android.annotation.SuppressLint
import android.content.Context
import android.net.Uri
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import java.io.ByteArrayInputStream
import java.io.FileNotFoundException

private const val origin = "https://appassets.androidplatform.net"
private const val document = "$origin/pairing/index.html"
private const val bridgeName = "PairingHost"
private const val maxMessageSize = 32768
private const val contentPolicy = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; " +
  "connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

class PairingWebViewModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("PairingWebView")
    View(PairingWebView::class) {
      Events("onMessage", "onUnavailable")
      AsyncFunction("send") { view: PairingWebView, message: String -> view.send(message) }
      OnViewDestroys { view -> view.dispose() }
    }
  }
}

class PairingWebView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val onMessage by EventDispatcher()
  private val onUnavailable by EventDispatcher()
  private var web: WebView? = null
  private var reply: JavaScriptReplyProxy? = null

  private val assets = WebViewAssetLoader.Builder().addPathHandler("/pairing/") { path ->
    val mime = when (path) {
      "index.html" -> "text/html"
      "pairing.js" -> "text/javascript"
      "matrix_sdk_crypto_wasm_bg.wasm" -> "application/wasm"
      else -> return@addPathHandler denied()
    }
    val body = try {
      context.assets.open("pairing/$path")
    } catch (_: FileNotFoundException) {
      return@addPathHandler denied()
    }
    WebResourceResponse(mime, if (path.endsWith(".wasm")) null else "UTF-8", 200, "OK",
      mapOf("Content-Security-Policy" to contentPolicy, "X-Content-Type-Options" to "nosniff", "Cache-Control" to "no-store"), body)
  }.build()

  @SuppressLint("SetJavaScriptEnabled")
  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    if (web != null) return
    if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
      onUnavailable(emptyMap<String, Any>())
      return
    }
    val view = WebView(context)
    web = view
    view.settings.apply {
      javaScriptEnabled = true
      allowFileAccess = false
      allowContentAccess = false
      blockNetworkLoads = true
      domStorageEnabled = false
    }
    view.webViewClient = object : WebViewClient() {
      override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true

      override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse {
        if (request.method != "GET" || request.url.scheme != "https" ||
          request.url.encodedAuthority != Uri.parse(origin).encodedAuthority ||
          request.url.encodedQuery != null ||
          (request.isForMainFrame && request.url.toString() != document)) return denied()
        return assets.shouldInterceptRequest(request.url) ?: denied()
      }

      override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
        dispose()
        onUnavailable(emptyMap<String, Any>())
        return true
      }
    }
    WebViewCompat.addWebMessageListener(view, bridgeName, setOf(origin)) { source, message, sender, main, channel ->
      if (main && sender.toString() == origin && source === web && source.url == document) {
        val data = message.data
        if (data != null && data.length <= maxMessageSize) {
          reply = channel
          onMessage(mapOf("message" to data))
        }
      }
    }
    addView(view, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    view.loadUrl(document)
  }

  fun send(message: String) {
    require(message.length <= maxMessageSize)
    val channel = checkNotNull(reply) { "Device approval is unavailable" }
    channel.postMessage(message)
  }

  fun dispose() {
    val view = web ?: return
    web = null
    reply = null
    removeView(view)
    WebViewCompat.removeWebMessageListener(view, bridgeName)
    view.destroy()
  }

  private fun denied() = WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden",
    emptyMap(), ByteArrayInputStream(byteArrayOf()))
}
