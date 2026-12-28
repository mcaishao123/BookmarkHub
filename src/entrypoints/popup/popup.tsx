import React, { useState, useEffect, useCallback } from 'react'
import ReactDOM from 'react-dom/client';
import {
    AiOutlineReload, AiOutlineSetting, AiOutlineBook, AiOutlineHdd,
    AiOutlineClockCircle, AiOutlineQuestionCircle, AiOutlineLink
} from 'react-icons/ai'
import './popup.css'
import optionsStorage from '../../utils/optionsStorage'
import { applyTheme } from '../../utils/theme'

const t = (key: string): string => browser.i18n.getMessage(key as any) || key

type ActionName = 'upload' | 'download' | 'removeAll' | 'setting';

interface LocalState {
    localCount: number
    lastSyncAt: number
    lastSyncStatus: string
}

const Popup: React.FC = () => {
    const [local, setLocal] = useState<LocalState>({ localCount: 0, lastSyncAt: 0, lastSyncStatus: '' })
    const [autoSync, setAutoSync] = useState(false)
    const [theme, setTheme] = useState('system')
    const [gistID, setGistID] = useState('')
    const [syncing, setSyncing] = useState<ActionName | null>(null)

    const refreshLocal = useCallback(async () => {
        const data = await browser.storage.local.get(['localCount', 'lastSyncAt', 'lastSyncStatus'])
        setLocal({
            localCount: Number(data.localCount ?? 0),
            lastSyncAt: Number(data.lastSyncAt ?? 0),
            lastSyncStatus: typeof data.lastSyncStatus === 'string' ? data.lastSyncStatus : '',
        })
    }, [])

    useEffect(() => {
        refreshLocal()
        optionsStorage.getAll().then(raw => {
            const opts = raw as Record<string, any>
            setAutoSync(opts.autoSync === true || opts.autoSync === 'true')
            setTheme(typeof opts.theme === 'string' ? opts.theme : 'system')
            setGistID(typeof opts.gistID === 'string' ? opts.gistID : '')
        })
        const onChanged = (changes: Record<string, any>) => {
            if (changes.localCount || changes.lastSyncAt || changes.lastSyncStatus) {
                refreshLocal()
            }
            if (changes.autoSync) {
                const value = changes.autoSync.newValue
                setAutoSync(value === true || value === 'true')
            }
            if (changes.theme) {
                setTheme(typeof changes.theme.newValue === 'string' ? changes.theme.newValue : 'system')
            }
            if (changes.gistID) {
                setGistID(typeof changes.gistID.newValue === 'string' ? changes.gistID.newValue : '')
            }
        }
        browser.storage.onChanged.addListener(onChanged)
        return () => browser.storage.onChanged.removeListener(onChanged)
    }, [refreshLocal])

    useEffect(() => applyTheme(theme), [theme])

    const toggleAutoSync = async () => {
        const next = !autoSync
        setAutoSync(next)
        try {
            await optionsStorage.set({ autoSync: next } as any)
        } catch (error) {
            console.error(error)
            setAutoSync(!next)
        }
    }

    const runAction = async (name: ActionName) => {
        if (syncing) return
        setSyncing(name)
        try {
            await browser.runtime.sendMessage({ name })
        } catch (c) {
            console.log("error", c)
        } finally {
            setSyncing(null)
            refreshLocal()
        }
    }

    const openGist = () => {
        const id = gistID.trim()
        if (id) {
            browser.tabs.create({ url: `https://gist.github.com/${id}` })
        } else {
            runAction('setting')
        }
    }

    const statusText = local.lastSyncStatus === 'success'
        ? t('statSuccess')
        : local.lastSyncStatus === 'error'
            ? t('statError')
            : t('statNever')
    const statusClass = local.lastSyncStatus === 'success'
        ? 'ok'
        : local.lastSyncStatus === 'error'
            ? 'err'
            : 'idle'
    const lastSyncText = local.lastSyncAt ? new Date(local.lastSyncAt).toLocaleString() : t('statNever')
    const version = browser.runtime.getManifest().version

    return (
        <div className="popup">
            <header className="popup-header">
                <div className="popup-brand">
                    <span className="popup-brand-mark"><AiOutlineBook /></span>
                    <span className="popup-brand-name">BookmarkHub</span>
                </div>
                <span className="popup-version">V{version}</span>
            </header>

            <div className="popup-stats">
                <div className="popup-stat">
                    <span className="popup-stat-icon"><AiOutlineBook /></span>
                    <div>
                        <div className="popup-stat-value">{local.localCount}</div>
                        <div className="popup-stat-label">{t('statBookmarks')}</div>
                    </div>
                </div>
                <button
                    type="button"
                    className="popup-stat popup-stat-link"
                    title={gistID.trim() ? `https://gist.github.com/${gistID.trim()}` : t('createGist')}
                    onClick={openGist}
                >
                    <span className="popup-stat-icon"><AiOutlineHdd /></span>
                    <div>
                        <div className="popup-stat-value">Gist <AiOutlineLink className="popup-stat-link-icon" /></div>
                        <div className="popup-stat-label">{gistID.trim() ? t('openGist') : t('createGist')}</div>
                    </div>
                </button>
            </div>

            <div className="popup-info">
                <div className="popup-info-row">
                    <span className="popup-info-label">{t('statLastStatus')}</span>
                    <span className={`popup-status ${statusClass}`}><AiOutlineClockCircle /> {statusText}</span>
                </div>
                <div className="popup-info-row">
                    <span className="popup-info-label">{t('statLastSync')}</span>
                    <span className="popup-info-value">{lastSyncText}</span>
                </div>
            </div>

            <div className="popup-auto">
                <div>
                    <div className="popup-auto-title">{t('enableAutoSync')}</div>
                    <div className="popup-auto-desc">{t('popupAutoSyncDesc')}</div>
                </div>
                <button
                    type="button"
                    role="switch"
                    aria-checked={autoSync}
                    className={`ui-switch ${autoSync ? 'on' : ''}`}
                    onClick={toggleAutoSync}
                >
                    <span className="ui-switch-thumb" />
                </button>
            </div>

            <button
                type="button"
                className="popup-btn primary"
                disabled={syncing !== null}
                onClick={() => runAction('upload')}
            >
                <AiOutlineReload className={syncing === 'upload' ? 'spin' : ''} />
                {syncing === 'upload' ? t('syncing') : t('syncNow')}
            </button>

            <footer className="popup-footer">
                <button
                    type="button"
                    className="popup-footer-link"
                    disabled={syncing !== null}
                    onClick={() => runAction('setting')}
                >
                    <AiOutlineSetting />{t('settings')}
                </button>
                <a href="https://github.com/mcaishao123/BookmarkHub" target="_blank" rel="noreferrer">
                    <AiOutlineQuestionCircle />{t('help')}
                </a>
            </footer>
        </div>
    )
}

ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
        <Popup />
    </React.StrictMode>,
);
