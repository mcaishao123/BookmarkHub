import React, { useEffect } from 'react'
import ReactDOM from 'react-dom/client';
import { Container, Form, Button, InputGroup } from 'react-bootstrap';
import { useForm } from "react-hook-form";
import { AiOutlineCloudSync, AiOutlineGithub, AiOutlineLink } from 'react-icons/ai'
import 'bootstrap/dist/css/bootstrap.min.css';
import './options.css'
import optionsStorage from '../../utils/optionsStorage'

const Options: React.FC = () => {
    const { register } = useForm();
    useEffect(() => {
        optionsStorage.syncForm('#formOptions');
    }, [])

    return (
        <div className="options-page">
            <Container className="options-container">
                <header className="options-header">
                    <div className="brand-mark"><AiOutlineCloudSync /></div>
                    <div className="brand-text">
                        <h1>BookmarkHub</h1>
                        <p>{browser.i18n.getMessage('extensionDescription')}</p>
                    </div>
                </header>

                <Form id='formOptions' name='formOptions'>
                    <section className="settings-card">
                        <div className="field">
                            <Form.Label className="field-label">{browser.i18n.getMessage('githubToken')}</Form.Label>
                            <InputGroup>
                                <Form.Control name="githubToken" ref={register} type="text" placeholder="ghp_xxxxxxxxxxxxxxxx" />
                                <InputGroup.Append>
                                    <Button variant="outline-secondary" as="a" target="_blank" href="https://github.com/settings/tokens/new">
                                        Get Token
                                    </Button>
                                </InputGroup.Append>
                            </InputGroup>
                        </div>
                        <div className="field">
                            <Form.Label className="field-label">{browser.i18n.getMessage('gistID')}</Form.Label>
                            <Form.Control name="gistID" ref={register} type="text" placeholder="Gist ID" />
                        </div>
                        <div className="field">
                            <Form.Label className="field-label">{browser.i18n.getMessage('gistFileName')}</Form.Label>
                            <Form.Control name="gistFileName" ref={register} type="text" placeholder="BookmarkHub" />
                        </div>
                    </section>

                    <section className="settings-card">
                        <div className="switch-row">
                            <div className="switch-text">
                                <span className="field-label">{browser.i18n.getMessage('enableAutoSync')}</span>
                            </div>
                            <Form.Check
                                id="autoSync"
                                name="autoSync"
                                ref={register}
                                type="switch"
                                className="switch-control"
                            />
                        </div>
                        <div className="field">
                            <Form.Label className="field-label">{browser.i18n.getMessage('autoSyncInterval')}</Form.Label>
                            <Form.Control name="autoSyncInterval" ref={register} type="number" min={1} step={1} placeholder="180" />
                        </div>
                        <div className="switch-row">
                            <div className="switch-text">
                                <span className="field-label">{browser.i18n.getMessage('syncOnChange')}</span>
                            </div>
                            <Form.Check
                                id="syncOnChange"
                                name="syncOnChange"
                                ref={register}
                                type="switch"
                                className="switch-control"
                            />
                        </div>
                    </section>

                    <section className="settings-card">
                        <div className="switch-row">
                            <div className="switch-text">
                                <span className="field-label">{browser.i18n.getMessage('enableNotifications')}</span>
                            </div>
                            <Form.Check
                                id="enableNotify"
                                name="enableNotify"
                                ref={register}
                                type="switch"
                                className="switch-control"
                            />
                        </div>
                    </section>

                    <footer className="options-footer">
                        <a href="https://github.com/dudor/BookmarkHub" target="_blank" rel="noreferrer">
                            <AiOutlineLink /> {browser.i18n.getMessage('help')}
                        </a>
                        <a href="https://github.com/dudor" target="_blank" rel="noreferrer">
                            <AiOutlineGithub /> dudor
                        </a>
                    </footer>
                </Form>
            </Container>
        </div>
    )
}

ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
        <Options />
    </React.StrictMode>,
);
