package expo.modules.audio.service

import android.os.Handler
import android.os.Looper
import androidx.core.net.toUri
import androidx.media3.common.FlagSet
import androidx.media3.common.ForwardingPlayer
import androidx.media3.common.MediaMetadata
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import expo.modules.audio.Metadata
import java.util.IdentityHashMap

// MediaSession reads artwork from Player.mediaMetadata, but expo-audio lock-screen metadata can
// change independently of the underlying MediaItem. This wrapper lets the session observe those
// metadata updates without replacing the active media item on the real ExoPlayer instance.
@UnstableApi
internal class MetadataInjectingPlayer(
  player: Player
) : ForwardingPlayer(player) {
  private val handler = Handler(applicationLooper)
  private val listeners = IdentityHashMap<Player.Listener, Player.Listener>()
  private var injectedMetadata: Metadata? = null
  private var injectedArtworkData: ByteArray? = null

  override fun addListener(listener: Player.Listener) {
    val forwardingListener = synchronized(listeners) {
      listeners.getOrPut(listener) { MetadataForwardingListener(listener) }
    }
    super.addListener(forwardingListener)
  }

  override fun removeListener(listener: Player.Listener) {
    val forwardingListener = synchronized(listeners) {
      listeners.remove(listener)
    }
    super.removeListener(forwardingListener ?: listener)
  }

  override fun getMediaMetadata(): MediaMetadata {
    val metadata = injectedMetadata
    val artworkBytes = injectedArtworkData
    val builder = super.getMediaMetadata()
      .buildUpon()
      .setTitle(metadata?.title)
      .setDisplayTitle(metadata?.title)
      .setArtist(metadata?.artist)
      .setAlbumTitle(metadata?.albumTitle)
      .setArtworkUri(metadata?.artworkUrl?.toString()?.toUri())
    if (artworkBytes != null && artworkBytes.isNotEmpty()) {
      builder.setArtworkData(artworkBytes, MediaMetadata.PICTURE_TYPE_FRONT_COVER)
    } else {
      builder.setArtworkData(null, null)
    }
    return builder.build()
  }

  private fun dispatchMetadataChanged(newMetadata: MediaMetadata) {
    val timeline = currentTimeline
    val events = Player.Events(
      FlagSet.Builder()
        .add(Player.EVENT_MEDIA_METADATA_CHANGED)
        .add(Player.EVENT_TIMELINE_CHANGED)
        .build()
    )
    val currentListeners = synchronized(listeners) {
      listeners.keys.toList()
    }

    // Notify onTimelineChanged BEFORE onEvents so MediaSessionImpl sets excludeTimeline = false
    // and never sends an out-of-range mediaItemIndex against a stale MediaController timeline!
    currentListeners.forEach {
      it.onTimelineChanged(timeline, Player.TIMELINE_CHANGE_REASON_PLAYLIST_CHANGED)
    }
    currentListeners.forEach {
      it.onMediaMetadataChanged(newMetadata)
    }
    currentListeners.forEach {
      it.onEvents(this, events)
    }
  }

  fun updateMetadata(metadata: Metadata?, artworkData: ByteArray? = injectedArtworkData) {
    if (Looper.myLooper() != applicationLooper) {
      handler.post { updateMetadata(metadata, artworkData) }
      return
    }

    injectedMetadata = metadata
    injectedArtworkData = artworkData
    dispatchMetadataChanged(mediaMetadata)
  }

  fun updateArtworkData(artworkData: ByteArray?) {
    if (Looper.myLooper() != applicationLooper) {
      handler.post { updateArtworkData(artworkData) }
      return
    }

    injectedArtworkData = artworkData
    dispatchMetadataChanged(mediaMetadata)
  }

  private inner class MetadataForwardingListener(
    private val listener: Player.Listener
  ) : Player.Listener by listener {
    override fun onMediaMetadataChanged(mediaMetadata: MediaMetadata) {
      listener.onMediaMetadataChanged(this@MetadataInjectingPlayer.mediaMetadata)
    }

    override fun onEvents(player: Player, events: Player.Events) {
      listener.onEvents(this@MetadataInjectingPlayer, events)
    }
  }
}
