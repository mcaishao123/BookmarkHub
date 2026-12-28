import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import ReactDOM from 'react-dom/client';
import {
    AiOutlineDashboard, AiOutlineSetting, AiOutlineDatabase, AiOutlineHistory,
    AiOutlineTool, AiOutlineInfoCircle, AiOutlineCloudSync, AiOutlineCloudUpload,
    AiOutlineCloudDownload, AiOutlineReload, AiOutlineDelete, AiOutlineExport,
    AiOutlineImport, AiOutlineEye, AiOutlineEyeInvisible, AiOutlineLink,
    AiOutlineGithub, AiOutlineWarning, AiOutlineCheckCircle, AiOutlineBook,
    AiOutlineThunderbolt, AiOutlineHdd, AiOutlineMenu, AiOutlineClose,
    AiOutlineQuestionCircle, AiOutlineClockCircle, AiOutlineApi
} from 'react-icons/ai'
import './options.css'
import optionsStorage from '../../utils/optionsStorage'
import { applyTheme } from '../../utils/theme'
import { RootBookmarksType, BookmarkInfo } from '../../utils/models'

const t = (key: string): string => browser.i18n.getMessage(key as any) || key

type PageKey = 'dashboard' | 'general' | 'storage' | 'timemachine' | 'history' | 'tools' | 'about'

interface AppSettings {
    githubToken: string
    gistID: string
    gistFileName: string
    enableNotify: boolean
    autoSync: boolean
    autoSyncInterval: number
    syncOnChange: boolean
    theme: string
}

const DEFAULT_SETTINGS: AppSettings = {
    githubToken: '',
    gistID: '',
    gistFileName: 'BookmarkHub',
    enableNotify: true,
    autoSync: false,
    autoSyncInterval: 180,
    syncOnChange: true,
    theme: 'system',
}

interface SyncHistoryEntry {
    time: number
    mode: 'upload' | 'download' | 'auto' | 'restore'
    status: 'success' | 'error'
    added: number
    updated: number
    deleted: number
    error?: string
}

interface LocalData {
    localCount: number
    remoteCount: number
    lastSyncAt: number
    lastSyncStatus: string
    syncHistory: SyncHistoryEntry[]
}

const EMPTY_LOCAL_DATA: LocalData = {
    localCount: 0,
    remoteCount: 0,
    lastSyncAt: 0,
    lastSyncStatus: '',
    syncHistory: [],
}

function normalizeSettings(raw: Record<string, any>): AppSettings {
    const interval = Number(raw.autoSyncInterval)
    return {
        githubToken: typeof raw.githubToken === 'string' ? raw.githubToken : '',
        gistID: typeof raw.gistID === 'string' ? raw.gistID : '',
        gistFileName: typeof raw.gistFileName === 'string' ? raw.gistFileName : 'BookmarkHub',
        enableNotify: raw.enableNotify !== false,
        autoSync: raw.autoSync === true || raw.autoSync === 'true',
        autoSyncInterval: Number.isFinite(interval) && interval > 0 ? interval : 180,
        syncOnChange: raw.syncOnChange !== false,
        theme: typeof raw.theme === 'string' ? raw.theme : 'system',
    }
}

function formatTime(ts: number | undefined): string {
    if (!ts) return t('statNever')
    try {
        return new Date(ts).toLocaleString()
    } catch {
        return new Date(ts).toISOString()
    }
}

const INTERVAL_OPTIONS = [5, 10, 15, 30, 60, 120, 180, 360, 720]

interface ToastState {
    type: 'success' | 'error'
    text: string
}

interface PageProps {
    settings: AppSettings
    updateSettings: (patch: Partial<AppSettings>) => void
    localData: LocalData
    reloadLocalData: () => Promise<void>
    runAction: (name: 'upload' | 'download' | 'removeAll') => Promise<void>
    syncing: string | null
    notify: (text: string, type?: 'success' | 'error') => void
    goPage: (page: PageKey) => void
}

const Switch: React.FC<{ checked: boolean; onChange: (value: boolean) => void }> = ({ checked, onChange }) => (
    <button
        type="button"
        role="switch"
        aria-checked={checked}
        className={`ui-switch ${checked ? 'on' : ''}`}
        onClick={() => onChange(!checked)}
    >
        <span className="ui-switch-thumb" />
    </button>
)

const StatCard: React.FC<{ icon: React.ReactNode; label: string; value: string; desc: string; badge?: boolean }> = ({ icon, label, value, desc, badge }) => (
    <div className="stat-card">
        <div className="stat-card-head">
            <span className="stat-card-label">{label}</span>
            <span className="stat-card-icon">{icon}</span>
        </div>
        <div className="stat-card-value">{badge ? <span className={`status-badge ${desc}`}>{value}</span> : value}</div>
        <div className="stat-card-desc">{badge ? '' : desc}</div>
    </div>
)

