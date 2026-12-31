import HydrationGate from './hydration-gate';

export const metadata = {
  metadataBase: new URL(process.env.APP_URL || 'http://localhost:3000'),
  title: 'AccsPoint — Digital Accounts, License Keys & Subscriptions',
  description: 'AccsPoint is a digital marketplace for genuine software keys, private accounts and subscriptions with instant delivery and crypto wallet checkout.',
  applicationName: 'AccsPoint',
  icons: {
    icon: [
      { url: '/logo-32.png', type: 'image/png', sizes: '32x32' },
      { url: '/favicon.ico', sizes: 'any' }
    ],
    apple: '/apple-touch-icon.png'
  },
  openGraph: {
    type: 'website',
    siteName: 'AccsPoint',
    title: 'AccsPoint — Digital Accounts, License Keys & Subscriptions',
    description: 'Genuine software keys, private accounts and subscriptions with instant delivery and crypto wallet checkout.',
    images: ['/logo-512.png']
  },
  twitter: {
    card: 'summary',
    images: ['/logo-512.png']
  }
};

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#09090b'
};

const THEME_SCRIPT = `(function () {
  try {
    var t = localStorage.getItem('accs_theme');
    if (t === 'dark' || (!t && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches)) {
      document.documentElement.classList.add('dark');
    }
  } catch (e) {}
})();`;

const SCRIPTS = [
  '/vendor/lucide.min.js',
  '/vendor/chart.umd.min.js',
  '/vendor/qrcode.min.js',
  '/js/core.js',
  '/js/layout.js',
  '/js/chat.js',
  '/js/storefront.js',
  '/js/auth.js',
  '/js/dashboard.js',
  '/js/checkout.js',
  '/js/admin-core.js',
  '/js/admin-catalog.js',
  '/js/admin-keys.js',
  '/js/admin-commerce.js',
  '/js/admin-deposits.js',
  '/js/admin-community.js',
  '/js/admin-content.js',
  '/js/admin-pages.js',
  '/js/admin-system.js',
  '/js/admin-deals.js',
  '/js/app.js'
];

export default function RootLayout({ children }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
        <link rel="stylesheet" href="/css/fonts.css" />
        <link rel="stylesheet" href="/css/app.css" />
      </head>
      <body className="min-h-screen bg-[#f4f4f5] text-zinc-900 antialiased dark:bg-[#09090b] dark:text-zinc-100">
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[120] focus:rounded-[4px] focus:bg-white focus:px-3 focus:py-2 focus:text-xs focus:font-semibold focus:text-zinc-900 focus:shadow">Skip to content</a>
        <div id="app" className="min-h-screen"></div>
        <div id="modal-root"></div>
        <div id="toast-root" className="pointer-events-none fixed bottom-4 left-4 right-4 z-[140] flex flex-col items-stretch gap-2 sm:left-auto sm:w-[340px]" aria-live="polite" aria-atomic="false"></div>
        {SCRIPTS.map((src) => (
          <script key={src} src={src} />
        ))}
        <HydrationGate />
        {children}
      </body>
    </html>
  );
}
