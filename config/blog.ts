export interface BlogConfig {
  subdomain: string
  title: string
  description: string
  postsPerPage: number
  enableComments: boolean
  enableRss: boolean
  enableSitemap: boolean
  enableSearch: boolean
  siteTitle?: string
  author?: string
  url?: string
  nav?: { text: string, link: string }[]
  themes?: ('colored' | 'light' | 'dark')[]
  defaultTheme?: 'colored' | 'light' | 'dark'
  colophon?: string
  social: {
    twitter?: string
    github?: string
  }
  theme: {
    primaryColor: string
    logo?: string
  }
}

const config: BlogConfig = {
  subdomain: 'blog',
  title: 'SystemCleaner Blog',
  description: 'Release notes and dispatches from building SystemCleaner, a native Mac cleaner and maintenance app.',
  postsPerPage: 10,
  enableComments: false,
  enableRss: true,
  enableSitemap: true,
  enableSearch: false,
  siteTitle: 'SystemCleaner',
  author: 'Chris Breuer',
  url: 'https://system-cleaner.app',
  nav: [
    { text: 'Home', link: '/' },
    { text: 'Features', link: '/features' },
    { text: 'Blog', link: '/blog' },
    { text: 'GitHub', link: 'https://github.com/stacksjs/system-cleaner' },
    { text: 'Download', link: 'https://github.com/stacksjs/system-cleaner/releases/latest' },
  ],
  themes: ['light', 'dark'],
  defaultTheme: 'light',
  colophon: 'SystemCleaner · Built with <a href="https://stacksjs.com">Stacks</a> · <a href="/blog/feed.xml">RSS</a>',
  social: {
    github: 'stacksjs/system-cleaner',
  },
  theme: {
    primaryColor: '#7a2fe0',
    logo: '/images/systemcleaner-mark.svg',
  },
}

export default config
