import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: '券問 QuanWen',
    short_name: '券問',
    lang: 'zh-TW',
    start_url: '/unfinished',
    scope: '/',
    display: 'standalone',
    theme_color: '#126b8a',
    background_color: '#ffffff',
    icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' }],
  };
}
