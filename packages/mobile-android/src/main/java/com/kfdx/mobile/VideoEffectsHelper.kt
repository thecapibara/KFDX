package com.kfdx.mobile

import android.graphics.Color
import androidx.annotation.OptIn
import androidx.media3.common.Effect
import androidx.media3.common.util.UnstableApi
import androidx.media3.effect.Contrast
import androidx.media3.effect.HslAdjustment
import androidx.media3.effect.RgbAdjustment
import androidx.media3.effect.SingleColorLut
import org.json.JSONObject
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow

@OptIn(UnstableApi::class)
object VideoEffectsHelper {
    private const val LUT_SIZE = 17

    private fun clamp01(v: Float): Float = min(1f, max(0f, v))

    private fun lerp(a: Float, b: Float, t: Float): Float = a + (b - a) * t

    private fun sCurve(v: Float, strength: Float): Float {
        val s = v * v * (3f - 2f * v)
        return lerp(v, s, strength)
    }

    private fun adjustSat(r: Float, g: Float, b: Float, sat: Float): FloatArray {
        val y = 0.2126f * r + 0.7152f * g + 0.0722f * b
        return floatArrayOf(lerp(y, r, sat), lerp(y, g, sat), lerp(y, b, sat))
    }

    private fun gradePreset(preset: String, r0: Float, g0: Float, b0: Float): FloatArray {
        var r = r0
        var g = g0
        var b = b0
        when (preset) {
            "kodak_2383" -> {
                val y = 0.2126f * r + 0.7152f * g + 0.0722f * b
                val shadow = clamp01(1f - y * 1.9f)
                val hi = clamp01((y - 0.38f) * 1.7f)
                r = sCurve(r, 0.50f) - shadow * 0.02f + hi * 0.08f
                g = sCurve(g, 0.48f) + hi * 0.03f
                b = sCurve(b, 0.46f) + shadow * 0.045f - hi * 0.07f
                val s = adjustSat(r, g, b, 1.14f)
                r = s[0]; g = s[1]; b = s[2]
            }
            "teal_orange" -> {
                val y = 0.2126f * r + 0.7152f * g + 0.0722f * b
                val shadow = clamp01(1f - y * 1.8f)
                val highlight = clamp01((y - 0.35f) * 1.6f)
                r = sCurve(r, 0.38f) - shadow * 0.10f + highlight * 0.11f
                g = sCurve(g, 0.36f) + shadow * 0.03f + highlight * 0.03f
                b = sCurve(b, 0.36f) + shadow * 0.12f - highlight * 0.10f
                val s = adjustSat(r, g, b, 1.18f)
                r = s[0]; g = s[1]; b = s[2]
            }
            "fuji_eterna" -> {
                r = 0.05f + r * 0.91f * 0.97f
                g = 0.05f + g * 0.91f * 1.01f
                b = 0.05f + b * 0.91f * 1.03f
                val s = adjustSat(r, g, b, 0.82f)
                r = s[0]; g = s[1]; b = s[2]
            }
            "warm_vintage" -> {
                val y = 0.2126f * r + 0.7152f * g + 0.0722f * b
                val shadow = clamp01(1f - y * 2.0f)
                r = r * 1.12f + 0.04f + shadow * 0.02f
                g = g * 1.02f + 0.02f + shadow * 0.01f
                b = b * 0.78f
                val s = adjustSat(r, g, b, 0.86f)
                r = s[0]; g = s[1]; b = s[2]
            }
            "anime_vivid" -> {
                r = sCurve(r, 0.35f) * 1.03f
                g = sCurve(g, 0.35f) * 1.02f
                b = sCurve(b, 0.35f) * 1.04f
                val s = adjustSat(r, g, b, 1.42f)
                r = s[0]; g = s[1]; b = s[2]
            }
            "neo_noir" -> {
                val y = clamp01(0.2126f * r + 0.7152f * g + 0.0722f * b)
                val c = sCurve(y, 0.75f)
                r = c * 0.96f
                g = c * 0.99f
                b = c * 1.05f
            }
            "oled_cinema" -> {
                r = lerp(r.pow(1.18f), sCurve(r, 0.55f), 0.5f)
                g = lerp(g.pow(1.18f), sCurve(g, 0.55f), 0.5f)
                b = lerp(b.pow(1.18f), sCurve(b, 0.55f), 0.5f)
                val s = adjustSat(r, g, b, 1.14f)
                r = s[0]; g = s[1]; b = s[2]
            }
        }
        return floatArrayOf(clamp01(r), clamp01(g), clamp01(b))
    }

    private fun buildLut(preset: String, intensityPct: Int): SingleColorLut? {
        if (preset.isBlank() || preset == "none" || intensityPct <= 0) return null
        val t = clamp01(intensityPct / 100f)
        val cube = Array(LUT_SIZE) { Array(LUT_SIZE) { IntArray(LUT_SIZE) } }
        val denom = (LUT_SIZE - 1).toFloat()
        for (ri in 0 until LUT_SIZE) {
            val r0 = ri / denom
            for (gi in 0 until LUT_SIZE) {
                val g0 = gi / denom
                for (bi in 0 until LUT_SIZE) {
                    val b0 = bi / denom
                    val graded = gradePreset(preset, r0, g0, b0)
                    val rr = (clamp01(lerp(r0, graded[0], t)) * 255f + 0.5f).toInt().coerceIn(0, 255)
                    val gg = (clamp01(lerp(g0, graded[1], t)) * 255f + 0.5f).toInt().coerceIn(0, 255)
                    val bb = (clamp01(lerp(b0, graded[2], t)) * 255f + 0.5f).toInt().coerceIn(0, 255)
                    cube[ri][gi][bi] = Color.rgb(rr, gg, bb)
                }
            }
        }
        return SingleColorLut.createFromCube(cube)
    }

    fun buildEffects(configJson: String): List<Effect> {
        if (configJson.isBlank()) return emptyList()
        return try {
            val obj = JSONObject(configJson)
            if (!obj.optBoolean("enabled", false)) return emptyList()

            val effects = mutableListOf<Effect>()
            val preset = obj.optString("lutPreset", "none")
            val lutIntensity = obj.optInt("lutIntensity", 70)
            buildLut(preset, lutIntensity)?.let { effects.add(it) }

            val contrast = obj.optDouble("contrast", 0.0).toFloat()
            if (kotlin.math.abs(contrast) >= 1f) {
                effects.add(Contrast((contrast / 100f).coerceIn(-0.8f, 0.8f)))
            }

            val sat = obj.optDouble("saturation", 0.0).toFloat()
            if (kotlin.math.abs(sat) >= 1f) {
                effects.add(
                    HslAdjustment.Builder()
                        .adjustSaturation(sat.coerceIn(-100f, 100f))
                        .build()
                )
            }

            val warmth = obj.optDouble("warmth", 0.0).toFloat()
            if (kotlin.math.abs(warmth) >= 1f) {
                val w = (warmth / 200f).coerceIn(-0.25f, 0.25f)
                effects.add(
                    RgbAdjustment.Builder()
                        .setRedScale((1f + w).coerceIn(0.75f, 1.25f))
                        .setBlueScale((1f - w).coerceIn(0.75f, 1.25f))
                        .build()
                )
            }

            effects
        } catch (_: Exception) {
            emptyList()
        }
    }
}