const DashboardPage: React.FC<PageProps> = ({ settings, localData, runAction, syncing }) => {
    const status = localData.lastSyncStatus === 'success'
        ? t('statSuccess')
        : localData.lastSyncStatus === 'error'
            ? t('statError')
            : t('statNever')
    const statusClass = localData.lastSyncStatus === 'success'
        ? 'ok'
        : localData.lastSyncStatus === 'error'
            ? 'err'
            : 'idle'

    const heatmap = useMemo(() => {
        const counts = new Map<string, number>()
        for (const item of localData.syncHistory) {
            const d = new Date(item.time)
            const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
            counts.set(key, (counts.get(key) ?? 0) + 1)
        }
        const today = new Date()
        today.setHours(0, 0, 0, 0)
        const day = (today.getDay() + 6) % 7 // Monday = 0
        const start = new Date(today)
        start.setDate(today.getDate() - day - 42 * 7)
        const weeks: { date: Date; count: number }[][] = []
        for (let w = 0; w < 43; w++) {
            const week: { date: Date; count: number }[] = []
            for (let d = 0; d < 7; d++) {
                const date = new Date(start)
                date.setDate(start.getDate() + w * 7 + d)
                const key = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`
                week.push({ date, count: counts.get(key) ?? 0 })
            }
            weeks.push(week)
        }
        return weeks
    }, [localData.syncHistory])

    const monthLabels = useMemo(() => {
        return heatmap.map((week, i) => {
            const date = week[0].date
            const prev = i > 0 ? heatmap[i - 1][0].date : null
            if (!prev || prev.getMonth() !== date.getMonth()) {
                return `${date.getMonth() + 1}月`
            }
            return ''
        })
    }, [heatmap])

    return (
        <div className="page">
            <div className="page-head">
                <div>
                    <h1 className="page-title"><AiOutlineDashboard /> {t('dashboardTitle')}</h1>
                    <p className="page-subtitle">{t('dashboardSubtitle')}</p>
                </div>
            </div>

            <div className="stat-grid">
                <StatCard icon={<AiOutlineBook />} label={t('statBookmarks')} value={String(localData.localCount ?? 0)} desc={t('statBookmarksDesc')} />
                <StatCard icon={<AiOutlineHdd />} label={t('statStorage')} value="Gist" desc={t('statStorageDesc')} />
                <StatCard
                    icon={<AiOutlineThunderbolt />}
                    label={t('statSyncMode')}
                    value={settings.autoSync ? t('statSyncModeAuto') : t('statSyncModeManual')}
                    desc={settings.autoSync ? t('statAutoOn') : t('statAutoOff')}
                />
                <StatCard
                    icon={<AiOutlineClockCircle />}
                    label={t('statLastStatus')}
                    value={status}
                    desc={statusClass}
                    badge
                />
            </div>

            <section className="card">
                <div className="card-head-row">
                    <div>
                        <h2 className="card-title">{t('activityTitle')}</h2>
                        <p className="card-desc">{t('activitySubtitle')}</p>
                    </div>
                    <div className="heatmap-legend">
                        <span>{t('activityLess')}</span>
                        <i className="heatmap-cell level-0" />
                        <i className="heatmap-cell level-1" />
                        <i className="heatmap-cell level-2" />
                        <i className="heatmap-cell level-3" />
                        <i className="heatmap-cell level-4" />
                        <span>{t('activityMore')}</span>
                    </div>
                </div>
                <div className="heatmap">
                    <div className="heatmap-months">
                        {monthLabels.map((label, i) => <span key={i}>{label}</span>)}
                    </div>
                    <div className="heatmap-body">
                        <div className="heatmap-weekdays">
                            <span>一</span>
                            <span>三</span>
                            <span>五</span>
                        </div>
                        <div className="heatmap-grid">
                            {heatmap.map((week, wi) => (
                                <div className="heatmap-week" key={wi}>
                                    {week.map((cell, di) => {
                                        const level = cell.count === 0 ? 0 : Math.min(4, cell.count)
                                        return (
                                            <i
                                                key={di}
                                                className={`heatmap-cell level-${level}`}
                                                title={`${cell.date.toLocaleDateString()}: ${cell.count}`}
                                            />
                                        )
                                    })}
                                </div>
                            ))}
                        </div>
                    </div>
                </div>
            </section>

            <div className="action-grid">
                <section className="card">
                    <h2 className="card-title">{t('smartSyncTitle')}</h2>
                    <p className="card-desc">{t('smartSyncDesc')}</p>
                    <button
                        type="button"
                        className="btn btn-primary btn-block"
                        disabled={syncing !== null}
                        onClick={() => runAction('upload')}
                    >
                        <AiOutlineReload className={syncing === 'upload' ? 'spin' : ''} />
                        {syncing === 'upload' ? t('syncing') : t('syncNow')}
                    </button>
                </section>
                <section className="card card-warn">
                    <h2 className="card-title warn-title">{t('forceSyncTitle')}</h2>
                    <p className="card-desc">{t('forceSyncDesc')}</p>
                    <div className="btn-row">
                        <button
                            type="button"
                            className="btn btn-outline-warn"
                            disabled={syncing !== null}
                            title={t('uploadDesc')}
                            onClick={() => runAction('upload')}
                        >
                            <AiOutlineCloudUpload /> {t('uploadBookmarks')}
                        </button>
                        <button
                            type="button"
                            className="btn btn-outline-warn"
                            disabled={syncing !== null}
                            title={t('downloadDesc')}
                            onClick={() => runAction('download')}
                        >
                            <AiOutlineCloudDownload /> {t('downloadBookmarks')}
                        </button>
                    </div>
                </section>
            </div>
        </div>
    )
}

const GeneralPage: React.FC<PageProps> = ({ settings, updateSettings }) => {
    const intervals = INTERVAL_OPTIONS.includes(settings.autoSyncInterval)
        ? INTERVAL_OPTIONS
        : [...INTERVAL_OPTIONS, settings.autoSyncInterval].sort((a, b) => a - b)

    return (
        <div className="page">
            <div className="page-head">
                <div>
                    <h1 className="page-title"><AiOutlineSetting /> {t('generalTitle')}</h1>
                    <p className="page-subtitle">{t('generalSubtitle')}</p>
                </div>
            </div>

            <section className="card">
                <h2 className="card-title">{t('appearanceTitle')}</h2>
                <p className="card-desc">{t('appearanceSubtitle')}</p>

                <div className="field">
                    <label className="field-label">{t('themeLabel')}</label>
                    <select
                        className="input select"
                        value={settings.theme}
                        onChange={e => updateSettings({ theme: e.target.value })}
                    >
                        <option value="system">{t('themeSystem')}</option>
                        <option value="light">{t('themeLight')}</option>
                        <option value="dark">{t('themeDark')}</option>
                    </select>
                </div>

                <div className="switch-row">
                    <div>
                        <div className="field-label">{t('enableNotifications')}</div>
                        <div className="field-desc">{t('notificationsDesc')}</div>
                    </div>
                    <Switch checked={settings.enableNotify} onChange={v => updateSettings({ enableNotify: v })} />
                </div>
            </section>

            <section className="card">
                <h2 className="card-title">{t('syncStrategyTitle')}</h2>
                <p className="card-desc">{t('syncStrategySubtitle')}</p>

                <div className="switch-row">
                    <div>
                        <div className="field-label">{t('enableAutoSync')}</div>
                        <div className="field-desc">{t('autoSyncDesc')}</div>
                    </div>
                    <Switch checked={settings.autoSync} onChange={v => updateSettings({ autoSync: v })} />
                </div>

                <div className="field">
                    <label className="field-label">{t('autoSyncInterval')}</label>
                    <select
                        className="input select"
                        value={settings.autoSyncInterval}
                        onChange={e => updateSettings({ autoSyncInterval: Number(e.target.value) })}
                    >
                        {intervals.map(min => (
                            <option key={min} value={min}>{min} {t('minutesUnit')}</option>
                        ))}
                    </select>
                    <div className="field-desc">{t('syncIntervalDesc')}</div>
                </div>

                <div className="switch-row">
                    <div>
                        <div className="field-label">{t('syncOnChange')}</div>
                        <div className="field-desc">{t('syncOnChangeDesc')}</div>
                    </div>
                    <Switch checked={settings.syncOnChange} onChange={v => updateSettings({ syncOnChange: v })} />
                </div>
            </section>
        </div>
    )
}

const StoragePage: React.FC<PageProps> = ({ settings, updateSettings, notify }) => {
    const [showToken, setShowToken] = useState(false)
    const [testing, setTesting] = useState(false)
    const [testResult, setTestResult] = useState<ToastState | null>(null)

    const handleTest = async () => {
        setTesting(true)
        setTestResult(null)
        try {
            const res = await browser.runtime.sendMessage({ name: 'testConnection' })
            if (res?.ok) {
                setTestResult({ type: 'success', text: t('testSuccess') })
                notify(t('testSuccess'), 'success')
            } else {
                const errKey = res?.error
                const text = errKey === 'tokenRequired' || errKey === 'gistIdRequired'
                    ? t(errKey)
                    : `${t('testFailed')}: ${errKey ?? ''}`
                setTestResult({ type: 'error', text })
                notify(text, 'error')
            }
        } catch (error: any) {
            const text = `${t('testFailed')}: ${error?.message ?? ''}`
            setTestResult({ type: 'error', text })
            notify(text, 'error')
        } finally {
            setTesting(false)
        }
    }

    return (
        <div className="page">
            <div className="page-head">
                <div>
                    <h1 className="page-title"><AiOutlineDatabase /> {t('storageTitle')}</h1>
                    <p className="page-subtitle">{t('storageSubtitle')}</p>
                </div>
            </div>

            <section className="card">
                <h2 className="card-title">{t('selectStorageTitle')}</h2>
                <p className="card-desc">{t('selectStorageDesc')}</p>
                <div className="field">
                    <label className="field-label">{t('serviceLabel')}</label>
                    <select className="input select" value="gist" onChange={() => { }}>
                        <option value="gist">GitHub Gist</option>
                    </select>
                </div>
            </section>

            <section className="card">
                <h2 className="card-title">{t('gistConfigTitle')}</h2>
                <p className="card-desc">{t('gistConfigDesc')}</p>

                <div className="field">
                    <label className="field-label">{t('githubToken')}</label>
                    <div className="input-row">
                        <div className="input-wrap">
                            <input
                                className="input"
                                type={showToken ? 'text' : 'password'}
                                placeholder="ghp_xxxxxxxxxxxx"
                                value={settings.githubToken}
                                onChange={e => updateSettings({ githubToken: e.target.value })}
                            />
                            <button
                                type="button"
                                className="input-icon-btn"
                                onClick={() => setShowToken(v => !v)}
                            >
                                {showToken ? <AiOutlineEyeInvisible /> : <AiOutlineEye />}
                            </button>
                        </div>
                        <a
                            className="btn btn-outline"
                            href="https://github.com/settings/tokens/new?scopes=gist&description=BookmarkHub"
                            target="_blank"
                            rel="noreferrer"
                        >
                            <AiOutlineLink /> {t('createToken')}
                        </a>
                    </div>
                    <div className="field-desc">{t('tokenNote')}</div>
                </div>

                <div className="field">
                    <label className="field-label">{t('gistID')}</label>
                    <input
                        className="input"
                        type="text"
                        placeholder={t('gistIdPlaceholder')}
                        value={settings.gistID}
                        onChange={e => updateSettings({ gistID: e.target.value })}
                    />
                    <div className="field-desc gist-link-row">
                        <span>{t('gistAddress')}:</span>
                        {settings.gistID.trim() ? (
                            <a
                                href={`https://gist.github.com/${settings.gistID.trim()}`}
                                target="_blank"
                                rel="noreferrer"
                            >
                                https://gist.github.com/{settings.gistID.trim()}
                            </a>
                        ) : (
                            <a href="https://gist.github.com/new" target="_blank" rel="noreferrer">
                                {t('createGist')}
                            </a>
                        )}
                    </div>
                </div>

                <div className="field">
                    <label className="field-label">{t('fileNameLabel')}</label>
                    <input
                        className="input"
                        type="text"
                        placeholder="bookmarkhub.json"
                        value={settings.gistFileName}
                        onChange={e => updateSettings({ gistFileName: e.target.value })}
                    />
                </div>

                <div className="card-foot">
                    <button type="button" className="btn btn-outline" disabled={testing} onClick={handleTest}>
                        {testing ? t('testing') : t('testConnection')}
                    </button>
                    {testResult && (
                        <span className={`test-result ${testResult.type}`}>
                            {testResult.type === 'success' ? <AiOutlineCheckCircle /> : <AiOutlineWarning />}
                            {testResult.text}
                        </span>
                    )}
                </div>
            </section>
        </div>
    )
}

const HistoryPage: React.FC<PageProps> = ({ localData, reloadLocalData, notify }) => {
    const clearHistory = async () => {
        if (!window.confirm(t('historyConfirmClear'))) return
        await browser.storage.local.set({ syncHistory: [] })
        await reloadLocalData()
    }

    const modeLabel = (mode: string) => mode === 'auto' ? t('historyModeAuto') : mode === 'restore' ? t('historyModeRestore') : t('historyModeManual')

    return (
        <div className="page">
            <div className="page-head">
                <div>
                    <h1 className="page-title"><AiOutlineHistory /> {t('historyTitle')}</h1>
                    <p className="page-subtitle">{t('historySubtitle')}</p>
                </div>
                {localData.syncHistory.length > 0 && (
                    <button type="button" className="btn btn-outline" onClick={clearHistory}>
                        <AiOutlineDelete /> {t('historyClear')}
                    </button>
                )}
            </div>

            <section className="card card-flush">
                {localData.syncHistory.length === 0 ? (
                    <div className="empty-state">
                        <AiOutlineHistory />
                        <p>{t('historyEmpty')}</p>
                    </div>
                ) : (
                    <div className="table-wrap">
                        <table className="history-table">
                            <thead>
                                <tr>
                                    <th>{t('historyTime')}</th>
                                    <th>{t('historyMode')}</th>
                                    <th>{t('historyResult')}</th>
                                    <th>{t('historyStats')}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {localData.syncHistory.map((item, idx) => (
                                    <tr key={`${item.time}-${idx}`}>
                                        <td className="mono">{formatTime(item.time)}</td>
                                        <td>{modeLabel(item.mode)}</td>
                                        <td>
                                            <span className={`status-badge ${item.status === 'success' ? 'ok' : 'err'}`}>
                                                {item.status === 'success' ? t('statSuccess') : t('statError')}
                                            </span>
                                            {item.error ? <div className="error-text">{item.error}</div> : null}
                                        </td>
                                        <td>
                                            <span className="stat-add">+{item.added}</span>
                                            <span className="stat-upd">~{item.updated}</span>
                                            <span className="stat-del">-{item.deleted}</span>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </section>
        </div>
    )
}

interface RevisionItem {
    version: string
    committedAt: string
}

const TimeMachinePage: React.FC<PageProps> = ({ settings, notify, reloadLocalData, goPage }) => {
    const [revisions, setRevisions] = useState<RevisionItem[]>([])
    const [loading, setLoading] = useState(false)
    const [error, setError] = useState('')
    const [restoring, setRestoring] = useState<string | null>(null)
    const [refreshKey, setRefreshKey] = useState(0)

    const configured = settings.githubToken.trim() !== '' && settings.gistID.trim() !== ''

    useEffect(() => {
        if (!configured) {
            setRevisions([])
            setError('')
            setLoading(false)
            return
        }
        let cancelled = false
        const run = async () => {
            setLoading(true)
            setError('')
            try {
                const res = await browser.runtime.sendMessage({ name: 'getGistRevisions' })
                if (cancelled) return
                if (res?.ok) {
                    setRevisions(Array.isArray(res.revisions) ? res.revisions : [])
                } else {
                    const err = res?.error
                    const text = err === 'tokenRequired'
                        ? t('tokenRequired')
                        : err === 'gistIdRequired'
                            ? t('gistIdRequired')
                            : `${t('timemachineFailed')}: ${err ?? ''}`
                    setError(text)
                }
            } catch (e: any) {
                if (!cancelled) setError(`${t('timemachineFailed')}: ${e?.message ?? ''}`)
            } finally {
                if (!cancelled) setLoading(false)
            }
        }
        run()
        return () => { cancelled = true }
    }, [configured, settings.githubToken, settings.gistID, refreshKey])

    const handleRestore = async (rev: RevisionItem) => {
        const ts = Date.parse(rev.committedAt)
        const timeText = Number.isFinite(ts) ? formatTime(ts) : rev.committedAt
        if (!window.confirm(`${t('timemachineConfirm')}\n${timeText}`)) return
        setRestoring(rev.version)
        try {
            const res = await browser.runtime.sendMessage({ name: 'restoreRevision', version: rev.version })
            if (res?.ok) {
                notify(t('timemachineSuccess'), 'success')
                await reloadLocalData()
                setRefreshKey(k => k + 1)
            } else {
                notify(`${t('timemachineFailed')}: ${res?.error ?? ''}`, 'error')
            }
        } catch (e: any) {
            notify(`${t('timemachineFailed')}: ${e?.message ?? ''}`, 'error')
        } finally {
            setRestoring(null)
        }
    }

    const formatCommitTime = (value: string) => {
        const ts = Date.parse(value)
        return Number.isFinite(ts) ? formatTime(ts) : value
    }

    return (
        <div className="page">
            <div className="page-head">
                <div>
                    <h1 className="page-title"><AiOutlineClockCircle /> {t('timemachineTitle')}</h1>
                    <p className="page-subtitle">{t('timemachineSubtitle')}</p>
                </div>
                {configured && (
                    <button type="button" className="btn btn-outline" disabled={loading} onClick={() => setRefreshKey(k => k + 1)}>
                        <AiOutlineReload className={loading ? 'spin' : ''} /> {t('timemachineRefresh')}
                    </button>
                )}
            </div>

            {!configured ? (
                <section className="card">
                    <div className="empty-state">
                        <AiOutlineWarning />
                        <p>{t('timemachineNotConfigured')}</p>
                        <button type="button" className="btn btn-outline" style={{ marginTop: 14 }} onClick={() => goPage('storage')}>
                            {t('timemachineGoStorage')}
                        </button>
                    </div>
                </section>
            ) : error ? (
                <section className="card">
                    <div className="empty-state">
                        <AiOutlineWarning />
                        <p>{error}</p>
                        <button type="button" className="btn btn-outline" style={{ marginTop: 14 }} onClick={() => setRefreshKey(k => k + 1)}>
                            {t('timemachineRefresh')}
                        </button>
                    </div>
                </section>
            ) : loading && revisions.length === 0 ? (
                <section className="card">
                    <div className="empty-state">
                        <AiOutlineReload className="spin" />
                        <p>{t('timemachineLoading')}</p>
                    </div>
                </section>
            ) : revisions.length === 0 ? (
                <section className="card">
                    <div className="empty-state">
                        <AiOutlineClockCircle />
                        <p>{t('timemachineNoHistory')}</p>
                        <p className="empty-sub">{t('timemachineNoHistoryDesc')}</p>
                    </div>
                </section>
            ) : (
                <section className="card card-flush">
                    <div className="timeline">
                        {revisions.map((rev, idx) => {
                            const isCurrent = idx === 0
                            return (
                                <div className="timeline-item" key={rev.version}>
                                    <div className="timeline-dot"><AiOutlineClockCircle /></div>
                                    <div className="timeline-info">
                                        <div className="timeline-time">{formatCommitTime(rev.committedAt)}</div>
                                        <div className="timeline-meta">
                                            <span>{t('timemachineVersion')} {rev.version.slice(0, 7)}</span>
                                            {isCurrent && <span className="badge-current">{t('timemachineCurrent')}</span>}
                                        </div>
                                    </div>
                                    <div className="timeline-actions">
                                        <button
                                            type="button"
                                            className="btn btn-outline"
                                            disabled={isCurrent || restoring !== null}
                                            onClick={() => handleRestore(rev)}
                                        >
                                            {restoring === rev.version ? '...' : t('timemachineRestore')}
                                        </button>
                                    </div>
                                </div>
                            )
                        })}
                    </div>
                </section>
            )}
        </div>
    )
}

function toBackupNode(node: any): any {
    const out: any = { title: node.title ?? '' }
    if (node.url) {
        out.url = node.url
    } else if (Array.isArray(node.children)) {
        out.children = node.children.map(toBackupNode)
    }
    return out
}

function rootTypeForId(id: string, isFirefox: boolean): RootBookmarksType | null {
    if (isFirefox) {
        switch (id) {
            case 'menu________': return RootBookmarksType.MenuFolder
            case 'toolbar_____': return RootBookmarksType.ToolbarFolder
            case 'unfiled_____': return RootBookmarksType.UnfiledFolder
            case 'mobile______': return RootBookmarksType.MobileFolder
            default: return null
        }
    }
    switch (id) {
        case '1': return RootBookmarksType.ToolbarFolder
        case '2': return RootBookmarksType.UnfiledFolder
        case '3': return RootBookmarksType.MobileFolder
        default: return null
    }
}

const ToolsPage: React.FC<PageProps> = ({ runAction, notify, syncing }) => {
    const fileInputRef = useRef<HTMLInputElement | null>(null)

    const handleExport = async () => {
        try {
            const tree = await browser.bookmarks.getTree()
            const isFirefox = tree[0]?.id === 'root________'
            const roots = tree[0]?.children ?? []
            const data: any[] = []
            for (const root of roots) {
                if (!root.id) continue
                const rootType = rootTypeForId(root.id, isFirefox)
                if (!rootType) continue
                data.push({
                    title: rootType,
                    children: (root.children ?? []).map(toBackupNode),
                })
            }
            const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
            const url = URL.createObjectURL(blob)
            const a = document.createElement('a')
            const now = new Date()
            const pad = (n: number) => String(n).padStart(2, '0')
            a.href = url
            a.download = `bookmarkhub-backup-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}.json`
            document.body.appendChild(a)
            a.click()
            a.remove()
            setTimeout(() => URL.revokeObjectURL(url), 1000)
            notify(t('exportSuccess'), 'success')
        } catch (error) {
            console.error(error)
            notify(t('exportError'), 'error')
        }
    }

    const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0]
        e.target.value = ''
        if (!file) return
        try {
            const text = await file.text()
            const parsed = JSON.parse(text)
            if (!Array.isArray(parsed)) {
                notify(t('importError'), 'error')
                return
            }
            if (!window.confirm(t('importWarning'))) return
            const ok = await browser.runtime.sendMessage({ name: 'importBookmarks', data: parsed })
            if (ok) {
                notify(t('importSuccess'), 'success')
            } else {
                notify(t('importError'), 'error')
            }
        } catch (error) {
            console.error(error)
            notify(t('importError'), 'error')
        }
    }

    const handleClearLocal = async () => {
        if (!window.confirm(t('clearLocalWarning'))) return
        await runAction('removeAll')
        notify(t('clearLocalSuccess'), 'success')
    }

    const handleResetSettings = async () => {
        if (!window.confirm(t('resetSettingsWarning'))) return
        await optionsStorage.set(DEFAULT_SETTINGS as any)
        window.location.reload()
    }

    return (
        <div className="page">
            <div className="page-head">
                <div>
                    <h1 className="page-title"><AiOutlineTool /> {t('toolsTitle')}</h1>
                    <p className="page-subtitle">{t('toolsSubtitle')}</p>
                </div>
            </div>

            <section className="card">
                <h2 className="card-title"><AiOutlineBook /> {t('backupTitle')}</h2>
                <p className="card-desc">{t('backupDesc')}</p>
                <div className="action-list">
                    <button type="button" className="action-row" onClick={handleExport}>
                        <AiOutlineExport /> {t('exportJson')}
                    </button>
                    <button type="button" className="action-row" onClick={() => fileInputRef.current?.click()}>
                        <AiOutlineImport /> {t('importJson')}
                    </button>
                    <input
                        ref={fileInputRef}
                        type="file"
                        accept="application/json,.json"
                        style={{ display: 'none' }}
                        onChange={handleImportFile}
                    />
                </div>
            </section>

            <section className="card card-danger">
                <h2 className="card-title danger-title"><AiOutlineWarning /> {t('dangerTitle')}</h2>
                <p className="card-desc">{t('dangerDesc')}</p>
                <div className="action-list">
                    <button type="button" className="action-row danger" disabled={syncing !== null} onClick={handleClearLocal}>
                        <AiOutlineDelete /> {t('removeAllBookmarks')}
                    </button>
                    <button type="button" className="action-row danger" onClick={handleResetSettings}>
                        <AiOutlineReload /> {t('resetSettings')}
                    </button>
                </div>
            </section>
        </div>
    )
}

const AboutPage: React.FC<PageProps> = () => {
    const version = browser.runtime.getManifest().version
    const features = [
        { icon: <AiOutlineCloudSync />, title: t('aboutFeatureSyncTitle'), desc: t('aboutFeatureSyncDesc') },
        { icon: <AiOutlineThunderbolt />, title: t('aboutFeatureAutoTitle'), desc: t('aboutFeatureAutoDesc') },
        { icon: <AiOutlineDatabase />, title: t('aboutFeatureStorageTitle'), desc: t('aboutFeatureStorageDesc') },
        { icon: <AiOutlineApi />, title: t('aboutFeaturePrivacyTitle'), desc: t('aboutFeaturePrivacyDesc') },
    ]
    return (
        <div className="page">
            <div className="page-head">
                <div>
                    <h1 className="page-title"><AiOutlineInfoCircle /> {t('navAbout')}</h1>
                    <p className="page-subtitle">{t('popupVersion')} {version}</p>
                </div>
            </div>

            <section className="card about-card">
                <div className="about-brand">
                    <div className="brand-mark"><AiOutlineCloudSync /></div>
                    <div>
                        <h2 className="about-name">BookmarkHub</h2>
                        <span className="version-badge">v{version}</span>
                    </div>
                </div>
                <p className="about-desc">{t('aboutDescription')}</p>
            </section>

            <div className="feature-grid">
                {features.map(item => (
                    <section className="card feature-card" key={item.title}>
                        <span className="feature-icon">{item.icon}</span>
                        <h3>{item.title}</h3>
                        <p>{item.desc}</p>
                    </section>
                ))}
            </div>

            <section className="card about-links">
                <a href="https://github.com/mcaishao123/BookmarkHub" target="_blank" rel="noreferrer">
                    <AiOutlineGithub /> {t('aboutGithub')}
                </a>
                <a href="https://github.com/mcaishao123/BookmarkHub/issues" target="_blank" rel="noreferrer">
                    <AiOutlineQuestionCircle /> {t('feedback')}
                </a>
            </section>
        </div>
    )
}

const App: React.FC = () => {
    const [page, setPage] = useState<PageKey>('dashboard')
    const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS)
    const [localData, setLocalData] = useState<LocalData>(EMPTY_LOCAL_DATA)
    const [syncing, setSyncing] = useState<string | null>(null)
    const [toast, setToast] = useState<ToastState | null>(null)
    const [sidebarOpen, setSidebarOpen] = useState(false)
    const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

    const reloadLocalData = useCallback(async () => {
        const data = await browser.storage.local.get([
            'localCount', 'remoteCount', 'lastSyncAt', 'lastSyncStatus', 'syncHistory'
        ])
        setLocalData({
            localCount: Number(data.localCount ?? 0),
            remoteCount: Number(data.remoteCount ?? 0),
            lastSyncAt: Number(data.lastSyncAt ?? 0),
            lastSyncStatus: typeof data.lastSyncStatus === 'string' ? data.lastSyncStatus : '',
            syncHistory: Array.isArray(data.syncHistory) ? data.syncHistory : [],
        })
    }, [])

    useEffect(() => {
        optionsStorage.getAll().then(raw => {
            setSettings(normalizeSettings(raw as Record<string, any>))
        })
        reloadLocalData()
        const onChanged = (changes: Record<string, any>, areaName: string) => {
            if (areaName !== 'local') return
            if (changes.localCount || changes.remoteCount || changes.lastSyncAt || changes.lastSyncStatus || changes.syncHistory) {
                reloadLocalData()
            }
        }
        browser.storage.onChanged.addListener(onChanged)
        return () => browser.storage.onChanged.removeListener(onChanged)
    }, [reloadLocalData])

    useEffect(() => {
        return applyTheme(settings.theme)
    }, [settings.theme])

    const updateSettings = useCallback((patch: Partial<AppSettings>) => {
        setSettings(prev => ({ ...prev, ...patch }))
        optionsStorage.set(patch as any).catch(err => console.error(err))
    }, [])

    const notify = useCallback((text: string, type: 'success' | 'error' = 'success') => {
        setToast({ text, type })
        if (toastTimer.current) clearTimeout(toastTimer.current)
        toastTimer.current = setTimeout(() => setToast(null), 3000)
    }, [])

    const runAction = useCallback(async (name: 'upload' | 'download' | 'removeAll') => {
        if (syncing) return
        setSyncing(name)
        try {
            await browser.runtime.sendMessage({ name })
        } catch (error) {
            console.error(error)
        } finally {
            setSyncing(null)
            reloadLocalData()
        }
    }, [syncing, reloadLocalData])

    const goPage = useCallback((next: PageKey) => {
        setPage(next)
        setSidebarOpen(false)
    }, [])

    const pageProps: PageProps = {
        settings,
        updateSettings,
        localData,
        reloadLocalData,
        runAction,
        syncing,
        notify,
        goPage,
    }

    const pageTitle: Record<PageKey, string> = {
        dashboard: t('navDashboard'),
        general: t('navGeneral'),
        storage: t('navStorage'),
        timemachine: t('navTimeMachine'),
        history: t('navHistory'),
        tools: t('navTools'),
        about: t('navAbout'),
    }

    const navItem = (key: PageKey, icon: React.ReactNode, label: string, sub = false) => (
        <button
            type="button"
            key={key}
            className={`nav-item ${sub ? 'sub' : ''} ${page === key ? 'active' : ''}`}
            onClick={() => goPage(key)}
        >
            {icon}
            <span>{label}</span>
        </button>
    )

    const version = browser.runtime.getManifest().version

    return (
        <div className="app-shell">
            <aside className={`sidebar ${sidebarOpen ? 'open' : ''}`}>
                <div className="sidebar-brand">
                    <div className="brand-mark"><AiOutlineCloudSync /></div>
                    <div className="brand-text">
                        <div className="brand-name">BookmarkHub</div>
                        <div className="brand-sub">v{browser.runtime.getManifest().version}</div>
                    </div>
                    <button type="button" className="sidebar-close" onClick={() => setSidebarOpen(false)}>
                        <AiOutlineClose />
                    </button>
                </div>

                <div className="nav-group-label">{t('menuLabel')}</div>
                <nav className="nav">
                    {navItem('dashboard', <AiOutlineDashboard />, t('navDashboard'))}
                    <div className="nav-section">
                        <div className="nav-section-title"><AiOutlineSetting /> {t('settings')}</div>
                        {navItem('general', <AiOutlineSetting />, t('navGeneral'), true)}
                        {navItem('storage', <AiOutlineDatabase />, t('navStorage'), true)}
                    </div>
                    <div className="nav-section">
                        <div className="nav-section-title"><AiOutlineDatabase /> {t('navData')}</div>
                        {navItem('timemachine', <AiOutlineClockCircle />, t('navTimeMachine'), true)}
                        {navItem('history', <AiOutlineHistory />, t('navHistory'), true)}
                    </div>
                    {navItem('tools', <AiOutlineTool />, t('navTools'))}
                    {navItem('about', <AiOutlineInfoCircle />, t('navAbout'))}
                </nav>

                <div className="sidebar-footer">
                    <a href="https://github.com/mcaishao123/BookmarkHub" target="_blank" rel="noreferrer">
                        <AiOutlineBook /> {t('tutorial')}
                    </a>
                    <a href="https://github.com/mcaishao123/BookmarkHub/issues" target="_blank" rel="noreferrer">
                        <AiOutlineQuestionCircle /> {t('feedback')}
                    </a>
                </div>
            </aside>

            {sidebarOpen && <div className="sidebar-overlay" onClick={() => setSidebarOpen(false)} />}

            <main className="main">
                <header className="topbar">
                    <button type="button" className="menu-btn" onClick={() => setSidebarOpen(true)}>
                        <AiOutlineMenu />
                    </button>
                    <div className="breadcrumb">
                        <span>BookmarkHub</span>
                        <span className="breadcrumb-sep">/</span>
                        <span className="breadcrumb-current">{pageTitle[page]}</span>
                    </div>
                </header>

                <div className="content">
                    {page === 'dashboard' && <DashboardPage {...pageProps} />}
                    {page === 'general' && <GeneralPage {...pageProps} />}
                    {page === 'storage' && <StoragePage {...pageProps} />}
                    {page === 'timemachine' && <TimeMachinePage {...pageProps} />}
                    {page === 'history' && <HistoryPage {...pageProps} />}
                    {page === 'tools' && <ToolsPage {...pageProps} />}
                    {page === 'about' && <AboutPage {...pageProps} />}
                </div>
            </main>

            {toast && (
                <div className={`toast ${toast.type}`}>
                    {toast.type === 'success' ? <AiOutlineCheckCircle /> : <AiOutlineWarning />}
                    <span>{toast.text}</span>
                </div>
            )}
        </div>
    )
}

ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
        <App />
    </React.StrictMode>,
);
