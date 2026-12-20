import { expect, it } from 'vitest';
import { desktopAiService, publicRender } from '../aiService';

it('resolves the image generator, including the assistant provider', () => {
  expect(publicRender({ provider: 'openai' })).toBeNull();
  expect(publicRender({ provider: 'gemini', visualizerProvider: 'fal', visualizerModel: 'm' })).toEqual({ visualizerProvider: 'fal', visualizerModel: 'm', visualizerBaseUrl: undefined });
  expect(publicRender({ provider: 'custom', baseUrl: 'http://localhost:8080/v1', visualizerProvider: 'assistant', visualizerModel: 'img', visualizerBaseUrl: 'https://old.example' }))
    .toEqual({ visualizerProvider: 'custom', visualizerModel: 'img', visualizerBaseUrl: 'http://localhost:8080/v1' });
  expect(publicRender({ provider: 'anthropic', visualizerProvider: 'assistant' })).toBeNull();
});

it('keeps the original desktop plan pixels, markers and scale without repeating the guide', () => {
  const plan = { url: 'data:image/png;base64,' + 'A'.repeat(1200), w: 6000, h: 4000, x: 2, y: -3, scale: 0.005 };
  const result = desktopAiService.originalFloorplan!({
    s: { type: 'Storey', geom: { plan } },
    m: { type: 'Marker', parentId: 's', geom: { x: 2, y: 4 } },
  } as any, 's');
  expect(result).toMatchObject({
    plan, markers: [{ x: 2, y: 4 }],
    image: { w: 6000, h: 4000, origin_m: [2, 17], scale_m_per_image_px: 0.005, downscaled: false },
  });
  expect(result).not.toHaveProperty('calibration_help.generation_guidance');
});
