package com.alas.fleet.aviso

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.app.NotificationCompat
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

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

    /** El cartel de Android para dejar a la app sin límite de batería. */
    Function("pedirBateria") {
      abrir(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:${context.packageName}")))
    }

    /** null: esta marca no lo pide. Si no, si la persona ya pasó por esa pantalla: Android no deja leer cómo quedó. */
    Function("inicioAutomatico") {
      if (pantallas().isEmpty()) null else notas().getBoolean(VISTO, false)
    }
    Function("abrirInicioAutomatico") {
      val ok = pantallas().any { (paquete, clase) -> abrir(Intent().setComponent(ComponentName(paquete, clase))) } ||
        abrir(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${context.packageName}")))
      if (ok) notas().edit().putBoolean(VISTO, true).apply()
      ok
    }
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
  }
}
