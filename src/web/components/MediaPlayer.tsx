import {
  forwardRef,
  useEffect,
  useRef,
  useState,
  type ForwardedRef,
  type MediaHTMLAttributes,
} from 'react';
import { Maximize, Minimize, Pause, Play, Volume2, VolumeX } from 'lucide-react';
import { Select, SelectOption } from './Select.js';

type MediaProps = Omit<MediaHTMLAttributes<HTMLMediaElement>, 'controls'>;
function clock(seconds: number) {
  if (!Number.isFinite(seconds)) return '0:00';
  const value = Math.max(0, Math.floor(seconds));
  return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`;
}
function Player({
  kind,
  mediaRef,
  ...props
}: MediaProps & {
  kind: 'video' | 'audio';
  mediaRef: ForwardedRef<HTMLVideoElement> | ForwardedRef<HTMLAudioElement>;
}) {
  const media = useRef<HTMLMediaElement | null>(null),
    root = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(false),
    [time, setTime] = useState(0),
    [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1),
    [muted, setMuted] = useState(false),
    [speed, setSpeed] = useState(1);
  const [full, setFull] = useState(false),
    [error, setError] = useState('');
  useEffect(() => {
    setError('');
    setTime(0);
    setDuration(0);
    setPlaying(false);
  }, [props.src]);
  useEffect(() => {
    const update = () => setFull(document.fullscreenElement === root.current);
    document.addEventListener('fullscreenchange', update);
    return () => document.removeEventListener('fullscreenchange', update);
  }, []);
  function sync() {
    const el = media.current;
    if (!el) return;
    setTime(el.currentTime);
    setDuration(Number.isFinite(el.duration) ? el.duration : 0);
    setPlaying(!el.paused && !el.ended);
    setMuted(el.muted);
    setVolume(el.volume);
    setSpeed(el.playbackRate);
  }
  async function play() {
    const el = media.current;
    if (!el) return;
    try {
      if (el.paused) {
        if (el.ended) el.currentTime = 0;
        await el.play();
      } else el.pause();
      setError('');
    } catch {
      setError('暂时无法播放，请检查媒体文件后重试。');
    }
  }
  const Tag = kind;
  return (
    <div className={`ui-media ui-media-${kind}`} ref={root}>
      <Tag
        {...props}
        ref={(el: HTMLVideoElement | HTMLAudioElement | null) => {
          media.current = el;
          if (typeof mediaRef === 'function') mediaRef(el as HTMLVideoElement & HTMLAudioElement);
          else if (mediaRef) mediaRef.current = el as HTMLVideoElement & HTMLAudioElement;
        }}
        controls={false}
        playsInline={kind === 'video' ? true : undefined}
        onTimeUpdate={(e) => {
          sync();
          props.onTimeUpdate?.(e);
        }}
        onLoadedMetadata={(e) => {
          sync();
          props.onLoadedMetadata?.(e);
        }}
        onDurationChange={(e) => {
          sync();
          props.onDurationChange?.(e);
        }}
        onPlay={(e) => {
          sync();
          props.onPlay?.(e);
        }}
        onPause={(e) => {
          sync();
          props.onPause?.(e);
        }}
        onEnded={(e) => {
          sync();
          props.onEnded?.(e);
        }}
        onVolumeChange={(e) => {
          sync();
          props.onVolumeChange?.(e);
        }}
        onRateChange={(e) => {
          sync();
          props.onRateChange?.(e);
        }}
        onError={(e) => {
          setError('媒体暂时无法载入');
          props.onError?.(e);
        }}
      />
      <div className="ui-media-controls">
        <input
          className="ui-media-seek"
          type="range"
          aria-label="播放进度"
          aria-valuetext={`${clock(time)} / ${clock(duration)}`}
          min={0}
          max={duration || 1}
          step={0.01}
          value={Math.min(time, duration)}
          disabled={!duration}
          style={
            { '--progress': `${duration ? (100 * time) / duration : 0}%` } as React.CSSProperties
          }
          onChange={(e) => {
            if (media.current) {
              media.current.currentTime = Number(e.target.value);
              sync();
            }
          }}
        />
        <div className="ui-media-toolbar">
          <button
            type="button"
            className="ui-media-play"
            aria-label={playing ? '暂停' : '播放'}
            onClick={() => void play()}
          >
            {playing ? <Pause size={17} /> : <Play size={17} />}
          </button>
          <span className="ui-media-time">
            {clock(time)}
            <span> / {clock(duration)}</span>
          </span>
          <div className="ui-media-spacer" />
          <Select
            aria-label="播放速度"
            value={speed}
            onChange={(e) => {
              if (media.current) media.current.playbackRate = Number(e.target.value);
            }}
          >
            {[0.5, 1, 1.5, 2].map((s) => (
              <SelectOption key={s} value={s}>
                {s}×
              </SelectOption>
            ))}
          </Select>
          <button
            type="button"
            aria-label={muted ? '取消静音' : '静音'}
            onClick={() => {
              if (media.current) media.current.muted = !muted;
            }}
          >
            {muted || volume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
          </button>
          <input
            className="ui-media-volume"
            type="range"
            min={0}
            max={1}
            step={0.05}
            aria-label="音量"
            value={muted ? 0 : volume}
            onChange={(e) => {
              if (media.current) {
                media.current.volume = Number(e.target.value);
                media.current.muted = false;
              }
            }}
          />
          {kind === 'video' && (
            <button
              type="button"
              aria-label={full ? '退出全屏' : '全屏播放'}
              onClick={async () => {
                try {
                  if (full) await document.exitFullscreen();
                  else await root.current?.requestFullscreen();
                } catch {
                  setError('当前环境无法进入全屏');
                }
              }}
            >
              {full ? <Minimize size={16} /> : <Maximize size={16} />}
            </button>
          )}
        </div>
        {error && (
          <p className="ui-media-error" role="status">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
export const VideoPlayer = forwardRef<HTMLVideoElement, MediaProps>(
  function VideoPlayer(props, ref) {
    return <Player {...props} kind="video" mediaRef={ref} />;
  },
);
export const AudioPlayer = forwardRef<HTMLAudioElement, MediaProps>(
  function AudioPlayer(props, ref) {
    return <Player {...props} kind="audio" mediaRef={ref} />;
  },
);
