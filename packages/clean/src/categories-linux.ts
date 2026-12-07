import type { CleanTarget } from './types'
import * as path from 'node:path'
import process from 'node:process'
import { buildLinuxPaths } from '@system-cleaner/core'
import { c, t } from './target-factory'

/**
 * User-scope Linux cleaning targets following the XDG Base Directory
 * Specification (`$XDG_CACHE_HOME`, `$XDG_DATA_HOME`, `$XDG_CONFIG_HOME`).
 *
 * Every path lives under the user's own home or XDG directories so no target
 * requires root elevation, and every path is resolved through `buildLinuxPaths`
 * so tests can inject an environment on any OS.
 */
function chromiumLinux(idPrefix: string, label: string, cacheDir: string, configDir: string): CleanTarget[] {
  const join = path.posix.join
  return [
    t(`${idPrefix}-cache`, `${label} Cache`, cacheDir, 'browser', `${label} HTTP and media cache`, true),
    t(`${idPrefix}-code-cache`, `${label} Code Cache`, join(configDir, 'Default', 'Code Cache'), 'browser', `${label} compiled script cache`, true),
    t(`${idPrefix}-gpu-cache`, `${label} GPU Cache`, join(configDir, 'Default', 'GPUCache'), 'browser', `${label} GPU shader cache`, true),
    t(`${idPrefix}-sw-cache`, `${label} Service Workers`, join(configDir, 'Default', 'Service Worker', 'CacheStorage'), 'browser', `${label} service worker cache`, true),
    t(`${idPrefix}-shader`, `${label} Shader Cache`, join(configDir, 'ShaderCache'), 'browser', `${label} compiled shader cache`, true),
  ]
}

