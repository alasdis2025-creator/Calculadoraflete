package com.alas.fleet.aviso

import android.Manifest
import android.annotation.SuppressLint
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.view.ViewGroup
import android.webkit.GeolocationPermissions
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.core.content.FileProvider
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.Promise
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import java.io.File

class Archivos : FileProvider()

/**
 * El panel de la oficina dentro de la app: las mismas pantallas que la web, para quien no maneja.
 * Solo abre la dirección del sistema: lo demás va al navegador, porque la página recibe la sesión.
 */
@SuppressLint("SetJavaScriptEnabled", "ViewConstructor")
class PanelView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val onPanel by EventDispatcher()
  private var web: WebView? = null
  private var abierta = ""
  var url = ""
  @Volatile var sesion = ""
  /** Usuario y contraseña recién escritos: la página los usa una vez, para poder entrar sin servidor, y se olvidan. */
  @Volatile var clave = ""

  private fun avisar(tipo: String, dato: String = "") { post { onPanel(mapOf("tipo" to tipo, "dato" to dato)) } }
  private fun propia(u: Uri) = Uri.parse(url).let { it.scheme == u.scheme && it.host == u.host && it.port == u.port }

  fun preparar() {
    if (url.isEmpty() || abierta == url) return
    abierta = url
    val w = web ?: try { crear() } catch (e: Exception) { avisar("sin-visor"); return }
    web = w
    w.loadUrl(url)
  }

  private fun crear() = WebView(context).apply {
    layoutParams = LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
    setBackgroundColor(Color.parseColor("#DCE3F4"))
    overScrollMode = OVER_SCROLL_NEVER
    settings.apply {
      javaScriptEnabled = true
      domStorageEnabled = true
      mediaPlaybackRequiresUserGesture = false
      allowFileAccess = false
      allowContentAccess = false
      // Como en el navegador: el tamaño de letra del teléfono no desarma las pantallas.
      textZoom = 100
      userAgentString = "$userAgentString ALASFleetApp"
    }
    webViewClient = object : WebViewClient() {
      override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest): Boolean {
        if (propia(r.url)) return false
        if (r.isForMainFrame && r.url.scheme in listOf("https", "http", "tel", "mailto")) afuera(r.url)
        return true
      }
      override fun onReceivedError(v: WebView, r: WebResourceRequest, e: WebResourceError) { if (r.isForMainFrame) avisar("sin-red") }
      override fun onRenderProcessGone(v: WebView, d: RenderProcessGoneDetail): Boolean { soltar(); avisar("caido"); return true }
    }
    webChromeClient = object : WebChromeClient() {
      override fun onGeolocationPermissionsShowPrompt(origin: String, cb: GeolocationPermissions.Callback) {
        val permisos = this@PanelView.appContext.permissions
        if (permisos == null || !propia(Uri.parse(origin))) { cb.invoke(origin, false, false); return }
        val pedir = arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
        if (permisos.hasGrantedPermissions(*pedir)) { cb.invoke(origin, true, false); return }
        permisos.askForPermissions({ post { cb.invoke(origin, permisos.hasGrantedPermissions(Manifest.permission.ACCESS_COARSE_LOCATION), false) } }, *pedir)
      }
    }
    // La app nueva se baja con el navegador, igual que siempre.
    setDownloadListener { u, _, _, _, _ -> if (u.startsWith("http")) afuera(Uri.parse(u)) }
    addJavascriptInterface(Puente(), "AlasApp")
    this@PanelView.addView(this)
  }

  private fun afuera(u: Uri) { try { (appContext.currentActivity ?: return).startActivity(Intent(Intent.ACTION_VIEW, u)) } catch (e: Exception) { /* no hay con qué abrirlo */ } }

  /** true: cerró un cuadro o volvió una pantalla. false: ya estaba en la primera. */
  fun atras(p: Promise) {
    val w = web ?: return p.resolve(false)
    w.evaluateJavascript("!!(window.alasAtras&&window.alasAtras())") { r ->
      if (r == "true") p.resolve(true) else if (w.canGoBack()) { w.goBack(); p.resolve(true) } else p.resolve(false)
    }
  }
  /** Encendió el GPS o dio el permiso: la página lo vuelve a mirar. */
  fun revisar() { web?.evaluateJavascript("document.dispatchEvent(new Event('visibilitychange'))", null) }
  fun soltar() { val w = web ?: return; web = null; abierta = ""; removeView(w); w.destroy() }

  /** Lo que la página le puede pedir al teléfono. Corre fuera del hilo de la pantalla. */
  inner class Puente {
    @JavascriptInterface fun sesion(): String = sesion
    @JavascriptInterface fun clave(): String = clave.also { clave = "" }
    /** La página renovó la sesión, o la cerró (`texto` vacío). */
    @JavascriptInterface fun cambio(texto: String, vencida: Boolean) { sesion = texto; if (texto.isEmpty()) avisar(if (vencida) "vencida" else "salir") else avisar("sesion", texto) }
    @JavascriptInterface fun lista() = avisar("lista")
    @JavascriptInterface fun gps() = avisar("gps")
    @JavascriptInterface fun pantalla(prendida: Boolean) { post { web?.keepScreenOn = prendida } }
    /** Guarda en Descargas y lo abre. "abierto", "guardado" (no hay con qué abrirlo) o "" si no se pudo. */
    @JavascriptInterface fun guardar(nombre: String, tipo: String, datos: String): String = try {
      val u = guardar(nombre.replace(Regex("[\\\\/:*?\"<>|\\p{Cntrl}]"), "_").takeLast(120), tipo, Base64.decode(datos, Base64.DEFAULT))
      try {
        (appContext.currentActivity ?: throw IllegalStateException()).startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(u, tipo).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
        "abierto"
      } catch (e: Exception) { "guardado" }
    } catch (e: Exception) { "" }
  }

  private fun guardar(nombre: String, tipo: String, bytes: ByteArray): Uri {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      val r = context.contentResolver
      val u = r.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, ContentValues().apply { put(MediaStore.Downloads.DISPLAY_NAME, nombre); put(MediaStore.Downloads.MIME_TYPE, tipo) })!!
      try { r.openOutputStream(u)!!.use { it.write(bytes) } } catch (e: Exception) { r.delete(u, null, null); throw e }
      return u
    }
    val f = File(context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)!!, nombre)
    f.writeBytes(bytes)
    return FileProvider.getUriForFile(context, "${context.packageName}.archivos", f)
  }
}
