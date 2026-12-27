-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
-keepattributes *Annotation*
-keepclassmembers class androidx.media3.exoplayer.hls.HlsMediaSource$Factory {
    public <init>(androidx.media3.datasource.DataSource$Factory);
}
# Keep Media3 video effects, OpenGL frame processors, and video graph factories (loaded via reflection by ExoPlayer)
-keep class androidx.media3.effect.** { *; }
-keep class androidx.media3.exoplayer.video.** { *; }
-keep class androidx.media3.common.Effect { *; }
-keep class * implements androidx.media3.common.Effect { *; }
-keep class androidx.media3.common.VideoGraph* { *; }
-keep class androidx.media3.common.PreviewingVideoGraph* { *; }
-keep class androidx.media3.common.VideoFrameProcessor* { *; }
-keep class com.kfdx.mobile.KfdxMobileActivity$JsBridge { *; }
-keep class androidx.media3.exoplayer.hls.offline.HlsDownloader { *; }
-dontwarn okhttp3.**
-dontwarn okio.**
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**
-dontwarn java.lang.instrument.**