export function buildLinuxTargets(env: Record<string, string | undefined> = process.env): CleanTarget[] {
  const l = buildLinuxPaths(env)
  const cache = (...parts: string[]): string => path.posix.join(l.cacheHome, ...parts)
  const config = (...parts: string[]): string => path.posix.join(l.configHome, ...parts)
  const data = (...parts: string[]): string => path.posix.join(l.dataHome, ...parts)
  const home = (...parts: string[]): string => path.posix.join(l.home, ...parts)

  return [
    // ═══════════════════════════════════════════════════════════════
    // SYSTEM & DESKTOP CACHES
    // ═══════════════════════════════════════════════════════════════
    t('linux-thumbnails', 'Thumbnail Cache', l.thumbnails, 'cache', 'FreeDesktop image and video thumbnails (rebuilt on demand)', true),
    t('linux-fontconfig', 'Fontconfig Cache', cache('fontconfig'), 'cache', 'Cached font metrics and indexes', true),
    t('linux-mesa-shaders', 'Mesa Shader Cache', cache('mesa_shader_cache'), 'cache', 'Compiled OpenGL/Vulkan Mesa shaders', true),
    t('linux-mesa-shaders-db', 'Mesa Shader Cache DB', cache('mesa_shader_cache_db'), 'cache', 'Fossilize/Mesa shader database', true),
    t('linux-nvidia-gl', 'NVIDIA GL Cache', cache('nvidia', 'GLCache'), 'cache', 'NVIDIA OpenGL/Vulkan shader cache', true),
    t('linux-radv-shaders', 'AMD RADV Shader Cache', cache('radv_builtin_shaders'), 'cache', 'AMD Vulkan built-in shader cache', true),
    t('linux-gstreamer', 'GStreamer Cache', cache('gstreamer-1.0'), 'cache', 'GStreamer plugin registry cache', true),
    t('linux-icon-cache', 'Icon & Pixbuf Cache', cache('icon-cache.kcache'), 'cache', 'KDE/desktop icon cache', false),

    // ═══════════════════════════════════════════════════════════════
    // BROWSERS
    // ═══════════════════════════════════════════════════════════════
    ...chromiumLinux('chrome', 'Chrome', cache('google-chrome'), config('google-chrome')),
    ...chromiumLinux('chromium', 'Chromium', cache('chromium'), config('chromium')),
    ...chromiumLinux('brave', 'Brave', cache('BraveSoftware', 'Brave-Browser'), config('BraveSoftware', 'Brave-Browser')),
    ...chromiumLinux('edge', 'Edge', cache('microsoft-edge'), config('microsoft-edge')),
    ...chromiumLinux('vivaldi', 'Vivaldi', cache('vivaldi'), config('vivaldi')),
    ...chromiumLinux('opera', 'Opera', cache('opera'), config('opera')),
    t('firefox-cache', 'Firefox Cache', cache('mozilla', 'firefox'), 'browser', 'Mozilla Firefox disk and startup cache', true),

    // ═══════════════════════════════════════════════════════════════
    // DEVELOPER TOOLCHAINS & PACKAGE MANAGERS
    // ═══════════════════════════════════════════════════════════════
    t('npm-cache', 'npm Cache', home('.npm'), 'developer', 'npm package manager cache', true),
    t('yarn-cache', 'Yarn Cache', cache('yarn'), 'developer', 'Yarn package manager cache', true),
    t('pnpm-store', 'pnpm Store', data('pnpm', 'store'), 'developer', 'pnpm content-addressable store', true),
    t('pnpm-cache', 'pnpm Cache', cache('pnpm'), 'developer', 'pnpm metadata and download cache', true),
    t('bun-cache', 'Bun Cache', home('.bun', 'install', 'cache'), 'developer', 'Bun package manager cache', true),
    t('deno-cache', 'Deno Cache', cache('deno'), 'developer', 'Deno module and compilation cache', true),
    t('pip-cache', 'pip Cache', cache('pip'), 'developer', 'Python pip wheel and download cache', true),
    t('uv-cache', 'uv Cache', cache('uv'), 'developer', 'Astral uv Python package cache', true),
    t('poetry-cache', 'Poetry Cache', cache('pypoetry'), 'developer', 'Python Poetry package cache', true),
    t('cargo-cache', 'Cargo Registry Cache', home('.cargo', 'registry', 'cache'), 'developer', 'Rust Cargo downloaded crate archives', true),
    t('go-build-cache', 'Go Build Cache', cache('go-build'), 'developer', 'Go compiler build cache', true),
    t('gradle-cache', 'Gradle Cache', home('.gradle', 'caches'), 'developer', 'Gradle dependency and build cache', true),
    t('maven-cache', 'Maven Repository', home('.m2', 'repository'), 'developer', 'Maven downloaded artifacts cache', true),
    t('zig-cache', 'Zig Global Cache', cache('zig'), 'developer', 'Zig compiler global artifact cache', true),
    t('vite-cache', 'Vite Cache', cache('vite'), 'developer', 'Vite bundler cache', true),
    t('turbo-cache', 'Turbo Cache', home('.turbo', 'cache'), 'developer', 'Turborepo build cache', true),
    t('eslint-cache', 'ESLint Cache', cache('eslint'), 'developer', 'ESLint linter cache', true),
    t('typescript-cache', 'TypeScript Cache', cache('typescript'), 'developer', 'TypeScript language service cache', true),
    t('electron-cache', 'Electron Cache', cache('electron'), 'developer', 'Electron downloaded binaries cache', true),
    t('playwright-cache', 'Playwright Browsers', cache('ms-playwright'), 'developer', 'Downloaded Playwright browser binaries', true),
    t('puppeteer-cache', 'Puppeteer Browsers', cache('puppeteer'), 'developer', 'Downloaded Puppeteer browser binaries', true),
    t('pre-commit-cache', 'pre-commit Cache', cache('pre-commit'), 'developer', 'pre-commit hook environments', true),
    t('gh-cache', 'GitHub CLI Cache', cache('gh'), 'developer', 'GitHub CLI API cache', true),

    // ═══════════════════════════════════════════════════════════════
    // CAUTION — stores that nothing rebuilds automatically
    // ═══════════════════════════════════════════════════════════════
    c('claude-code-projects', 'Claude Code Session History', home('.claude', 'projects'), 'developer', 'Claude Code conversation transcripts (your memory folder is kept)', true),
    c('codex-sessions', 'Codex CLI Sessions', home('.codex', 'sessions'), 'developer', 'OpenAI Codex CLI conversation history', true),
    c('codex-archived-sessions', 'Codex Archived Sessions', home('.codex', 'archived_sessions'), 'developer', 'Archived OpenAI Codex CLI sessions', true),
    c('ollama-models', 'Ollama Models', home('.ollama', 'models'), 'developer', 'Downloaded local LLM weights (re-downloadable)', true),
    c('lmstudio-models', 'LM Studio Models', home('.cache', 'lm-studio', 'models'), 'developer', 'Downloaded LM Studio model weights', true),
    c('vagrant-boxes', 'Vagrant Boxes', home('.vagrant.d', 'boxes'), 'developer', 'Cached Vagrant VM base images', true),

    // ═══════════════════════════════════════════════════════════════
    // TRASH (FreeDesktop.org Trash Spec)
    // ═══════════════════════════════════════════════════════════════
    t('trash', 'Trash', l.trashFiles, 'trash', 'Files in your FreeDesktop Trash', true),
  ]
}

export const LINUX_TARGETS: CleanTarget[] = buildLinuxTargets()
