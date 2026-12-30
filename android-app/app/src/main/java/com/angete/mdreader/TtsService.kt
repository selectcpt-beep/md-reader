package com.angete.mdreader

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder

/**
 * 朗读期间让进程保持前台（切到后台不被回收）。
 * 只负责前台通知，真正的播放在 TtsManager 里。
 */
class TtsService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val chId = "tts_playback"
        val nm = getSystemService(NotificationManager::class.java)
        if (nm != null && nm.getNotificationChannel(chId) == null) {
            nm.createNotificationChannel(
                NotificationChannel(chId, "朗读播放", NotificationManager.IMPORTANCE_LOW)
            )
        }
        val notif: Notification = Notification.Builder(this, chId)
            .setContentTitle("MD Reader 正在朗读")
            .setContentText("回到应用可暂停或停止")
            .setSmallIcon(android.R.drawable.ic_media_play)
            .setOngoing(true)
            .build()
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(1, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
        } else {
            startForeground(1, notif)
        }
        // 服务已被要求停止（或还没开始播就停了）时：startForeground 已调过（满足系统契约），立刻收工
        if (!TtsManager.isPlaying()) {
            stopForeground(true)
            stopSelf()
        }
        return START_NOT_STICKY
    }
}
