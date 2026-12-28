export type ThemeMode = 'system' | 'light' | 'dark'

export function resolveTheme(mode: string): 'light' | 'dark' {
    if (mode === 'dark' || mode === 'light') return mode
    try {
        return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
    } catch {
        return 'light'
    }
}

export function applyTheme(mode: string): () => void {
    const root = document.documentElement
    const update = () => {
        root.dataset.theme = resolveTheme(mode)
    }
    update()
    let mq: MediaQueryList | null = null
    try {
        mq = window.matchMedia('(prefers-color-scheme: dark)')
        mq.addEventListener('change', update)
    } catch {
        // ignore
    }
    return () => {
        try {
            mq?.removeEventListener('change', update)
        } catch {
            // ignore
        }
    }
}
