import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';

export default defineConfig({
  site: 'https://samsalvatico.github.io',
  base: '/vault-in-time/docs',
  trailingSlash: 'always',
  devToolbar: { enabled: false },
  integrations: [
    starlight({
      title: 'Vault In Time User Guide',
      defaultLocale: 'root',
      locales: {
        root: { label: 'English', lang: 'en' },
        it: { label: 'Italiano', lang: 'it' },
      },
      customCss: ['/src/signal.css'],
      sidebar: [
        { label: 'User Guide', slug: '' },
        { slug: 'download-and-install' },
        { slug: 'get-started' },
        { slug: 'record-a-transaction' },
        { slug: 'import-broker-csv' },
        { slug: 'read-a-report' },
        { slug: 'backup-and-restore' },
        { label: 'Legal', items: [{ slug: 'privacy' }, { slug: 'terms' }] },
      ],
    }),
  ],
});
