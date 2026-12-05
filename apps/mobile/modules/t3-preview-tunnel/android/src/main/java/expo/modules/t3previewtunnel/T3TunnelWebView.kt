package expo.modules.t3previewtunnel

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.os.Handler
import android.os.Looper
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.ProfileStore
import androidx.webkit.ProxyConfig
import androidx.webkit.ProxyController
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import kotlin.math.abs

@SuppressLint("SetJavaScriptEnabled")
class T3TunnelWebView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  override val shouldUseAndroidLayout = true

  private val onAccessRequest by EventDispatcher()
  private val onNavigationChange by EventDispatcher()
  private val onLoadError by EventDispatcher()
  private val onPageScroll by EventDispatcher()
  private val main = Handler(Looper.getMainLooper())
  private var webView: WebView? = null
  private var listener: SocksListener? = null
  private var proxied = false
  private var pendingUrl: String? = null
  private var loading = false
  private var environmentId: String? = null
  private var reportedScrollY = 0f

  fun setEnvironment(environmentId: String) {
    if (environmentId == this.environmentId) return
    destroyWebView()
    this.environmentId = environmentId
    if (!WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) {
      fail("This WebView cannot keep environments apart. Update Android System WebView.")
      return
    }
    val profile = "t3-preview-tunnel-$environmentId"
    ProfileStore.getInstance().getOrCreateProfile(profile)
    val webView = WebView(context)
    WebViewCompat.setProfile(webView, profile)
    webView.settings.javaScriptEnabled = true
    webView.settings.domStorageEnabled = true
    webView.webViewClient = object : WebViewClient() {
      override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) = report(true)
      override fun onPageFinished(view: WebView, url: String?) = report(false)
      override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) =
        report(null)

      override fun onReceivedError(
        view: WebView,
        request: WebResourceRequest,
        error: WebResourceError
      ) {
        if (request.isForMainFrame) {
          fail(error.description.toString(), request.url.toString(), listener?.lastFailure)
        }
      }
    }
    webView.webChromeClient = object : WebChromeClient() {
      override fun onReceivedTitle(view: WebView, title: String?) = report(null)
    }
    webView.setOnScrollChangeListener { _, _, scrollY, _, _ -> reportScroll(scrollY) }
    addView(webView, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    this.webView = webView
    pendingUrl?.let { loadUrl(it) }
  }

  private fun fail(description: String, url: String = "", failure: TunnelFailure? = null) {
    onLoadError(
      mapOf(
        "code" to -1,
        "description" to description,
        "url" to url,
        "cause" to (failure?.cause ?: "")
      )
    )
  }

  private fun reportScroll(scrollY: Int) {
    val y = scrollY / resources.displayMetrics.density
    val moved = abs(y - reportedScrollY) >= SCROLL_STEP_DP
    if (!moved && !(y == 0f && reportedScrollY != 0f)) return
    reportedScrollY = y
    onPageScroll(mapOf("y" to y))
  }

  private fun report(nowLoading: Boolean?) {
    val webView = webView ?: return
    if (nowLoading != null) loading = nowLoading
    onNavigationChange(
      mapOf(
        "url" to (webView.url ?: ""),
        "title" to (webView.title ?: ""),
        "loading" to loading,
        "canGoBack" to webView.canGoBack(),
        "canGoForward" to webView.canGoForward()
      )
    )
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    if (!WebViewFeature.isFeatureSupported(WebViewFeature.PROXY_OVERRIDE)) {
      fail("This WebView cannot route localhost.")
      return
    }
    val listener = SocksListener {
      TunnelAccess.request { requestId ->
        main.post { onAccessRequest(mapOf("requestId" to requestId)) }
      }
    }
    this.listener = listener
    val onSet = Runnable {
      main.post {
        if (this.listener !== listener) return@post
        proxied = true
        pendingUrl?.let { loadUrl(it) }
      }
    }
    for (scheme in listOf("socks5", "socks")) {
      val config = ProxyConfig.Builder()
        .addProxyRule("$scheme://127.0.0.1:${listener.port}")
        .addBypassRule("*")
        .removeImplicitRules()
        .build()
      val set = runCatching {
        ProxyController.getInstance().setProxyOverride(config, { it.run() }, onSet)
      }
      if (set.isSuccess) return
    }
    fail("This WebView cannot route localhost.")
  }

  override fun onDetachedFromWindow() {
    super.onDetachedFromWindow()
    if (listener != null) {
      ProxyController.getInstance().clearProxyOverride({ it.run() }) {}
    }
    listener?.close()
    listener = null
    proxied = false
  }

  fun destroyWebView() {
    webView?.let {
      removeView(it)
      it.destroy()
    }
    webView = null
  }

  fun loadUrl(url: String) {
    val webView = webView
    if (!proxied || webView == null) {
      pendingUrl = url
      return
    }
    pendingUrl = null
    webView.loadUrl(url)
  }

  fun goBack() = main.post { webView?.goBack() }
  fun goForward() = main.post { webView?.goForward() }
  fun reload() = main.post { webView?.reload() }

  private companion object {
    const val SCROLL_STEP_DP = 24f
  }
}
