import React, { useState, useEffect, useCallback } from 'react'
import ReactDOM from 'react-dom/client';
import {
    AiOutlineCloudUpload, AiOutlineCloudDownload,
    AiOutlineCloudSync, AiOutlineSetting, AiOutlineClear,
    AiOutlineInfoCircle, AiOutlineGithub
} from 'react-icons/ai'
import 'bootstrap/dist/css/bootstrap.min.css';
import './popup.css'

type ActionName = 'upload' | 'download' | 'removeAll' | 'setting';

const Popup: React.FC = () => {
    const [count, setCount] = useState({ local: "0", remote: "0" })
    const [busy, setBusy] = useState<ActionName | null>(null)

    const refreshCounts = useCallback(async () => {
        const data = await browser.storage.local.get(["localCount", "remoteCount"]);
        setCount({
            local: String(data["localCount"] ?? 0),
            remote: String(data["remoteCount"] ?? 0)
        });
    }, [])

    useEffect(() => {
        refreshCounts();
        const onStorageChanged = (changes: Record<string, unknown>, areaName: string) => {
            if (areaName !== 'local') return;
            if (changes.localCount || changes.remoteCount) {
                refreshCounts();
            }
        };
        browser.storage.onChanged.addListener(onStorageChanged);
        return () => browser.storage.onChanged.removeListener(onStorageChanged);
    }, [refreshCounts])

    const runAction = async (name: ActionName) => {
        if (busy) return;
        setBusy(name);
        try {
            await browser.runtime.sendMessage({ name });
        } catch (c) {
            console.log("error", c)
        } finally {
            setBusy(null);
            refreshCounts();
        }
    }

    return (
        <div className="popup">
            <header className="popup-header">
                <div className="popup-brand">
                    <span className="popup-brand-mark"><AiOutlineCloudSync /></span>
                    <span className="popup-brand-name">BookmarkHub</span>
                </div>
                <div className="popup-counts">
                    <span title={browser.i18n.getMessage('localCount')}>{count.local}</span>
                    <span className="popup-counts-sep">/</span>
                    <span title={browser.i18n.getMessage('remoteCount')}>{count.remote}</span>
                </div>
            </header>

            <div className="popup-actions">
                <button
                    type="button"
                    className="popup-action"
                    title={browser.i18n.getMessage('uploadBookmarksDesc')}
                    disabled={busy !== null}
                    onClick={() => runAction('upload')}
                >
                    <span className="popup-action-icon upload"><AiOutlineCloudUpload /></span>
                    <span className="popup-action-label">{browser.i18n.getMessage('uploadBookmarks')}</span>
                </button>
                <button
                    type="button"
                    className="popup-action"
                    title={browser.i18n.getMessage('downloadBookmarksDesc')}
                    disabled={busy !== null}
                    onClick={() => runAction('download')}
                >
                    <span className="popup-action-icon download"><AiOutlineCloudDownload /></span>
                    <span className="popup-action-label">{browser.i18n.getMessage('downloadBookmarks')}</span>
                </button>
                <button
                    type="button"
                    className="popup-action danger"
                    title={browser.i18n.getMessage('removeAllBookmarksDesc')}
                    disabled={busy !== null}
                    onClick={() => runAction('removeAll')}
                >
                    <span className="popup-action-icon danger"><AiOutlineClear /></span>
                    <span className="popup-action-label">{browser.i18n.getMessage('removeAllBookmarks')}</span>
                </button>
            </div>

            <footer className="popup-footer">
                <button
                    type="button"
                    className="popup-footer-link"
                    disabled={busy !== null}
                    onClick={() => runAction('setting')}
                >
                    <AiOutlineSetting />{browser.i18n.getMessage('settings')}
                </button>
                <a href="https://github.com/dudor/BookmarkHub" target="_blank" rel="noreferrer">
                    <AiOutlineInfoCircle />{browser.i18n.getMessage('help')}
                </a>
                <a href="https://github.com/dudor" target="_blank" rel="noreferrer" title={browser.i18n.getMessage('author')}>
                    <AiOutlineGithub />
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
