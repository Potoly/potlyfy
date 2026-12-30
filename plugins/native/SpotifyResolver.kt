package com.oneuimusic.app

import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

data class SpotifyTrackInfo(
    val id: String,
    val title: String,
    val artist: String,
    val durationMs: Long,
    val coverUrl: String,
    val videoId: String = ""
)

data class SpotifyResolvedCollection(
    val type: String, // "track" | "album" | "playlist"
    val title: String,
    val coverUrl: String,
    val tracks: List<SpotifyTrackInfo>
)

/**
 * Zero-login, zero-API-key Spotify link resolver:
 * Parses Spotify's public embed __NEXT_DATA__ JSON for tracks, albums, and playlists,
 * returning exact titles, artists, durations, and high-res 1:1 artwork URLs.
 */
object SpotifyResolver {
    private const val TAG = "SpotifyResolver"
    private val SPOTIFY_PATH_REGEX = Regex(
        """open\.spotify\.com/(?:intl-[a-zA-Z0-9-]+/)?(track|album|playlist)/([A-Za-z0-9]+)""",
        RegexOption.IGNORE_CASE
    )
    private val SPOTIFY_URI_REGEX = Regex(
        """spotify:(track|album|playlist):([A-Za-z0-9]+)""",
        RegexOption.IGNORE_CASE
    )
    private val NEXT_DATA_REGEX = Regex(
        """<script\s+id="__NEXT_DATA__"[^>]*>(.*?)</script>""",
        setOf(RegexOption.DOT_MATCHES_ALL, RegexOption.IGNORE_CASE)
    )

    fun isSpotifyUrl(url: String): Boolean {
        val u = url.trim().lowercase()
        return u.contains("spotify.com/") || u.contains("spotify.link/") || u.startsWith("spotify:")
    }

    private fun followRedirects(rawUrl: String): String {
        var current = rawUrl.trim()
        for (hop in 0 until 5) {
            if (SPOTIFY_PATH_REGEX.containsMatchIn(current)) return current
            val conn = (URL(current).openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                connectTimeout = 8000
                readTimeout = 8000
                requestMethod = "GET"
                setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36")
            }
            try {
                val code = conn.responseCode
                val loc = conn.getHeaderField("Location")
                if (code in 300..399 && !loc.isNullOrBlank()) {
                    current = if (loc.startsWith("http")) loc else URL(URL(current), loc).toString()
                } else {
                    break
                }
            } finally {
                conn.disconnect()
            }
        }
        return current
    }

    private fun cleanStr(s: String?): String {
        return (s ?: "").replace('\u00A0', ' ').replace(Regex("\\s+"), " ").trim()
    }

    private fun extractBestImage(entity: JSONObject): String {
        val vi = entity.optJSONObject("visualIdentity")
        val viImages = vi?.optJSONArray("image")
        if (viImages != null && viImages.length() > 0) {
            var bestUrl = ""
            var bestDim = -1
            for (i in 0 until viImages.length()) {
                val img = viImages.optJSONObject(i) ?: continue
                val url = img.optString("url", "")
                val dim = img.optInt("maxWidth", img.optInt("width", 0))
                if (url.isNotBlank() && (bestUrl.isBlank() || dim > bestDim)) {
                    bestUrl = url
                    bestDim = dim
                }
            }
            if (bestUrl.isNotBlank()) return bestUrl
        }
        val coverArt = entity.optJSONObject("coverArt")
        val sources = coverArt?.optJSONArray("sources")
        if (sources != null && sources.length() > 0) {
            var bestUrl = ""
            var bestDim = -1
            for (i in 0 until sources.length()) {
                val src = sources.optJSONObject(i) ?: continue
                val url = src.optString("url", "")
                val dim = src.optInt("width", 0)
                if (url.isNotBlank() && (bestUrl.isBlank() || dim > bestDim)) {
                    bestUrl = url
                    bestDim = dim
                }
            }
            if (bestUrl.isNotBlank()) return bestUrl
        }
        return ""
    }

    private fun joinArtists(arr: JSONArray?): String {
        if (arr == null || arr.length() == 0) return ""
        val names = mutableListOf<String>()
        for (i in 0 until arr.length()) {
            val obj = arr.optJSONObject(i)
            val n = cleanStr(obj?.optString("name"))
            if (n.isNotBlank()) names.add(n)
        }
        return names.joinToString(", ")
    }

