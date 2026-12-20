import { useEffect, useRef, useState } from 'react';
import { makeT } from '@skaitch/core/data/i18n';
import type { ChatToolCall as ToolCall } from '../../lib/chatHistory';

interface VisualizationCardProps {
  toolCall: ToolCall;
  lang: string;
}

/** A render asked for in the chat: loading, failed, or the image with its actions. */
export default function VisualizationCard({ toolCall, lang }: VisualizationCardProps) {
  const [isPlaying, setIsPlaying] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [videoProgress, setVideoProgress] = useState(0);
  const progressIntervalRef = useRef<any>(null);

  const isPending = !toolCall.result;
  const result = toolCall.result as any;
  const isError = result?.error;

  const isVideo = toolCall.args?.type === 'video' || result?.type === 'video';
  const isSimulated = result?.is_simulated;
  const mediaUrl = result?.url;
  const prompt = toolCall.args?.prompt || result?.prompt || '';
  const styleName = toolCall.args?.style || result?.style || '';
  const timeOfDay = toolCall.args?.time_of_day || result?.time_of_day || '';
  const aspectRatio = toolCall.args?.aspect_ratio || result?.aspect_ratio || '16:9';

  useEffect(() => {
    if (isPlaying) {
      const startTime = Date.now();
      const duration = 6000;
      progressIntervalRef.current = setInterval(() => {
        const elapsed = Date.now() - startTime;
        const pct = Math.min(100, (elapsed / duration) * 100);
        if (pct >= 100) {
          setVideoProgress(0);
          setIsPlaying(false);
          setTimeout(() => setIsPlaying(true), 100);
        } else {
          setVideoProgress(pct);
        }
      }, 50);
    } else {
      if (progressIntervalRef.current) clearInterval(progressIntervalRef.current);
      setVideoProgress(0);
    }

    return () => {
      if (progressIntervalRef.current) clearInterval(progressIntervalRef.current);
    };
  }, [isPlaying]);

  const handleDownload = async () => {
    if (!mediaUrl) return;
    try {
      if (mediaUrl.startsWith('data:')) {
        const a = document.createElement('a');
        a.href = mediaUrl;
        a.download = `render_${Date.now()}.png`;
        a.click();
      } else {
        const response = await fetch(mediaUrl);
        const blob = await response.blob();
        const blobUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = isVideo && !isSimulated ? `render_${Date.now()}.mp4` : `render_${Date.now()}.png`;
        a.click();
        URL.revokeObjectURL(blobUrl);
      }
    } catch (err) {
      window.open(mediaUrl, '_blank');
    }
  };

  if (isPending) {
    return (
      <div className="vis-card vis-loading">
        <div className="vis-glow"></div>
        <div className="vis-loader-content">
          <div className="vis-spinner">
            <svg width="40" height="40" viewBox="0 0 50 50">
              <circle cx="25" cy="25" r="20" fill="none" stroke="url(#vis-loader-grad)" strokeWidth="4" strokeLinecap="round" />
              <defs>
                <linearGradient id="vis-loader-grad" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="var(--accent)" />
                  <stop offset="100%" stopColor="var(--accent-glow, var(--ink-3))" />
                </linearGradient>
              </defs>
            </svg>
          </div>
          <div className="vis-loading-text">
            <h4>{makeT(lang)("Generating IA Render...")}</h4>
            <p>{makeT(lang)("Computing textures, light, and volumes...")}</p>
          </div>
          <div className="vis-scanning-line"></div>
        </div>
      </div>
    );
  }

  if (isError) {
    return (
      <div className="vis-card vis-error">
        <div className="vis-error-icon">⚠️</div>
        <div className="vis-error-details">
          <h4>{makeT(lang)("Generation Failed")}</h4>
          <p>{String(result.error)}</p>
        </div>
      </div>
    );
  }

  const isAspectRatio16_9 = aspectRatio === '16:9';
  const isAspectRatio4_3 = aspectRatio === '4:3';
  const aspectClass = isAspectRatio16_9 ? 'aspect-16-9' : isAspectRatio4_3 ? 'aspect-4-3' : 'aspect-1-1';

  return (
    <>
      <div className={`vis-card vis-success ${aspectClass}`}>
        <div className="vis-media-container">
          {isVideo && !isSimulated ? (
            <video src={mediaUrl} controls autoPlay loop className="vis-media-element" />
          ) : (
            <div className="vis-image-wrapper">
              <img
                src={mediaUrl}
                alt="Architectural Render"
                className={`vis-media-element ${isPlaying ? 'ken-burns-active' : ''}`}
              />
              {isVideo && isSimulated && (
                <div className="vis-video-overlay">
                  <div className="rec-indicator">
                    <span className="dot"></span>
                    <span>REC</span>
                  </div>
                  <div className="timecode-indicator">
                    00:0{Math.floor(videoProgress / 20)}:{Math.floor((videoProgress % 20) * 3).toString().padStart(2, '0')}
                  </div>
                  <div className="cam-resolution">8K UHD</div>

                  {!isPlaying && (
                    <button className="play-center-btn" onClick={() => setIsPlaying(true)}>
                      <svg viewBox="0 0 24 24" width="30" height="30">
                        <path d="M8 5v14l11-7z" fill="currentColor" />
                      </svg>
                    </button>
                  )}

                  <div className="vis-video-controls">
                    <button className="ctrl-play-btn" onClick={() => setIsPlaying(!isPlaying)}>
                      {isPlaying ? (
                        <svg viewBox="0 0 24 24" width="16" height="16">
                          <path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z" fill="currentColor" />
                        </svg>
                      ) : (
                        <svg viewBox="0 0 24 24" width="16" height="16">
                          <path d="M8 5v14l11-7z" fill="currentColor" />
                        </svg>
                      )}
                    </button>
                    <div className="ctrl-progress-bg">
                      <div className="ctrl-progress-bar" style={{ width: `${videoProgress}%` }}></div>
                    </div>
                    <span className="ctrl-duration">00:06</span>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="vis-actions-overlay">
            <button className="vis-act-btn" onClick={() => setIsFullscreen(true)} title={makeT(lang)("Fullscreen")}>
              <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" strokeWidth="2" fill="none">
                <path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3" />
              </svg>
            </button>
            <button className="vis-act-btn" onClick={handleDownload} title={makeT(lang)("Download")}>
              <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" strokeWidth="2" fill="none">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4m4-5l5 5 5-5m-5 5V3" />
              </svg>
            </button>
          </div>
        </div>

        <div className="vis-details">
          <div className="vis-tags">
            {styleName && <span className="vis-tag">{styleName}</span>}
            {timeOfDay && <span className="vis-tag">{timeOfDay}</span>}
            <span className="vis-tag">{aspectRatio}</span>
          </div>
          <p className="vis-prompt" title={prompt}>
            <strong>Prompt: </strong>{prompt}
          </p>
        </div>
      </div>

      {isFullscreen && (
        <div className="vis-fs-overlay" onClick={() => setIsFullscreen(false)}>
          <button className="vis-fs-close" onClick={() => setIsFullscreen(false)}>×</button>
          <div className="vis-fs-content" onClick={(e) => e.stopPropagation()}>
            {isVideo && !isSimulated ? (
              <video src={mediaUrl} controls autoPlay loop className="vis-fs-media" />
            ) : (
              <img src={mediaUrl} alt="Architectural Render Fullscreen" className={`vis-fs-media ${isPlaying ? 'ken-burns-active' : ''}`} />
            )}
            <div className="vis-fs-caption">
              <p>{prompt}</p>
              <div style={{ display: 'flex', gap: 10, marginTop: 8 }}>
                <button className="vis-btn-primary" onClick={handleDownload}>
                  {makeT(lang)("Download Render")}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
