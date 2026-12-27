import type { TileType } from '../../core/contracts/types'
import { tileAudioFile } from '../../core/rules/tiles'
import { voiceSoundFile, type VoicePackId } from '../../core/presentation/voicePacks'

/** Existing tile-name route and completion signal, shared by local rulesets. */
export function playDiscardName(tile: TileType, options: {
  playSound(name: string): unknown
  playSoundAndWait?: (name: string) => Promise<void>
  current?: () => boolean
  /** 出牌者座位的语音包；不传沿用默认男声。 */
  voicePack?: VoicePackId
}): Promise<void> {
  return new Promise(resolve => globalThis.setTimeout(() => {
    if (options.current?.() === false) return resolve()
    try {
      const file = voiceSoundFile(tileAudioFile(tile), options.voicePack)
      if (!file) { resolve(); return }
      const playback = options.playSoundAndWait?.(file)
      if (playback) { void playback.then(resolve, resolve); return }
      options.playSound(file)
    } catch { /* Missing audio must never block a turn. */ }
    resolve()
  }, 80))
}