    fun resolve(rawUrl: String): SpotifyResolvedCollection {
        val trimmed = rawUrl.trim()
        var match = SPOTIFY_URI_REGEX.find(trimmed)
        if (match == null) {
            val resolvedUrl = if (trimmed.contains("spotify.link/", ignoreCase = true)) {
                followRedirects(trimmed)
            } else {
                trimmed
            }
            match = SPOTIFY_PATH_REGEX.find(resolvedUrl)
        }
        if (match == null) {
            throw IllegalArgumentException("Link do Spotify inválido. Use um link de música, álbum ou playlist.")
        }

        val type = match.groupValues[1].lowercase()
        val id = match.groupValues[2]
        val embedUrl = "https://open.spotify.com/embed/$type/$id"

        val conn = (URL(embedUrl).openConnection() as HttpURLConnection).apply {
            connectTimeout = 10000
            readTimeout = 15000
            requestMethod = "GET"
            setRequestProperty(
                "User-Agent",
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
            )
            setRequestProperty("Accept-Language", "pt-BR,pt;q=0.9,en;q=0.8")
        }

        val html = try {
            val code = conn.responseCode
            if (code != 200) {
                throw RuntimeException("Spotify retornou HTTP $code (verifique se a playlist é pública).")
            }
            conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
        } finally {
            conn.disconnect()
        }

        val nextDataMatch = NEXT_DATA_REGEX.find(html)
            ?: throw RuntimeException("Não foi possível ler os dados desta página do Spotify.")

        val rootJson = JSONObject(nextDataMatch.groupValues[1])
        val entity = rootJson
            .optJSONObject("props")
            ?.optJSONObject("pageProps")
            ?.optJSONObject("state")
            ?.optJSONObject("data")
            ?.optJSONObject("entity")
            ?: throw RuntimeException("Playlist ou música do Spotify indisponível ou privada.")

        val collectionTitle = cleanStr(entity.optString("name").ifBlank { entity.optString("title") })
            .ifBlank { "Spotify_$id" }
        val collectionCover = extractBestImage(entity)

        val tracks = mutableListOf<SpotifyTrackInfo>()
        if (type == "track") {
            val title = cleanStr(entity.optString("title").ifBlank { entity.optString("name") })
            val artist = joinArtists(entity.optJSONArray("artists"))
                .ifBlank { cleanStr(entity.optString("subtitle")) }
                .ifBlank { "Artista desconhecido" }
            val durMs = entity.optLong("duration", 0L)
            tracks.add(
                SpotifyTrackInfo(
                    id = id,
                    title = title.ifBlank { "Faixa Spotify" },
                    artist = artist,
                    durationMs = durMs,
                    coverUrl = collectionCover
                )
            )
        } else {
            val trackList = entity.optJSONArray("trackList")
            if (trackList != null) {
                for (i in 0 until trackList.length()) {
                    val tr = trackList.optJSONObject(i) ?: continue
                    val tTitle = cleanStr(tr.optString("title"))
                    if (tTitle.isBlank()) continue
                    val tArtist = cleanStr(tr.optString("subtitle")).ifBlank {
                        joinArtists(tr.optJSONArray("artists"))
                    }.ifBlank { "Artista desconhecido" }
                    val tDur = tr.optLong("duration", 0L)
                    val tUri = tr.optString("uri", "")
                    val tId = tUri.substringAfterLast(":").ifBlank { "${id}_$i" }
                    // For albums, all tracks share the album cover; for playlists, we let YTM supply per-track cover with playlist cover as fallback
                    val perTrackCover = if (type == "album") collectionCover else ""
                    tracks.add(
                        SpotifyTrackInfo(
                            id = tId,
                            title = tTitle,
                            artist = tArtist,
                            durationMs = tDur,
                            coverUrl = perTrackCover
                        )
                    )
                }
            }
        }

        if (tracks.isEmpty()) {
            throw RuntimeException("Nenhuma faixa encontrada neste link do Spotify (verifique se a playlist é pública).")
        }

        Log.d(TAG, "Resolved Spotify $type '$collectionTitle' with ${tracks.size} track(s)")
        if (type == "playlist" && tracks.size >= 100) {
            DiagnosticRing.add("spotify", "playlist embed returned ${tracks.size} tracks (Spotify public embed cap is 100)")
        }
        return SpotifyResolvedCollection(
            type = type,
            title = collectionTitle,
            coverUrl = collectionCover,
            tracks = tracks
        )
    }
}
