package com.alas.fleet.aviso

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.BitmapFactory
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.webkit.WebSettings
import androidx.core.app.NotificationCompat
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec
import kotlin.math.PI
import kotlin.math.exp
import kotlin.math.sin

class Aviso : Record {
  @Field val title: String = ""
  @Field val body: String = ""
  @Field val more: String? = null
  @Field val startedMs: Double = 0.0
  /** 0 a 100. Sin trayecto conocido no se dibuja la barra. */
  @Field val progress: Int? = null
  @Field val size: String = "GRANDE"
}

/**
 * Viste la notificación fija que Android exige mientras se registra el viaje. No crea otra: cambia la que ya puso
 * expo-location, que es la que mantiene viva a la app. También abre los dos ajustes que evitan que el sistema la corte.
 */
class AvisoViajeModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("AvisoViaje")

    /** false: la notificación del viaje todavía no está puesta. */
    Function("mostrar") { a: Aviso -> mostrar(a) }

    /** Notas seguidas: frecuencia, inicio, duración y volumen de cada una. */
    Function("sonar") { notas: List<Double> -> sonar(notas) }

    /** Huella de la contraseña, para reconocerla sin servidor. Fuera del hilo de la pantalla: tarda a propósito. */
    AsyncFunction("derivar") { clave: String, sal: String, vueltas: Int -> derivar(clave, sal, vueltas) }

    /** El cartel de Android para dejar a la app sin límite de batería. */
    Function("pedirBateria") {
      abrir(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:${context.packageName}")))
    }

    /** null: esta marca no lo pide. Si no, si la persona ya pasó por esa pantalla: Android no deja leer cómo quedó. */
    Function("inicioAutomatico") {
      if (pantallas().isEmpty()) null else notas().getBoolean(VISTO, false)
    }
    /** Versión del navegador interno de Android, que dibuja el panel. 0: no hay. */
    Function("visor") {
      try { Regex("Chrome/(\\d+)").find(WebSettings.getDefaultUserAgent(context))?.groupValues?.get(1)?.toInt() ?: 0 } catch (e: Exception) { 0 }
    }

    View(PanelView::class) {
      Events("onPanel")
      Prop("url") { v: PanelView, x: String -> v.url = x }
      Prop("sesion") { v: PanelView, x: String -> v.sesion = x }
      Prop("clave") { v: PanelView, x: String -> v.clave = x }
      OnViewDidUpdateProps { v: PanelView -> v.preparar() }
      OnViewDestroys { v: PanelView -> v.soltar() }
      AsyncFunction("atras") { v: PanelView, p: Promise -> v.atras(p) }
      AsyncFunction("revisar") { v: PanelView -> v.revisar() }
    }

    Function("abrirInicioAutomatico") {
      val ok = pantallas().any { (paquete, clase) -> abrir(Intent().setComponent(ComponentName(paquete, clase))) } ||
        abrir(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${context.packageName}")))
      if (ok) notas().edit().putBoolean(VISTO, true).apply()
      ok
    }
  }

  private fun sonar(notas: List<Double>) {
    SONIDO.execute {
      try {
        val total = notas.chunked(4).filter { it.size == 4 }
        val muestras = ShortArray(((total.maxOfOrNull { it[1] + it[2] } ?: return@execute).coerceAtMost(2.0) * HZ).toInt() + HZ / 50)
        val suma = DoubleArray(muestras.size)
        for ((hz, inicio, largo, volumen) in total) {
          val desde = (inicio * HZ).toInt()
          val cuantas = (largo * HZ).toInt()
          for (i in 0 until cuantas) {
            if (desde + i >= suma.size) break
            val s = i.toDouble() / HZ
            // Entra en 6 ms y se apaga sola: sin golpes al empezar ni al terminar.
            val forma = if (s < 0.006) s / 0.006 else exp(-6.0 * (s - 0.006) / largo) * (1.0 - i.toDouble() / cuantas)
            suma[desde + i] += sin(2.0 * PI * hz * s) * volumen * forma
          }
        }
        for (i in suma.indices) muestras[i] = (suma[i].coerceIn(-1.0, 1.0) * Short.MAX_VALUE).toInt().toShort()
        val pista = AudioTrack.Builder()
          // Sonido de la interfaz: con el teléfono en silencio o vibración, Android no lo deja sonar.
          .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ASSISTANCE_SONIFICATION).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
          .setAudioFormat(AudioFormat.Builder().setSampleRate(HZ).setEncoding(AudioFormat.ENCODING_PCM_16BIT).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
          .setTransferMode(AudioTrack.MODE_STATIC).setBufferSizeInBytes(muestras.size * 2).build()
        pista.write(muestras, 0, muestras.size)
        pista.play()
        SONIDO.schedule({ pista.release() }, muestras.size * 1000L / HZ + 300, TimeUnit.MILLISECONDS)
      } catch (e: Exception) {
        // Sin sonido se trabaja igual.
      }
    }
  }

  /** null: este teléfono no puede calcularla, y sin servidor no se entra. */
  private fun derivar(clave: String, sal: String, vueltas: Int): String? = try {
    val bytes = ByteArray(sal.length / 2) { sal.substring(it * 2, it * 2 + 2).toInt(16).toByte() }
    SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(PBEKeySpec(clave.toCharArray(), bytes, vueltas, 256)).encoded.joinToString("") { "%02x".format(it) }
  } catch (e: Exception) {
    null
  }

  private fun notas() = context.getSharedPreferences("alas_aviso", Context.MODE_PRIVATE)

  private fun abrir(intent: Intent): Boolean = try {
    val activity = appContext.currentActivity
    if (activity != null) activity.startActivity(intent) else context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    true
  } catch (e: RuntimeException) {
    // No existe en este modelo, o la marca no deja abrirla desde afuera.
    false
  } catch (e: Exception) {
    false
  }

  /** Marcas que cortan las apps en segundo plano aunque tengan la batería sin límite. Cambian según la versión: se prueban en orden. */
  private fun pantallas(): List<Pair<String, String>> = when (Build.MANUFACTURER.lowercase()) {
    "xiaomi", "redmi", "poco" -> listOf("com.miui.securitycenter" to "com.miui.permcenter.autostart.AutoStartManagementActivity")
    "huawei" -> listOf(
      "com.huawei.systemmanager" to "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity",
      "com.huawei.systemmanager" to "com.huawei.systemmanager.optimize.process.ProtectActivity"
    )
    "honor" -> listOf("com.hihonor.systemmanager" to "com.hihonor.systemmanager.startupmgr.ui.StartupNormalAppListActivity")
    "oppo", "realme", "oneplus" -> listOf(
      "com.coloros.safecenter" to "com.coloros.safecenter.startupapp.StartupAppListActivity",
      "com.coloros.safecenter" to "com.coloros.safecenter.permission.startup.StartupAppListActivity",
      "com.oneplus.security" to "com.oneplus.security.chainlaunch.view.ChainLaunchAppListActivity"
    )
    "vivo", "iqoo" -> listOf(
      "com.vivo.permissionmanager" to "com.vivo.permissionmanager.activity.BgStartUpManagerActivity",
      "com.iqoo.secure" to "com.iqoo.secure.ui.phoneoptimize.BgStartUpManager"
    )
    else -> emptyList()
  }

  private fun mostrar(a: Aviso): Boolean {
    val c = context
    val manager = c.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    val live = manager.activeNotifications.firstOrNull { it.notification.flags and Notification.FLAG_FOREGROUND_SERVICE != 0 } ?: return false
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && manager.getNotificationChannel(CANAL) == null) {
      // Importancia normal pero sin sonido: así se ve en la pantalla bloqueada también si el teléfono esconde las silenciosas.
      manager.createNotificationChannel(NotificationChannel(CANAL, "Viaje en curso", NotificationManager.IMPORTANCE_DEFAULT).apply {
        description = "Se ve mientras dura el viaje"
        setSound(null, null)
        enableVibration(false)
        setShowBadge(false)
        lockscreenVisibility = Notification.VISIBILITY_PUBLIC
      })
    }
    val icon = c.resources.getIdentifier("notification_icon", "drawable", c.packageName).takeIf { it != 0 } ?: c.applicationInfo.icon
    val truck = when (a.size) { "CHICO" -> R.drawable.aviso_chico; "ABIERTO" -> R.drawable.aviso_abierto; else -> R.drawable.aviso_grande }
    val builder = NotificationCompat.Builder(c, CANAL)
      .setSmallIcon(icon)
      .setLargeIcon(BitmapFactory.decodeResource(c.resources, truck))
      .setContentTitle(a.title)
      .setContentText(a.body)
      .setStyle(NotificationCompat.BigTextStyle().bigText(if (a.more == null) a.body else "${a.body}\n${a.more}"))
      .setSubText("Viaje en curso")
      .setColor(0xFF0D5B83.toInt())
      .setColorized(true)
      .setCategory(NotificationCompat.CATEGORY_NAVIGATION)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setPriority(NotificationCompat.PRIORITY_DEFAULT)
      .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setShowWhen(true)
      .setWhen(a.startedMs.toLong())
      .setUsesChronometer(true)
    a.progress?.let { builder.setProgress(100, it.coerceIn(0, 100), false) }
    c.packageManager.getLaunchIntentForPackage(c.packageName)?.let {
      it.flags = Intent.FLAG_ACTIVITY_SINGLE_TOP
      builder.setContentIntent(PendingIntent.getActivity(c, 0, it, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE))
    }
    manager.notify(live.tag, live.id, builder.build())
    return true
  }

  private companion object {
    const val CANAL = "viaje"
    const val VISTO = "inicio_automatico_visto"
    const val HZ = 44_100
    /** Un solo hilo: los toques seguidos no se pisan con la pantalla. */
    val SONIDO: ScheduledExecutorService = Executors.newSingleThreadScheduledExecutor()
  }
}
